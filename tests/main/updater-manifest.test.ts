import { Buffer } from 'node:buffer';
import { describe, expect, it } from 'vitest';
import {
  buildManifestUrl,
  buildReleaseAssetUrl,
  buildReleasePageUrl,
  compareSemver,
  DEFAULT_UPDATE_REPO,
  extractVersionFromDebFilename,
  isAllowedReleaseUrl,
  isNewerVersion,
  isStaleUpdateArtifact,
  parseLatestLinuxYml,
  parseSemver
} from '../../src/main/services/updater-manifest';

const VALID_SHA512 = Buffer.alloc(64, 0xab).toString('base64');
const OTHER_VALID_SHA512 = Buffer.alloc(64, 0xcd).toString('base64');

describe('updater-manifest semver helpers', () => {
  it('parses valid stable semver strings and normalizes leading v', () => {
    expect(parseSemver('1.0.1')).toEqual({
      major: 1,
      minor: 0,
      patch: 1,
      version: '1.0.1'
    });
    expect(parseSemver('v2.0.0')).toEqual({
      major: 2,
      minor: 0,
      patch: 0,
      version: '2.0.0'
    });
    expect(parseSemver('  V1.10.0  ')).toEqual({
      major: 1,
      minor: 10,
      patch: 0,
      version: '1.10.0'
    });
  });

  it('rejects prereleases, build metadata, and malformed versions', () => {
    expect(parseSemver('1.1.0-beta.1')).toBeNull();
    expect(parseSemver('1.0.0-rc.1')).toBeNull();
    expect(parseSemver('1.0.0+build.123')).toBeNull();
    expect(parseSemver('1.0')).toBeNull();
    expect(parseSemver('1.0.0.1')).toBeNull();
    expect(parseSemver('vv2.0.0')).toBeNull();
    expect(parseSemver('01.0.0')).toBeNull();
    expect(parseSemver('')).toBeNull();
  });

  it('compares semver numerically rather than lexicographically', () => {
    expect(compareSemver('1.0.1', '1.0.0')).toBeGreaterThan(0);
    expect(compareSemver('1.10.0', '1.2.0')).toBeGreaterThan(0);
    expect(compareSemver('v2.0.0', '2.0.0')).toBe(0);
    expect(compareSemver('1.0.0', '1.0.1')).toBeLessThan(0);
    expect(() => compareSemver('1.1.0-beta.1', '1.0.0')).toThrow();
  });

  it('checks isNewerVersion safely for upgrades, equals, downgrades, and prereleases', () => {
    expect(isNewerVersion('1.0.1', '1.0.0')).toBe(true);
    expect(isNewerVersion('1.10.0', '1.2.0')).toBe(true);
    expect(isNewerVersion('v2.0.0', '1.9.9')).toBe(true);

    expect(isNewerVersion('1.0.0', '1.0.0')).toBe(false);
    expect(isNewerVersion('v2.0.0', '2.0.0')).toBe(false);
    expect(isNewerVersion('1.0.0', '1.0.1')).toBe(false);
    expect(isNewerVersion('1.1.0-beta.1', '1.0.0')).toBe(false);
    expect(isNewerVersion('1.1.0', '1.0.0-beta.1')).toBe(false);
    expect(isNewerVersion('invalid', '1.0.0')).toBe(false);
  });
});

describe('parseLatestLinuxYml', () => {
  it('parses unquoted electron-builder latest-linux.yml and extracts size from files entry', () => {
    const yaml = [
      'version: 1.0.1',
      'files:',
      '  - url: monitor-de-estudos_1.0.1_amd64.deb',
      `    sha512: ${VALID_SHA512}`,
      '    size: 104857600',
      'path: monitor-de-estudos_1.0.1_amd64.deb',
      `sha512: ${VALID_SHA512}`,
      "releaseDate: '2026-12-17T14:00:00.000Z'"
    ].join('\n');

    expect(parseLatestLinuxYml(yaml)).toEqual({
      version: '1.0.1',
      filename: 'monitor-de-estudos_1.0.1_amd64.deb',
      sha512: VALID_SHA512,
      size: 104857600
    });
  });

  it('parses single-quoted and double-quoted fields and handles missing size', () => {
    const yaml = [
      'version: "1.2.3"',
      "path: 'monitor-de-estudos_1.2.3_amd64.deb'",
      `sha512: "${VALID_SHA512}"`
    ].join('\n');

    expect(parseLatestLinuxYml(yaml)).toEqual({
      version: '1.2.3',
      filename: 'monitor-de-estudos_1.2.3_amd64.deb',
      sha512: VALID_SHA512,
      size: null
    });
  });

  it('falls back to the first .deb entry in files when top-level path is absent', () => {
    const yaml = [
      'version: 1.0.2',
      'files:',
      '  - url: monitor-de-estudos-1.0.2.AppImage',
      `    sha512: ${OTHER_VALID_SHA512}`,
      '    size: 999999',
      '  - url: monitor-de-estudos_1.0.2_amd64.deb',
      `    sha512: ${VALID_SHA512}`,
      '    size: 888888'
    ].join('\n');

    expect(parseLatestLinuxYml(yaml)).toEqual({
      version: '1.0.2',
      filename: 'monitor-de-estudos_1.0.2_amd64.deb',
      sha512: VALID_SHA512,
      size: 888888
    });
  });

  it('rejects path traversal, subdirectories, absolute URLs, and non-.deb extensions', () => {
    const cases = [
      `version: 1.0.1\npath: ../escape.deb\nsha512: ${VALID_SHA512}`,
      `version: 1.0.1\npath: subdir/monitor-de-estudos_1.0.1_amd64.deb\nsha512: ${VALID_SHA512}`,
      `version: 1.0.1\npath: foo..bar.deb\nsha512: ${VALID_SHA512}`,
      `version: 1.0.1\npath: https://evil.test/a.deb\nsha512: ${VALID_SHA512}`,
      `version: 1.0.1\nfiles:\n  - url: https://evil.test/a.deb\n    sha512: ${VALID_SHA512}`,
      `version: 1.0.1\npath: monitor-de-estudos_1.0.1.AppImage\nsha512: ${VALID_SHA512}`,
      `version: 1.0.1\npath: monitor-de-estudos_1.0.1.tar.gz\nsha512: ${VALID_SHA512}`
    ];

    for (const yaml of cases) {
      expect(parseLatestLinuxYml(yaml)).toBeNull();
    }
  });

  it('rejects prerelease versions and invalid or non-64-byte sha512 digests', () => {
    const shortSha = Buffer.alloc(32, 0xab).toString('base64');
    const almostSha = Buffer.alloc(63, 0xab).toString('base64');
    const nonCanonicalSha = `${VALID_SHA512.slice(0, -4)}!@#$`;

    expect(
      parseLatestLinuxYml(
        `version: 1.1.0-beta.1\npath: app_1.1.0_amd64.deb\nsha512: ${VALID_SHA512}`
      )
    ).toBeNull();
    expect(
      parseLatestLinuxYml(`version: 1.0.1\npath: app_1.0.1_amd64.deb\nsha512: ${shortSha}`)
    ).toBeNull();
    expect(
      parseLatestLinuxYml(`version: 1.0.1\npath: app_1.0.1_amd64.deb\nsha512: ${almostSha}`)
    ).toBeNull();
    expect(
      parseLatestLinuxYml(`version: 1.0.1\npath: app_1.0.1_amd64.deb\nsha512: ${nonCanonicalSha}`)
    ).toBeNull();
    expect(parseLatestLinuxYml(`version: 1.0.1\npath: app_1.0.1_amd64.deb`)).toBeNull();
  });

  it('rejects conflicting sha512 between top-level and matching file entry or invalid size', () => {
    const conflictingShaYaml = [
      'version: 1.0.1',
      'files:',
      '  - url: monitor-de-estudos_1.0.1_amd64.deb',
      `    sha512: ${OTHER_VALID_SHA512}`,
      '    size: 1000',
      'path: monitor-de-estudos_1.0.1_amd64.deb',
      `sha512: ${VALID_SHA512}`
    ].join('\n');
    expect(parseLatestLinuxYml(conflictingShaYaml)).toBeNull();

    const invalidSizeYaml = [
      'version: 1.0.1',
      'path: monitor-de-estudos_1.0.1_amd64.deb',
      `sha512: ${VALID_SHA512}`,
      'size: -10'
    ].join('\n');
    expect(parseLatestLinuxYml(invalidSizeYaml)).toBeNull();
  });
});

describe('release URL builders and allowlist', () => {
  it('builds pinned GitHub release URLs from repo ref', () => {
    expect(DEFAULT_UPDATE_REPO).toEqual({ owner: 'VictorFelipeF', repo: 'Editalis' });
    expect(buildManifestUrl(DEFAULT_UPDATE_REPO)).toBe(
      'https://github.com/VictorFelipeF/Editalis/releases/latest/download/latest-linux.yml'
    );
    expect(
      buildReleaseAssetUrl(DEFAULT_UPDATE_REPO, '1.0.1', 'monitor-de-estudos_1.0.1_amd64.deb')
    ).toBe(
      'https://github.com/VictorFelipeF/Editalis/releases/download/v1.0.1/monitor-de-estudos_1.0.1_amd64.deb'
    );
    expect(buildReleasePageUrl(DEFAULT_UPDATE_REPO, '1.0.1')).toBe(
      'https://github.com/VictorFelipeF/Editalis/releases/tag/v1.0.1'
    );
  });

  it('throws when building URLs with unsafe version or filename', () => {
    expect(() =>
      buildReleaseAssetUrl(DEFAULT_UPDATE_REPO, '1.0.1-beta.1', 'app.deb')
    ).toThrow();
    expect(() =>
      buildReleaseAssetUrl(DEFAULT_UPDATE_REPO, '1.0.1', '../escape.deb')
    ).toThrow();
    expect(() =>
      buildReleaseAssetUrl(DEFAULT_UPDATE_REPO, '1.0.1', 'app.AppImage')
    ).toThrow();
    expect(() => buildReleasePageUrl(DEFAULT_UPDATE_REPO, 'bad')).toThrow();
  });

  it('allows only pinned GitHub release URLs and blocks unsafe schemes, hosts, queries, and traversal', () => {
    expect(
      isAllowedReleaseUrl(
        'https://github.com/VictorFelipeF/Editalis/releases/tag/v1.0.1',
        DEFAULT_UPDATE_REPO
      )
    ).toBe(true);
    expect(
      isAllowedReleaseUrl(
        'https://github.com/VictorFelipeF/Editalis/releases/download/v1.0.1/monitor-de-estudos_1.0.1_amd64.deb',
        DEFAULT_UPDATE_REPO
      )
    ).toBe(true);
    expect(
      isAllowedReleaseUrl(
        'https://github.com/VictorFelipeF/Editalis/releases/latest/download/latest-linux.yml',
        DEFAULT_UPDATE_REPO
      )
    ).toBe(true);

    const blocked = [
      'http://github.com/VictorFelipeF/Editalis/releases/tag/v1.0.1',
      'javascript:alert(1)',
      'file:///etc/passwd',
      'https://evil.test/VictorFelipeF/Editalis/releases/tag/v1.0.1',
      'https://github.com.evil.test/VictorFelipeF/Editalis/releases/tag/v1.0.1',
      'https://github.com/OtherOwner/Editalis/releases/tag/v1.0.1',
      'https://github.com/VictorFelipeF/OtherRepo/releases/tag/v1.0.1',
      'https://github.com/VictorFelipeF/Editalis/releases/tag/v1.0.1?next=https://evil.test',
      'https://github.com/VictorFelipeF/Editalis/releases/tag/v1.0.1#hash',
      'https://github.com:8443/VictorFelipeF/Editalis/releases/tag/v1.0.1',
      'https://user@github.com/VictorFelipeF/Editalis/releases/tag/v1.0.1',
      'https://github.com/VictorFelipeF/Editalis/releases/download/v1.0.1/../../other/evil.deb',
      'https://github.com/VictorFelipeF/Editalis/releases/download/v1.0.1/%2e%2e/evil.deb',
      'https://github.com/VictorFelipeF/Editalis/releases/download/v1.0.1\\evil.deb',
      'not-a-url'
    ];

    for (const url of blocked) {
      expect(isAllowedReleaseUrl(url, DEFAULT_UPDATE_REPO)).toBe(false);
    }
  });
});

describe('deb filename extraction and stale artifact cleanup', () => {
  it('extracts stable versions from valid .deb filenames', () => {
    expect(extractVersionFromDebFilename('monitor-de-estudos_1.0.1_amd64.deb')).toBe('1.0.1');
    expect(extractVersionFromDebFilename('monitor-de-estudos_1.10.2_x86_64.deb')).toBe('1.10.2');
    expect(extractVersionFromDebFilename('monitor-de-estudos-1.0.0.deb')).toBe('1.0.0');

    expect(extractVersionFromDebFilename('../monitor-de-estudos_1.0.1_amd64.deb')).toBeNull();
    expect(extractVersionFromDebFilename('monitor-de-estudos_1.0.1-beta.1_amd64.deb')).toBeNull();
    expect(extractVersionFromDebFilename('monitor-de-estudos_1.0.1_amd64.deb.part')).toBeNull();
    expect(extractVersionFromDebFilename('readme.txt')).toBeNull();
  });

  it('marks .part files and <= currentVersion .deb files as stale while preserving newer .deb files', () => {
    expect(isStaleUpdateArtifact('monitor-de-estudos_1.0.1_amd64.deb.part', '1.0.0')).toBe(true);
    expect(isStaleUpdateArtifact('partial.part', '1.0.0')).toBe(true);

    expect(isStaleUpdateArtifact('monitor-de-estudos_1.0.0_amd64.deb', '1.0.0')).toBe(true);
    expect(isStaleUpdateArtifact('monitor-de-estudos_0.9.9_amd64.deb', '1.0.0')).toBe(true);
    expect(isStaleUpdateArtifact('monitor-de-estudos_1.2.0_amd64.deb', '1.10.0')).toBe(true);

    expect(isStaleUpdateArtifact('monitor-de-estudos_1.0.1_amd64.deb', '1.0.0')).toBe(false);
    expect(isStaleUpdateArtifact('monitor-de-estudos_1.10.0_amd64.deb', '1.2.0')).toBe(false);

    expect(isStaleUpdateArtifact('notes.txt', '1.0.0')).toBe(false);
  });
});
