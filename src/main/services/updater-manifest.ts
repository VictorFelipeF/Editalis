import { Buffer } from 'node:buffer';

export interface UpdateRepoRef {
  owner: string;
  repo: string;
}

export const DEFAULT_UPDATE_REPO = {
  owner: 'VictorFelipeF',
  repo: 'Editalis'
} as const satisfies UpdateRepoRef;

export interface ParsedLinuxManifest {
  version: string;
  filename: string;
  sha512: string;
  size: number | null;
}

export interface SemverVersion {
  major: number;
  minor: number;
  patch: number;
  version: string;
}

const STRICT_SEMVER_RE = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/;
const SAFE_DEB_FILENAME_RE = /^[a-zA-Z0-9._-]+\.deb$/;
const SAFE_REPO_SEGMENT_RE = /^[a-zA-Z0-9._-]+$/;
const BASE64_RE = /^[A-Za-z0-9+/]+={0,2}$/;
const DEB_VERSION_RE =
  /^(?:.+?[_-])?((?:0|[1-9]\d*)\.(?:0|[1-9]\d*)\.(?:0|[1-9]\d*))(?:[_-](?:amd64|arm64|x64|x86_64|i386|all))?$/;

function isSafeDebFilename(filename: string): boolean {
  return SAFE_DEB_FILENAME_RE.test(filename) && !filename.includes('..');
}

function isValidSha512Base64(value: string): boolean {
  if (value.length !== 88 || value.length % 4 !== 0 || !BASE64_RE.test(value)) {
    return false;
  }
  const decoded = Buffer.from(value, 'base64');
  return decoded.length === 64 && decoded.toString('base64') === value;
}

function assertValidRepoRef(repo: UpdateRepoRef): void {
  if (
    !SAFE_REPO_SEGMENT_RE.test(repo.owner) ||
    repo.owner.includes('..') ||
    !SAFE_REPO_SEGMENT_RE.test(repo.repo) ||
    repo.repo.includes('..')
  ) {
    throw new Error('Referência de repositório GitHub inválida.');
  }
}

function unquoteYamlScalar(raw: string): string {
  const trimmed = raw.trim();
  if (trimmed.length === 0) {
    return '';
  }

  if (trimmed.startsWith("'")) {
    let result = '';
    for (let i = 1; i < trimmed.length; i += 1) {
      const ch = trimmed[i];
      if (ch === "'") {
        if (trimmed[i + 1] === "'") {
          result += "'";
          i += 1;
          continue;
        }
        const trailing = trimmed.slice(i + 1).trim();
        if (trailing === '' || trailing.startsWith('#')) {
          return result;
        }
        break;
      }
      result += ch;
    }
    return trimmed;
  }

  if (trimmed.startsWith('"')) {
    let result = '';
    for (let i = 1; i < trimmed.length; i += 1) {
      const ch = trimmed[i];
      if (ch === '\\' && i + 1 < trimmed.length) {
        result += trimmed[i + 1];
        i += 1;
        continue;
      }
      if (ch === '"') {
        const trailing = trimmed.slice(i + 1).trim();
        if (trailing === '' || trailing.startsWith('#')) {
          return result;
        }
        break;
      }
      result += ch;
    }
    return trimmed;
  }

  return trimmed.replace(/\s+#.*$/, '').trim();
}

function parsePositiveIntScalar(raw: string | undefined): number | null | 'invalid' {
  if (raw === undefined || raw === '') {
    return null;
  }
  if (!/^\d+$/.test(raw)) {
    return 'invalid';
  }
  const parsed = Number(raw);
  if (!Number.isSafeInteger(parsed) || parsed <= 0) {
    return 'invalid';
  }
  return parsed;
}

/**
 * Parses a strict `X.Y.Z` semantic version string (allowing an optional leading `v`/`V`).
 * Rejects prereleases, build metadata, leading zeros, and malformed strings.
 */
export function parseSemver(raw: string): SemverVersion | null {
  if (typeof raw !== 'string') {
    return null;
  }
  const normalized = raw.trim().replace(/^[vV]/, '');
  const match = STRICT_SEMVER_RE.exec(normalized);
  if (!match) {
    return null;
  }

  const major = Number(match[1]);
  const minor = Number(match[2]);
  const patch = Number(match[3]);
  if (
    !Number.isSafeInteger(major) ||
    !Number.isSafeInteger(minor) ||
    !Number.isSafeInteger(patch)
  ) {
    return null;
  }

  return {
    major,
    minor,
    patch,
    version: normalized
  };
}

/**
 * Compares two stable semver versions numerically.
 * Throws when either input cannot be parsed as a valid stable semver.
 */
export function compareSemver(a: string | SemverVersion, b: string | SemverVersion): -1 | 0 | 1 {
  const left = typeof a === 'string' ? parseSemver(a) : a;
  const right = typeof b === 'string' ? parseSemver(b) : b;

  if (!left || !right) {
    throw new Error('Versão semver inválida para comparação.');
  }

  if (left.major !== right.major) {
    return left.major > right.major ? 1 : -1;
  }
  if (left.minor !== right.minor) {
    return left.minor > right.minor ? 1 : -1;
  }
  if (left.patch !== right.patch) {
    return left.patch > right.patch ? 1 : -1;
  }
  return 0;
}

/**
 * Returns true strictly when `candidate` and `current` are valid stable semvers
 * and `candidate` is greater than `current`.
 */
export function isNewerVersion(candidate: string, current: string): boolean {
  const parsedCandidate = parseSemver(candidate);
  const parsedCurrent = parseSemver(current);
  if (!parsedCandidate || !parsedCurrent) {
    return false;
  }
  return compareSemver(parsedCandidate, parsedCurrent) > 0;
}

interface RawFileEntry {
  url?: string;
  sha512?: string;
  size?: string;
}

/**
 * Parses and strictly validates an electron-builder `latest-linux.yml` manifest.
 * Returns null if required fields are missing, unsafe, or fail validation.
 */
export function parseLatestLinuxYml(yamlText: string): ParsedLinuxManifest | null {
  if (typeof yamlText !== 'string' || yamlText.trim().length === 0) {
    return null;
  }

  const topLevel: Record<string, string> = {};
  const files: RawFileEntry[] = [];
  let inFilesList = false;
  let currentFile: RawFileEntry | null = null;

  for (const line of yamlText.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (trimmed === '' || trimmed.startsWith('#')) {
      continue;
    }

    const topMatch = /^([a-zA-Z0-9_-]+):(?:\s*(.*))?$/.exec(line);
    if (topMatch) {
      const key = topMatch[1];
      const rawVal = topMatch[2] ?? '';
      currentFile = null;
      if (key === 'files' && unquoteYamlScalar(rawVal) === '') {
        inFilesList = true;
      } else {
        inFilesList = false;
        topLevel[key] = unquoteYamlScalar(rawVal);
      }
      continue;
    }

    if (!inFilesList) {
      continue;
    }

    const itemStartMatch = /^\s+-\s*(.*)$/.exec(line);
    if (itemStartMatch) {
      currentFile = {};
      files.push(currentFile);
      const rest = itemStartMatch[1].trim();
      if (rest !== '') {
        const inlineProp = /^([a-zA-Z0-9_-]+):(?:\s*(.*))?$/.exec(rest);
        if (inlineProp) {
          const propKey = inlineProp[1] as keyof RawFileEntry;
          currentFile[propKey] = unquoteYamlScalar(inlineProp[2] ?? '');
        }
      }
      continue;
    }

    if (currentFile) {
      const nestedMatch = /^\s+([a-zA-Z0-9_-]+):(?:\s*(.*))?$/.exec(line);
      if (nestedMatch) {
        const propKey = nestedMatch[1] as keyof RawFileEntry;
        currentFile[propKey] = unquoteYamlScalar(nestedMatch[2] ?? '');
      }
    }
  }

  const version = topLevel.version;
  if (!version || !STRICT_SEMVER_RE.test(version)) {
    return null;
  }

  let filename: string | undefined;
  let matchedEntry: RawFileEntry | undefined;

  if (topLevel.path !== undefined) {
    if (!isSafeDebFilename(topLevel.path)) {
      return null;
    }
    filename = topLevel.path;
    matchedEntry = files.find((entry) => entry.url === filename);
  } else {
    matchedEntry = files.find((entry) => typeof entry.url === 'string' && isSafeDebFilename(entry.url));
    filename = matchedEntry?.url;
  }

  if (!filename || !isSafeDebFilename(filename)) {
    return null;
  }

  const topSha = topLevel.sha512;
  const entrySha = matchedEntry?.sha512;
  if (topSha !== undefined && entrySha !== undefined && topSha !== entrySha) {
    return null;
  }

  const sha512 = topSha ?? entrySha;
  if (!sha512 || !isValidSha512Base64(sha512)) {
    return null;
  }

  const parsedSize = parsePositiveIntScalar(topLevel.size ?? matchedEntry?.size);
  if (parsedSize === 'invalid') {
    return null;
  }

  return {
    version,
    filename,
    sha512,
    size: parsedSize
  };
}

export function buildManifestUrl(repo: UpdateRepoRef = DEFAULT_UPDATE_REPO): string {
  assertValidRepoRef(repo);
  return `https://github.com/${repo.owner}/${repo.repo}/releases/latest/download/latest-linux.yml`;
}

export function buildReleaseAssetUrl(
  repo: UpdateRepoRef,
  version: string,
  filename: string
): string {
  assertValidRepoRef(repo);
  const parsed = parseSemver(version);
  if (!parsed) {
    throw new Error('Versão inválida para URL de asset de release.');
  }
  if (!isSafeDebFilename(filename)) {
    throw new Error('Nome de arquivo .deb inválido para URL de release.');
  }
  return `https://github.com/${repo.owner}/${repo.repo}/releases/download/v${parsed.version}/${filename}`;
}

export function buildReleasePageUrl(repo: UpdateRepoRef, version: string): string {
  assertValidRepoRef(repo);
  const parsed = parseSemver(version);
  if (!parsed) {
    throw new Error('Versão inválida para URL da página de release.');
  }
  return `https://github.com/${repo.owner}/${repo.repo}/releases/tag/v${parsed.version}`;
}

/**
 * Verifies that a URL points strictly to `https://github.com/<owner>/<repo>/releases/...`
 * without credentials, custom ports, queries, hashes, or path traversal sequences.
 */
export function isAllowedReleaseUrl(
  rawUrl: string,
  repo: UpdateRepoRef = DEFAULT_UPDATE_REPO
): boolean {
  if (typeof rawUrl !== 'string' || rawUrl.trim() === '') {
    return false;
  }

  try {
    assertValidRepoRef(repo);
  } catch {
    return false;
  }

  if (
    rawUrl.includes('\\') ||
    rawUrl.includes('..') ||
    /%2e|%2f|%5c/i.test(rawUrl)
  ) {
    return false;
  }

  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    return false;
  }

  if (
    parsed.protocol !== 'https:' ||
    parsed.hostname !== 'github.com' ||
    parsed.port !== '' ||
    parsed.username !== '' ||
    parsed.password !== '' ||
    parsed.search !== '' ||
    parsed.hash !== ''
  ) {
    return false;
  }

  const requiredPrefix = `/${repo.owner}/${repo.repo}/releases/`;
  if (!parsed.pathname.startsWith(requiredPrefix)) {
    return false;
  }

  const suffix = parsed.pathname.slice(requiredPrefix.length);
  if (suffix.length === 0 || suffix.includes('//') || suffix.startsWith('/')) {
    return false;
  }

  const segments = suffix.split('/');
  if (segments.some((segment) => segment === '' || segment === '.' || segment === '..')) {
    return false;
  }

  return true;
}

/**
 * Extracts a strict `X.Y.Z` version from a safe `.deb` filename.
 */
export function extractVersionFromDebFilename(filename: string): string | null {
  if (typeof filename !== 'string' || !isSafeDebFilename(filename)) {
    return null;
  }
  const stem = filename.slice(0, -4);
  const match = DEB_VERSION_RE.exec(stem);
  if (!match) {
    return null;
  }
  const parsed = parseSemver(match[1]);
  return parsed ? parsed.version : null;
}

/**
 * Determines whether a file in the updates cache directory should be removed on startup:
 * - Any `.part` incomplete download file is stale.
 * - Any `.deb` file whose version is `<= currentVersion` is stale.
 * - `.deb` files strictly newer than `currentVersion` are preserved.
 */
export function isStaleUpdateArtifact(filename: string, currentVersion: string): boolean {
  if (typeof filename !== 'string' || filename.length === 0) {
    return false;
  }

  if (filename.endsWith('.part')) {
    return !filename.includes('/') && !filename.includes('\\') && !filename.includes('..');
  }

  const debVersion = extractVersionFromDebFilename(filename);
  if (!debVersion) {
    return false;
  }

  if (!parseSemver(currentVersion)) {
    return false;
  }

  return !isNewerVersion(debVersion, currentVersion);
}
