import { createHash } from 'node:crypto';
import { EventEmitter } from 'node:events';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';

const fsSpyState = vi.hoisted(() => ({
  createReadStreamSpy: null as ReturnType<typeof vi.fn> | null
}));

vi.mock('node:fs', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:fs')>();
  const spy = vi.fn(actual.createReadStream);
  fsSpyState.createReadStreamSpy = spy;
  return {
    ...actual,
    default: {
      ...actual,
      createReadStream: spy
    },
    createReadStream: spy
  };
});
import type { UpdateState } from '../../src/shared/types';
import {
  createUnsupportedUpdaterController,
  createUpdaterService,
  type UpdaterChildProcess,
  type UpdaterController,
  type UpdaterDependencies,
  type UpdaterSpawnFn
} from '../../src/main/services/updater.service';

interface FakeDebArtifact {
  buffer: Buffer;
  sha512: string;
  size: number;
}

class FakeChildProcess extends EventEmitter implements UpdaterChildProcess {
  stderr = new EventEmitter() as unknown as NodeJS.ReadableStream;
  stdout = new EventEmitter() as unknown as NodeJS.ReadableStream;
  unref = vi.fn();
}

function createFakeDeb(payload: string | Buffer): FakeDebArtifact {
  const buffer = typeof payload === 'string' ? Buffer.from(payload, 'utf8') : payload;
  return {
    buffer,
    sha512: createHash('sha512').update(buffer).digest('base64'),
    size: buffer.byteLength
  };
}

function buildManifestYaml(
  version: string,
  filename: string,
  sha512: string,
  size?: number
): string {
  const lines = [
    `version: ${version}`,
    'files:',
    `  - url: ${filename}`,
    `    sha512: ${sha512}`
  ];
  if (size !== undefined) {
    lines.push(`    size: ${size}`);
  }
  lines.push(`path: ${filename}`, `sha512: ${sha512}`, "releaseDate: '2026-12-17T15:00:00.000Z'");
  return lines.join('\n');
}

function createChunkedResponse(
  chunks: Uint8Array[],
  options: { status?: number; contentLength?: number | null } = {}
): Response {
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      for (const chunk of chunks) {
        controller.enqueue(chunk);
      }
      controller.close();
    }
  });

  const headers = new Headers();
  if (options.contentLength !== undefined && options.contentLength !== null) {
    headers.set('content-length', String(options.contentLength));
  }

  return new Response(stream, {
    status: options.status ?? 200,
    headers
  });
}

describe('updater.service', () => {
  const tempDirs: string[] = [];
  const controllers: UpdaterController[] = [];

  function createTempUserData(): string {
    const dir = mkdtempSync(join(tmpdir(), 'editalis-updater-test-'));
    tempDirs.push(dir);
    return dir;
  }

  function createService(
    overrides: Partial<UpdaterDependencies> = {}
  ): {
    controller: UpdaterController;
    userDataDir: string;
    openExternal: ReturnType<typeof vi.fn>;
    showItemInFolder: ReturnType<typeof vi.fn>;
    onBeforeRelaunch: ReturnType<typeof vi.fn>;
    quitApp: ReturnType<typeof vi.fn>;
  } {
    const userDataDir = overrides.userDataDir ?? createTempUserData();
    const openExternal = vi.fn();
    const showItemInFolder = vi.fn();
    const onBeforeRelaunch = vi.fn();
    const quitApp = vi.fn();

    const controller = createUpdaterService({
      currentVersion: '1.0.0',
      isPackaged: true,
      platform: 'linux',
      arch: 'x64',
      userDataDir,
      execPath: '/opt/monitor-de-estudos/monitor-de-estudos',
      openExternal,
      showItemInFolder,
      onBeforeRelaunch,
      quitApp,
      ...overrides
    });
    controllers.push(controller);

    return {
      controller,
      userDataDir,
      openExternal,
      showItemInFolder,
      onBeforeRelaunch,
      quitApp
    };
  }

  afterEach(() => {
    while (controllers.length > 0) {
      controllers.pop()?.dispose();
    }
    while (tempDirs.length > 0) {
      const dir = tempDirs.pop();
      if (dir) {
        rmSync(dir, { recursive: true, force: true });
      }
    }
  });

  it('returns unsupported status and skips fetch when unpackaged or outside linux x64', async () => {
    const direct = createUnsupportedUpdaterController('1.0.0');
    expect(direct.getState().status).toBe('unsupported');
    expect((await direct.checkForUpdates('manual')).status).toBe('unsupported');
    expect((await direct.installAndRestart()).status).toBe('unsupported');
    await expect(direct.cleanupStaleUpdates()).resolves.toBeUndefined();
    await expect(direct.openReleasePage()).resolves.toBeUndefined();
    await expect(direct.showDownloadedFile()).resolves.toBeUndefined();
    const unsub = direct.subscribe(() => {});
    unsub();
    direct.dispose();

    const configs: Array<Partial<UpdaterDependencies>> = [
      { isPackaged: false, platform: 'linux', arch: 'x64' },
      { isPackaged: true, platform: 'win32', arch: 'x64' },
      { isPackaged: true, platform: 'darwin', arch: 'x64' },
      { isPackaged: true, platform: 'linux', arch: 'arm64' }
    ];

    for (const cfg of configs) {
      const fetchImpl = vi.fn();
      const { controller } = createService({ ...cfg, fetchImpl: fetchImpl as unknown as typeof fetch });
      expect(controller.getState().status).toBe('unsupported');
      const checked = await controller.checkForUpdates('auto');
      expect(checked.status).toBe('unsupported');
      const installed = await controller.installAndRestart();
      expect(installed.status).toBe('unsupported');
      expect(fetchImpl).not.toHaveBeenCalled();
    }
  });

  it('cleanupStaleUpdates removes <= currentVersion .deb and .part files while preserving newer .deb', async () => {
    const { controller, userDataDir } = createService({ currentVersion: '1.0.0' });

    // Calling before updates directory exists should be safe
    await expect(controller.cleanupStaleUpdates()).resolves.toBeUndefined();

    const updatesDir = join(userDataDir, 'updates');
    mkdirSync(updatesDir, { recursive: true, mode: 0o700 });

    const olderDeb = join(updatesDir, 'monitor-de-estudos_0.9.5_amd64.deb');
    const equalDeb = join(updatesDir, 'monitor-de-estudos_1.0.0_amd64.deb');
    const partFile = join(updatesDir, 'monitor-de-estudos_1.0.1_amd64.deb.part');
    const newerDeb = join(updatesDir, 'monitor-de-estudos_1.0.1_amd64.deb');
    const unrelatedFile = join(updatesDir, 'notes.txt');

    writeFileSync(olderDeb, 'old');
    writeFileSync(equalDeb, 'same');
    writeFileSync(partFile, 'partial');
    writeFileSync(newerDeb, 'new');
    writeFileSync(unrelatedFile, 'keep');

    await controller.cleanupStaleUpdates();

    expect(existsSync(olderDeb)).toBe(false);
    expect(existsSync(equalDeb)).toBe(false);
    expect(existsSync(partFile)).toBe(false);
    expect(existsSync(newerDeb)).toBe(true);
    expect(existsSync(unrelatedFile)).toBe(true);
  });

  it('transitions to up_to_date without error when remote <= current or HTTP 404', async () => {
    const artifact = createFakeDeb('deb-1.0.0');
    const equalYaml = buildManifestYaml(
      '1.0.0',
      'monitor-de-estudos_1.0.0_amd64.deb',
      artifact.sha512,
      artifact.size
    );
    const olderYaml = buildManifestYaml(
      '0.9.9',
      'monitor-de-estudos_0.9.9_amd64.deb',
      artifact.sha512,
      artifact.size
    );

    const fetchEqual = vi.fn(async () => new Response(equalYaml, { status: 200 }));
    const { controller: cEqual } = createService({
      currentVersion: '1.0.0',
      fetchImpl: fetchEqual as unknown as typeof fetch,
      now: () => new Date('2026-12-17T12:00:00.000Z')
    });
    const equalState = await cEqual.checkForUpdates('auto');
    expect(equalState.status).toBe('up_to_date');
    expect(equalState.errorMessage).toBeNull();
    expect(equalState.errorStage).toBeNull();
    expect(equalState.lastCheckedAt).toBe('2026-12-17T12:00:00.000Z');

    const fetchOlder = vi.fn(async () => new Response(olderYaml, { status: 200 }));
    const { controller: cOlder } = createService({
      currentVersion: '1.0.0',
      fetchImpl: fetchOlder as unknown as typeof fetch
    });
    expect((await cOlder.checkForUpdates('auto')).status).toBe('up_to_date');

    const fetch404 = vi.fn(async () => new Response('Not Found', { status: 404 }));
    const { controller: c404 } = createService({
      currentVersion: '1.0.0',
      fetchImpl: fetch404 as unknown as typeof fetch
    });
    const auto404 = await c404.checkForUpdates('auto');
    expect(auto404.status).toBe('up_to_date');
    expect(auto404.errorMessage).toBeNull();

    const manual404 = await c404.checkForUpdates('manual');
    expect(manual404.status).toBe('up_to_date');
    expect(manual404.errorMessage).toBeNull();
  });

  it('handles offline failures silently on auto check and surfaces check error on manual check', async () => {
    const fetchReject = vi.fn(async () => {
      throw new Error('ENOTFOUND github.com');
    });
    const { controller } = createService({
      fetchImpl: fetchReject as unknown as typeof fetch
    });

    const autoState = await controller.checkForUpdates('auto');
    expect(autoState.status).toBe('idle');
    expect(autoState.errorMessage).toBeNull();
    expect(autoState.errorStage).toBeNull();
    expect(autoState.checkOrigin).toBe('auto');

    const manualState = await controller.checkForUpdates('manual');
    expect(manualState.status).toBe('error');
    expect(manualState.errorStage).toBe('check');
    expect(manualState.errorMessage).toBeTruthy();
    expect(manualState.checkOrigin).toBe('manual');
  });

  it('transitions to available on newer version without downloading .deb automatically', async () => {
    const artifact = createFakeDeb('new-version-deb-bytes');
    const yaml = buildManifestYaml(
      '1.0.1',
      'monitor-de-estudos_1.0.1_amd64.deb',
      artifact.sha512,
      artifact.size
    );
    const fetchImpl = vi.fn(async () => new Response(yaml, { status: 200 }));

    const { controller, userDataDir } = createService({
      currentVersion: '1.0.0',
      fetchImpl: fetchImpl as unknown as typeof fetch
    });

    const state = await controller.checkForUpdates('auto');

    expect(fetchImpl).toHaveBeenCalledTimes(1);
    expect(fetchImpl).toHaveBeenCalledWith(
      'https://github.com/VictorFelipeF/Editalis/releases/latest/download/latest-linux.yml',
      expect.objectContaining({ signal: expect.any(AbortSignal) })
    );
    expect(state.status).toBe('available');
    expect(state.availableVersion).toBe('1.0.1');
    expect(state.releaseUrl).toBe(
      'https://github.com/VictorFelipeF/Editalis/releases/tag/v1.0.1'
    );
    expect(state.downloadedFilePath).toBeNull();
    expect(existsSync(join(userDataDir, 'updates', 'monitor-de-estudos_1.0.1_amd64.deb'))).toBe(
      false
    );
  });

  it('installAndRestart downloads on demand, verifies SHA-512, runs pkexec, closes db, relaunches via systemd-run or detached fallback, and quits', async () => {
    const chunkA = Buffer.from('AAAA-part-1-');
    const chunkB = Buffer.from('BBBB-part-2-');
    const chunkC = Buffer.from('CCCC-part-3-');
    const chunkD = Buffer.from('DDDD-part-4');
    const fullBuffer = Buffer.concat([chunkA, chunkB, chunkC, chunkD]);
    const artifact = createFakeDeb(fullBuffer);
    const filename = 'monitor-de-estudos_1.0.1_amd64.deb';
    const yaml = buildManifestYaml('1.0.1', filename, artifact.sha512, artifact.size);

    let observedPartFileDuringDownload = false;
    let observedPartMode: number | null = null;
    let observedDirMode: number | null = null;

    const runHappyPath = async (systemdMode: 'ok' | 'enoent') => {
      const fetchImpl = vi.fn(async (url: string | URL | Request) => {
        const href = String(url);
        if (href.endsWith('latest-linux.yml')) {
          return new Response(yaml, { status: 200 });
        }
        return new Response(
          new ReadableStream<Uint8Array>({
            async start(streamCtrl) {
              streamCtrl.enqueue(chunkA);
              await Promise.resolve();
              streamCtrl.enqueue(chunkB);
              await Promise.resolve();
              streamCtrl.enqueue(chunkC);
              await Promise.resolve();
              streamCtrl.enqueue(chunkD);
              streamCtrl.close();
            }
          }),
          { status: 200 }
        );
      });

      const callOrder: string[] = [];
      const spawnCalls: Array<{ command: string; args: readonly string[]; options: unknown }> = [];

      const spawnImpl: UpdaterSpawnFn = vi.fn((command, args, options) => {
        spawnCalls.push({ command, args, options });
        const child = new FakeChildProcess();

        if (command === 'pkexec') {
          callOrder.push('pkexec');
          queueMicrotask(() => {
            child.emit('close', 0, null);
          });
        } else if (command === 'systemd-run') {
          callOrder.push('systemd-run');
          queueMicrotask(() => {
            if (systemdMode === 'enoent') {
              const err = Object.assign(new Error('spawn systemd-run ENOENT'), { code: 'ENOENT' });
              child.emit('error', err);
            } else {
              child.emit('close', 0, null);
            }
          });
        } else {
          callOrder.push('detached-fallback');
        }

        return child;
      });

      const onBeforeRelaunch = vi.fn(() => {
        callOrder.push('onBeforeRelaunch');
      });
      const quitApp = vi.fn(() => {
        callOrder.push('quitApp');
      });

      const { controller, userDataDir } = createService({
        currentVersion: '1.0.0',
        fetchImpl: fetchImpl as unknown as typeof fetch,
        spawnImpl,
        onBeforeRelaunch,
        quitApp,
        progressThrottleMs: 1000
      });

      const emitted: UpdateState[] = [];
      const partPath = join(userDataDir, 'updates', `${filename}.part`);
      const debPath = join(userDataDir, 'updates', filename);

      controller.subscribe((next) => {
        emitted.push(next);
        if (next.status === 'downloading' && (next.downloadedBytes ?? 0) > 0 && existsSync(partPath)) {
          observedPartFileDuringDownload = true;
          observedPartMode = statSync(partPath).mode & 0o777;
          observedDirMode = statSync(join(userDataDir, 'updates')).mode & 0o777;
        }
      });

      await controller.checkForUpdates('auto');
      await controller.installAndRestart();

      return {
        emitted,
        debPath,
        partPath,
        fullBuffer,
        fetchImpl,
        spawnCalls,
        callOrder,
        onBeforeRelaunch,
        quitApp
      };
    };

    const okResult = await runHappyPath('ok');
    expect(okResult.fetchImpl).toHaveBeenCalledTimes(2);
    expect(okResult.fetchImpl).toHaveBeenNthCalledWith(
      2,
      'https://github.com/VictorFelipeF/Editalis/releases/download/v1.0.1/monitor-de-estudos_1.0.1_amd64.deb',
      expect.objectContaining({ signal: expect.any(AbortSignal) })
    );
    expect(observedPartFileDuringDownload).toBe(true);
    expect(observedDirMode).toBe(0o700);
    expect(observedPartMode).toBe(0o600);
    expect(existsSync(okResult.partPath)).toBe(false);
    expect(existsSync(okResult.debPath)).toBe(true);
    expect(readFileSync(okResult.debPath)).toEqual(okResult.fullBuffer);

    const downloadProgresses = okResult.emitted
      .filter((s) => s.status === 'downloading')
      .map((s) => s.progressPercent);
    expect(downloadProgresses[0]).toBe(0);
    expect(downloadProgresses[downloadProgresses.length - 1]).toBe(100);
    expect(downloadProgresses.some((p) => p !== null && p > 0 && p < 100)).toBe(true);
    expect(okResult.emitted.some((s) => s.status === 'installing')).toBe(true);

    expect(okResult.spawnCalls[0]).toEqual({
      command: 'pkexec',
      args: ['apt-get', '-o', 'APT::Sandbox::User=root', 'install', '-y', '--', okResult.debPath],
      options: { shell: false }
    });
    expect(okResult.spawnCalls[1]).toEqual({
      command: 'systemd-run',
      args: ['--user', '--collect', '--quiet', '--', '/opt/monitor-de-estudos/monitor-de-estudos'],
      options: { shell: false, stdio: 'ignore' }
    });
    expect(okResult.callOrder).toEqual(['pkexec', 'onBeforeRelaunch', 'systemd-run', 'quitApp']);
    expect(okResult.onBeforeRelaunch).toHaveBeenCalledTimes(1);
    expect(okResult.quitApp).toHaveBeenCalledTimes(1);

    // Fallback test when systemd-run returns ENOENT
    const fallbackResult = await runHappyPath('enoent');
    expect(fallbackResult.spawnCalls[2]).toEqual({
      command: '/opt/monitor-de-estudos/monitor-de-estudos',
      args: [],
      options: { detached: true, stdio: 'ignore', shell: false }
    });
    expect(fallbackResult.callOrder).toEqual([
      'pkexec',
      'onBeforeRelaunch',
      'systemd-run',
      'detached-fallback',
      'quitApp'
    ]);
    expect(fallbackResult.quitApp).toHaveBeenCalledTimes(1);
  });

  it('reuses valid cached .deb on installAndRestart without re-downloading', async () => {
    const artifact = createFakeDeb('cached-valid-deb');
    const filename = 'monitor-de-estudos_1.0.1_amd64.deb';
    const yaml = buildManifestYaml('1.0.1', filename, artifact.sha512, artifact.size);

    const userDataDir = createTempUserData();
    const updatesDir = join(userDataDir, 'updates');
    mkdirSync(updatesDir, { recursive: true, mode: 0o700 });
    const cachedDebPath = join(updatesDir, filename);
    writeFileSync(cachedDebPath, artifact.buffer);

    const fetchImpl = vi.fn(async () => new Response(yaml, { status: 200 }));
    let hashesBeforePkexec = -1;
    const spawnImpl: UpdaterSpawnFn = vi.fn((command) => {
      if (command === 'pkexec') {
        hashesBeforePkexec =
          fsSpyState.createReadStreamSpy?.mock.calls.filter(([filePath]) => filePath === cachedDebPath)
            .length ?? -1;
      }
      const child = new FakeChildProcess();
      queueMicrotask(() => {
        if (command === 'pkexec' || command === 'systemd-run') {
          child.emit('close', 0, null);
        }
      });
      return child;
    });

    const { controller, quitApp, onBeforeRelaunch } = createService({
      userDataDir,
      fetchImpl: fetchImpl as unknown as typeof fetch,
      spawnImpl
    });

    const statuses: string[] = [];
    controller.subscribe((s) => statuses.push(s.status));

    const checked = await controller.checkForUpdates('auto');
    expect(checked.status).toBe('available');
    expect(checked.downloadedFilePath).toBe(cachedDebPath);

    fsSpyState.createReadStreamSpy?.mockClear();
    await controller.installAndRestart();

    expect(fetchImpl).toHaveBeenCalledTimes(1); // manifest only, 0 download fetches
    expect(hashesBeforePkexec).toBe(1);
    expect(
      fsSpyState.createReadStreamSpy?.mock.calls.filter(([filePath]) => filePath === cachedDebPath)
    ).toHaveLength(1);
    expect(statuses).not.toContain('downloading');
    expect(statuses).toContain('installing');
    expect(onBeforeRelaunch).toHaveBeenCalledTimes(1);
    expect(quitApp).toHaveBeenCalledTimes(1);
  });

  it('rejects same-size tampered cached .deb before pkexec when re-download fails', async () => {
    const artifact = createFakeDeb('valid-cached-deb-bytes');
    const filename = 'monitor-de-estudos_1.0.1_amd64.deb';
    const yaml = buildManifestYaml('1.0.1', filename, artifact.sha512, artifact.size);

    const userDataDir = createTempUserData();
    const updatesDir = join(userDataDir, 'updates');
    mkdirSync(updatesDir, { recursive: true, mode: 0o700 });
    const cachedDebPath = join(updatesDir, filename);
    writeFileSync(cachedDebPath, artifact.buffer);

    let fetchCount = 0;
    const fetchImpl = vi.fn(async () => {
      fetchCount += 1;
      if (fetchCount === 1) {
        return new Response(yaml, { status: 200 });
      }
      return new Response('Server Error', { status: 500 });
    });
    const spawnImpl = vi.fn();

    const { controller } = createService({
      userDataDir,
      fetchImpl: fetchImpl as unknown as typeof fetch,
      spawnImpl: spawnImpl as unknown as UpdaterSpawnFn
    });

    const checked = await controller.checkForUpdates('auto');
    expect(checked.downloadedFilePath).toBe(cachedDebPath);

    // Tamper cached .deb with identical byte length so only SHA-512 detects corruption
    writeFileSync(cachedDebPath, Buffer.from('Z'.repeat(artifact.size)));

    const errState = await controller.installAndRestart();

    expect(spawnImpl).not.toHaveBeenCalled();
    expect(existsSync(cachedDebPath)).toBe(false);
    expect(errState.status).toBe('error');
    expect(errState.errorStage).toBe('download');
    expect(errState.downloadedFilePath).toBeNull();
  });

  it('cleans up .part and preserves availableVersion/releaseUrl on stream error or SHA-512 mismatch', async () => {
    const validArtifact = createFakeDeb('valid-deb-bytes');
    const filename = 'monitor-de-estudos_1.0.1_amd64.deb';
    const yaml = buildManifestYaml(
      '1.0.1',
      filename,
      validArtifact.sha512,
      validArtifact.size
    );

    // Case A: Mid-stream network failure
    const failingStream = new ReadableStream<Uint8Array>({
      start(streamCtrl) {
        streamCtrl.enqueue(Buffer.from('partial-'));
      },
      pull(streamCtrl) {
        streamCtrl.error(new Error('ECONNRESET'));
      }
    });

    let callCountA = 0;
    const fetchStreamError = vi.fn(async () => {
      callCountA += 1;
      if (callCountA === 1) {
        return new Response(yaml, { status: 200 });
      }
      return new Response(failingStream, { status: 200 });
    });
    const spawnA = vi.fn();

    const { controller: ctrlA, userDataDir: dirA } = createService({
      fetchImpl: fetchStreamError as unknown as typeof fetch,
      spawnImpl: spawnA as unknown as UpdaterSpawnFn
    });

    await ctrlA.checkForUpdates('auto');
    const errStateA = await ctrlA.installAndRestart();

    expect(errStateA.status).toBe('error');
    expect(errStateA.errorStage).toBe('download');
    expect(errStateA.availableVersion).toBe('1.0.1');
    expect(errStateA.releaseUrl).toBe(
      'https://github.com/VictorFelipeF/Editalis/releases/tag/v1.0.1'
    );
    expect(errStateA.downloadedFilePath).toBeNull();
    expect(existsSync(join(dirA, 'updates', `${filename}.part`))).toBe(false);
    expect(existsSync(join(dirA, 'updates', filename))).toBe(false);
    expect(spawnA).not.toHaveBeenCalled();

    // Case B: SHA-512 mismatch (same size, tampered bytes), followed by retry success
    const tamperedSameSize = Buffer.from('X'.repeat(validArtifact.size));
    let callCountB = 0;
    const fetchHashMismatch = vi.fn(async () => {
      callCountB += 1;
      if (callCountB === 1) {
        return new Response(yaml, { status: 200 });
      }
      if (callCountB === 2) {
        return createChunkedResponse([tamperedSameSize]);
      }
      return createChunkedResponse([validArtifact.buffer]);
    });
    const spawnB: UpdaterSpawnFn = vi.fn(() => {
      const child = new FakeChildProcess();
      queueMicrotask(() => child.emit('close', 0, null));
      return child;
    });

    const { controller: ctrlB, userDataDir: dirB, quitApp: quitB } = createService({
      fetchImpl: fetchHashMismatch as unknown as typeof fetch,
      spawnImpl: spawnB
    });

    await ctrlB.checkForUpdates('auto');
    const errStateB = await ctrlB.installAndRestart();

    expect(errStateB.status).toBe('error');
    expect(errStateB.errorStage).toBe('download');
    expect(errStateB.availableVersion).toBe('1.0.1');
    expect(errStateB.releaseUrl).toBe(
      'https://github.com/VictorFelipeF/Editalis/releases/tag/v1.0.1'
    );
    expect(existsSync(join(dirB, 'updates', `${filename}.part`))).toBe(false);
    expect(existsSync(join(dirB, 'updates', filename))).toBe(false);
    expect(spawnB).not.toHaveBeenCalled();

    // Retrying installAndRestart after download error succeeds
    await ctrlB.installAndRestart();
    expect(spawnB).toHaveBeenCalledTimes(2); // pkexec + systemd-run
    expect(quitB).toHaveBeenCalledTimes(1);
  });

  it('enforces single-flight lock during checking, downloading, and installing', async () => {
    const artifact = createFakeDeb('single-flight-deb');
    const filename = 'monitor-de-estudos_1.0.1_amd64.deb';
    const yaml = buildManifestYaml('1.0.1', filename, artifact.sha512, artifact.size);

    let resolveManifest!: (value: Response) => void;
    let resolveDownload!: (value: Response) => void;
    let fetchCount = 0;

    const fetchImpl = vi.fn((url: string | URL | Request) => {
      fetchCount += 1;
      const href = String(url);
      if (href.endsWith('latest-linux.yml')) {
        return new Promise<Response>((resolve) => {
          resolveManifest = resolve;
        });
      }
      return new Promise<Response>((resolve) => {
        resolveDownload = resolve;
      });
    });

    let pkexecChild: FakeChildProcess | null = null;
    const spawnImpl: UpdaterSpawnFn = vi.fn((command) => {
      const child = new FakeChildProcess();
      if (command === 'pkexec') {
        pkexecChild = child;
      } else {
        queueMicrotask(() => child.emit('close', 0, null));
      }
      return child;
    });

    const { controller } = createService({
      fetchImpl: fetchImpl as unknown as typeof fetch,
      spawnImpl
    });

    // 1) During checking
    const checkPromise1 = controller.checkForUpdates('manual');
    expect(controller.getState().status).toBe('checking');
    const checkConcurrent = await controller.checkForUpdates('manual');
    const installDuringCheck = await controller.installAndRestart();
    expect(checkConcurrent.status).toBe('checking');
    expect(installDuringCheck.status).toBe('checking');
    expect(fetchCount).toBe(1);

    resolveManifest(new Response(yaml, { status: 200 }));
    const checked = await checkPromise1;
    expect(checked.status).toBe('available');

    // 2) During downloading
    const installPromise1 = controller.installAndRestart();
    await vi.waitFor(() => {
      expect(controller.getState().status).toBe('downloading');
    });
    const installConcurrent = await controller.installAndRestart();
    const checkDuringDownload = await controller.checkForUpdates('manual');
    expect(installConcurrent.status).toBe('downloading');
    expect(checkDuringDownload.status).toBe('downloading');
    expect(fetchCount).toBe(2);

    resolveDownload(createChunkedResponse([artifact.buffer]));

    // Wait until pkexec is spawned (status === 'installing')
    await vi.waitFor(() => {
      expect(controller.getState().status).toBe('installing');
    });

    // 3) During installing
    const installDuringInstall = await controller.installAndRestart();
    const checkDuringInstall = await controller.checkForUpdates('manual');
    expect(installDuringInstall.status).toBe('installing');
    expect(checkDuringInstall.status).toBe('installing');
    expect(spawnImpl).toHaveBeenCalledTimes(1);

    pkexecChild!.emit('close', 0, null);
    await installPromise1;
  });

  it('returns cleanly to available with noticeMessage and cached file when pkexec is canceled (126 or 127 dismissed)', async () => {
    const artifact = createFakeDeb('cancel-deb-content');
    const filename = 'monitor-de-estudos_1.0.1_amd64.deb';
    const yaml = buildManifestYaml('1.0.1', filename, artifact.sha512, artifact.size);

    for (const scenario of [
      { code: 126, stderr: '' },
      { code: 127, stderr: 'Error executing command as another user: Request dismissed' }
    ]) {
      const fetchImpl = vi.fn(async (url: string | URL | Request) => {
        if (String(url).endsWith('latest-linux.yml')) {
          return new Response(yaml, { status: 200 });
        }
        return createChunkedResponse([artifact.buffer]);
      });

      let pkexecAttempt = 0;
      const spawnImpl: UpdaterSpawnFn = vi.fn((command) => {
        const child = new FakeChildProcess();
        queueMicrotask(() => {
          if (command === 'pkexec') {
            pkexecAttempt += 1;
            if (pkexecAttempt === 1) {
              if (scenario.stderr) {
                (child.stderr as unknown as EventEmitter).emit('data', Buffer.from(scenario.stderr));
              }
              child.emit('close', scenario.code, null);
            } else {
              child.emit('close', 0, null);
            }
          } else {
            child.emit('close', 0, null);
          }
        });
        return child;
      });

      const { controller, userDataDir, onBeforeRelaunch, quitApp } = createService({
        fetchImpl: fetchImpl as unknown as typeof fetch,
        spawnImpl
      });

      await controller.checkForUpdates('auto');
      const canceledState = await controller.installAndRestart();

      const expectedDebPath = join(userDataDir, 'updates', filename);
      expect(canceledState.status).toBe('available');
      expect(canceledState.downloadedFilePath).toBe(expectedDebPath);
      expect(canceledState.noticeMessage).toBe(
        'Instalação cancelada. Quando quiser, clique em Instalar e reiniciar novamente.'
      );
      expect(canceledState.errorMessage).toBeNull();
      expect(onBeforeRelaunch).not.toHaveBeenCalled();
      expect(quitApp).not.toHaveBeenCalled();

      // Clicking install again reuses cached file without re-downloading
      await controller.installAndRestart();
      expect(fetchImpl).toHaveBeenCalledTimes(2);
      expect(onBeforeRelaunch).toHaveBeenCalledTimes(1);
      expect(quitApp).toHaveBeenCalledTimes(1);
    }
  });

  it('handles pkexec failures (ENOENT / exit 1) preserving valid deb and blocks TOCTOU tampering before pkexec', async () => {
    const artifact = createFakeDeb('install-error-and-toctou');
    const filename = 'monitor-de-estudos_1.0.1_amd64.deb';
    const yaml = buildManifestYaml('1.0.1', filename, artifact.sha512, artifact.size);

    // Subcase A: pkexec ENOENT preserves downloadedFilePath for fallback folder button
    const fetchA = vi.fn(async (url: string | URL | Request) =>
      String(url).endsWith('latest-linux.yml')
        ? new Response(yaml, { status: 200 })
        : createChunkedResponse([artifact.buffer])
    );
    const spawnEnoent: UpdaterSpawnFn = vi.fn(() => {
      const child = new FakeChildProcess();
      queueMicrotask(() => {
        child.emit('error', Object.assign(new Error('spawn pkexec ENOENT'), { code: 'ENOENT' }));
      });
      return child;
    });
    const {
      controller: ctrlEnoent,
      userDataDir: dirEnoent,
      onBeforeRelaunch: relaunchEnoent,
      quitApp: quitEnoent
    } = createService({
      fetchImpl: fetchA as unknown as typeof fetch,
      spawnImpl: spawnEnoent
    });
    await ctrlEnoent.checkForUpdates('auto');
    const enoentState = await ctrlEnoent.installAndRestart();
    expect(enoentState.status).toBe('error');
    expect(enoentState.errorStage).toBe('install');
    expect(enoentState.downloadedFilePath).toBe(join(dirEnoent, 'updates', filename));
    expect(relaunchEnoent).not.toHaveBeenCalled();
    expect(quitEnoent).not.toHaveBeenCalled();

    // Subcase B: pkexec exit 1 preserves downloadedFilePath
    const spawnExit1: UpdaterSpawnFn = vi.fn(() => {
      const child = new FakeChildProcess();
      queueMicrotask(() => {
        child.emit('close', 1, null);
      });
      return child;
    });
    const { controller: ctrlExit1, userDataDir: dirExit1 } = createService({
      fetchImpl: fetchA as unknown as typeof fetch,
      spawnImpl: spawnExit1
    });
    await ctrlExit1.checkForUpdates('auto');
    const exit1State = await ctrlExit1.installAndRestart();
    expect(exit1State.status).toBe('error');
    expect(exit1State.errorStage).toBe('install');
    expect(exit1State.downloadedFilePath).toBe(join(dirExit1, 'updates', filename));

    // Subcase C: TOCTOU — cached .deb tampered after checkForUpdates() -> deletes tampered file and re-downloads verified .deb
    const cachedDir = createTempUserData();
    const cachedUpdates = join(cachedDir, 'updates');
    mkdirSync(cachedUpdates, { recursive: true, mode: 0o700 });
    const cachedDeb = join(cachedUpdates, filename);
    writeFileSync(cachedDeb, artifact.buffer);

    const fetchToctouCache = vi.fn(async (url: string | URL | Request) =>
      String(url).endsWith('latest-linux.yml')
        ? new Response(yaml, { status: 200 })
        : createChunkedResponse([artifact.buffer])
    );
    const spawnToctouCache: UpdaterSpawnFn = vi.fn(() => {
      const child = new FakeChildProcess();
      queueMicrotask(() => child.emit('close', 0, null));
      return child;
    });
    const { controller: ctrlToctouCache, quitApp: quitToctouCache } = createService({
      userDataDir: cachedDir,
      fetchImpl: fetchToctouCache as unknown as typeof fetch,
      spawnImpl: spawnToctouCache
    });
    const checkedCache = await ctrlToctouCache.checkForUpdates('auto');
    expect(checkedCache.downloadedFilePath).toBe(cachedDeb);

    // Attacker tampers with the cached .deb before user clicks Install
    writeFileSync(cachedDeb, Buffer.from('malicious-tampered-bytes!'));

    await ctrlToctouCache.installAndRestart();
    // Re-downloaded verified file and only then invoked pkexec
    expect(fetchToctouCache).toHaveBeenCalledTimes(2);
    expect(readFileSync(cachedDeb)).toEqual(artifact.buffer);
    expect(spawnToctouCache).toHaveBeenCalledTimes(2);
    expect(quitToctouCache).toHaveBeenCalledTimes(1);

    // Subcase D: TOCTOU window between download validation and pkexec -> never invokes pkexec, deletes tampered file, enters install error
    const spawnNever = vi.fn();
    const { controller: ctrlToctouWindow, userDataDir: dirWindow } = createService({
      fetchImpl: fetchA as unknown as typeof fetch,
      spawnImpl: spawnNever as unknown as UpdaterSpawnFn
    });
    const windowDebPath = join(dirWindow, 'updates', filename);
    ctrlToctouWindow.subscribe((next) => {
      if (next.status === 'downloading' && next.progressPercent === 100 && existsSync(windowDebPath)) {
        writeFileSync(windowDebPath, Buffer.from('tampered-in-toctou-window!'));
      }
    });

    await ctrlToctouWindow.checkForUpdates('auto');
    const toctouErr = await ctrlToctouWindow.installAndRestart();

    expect(spawnNever).not.toHaveBeenCalled();
    expect(existsSync(windowDebPath)).toBe(false);
    expect(toctouErr.status).toBe('error');
    expect(toctouErr.errorStage).toBe('install');
    expect(toctouErr.downloadedFilePath).toBeNull();
  });

  it('openReleasePage and showDownloadedFile strictly enforce URL allowlist and updates/ containment', async () => {
    const artifact = createFakeDeb('reveal-deb');
    const filename = 'monitor-de-estudos_1.0.1_amd64.deb';
    const yaml = buildManifestYaml('1.0.1', filename, artifact.sha512, artifact.size);

    const fetchImpl = vi.fn(async (url: string | URL | Request) =>
      String(url).endsWith('latest-linux.yml')
        ? new Response(yaml, { status: 200 })
        : createChunkedResponse([artifact.buffer])
    );
    const spawnFail: UpdaterSpawnFn = vi.fn(() => {
      const child = new FakeChildProcess();
      queueMicrotask(() => child.emit('close', 1, null));
      return child;
    });

    const { controller, userDataDir, openExternal, showItemInFolder } = createService({
      fetchImpl: fetchImpl as unknown as typeof fetch,
      spawnImpl: spawnFail
    });

    // Before check: nothing to open or reveal
    await controller.openReleasePage();
    await controller.showDownloadedFile();
    expect(openExternal).not.toHaveBeenCalled();
    expect(showItemInFolder).not.toHaveBeenCalled();

    await controller.checkForUpdates('auto');
    await controller.openReleasePage();
    expect(openExternal).toHaveBeenCalledTimes(1);
    expect(openExternal).toHaveBeenCalledWith(
      'https://github.com/VictorFelipeF/Editalis/releases/tag/v1.0.1'
    );

    // Not downloaded yet -> showDownloadedFile is a no-op
    await controller.showDownloadedFile();
    expect(showItemInFolder).not.toHaveBeenCalled();

    // Install fails at pkexec -> file exists in updates/ and can be revealed
    await controller.installAndRestart();
    const expectedDebPath = join(userDataDir, 'updates', filename);
    await controller.showDownloadedFile();
    expect(showItemInFolder).toHaveBeenCalledTimes(1);
    expect(showItemInFolder).toHaveBeenCalledWith(expectedDebPath);

    // If file is replaced by a symlink or deleted externally, showDownloadedFile refuses to reveal it
    rmSync(expectedDebPath);
    const outsideFile = join(userDataDir, 'outside.deb');
    writeFileSync(outsideFile, 'outside');
    symlinkSync(outsideFile, expectedDebPath);

    await controller.showDownloadedFile();
    expect(showItemInFolder).toHaveBeenCalledTimes(1);
  });

  it('supports unknown download size (null progressPercent) and disposes cleanly without dangling errors', async () => {
    const artifact = createFakeDeb('unknown-size-deb');
    const filename = 'monitor-de-estudos_1.0.1_amd64.deb';
    // Omit size from manifest AND content-length header
    const yaml = buildManifestYaml('1.0.1', filename, artifact.sha512);

    const fetchUnknownSize = vi.fn(async (url: string | URL | Request) => {
      if (String(url).endsWith('latest-linux.yml')) {
        return new Response(yaml, { status: 200 });
      }
      return createChunkedResponse([artifact.buffer]);
    });
    const spawnOk: UpdaterSpawnFn = vi.fn(() => {
      const child = new FakeChildProcess();
      queueMicrotask(() => child.emit('close', 0, null));
      return child;
    });

    const { controller } = createService({
      fetchImpl: fetchUnknownSize as unknown as typeof fetch,
      spawnImpl: spawnOk
    });

    const downloadingStates: UpdateState[] = [];
    controller.subscribe((s) => {
      if (s.status === 'downloading') {
        downloadingStates.push(s);
      }
    });

    await controller.checkForUpdates('auto');
    await controller.installAndRestart();

    expect(downloadingStates.length).toBeGreaterThan(0);
    expect(downloadingStates.every((s) => s.progressPercent === null)).toBe(true);
    expect(downloadingStates[downloadingStates.length - 1]?.downloadedBytes).toBe(artifact.size);

    // Dispose during pending check aborts cleanly without emitting error state
    const fetchAbortable = vi.fn(
      (_url: string | URL | Request, init?: RequestInit) =>
        new Promise<Response>((_resolve, reject) => {
          init?.signal?.addEventListener('abort', () => {
            reject(new DOMException('Aborted', 'AbortError'));
          });
        })
    );
    const { controller: disposableCtrl } = createService({
      fetchImpl: fetchAbortable as unknown as typeof fetch
    });
    const postDisposeStates: UpdateState[] = [];
    disposableCtrl.subscribe((s) => postDisposeStates.push(s));

    const pending = disposableCtrl.checkForUpdates('manual');
    disposableCtrl.dispose();
    await pending;
    expect(postDisposeStates.some((s) => s.status === 'error')).toBe(false);
  });

  it('enforces manifest timeout and download inactivity timeout without leaking timers', async () => {
    const artifact = createFakeDeb('timeout-deb');
    const filename = 'monitor-de-estudos_1.0.1_amd64.deb';
    const yaml = buildManifestYaml('1.0.1', filename, artifact.sha512, artifact.size);

    const hangingFetch = vi.fn(
      (_url: string | URL | Request, init?: RequestInit) =>
        new Promise<Response>((_resolve, reject) => {
          init?.signal?.addEventListener('abort', () => {
            reject(new DOMException('Aborted', 'AbortError'));
          });
        })
    );

    const { controller: autoTimeoutCtrl } = createService({
      fetchImpl: hangingFetch as unknown as typeof fetch,
      manifestTimeoutMs: 25
    });
    expect((await autoTimeoutCtrl.checkForUpdates('auto')).status).toBe('idle');

    const { controller: manualTimeoutCtrl } = createService({
      fetchImpl: hangingFetch as unknown as typeof fetch,
      manifestTimeoutMs: 25
    });
    const manualTimeoutState = await manualTimeoutCtrl.checkForUpdates('manual');
    expect(manualTimeoutState.status).toBe('error');
    expect(manualTimeoutState.errorStage).toBe('check');

    // Download stalls mid-stream -> idle timeout deletes .part and enters download error
    const stalledStream = new ReadableStream<Uint8Array>({
      start(streamCtrl) {
        streamCtrl.enqueue(Buffer.from('first-chunk'));
      },
      pull() {
        return new Promise(() => {
          // Intentionally never settles until canceled/aborted
        });
      }
    });
    const fetchStalled = vi.fn(async (url: string | URL | Request) =>
      String(url).endsWith('latest-linux.yml')
        ? new Response(yaml, { status: 200 })
        : new Response(stalledStream, { status: 200 })
    );
    const { controller: stallCtrl, userDataDir: stallDir } = createService({
      fetchImpl: fetchStalled as unknown as typeof fetch,
      downloadIdleTimeoutMs: 30
    });
    await stallCtrl.checkForUpdates('auto');
    const stallErr = await stallCtrl.installAndRestart();
    expect(stallErr.status).toBe('error');
    expect(stallErr.errorStage).toBe('download');
    expect(existsSync(join(stallDir, 'updates', `${filename}.part`))).toBe(false);
  });

  it('falls back to detached execPath launch when systemd-run exits non-zero', async () => {
    const artifact = createFakeDeb('systemd-nonzero-fallback');
    const filename = 'monitor-de-estudos_1.0.1_amd64.deb';
    const yaml = buildManifestYaml('1.0.1', filename, artifact.sha512, artifact.size);

    const fetchImpl = vi.fn(async (url: string | URL | Request) =>
      String(url).endsWith('latest-linux.yml')
        ? new Response(yaml, { status: 200 })
        : createChunkedResponse([artifact.buffer])
    );

    const fallbackProcs: FakeChildProcess[] = [];
    const spawnImpl: UpdaterSpawnFn = vi.fn((command) => {
      const child = new FakeChildProcess();
      if (command === 'pkexec') {
        queueMicrotask(() => child.emit('close', 0, null));
      } else if (command === 'systemd-run') {
        queueMicrotask(() => child.emit('close', 1, null));
      } else {
        fallbackProcs.push(child);
      }
      return child;
    });

    const { controller, quitApp } = createService({
      fetchImpl: fetchImpl as unknown as typeof fetch,
      spawnImpl
    });

    await controller.checkForUpdates('auto');
    await controller.installAndRestart();

    expect(spawnImpl).toHaveBeenNthCalledWith(
      3,
      '/opt/monitor-de-estudos/monitor-de-estudos',
      [],
      { detached: true, stdio: 'ignore', shell: false }
    );
    expect(fallbackProcs).toHaveLength(1);
    expect(fallbackProcs[0].unref).toHaveBeenCalledTimes(1);
    expect(quitApp).toHaveBeenCalledTimes(1);
  });

  it('transitions to download error when updatesDir creation fails instead of throwing unhandled rejection', async () => {
    const artifact = createFakeDeb('mkdir-failure-deb');
    const filename = 'monitor-de-estudos_1.0.1_amd64.deb';
    const yaml = buildManifestYaml('1.0.1', filename, artifact.sha512, artifact.size);

    const fetchImpl = vi.fn(async (url: string | URL | Request) =>
      String(url).endsWith('latest-linux.yml')
        ? new Response(yaml, { status: 200 })
        : createChunkedResponse([artifact.buffer])
    );
    const spawnImpl = vi.fn();

    const userDataDir = createTempUserData();
    // Place a regular file at `updates` so mkdir/chmod inside downloadDebArtifact fails with EEXIST/ENOTDIR
    writeFileSync(join(userDataDir, 'updates'), 'blocking-file');

    const { controller } = createService({
      userDataDir,
      fetchImpl: fetchImpl as unknown as typeof fetch,
      spawnImpl: spawnImpl as unknown as UpdaterSpawnFn
    });

    await controller.checkForUpdates('auto');
    const errState = await controller.installAndRestart();

    expect(errState.status).toBe('error');
    expect(errState.errorStage).toBe('download');
    expect(errState.availableVersion).toBe('1.0.1');
    expect(errState.releaseUrl).toBe(
      'https://github.com/VictorFelipeF/Editalis/releases/tag/v1.0.1'
    );
    expect(spawnImpl).not.toHaveBeenCalled();
  });

  it('still calls quitApp when detached fallback spawn throws synchronously', async () => {
    const artifact = createFakeDeb('fallback-throw-deb');
    const filename = 'monitor-de-estudos_1.0.1_amd64.deb';
    const yaml = buildManifestYaml('1.0.1', filename, artifact.sha512, artifact.size);

    const fetchImpl = vi.fn(async (url: string | URL | Request) =>
      String(url).endsWith('latest-linux.yml')
        ? new Response(yaml, { status: 200 })
        : createChunkedResponse([artifact.buffer])
    );

    const spawnImpl: UpdaterSpawnFn = vi.fn((command) => {
      if (command === '/opt/monitor-de-estudos/monitor-de-estudos') {
        throw Object.assign(new Error('spawn EACCES'), { code: 'EACCES' });
      }
      const child = new FakeChildProcess();
      queueMicrotask(() => {
        if (command === 'pkexec') {
          child.emit('close', 0, null);
        } else if (command === 'systemd-run') {
          child.emit('error', Object.assign(new Error('spawn systemd-run ENOENT'), { code: 'ENOENT' }));
        }
      });
      return child;
    });

    const { controller, onBeforeRelaunch, quitApp } = createService({
      fetchImpl: fetchImpl as unknown as typeof fetch,
      spawnImpl
    });

    await controller.checkForUpdates('auto');
    await expect(controller.installAndRestart()).resolves.toMatchObject({
      status: 'installing'
    });

    expect(onBeforeRelaunch).toHaveBeenCalledTimes(1);
    expect(quitApp).toHaveBeenCalledTimes(1);
  });

  it('cleanupStaleUpdates is a no-op while downloading so in-flight .part files are preserved', async () => {
    const chunk1 = Buffer.from('in-flight-chunk-1-');
    const chunk2 = Buffer.from('in-flight-chunk-2');
    const artifact = createFakeDeb(Buffer.concat([chunk1, chunk2]));
    const filename = 'monitor-de-estudos_1.0.1_amd64.deb';
    const yaml = buildManifestYaml('1.0.1', filename, artifact.sha512, artifact.size);

    let releaseSecondChunk!: () => void;
    const secondChunkGate = new Promise<void>((resolve) => {
      releaseSecondChunk = resolve;
    });
    let firstChunkEnqueued = false;

    const controlledStream = new ReadableStream<Uint8Array>({
      async pull(streamCtrl) {
        if (!firstChunkEnqueued) {
          firstChunkEnqueued = true;
          streamCtrl.enqueue(chunk1);
          return;
        }
        await secondChunkGate;
        streamCtrl.enqueue(chunk2);
        streamCtrl.close();
      }
    });

    const fetchImpl = vi.fn(async (url: string | URL | Request) =>
      String(url).endsWith('latest-linux.yml')
        ? new Response(yaml, { status: 200 })
        : new Response(controlledStream, { status: 200 })
    );

    const spawnImpl: UpdaterSpawnFn = vi.fn(() => {
      const child = new FakeChildProcess();
      queueMicrotask(() => child.emit('close', 0, null));
      return child;
    });

    const { controller, userDataDir, quitApp } = createService({
      fetchImpl: fetchImpl as unknown as typeof fetch,
      spawnImpl
    });

    await controller.checkForUpdates('auto');
    const partPath = join(userDataDir, 'updates', `${filename}.part`);

    const installPromise = controller.installAndRestart();
    await vi.waitFor(() => {
      expect(controller.getState().status).toBe('downloading');
      expect(existsSync(partPath)).toBe(true);
    });

    await controller.cleanupStaleUpdates();
    expect(existsSync(partPath)).toBe(true);

    releaseSecondChunk();
    await installPromise;

    expect(existsSync(partPath)).toBe(false);
    expect(existsSync(join(userDataDir, 'updates', filename))).toBe(true);
    expect(quitApp).toHaveBeenCalledTimes(1);
  });
});
