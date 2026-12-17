import { spawn, type SpawnOptions } from 'node:child_process';
import { createHash, timingSafeEqual } from 'node:crypto';
import { createReadStream } from 'node:fs';
import {
  chmod,
  lstat,
  mkdir,
  open,
  readdir,
  rename,
  rm,
  type FileHandle
} from 'node:fs/promises';
import { isAbsolute, join, relative, resolve } from 'node:path';
import type { UpdateState } from '@shared/types';
import {
  buildManifestUrl,
  buildReleaseAssetUrl,
  buildReleasePageUrl,
  DEFAULT_UPDATE_REPO,
  isAllowedReleaseUrl,
  isNewerVersion,
  isStaleUpdateArtifact,
  parseLatestLinuxYml,
  type ParsedLinuxManifest,
  type UpdateRepoRef
} from './updater-manifest';

const DEFAULT_MANIFEST_TIMEOUT_MS = 15_000;
const DEFAULT_DOWNLOAD_IDLE_TIMEOUT_MS = 30_000;
const DEFAULT_PROGRESS_THROTTLE_MS = 250;
const MAX_MANIFEST_BYTES = 1024 * 1024;
const MAX_STDERR_BYTES = 16 * 1024;
const CHILD_EXIT_SETTLE_GRACE_MS = 50;
const RELAUNCH_WAIT_TIMEOUT_MS = 2_000;
const UPDATES_DIR_NAME = 'updates';
const UPDATES_DIR_MODE = 0o700;
const PART_FILE_MODE = 0o600;

export interface UpdaterChildProcess {
  stderr?: NodeJS.ReadableStream | null;
  stdout?: NodeJS.ReadableStream | null;
  unref?: () => void;
  on(event: 'error', listener: (error: Error) => void): this;
  on(event: 'close', listener: (code: number | null, signal: NodeJS.Signals | null) => void): this;
  on(event: 'exit', listener: (code: number | null, signal: NodeJS.Signals | null) => void): this;
  removeListener?(event: string, listener: (...args: any[]) => void): this;
}

export type UpdaterSpawnFn = (
  command: string,
  args: readonly string[],
  options: SpawnOptions
) => UpdaterChildProcess;

export interface UpdaterController {
  getState(): UpdateState;
  checkForUpdates(origin?: 'auto' | 'manual'): Promise<UpdateState>;
  installAndRestart(): Promise<UpdateState>;
  openReleasePage(): Promise<void>;
  showDownloadedFile(): Promise<void>;
  subscribe(listener: (state: UpdateState) => void): () => void;
  cleanupStaleUpdates(): Promise<void>;
  dispose(): void;
}

export interface UpdaterDependencies {
  currentVersion: string;
  isPackaged: boolean;
  platform: string;
  arch: string;
  userDataDir: string;
  execPath: string;
  fetchImpl?: typeof fetch;
  spawnImpl?: UpdaterSpawnFn;
  openExternal?: (url: string) => Promise<void> | void;
  showItemInFolder?: (fullPath: string) => void;
  onBeforeRelaunch?: () => Promise<void> | void;
  quitApp?: () => void;
  now?: () => Date;
  repo?: UpdateRepoRef;
  manifestTimeoutMs?: number;
  downloadIdleTimeoutMs?: number;
  progressThrottleMs?: number;
}

type PkexecOutcome =
  | { kind: 'exit'; code: number | null; stderr: string }
  | { kind: 'error'; code: string | undefined };

function createInitialState(
  status: UpdateState['status'],
  currentVersion: string
): UpdateState {
  return {
    status,
    currentVersion,
    availableVersion: null,
    progressPercent: null,
    downloadedBytes: null,
    totalBytes: null,
    releaseUrl: null,
    downloadedFilePath: null,
    lastCheckedAt: null,
    noticeMessage: null,
    errorMessage: null,
    errorStage: null,
    checkOrigin: null
  };
}

function isSupportedRuntime(deps: Pick<UpdaterDependencies, 'isPackaged' | 'platform' | 'arch'>): boolean {
  return deps.isPackaged && deps.platform === 'linux' && deps.arch === 'x64';
}

function isDirectChildInDir(dirPath: string, candidatePath: string): boolean {
  const resolvedDir = resolve(dirPath);
  const resolvedCandidate = resolve(candidatePath);
  const rel = relative(resolvedDir, resolvedCandidate);
  return (
    rel !== '' &&
    !rel.startsWith('..') &&
    !isAbsolute(rel) &&
    !rel.includes('/') &&
    !rel.includes('\\')
  );
}

async function isRegularFile(filePath: string): Promise<boolean> {
  try {
    const stats = await lstat(filePath);
    return stats.isFile();
  } catch {
    return false;
  }
}

async function computeFileSha512(filePath: string): Promise<Buffer> {
  return await new Promise<Buffer>((resolveHash, rejectHash) => {
    const hash = createHash('sha512');
    const stream = createReadStream(filePath);
    stream.on('data', (chunk) => {
      hash.update(chunk);
    });
    stream.on('error', (error) => {
      rejectHash(error);
    });
    stream.on('end', () => {
      resolveHash(hash.digest());
    });
  });
}

async function verifyDebIntegrity(
  filePath: string,
  manifest: ParsedLinuxManifest
): Promise<boolean> {
  try {
    const stats = await lstat(filePath);
    if (!stats.isFile() || stats.size <= 0) {
      return false;
    }
    if (manifest.size !== null && stats.size !== manifest.size) {
      return false;
    }
    const expectedDigest = Buffer.from(manifest.sha512, 'base64');
    if (expectedDigest.length !== 64) {
      return false;
    }
    const actualDigest = await computeFileSha512(filePath);
    return (
      actualDigest.length === expectedDigest.length &&
      timingSafeEqual(actualDigest, expectedDigest)
    );
  } catch {
    return false;
  }
}

async function writeChunkAll(handle: FileHandle, chunk: Uint8Array): Promise<void> {
  let offset = 0;
  while (offset < chunk.byteLength) {
    const { bytesWritten } = await handle.write(chunk, offset, chunk.byteLength - offset);
    if (bytesWritten <= 0) {
      throw new Error('Falha ao gravar arquivo de atualização no disco.');
    }
    offset += bytesWritten;
  }
}

function parsePositiveContentLength(headers: Headers | undefined): number | null {
  const raw = headers?.get('content-length')?.trim();
  if (!raw || !/^\d+$/.test(raw)) {
    return null;
  }
  const parsed = Number(raw);
  return Number.isSafeInteger(parsed) && parsed > 0 ? parsed : null;
}

function isPkexecCanceled(code: number | null, stderr: string): boolean {
  if (code === 126) {
    return true;
  }
  return code === 127 && /dismissed|not authorized|authentication/i.test(stderr);
}

/**
 * Returns a passive updater controller for development runs and non-Linux/non-x64 environments.
 */
export function createUnsupportedUpdaterController(currentVersion: string): UpdaterController {
  const initial = createInitialState('unsupported', currentVersion);

  return {
    getState: () => ({ ...initial }),
    checkForUpdates: async () => ({ ...initial }),
    installAndRestart: async () => ({ ...initial }),
    openReleasePage: async () => {},
    showDownloadedFile: async () => {},
    subscribe: () => () => {},
    cleanupStaleUpdates: async () => {},
    dispose: () => {}
  };
}

/**
 * Creates the native Linux `.deb` auto-updater controller backed by GitHub Releases,
 * SHA-512 verification, `pkexec apt-get`, and detached `systemd-run` relaunch.
 */
export function createUpdaterService(deps: UpdaterDependencies): UpdaterController {
  if (!isSupportedRuntime(deps)) {
    return createUnsupportedUpdaterController(deps.currentVersion);
  }

  const fetchImpl = deps.fetchImpl ?? globalThis.fetch;
  const spawnImpl: UpdaterSpawnFn =
    deps.spawnImpl ?? ((command, args, options) => spawn(command, [...args], options));
  const now = deps.now ?? (() => new Date());
  const repo = deps.repo ?? DEFAULT_UPDATE_REPO;
  const updatesDir = join(deps.userDataDir, UPDATES_DIR_NAME);
  const manifestTimeoutMs = deps.manifestTimeoutMs ?? DEFAULT_MANIFEST_TIMEOUT_MS;
  const downloadIdleTimeoutMs = deps.downloadIdleTimeoutMs ?? DEFAULT_DOWNLOAD_IDLE_TIMEOUT_MS;
  const progressThrottleMs = deps.progressThrottleMs ?? DEFAULT_PROGRESS_THROTTLE_MS;

  let state: UpdateState = createInitialState('idle', deps.currentVersion);
  let availableManifest: ParsedLinuxManifest | null = null;
  let activeOperation: 'check' | 'install' | null = null;
  let disposed = false;

  const listeners = new Set<(nextState: UpdateState) => void>();
  const activeAbortControllers = new Set<AbortController>();
  const activeTimers = new Set<ReturnType<typeof setTimeout>>();

  function getState(): UpdateState {
    return { ...state };
  }

  function setState(patch: Partial<UpdateState>): void {
    if (disposed) {
      return;
    }
    state = { ...state, ...patch };
    const snapshot = getState();
    for (const listener of [...listeners]) {
      try {
        listener(snapshot);
      } catch {
        // Ignore listener errors so updater state transitions stay reliable.
      }
    }
  }

  function trackTimer(timer: ReturnType<typeof setTimeout>): ReturnType<typeof setTimeout> {
    activeTimers.add(timer);
    return timer;
  }

  function untrackTimer(timer: ReturnType<typeof setTimeout> | null): void {
    if (timer === null) {
      return;
    }
    clearTimeout(timer);
    activeTimers.delete(timer);
  }

  async function raceWithAbortTimeout<T>(
    operation: Promise<T>,
    timeoutMs: number,
    controller: AbortController,
    timeoutMessage: string
  ): Promise<T> {
    let timer: ReturnType<typeof setTimeout> | null = null;
    try {
      const timeoutPromise = new Promise<never>((_resolve, reject) => {
        timer = trackTimer(
          setTimeout(() => {
            controller.abort();
            reject(new Error(timeoutMessage));
          }, timeoutMs)
        );
      });
      return await Promise.race([operation, timeoutPromise]);
    } finally {
      untrackTimer(timer);
    }
  }

  function isBusy(): boolean {
    return (
      disposed ||
      activeOperation !== null ||
      state.status === 'checking' ||
      state.status === 'downloading' ||
      state.status === 'installing'
    );
  }

  function applyUpToDate(checkedAt: string): UpdateState {
    setState({
      status: 'up_to_date',
      availableVersion: null,
      releaseUrl: null,
      downloadedFilePath: null,
      lastCheckedAt: checkedAt,
      noticeMessage: null,
      errorMessage: null,
      errorStage: null
    });
    return getState();
  }

  function applyInstallError(
    manifest: ParsedLinuxManifest,
    releaseUrl: string,
    message: string,
    downloadedFilePath: string | null
  ): UpdateState {
    setState({
      status: 'error',
      errorStage: 'install',
      errorMessage: message,
      availableVersion: manifest.version,
      releaseUrl,
      downloadedFilePath,
      progressPercent: null,
      downloadedBytes: null,
      totalBytes: null,
      noticeMessage: null
    });
    return getState();
  }

  function applyCheckFailure(origin: 'auto' | 'manual', message: string): UpdateState {
    if (disposed) {
      return getState();
    }
    availableManifest = null;
    if (origin === 'auto') {
      setState({
        status: 'idle',
        availableVersion: null,
        releaseUrl: null,
        downloadedFilePath: null,
        progressPercent: null,
        downloadedBytes: null,
        totalBytes: null,
        noticeMessage: null,
        errorMessage: null,
        errorStage: null,
        checkOrigin: 'auto'
      });
    } else {
      setState({
        status: 'error',
        errorStage: 'check',
        errorMessage: message,
        availableVersion: null,
        releaseUrl: null,
        downloadedFilePath: null,
        progressPercent: null,
        downloadedBytes: null,
        totalBytes: null,
        noticeMessage: null,
        checkOrigin: 'manual'
      });
    }
    return getState();
  }

  function applyDownloadFailure(
    manifest: ParsedLinuxManifest,
    releaseUrl: string,
    message: string
  ): void {
    if (disposed) {
      return;
    }
    setState({
      status: 'error',
      errorStage: 'download',
      errorMessage: message,
      availableVersion: manifest.version,
      releaseUrl,
      downloadedFilePath: null,
      progressPercent: null,
      downloadedBytes: null,
      totalBytes: null,
      noticeMessage: null
    });
  }

  async function downloadDebArtifact(
    manifest: ParsedLinuxManifest,
    releaseUrl: string,
    debPath: string,
    partPath: string
  ): Promise<boolean> {
    const downloadUrl = buildReleaseAssetUrl(repo, manifest.version, manifest.filename);
    if (!isAllowedReleaseUrl(downloadUrl, repo)) {
      applyDownloadFailure(manifest, releaseUrl, 'URL de atualização inválida.');
      return false;
    }

    const initialTotal = manifest.size;
    setState({
      status: 'downloading',
      availableVersion: manifest.version,
      releaseUrl,
      downloadedFilePath: null,
      progressPercent: initialTotal !== null ? 0 : null,
      downloadedBytes: 0,
      totalBytes: initialTotal,
      noticeMessage: null,
      errorMessage: null,
      errorStage: null
    });

    const controller = new AbortController();
    activeAbortControllers.add(controller);

    let fileHandle: FileHandle | null = null;
    let reader: ReadableStreamDefaultReader<Uint8Array> | null = null;

    try {
      await mkdir(updatesDir, { recursive: true, mode: UPDATES_DIR_MODE });
      await chmod(updatesDir, UPDATES_DIR_MODE);
      await rm(partPath, { force: true });

      const response = await raceWithAbortTimeout(
        fetchImpl(downloadUrl, { signal: controller.signal }),
        downloadIdleTimeoutMs,
        controller,
        'Tempo esgotado ao iniciar o download da atualização.'
      );

      if (disposed) {
        throw new Error('Download interrompido.');
      }

      if (!response.ok || !response.body) {
        throw new Error(`Erro HTTP ${response.status} ao baixar atualização.`);
      }

      const effectiveTotalBytes =
        manifest.size ?? parsePositiveContentLength(response.headers);
      if (effectiveTotalBytes !== initialTotal) {
        setState({
          status: 'downloading',
          progressPercent: effectiveTotalBytes !== null ? 0 : null,
          downloadedBytes: 0,
          totalBytes: effectiveTotalBytes
        });
      }

      fileHandle = await open(partPath, 'w', PART_FILE_MODE);
      await fileHandle.chmod(PART_FILE_MODE);

      reader = response.body.getReader();
      const hash = createHash('sha512');
      let downloadedBytes = 0;
      let lastEmitMs = now().getTime();
      let lastEmitPercent: number | null = effectiveTotalBytes !== null ? 0 : null;

      while (true) {
        const readResult = await raceWithAbortTimeout(
          reader.read(),
          downloadIdleTimeoutMs,
          controller,
          'Tempo de inatividade excedido durante o download.'
        );

        if (disposed) {
          throw new Error('Download interrompido.');
        }

        if (readResult.done) {
          break;
        }

        const chunk = readResult.value;
        if (!chunk || chunk.byteLength === 0) {
          continue;
        }

        downloadedBytes += chunk.byteLength;
        if (manifest.size !== null && downloadedBytes > manifest.size) {
          throw new Error('O arquivo baixado excede o tamanho esperado no manifesto.');
        }

        hash.update(chunk);
        await writeChunkAll(fileHandle, chunk);

        const nextPercent =
          effectiveTotalBytes !== null
            ? Math.min(99, Math.floor((downloadedBytes / effectiveTotalBytes) * 100))
            : null;
        const currentMs = now().getTime();
        const percentDeltaReached =
          nextPercent !== null &&
          (lastEmitPercent === null || nextPercent - lastEmitPercent >= 1);
        const timeDeltaReached = currentMs - lastEmitMs >= progressThrottleMs;

        if (percentDeltaReached || timeDeltaReached) {
          lastEmitMs = currentMs;
          lastEmitPercent = nextPercent;
          setState({
            status: 'downloading',
            progressPercent: nextPercent,
            downloadedBytes,
            totalBytes: effectiveTotalBytes
          });
        }
      }

      await fileHandle.close();
      fileHandle = null;

      if (downloadedBytes <= 0) {
        throw new Error('O arquivo baixado está vazio.');
      }
      if (manifest.size !== null && downloadedBytes !== manifest.size) {
        throw new Error('O tamanho do arquivo baixado não confere com o manifesto.');
      }

      const expectedDigest = Buffer.from(manifest.sha512, 'base64');
      const actualDigest = hash.digest();
      if (
        expectedDigest.length !== 64 ||
        actualDigest.length !== expectedDigest.length ||
        !timingSafeEqual(actualDigest, expectedDigest)
      ) {
        throw new Error('A verificação SHA-512 do pacote baixado falhou.');
      }

      await rename(partPath, debPath);

      setState({
        status: 'downloading',
        progressPercent: effectiveTotalBytes !== null ? 100 : null,
        downloadedBytes,
        totalBytes: effectiveTotalBytes,
        downloadedFilePath: debPath
      });

      return true;
    } catch {
      if (reader) {
        await reader.cancel().catch(() => {});
      }
      if (fileHandle) {
        await fileHandle.close().catch(() => {});
        fileHandle = null;
      }
      await rm(partPath, { force: true }).catch(() => {});

      if (!disposed) {
        applyDownloadFailure(
          manifest,
          releaseUrl,
          'Não foi possível baixar ou validar o instalador da atualização. Tente novamente.'
        );
      }
      return false;
    } finally {
      activeAbortControllers.delete(controller);
      if (fileHandle) {
        await fileHandle.close().catch(() => {});
      }
    }
  }

  async function runPkexecInstall(debPath: string): Promise<PkexecOutcome> {
    return await new Promise<PkexecOutcome>((resolveOutcome) => {
      let child: UpdaterChildProcess;
      try {
        child = spawnImpl(
          'pkexec',
          ['apt-get', '-o', 'APT::Sandbox::User=root', 'install', '-y', '--', debPath],
          { shell: false }
        );
      } catch (error) {
        resolveOutcome({ kind: 'error', code: (error as NodeJS.ErrnoException).code });
        return;
      }

      let stderrBytes = 0;
      const stderrChunks: Buffer[] = [];
      let settled = false;
      let exitGraceTimer: ReturnType<typeof setTimeout> | null = null;

      const onStderrData = (chunk: Buffer | string): void => {
        if (stderrBytes >= MAX_STDERR_BYTES) {
          return;
        }
        const buf = typeof chunk === 'string' ? Buffer.from(chunk, 'utf8') : chunk;
        const remaining = MAX_STDERR_BYTES - stderrBytes;
        const slice = buf.byteLength > remaining ? buf.subarray(0, remaining) : buf;
        stderrChunks.push(slice);
        stderrBytes += slice.byteLength;
      };

      const cleanup = (): void => {
        untrackTimer(exitGraceTimer);
        exitGraceTimer = null;
        child.removeListener?.('error', onError);
        child.removeListener?.('close', onClose);
        child.removeListener?.('exit', onExit);
        if (child.stderr && typeof (child.stderr as NodeJS.EventEmitter).removeListener === 'function') {
          (child.stderr as NodeJS.EventEmitter).removeListener('data', onStderrData);
        }
      };

      const settle = (outcome: PkexecOutcome): void => {
        if (settled) {
          return;
        }
        settled = true;
        cleanup();
        resolveOutcome(outcome);
      };

      const onError = (error: Error): void => {
        const code = (error as NodeJS.ErrnoException).code;
        settle({ kind: 'error', code });
      };

      const onClose = (code: number | null): void => {
        const stderr = Buffer.concat(stderrChunks).toString('utf8');
        settle({ kind: 'exit', code, stderr });
      };

      const onExit = (code: number | null): void => {
        if (settled || exitGraceTimer !== null) {
          return;
        }
        exitGraceTimer = trackTimer(
          setTimeout(() => {
            const stderr = Buffer.concat(stderrChunks).toString('utf8');
            settle({ kind: 'exit', code, stderr });
          }, CHILD_EXIT_SETTLE_GRACE_MS)
        );
      };

      child.stderr?.on('data', onStderrData);
      child.on('error', onError);
      child.on('close', onClose);
      child.on('exit', onExit);
    });
  }

  async function relaunchUpdatedBinary(): Promise<void> {
    const launchDetachedFallback = (): void => {
      try {
        const fallback = spawnImpl(deps.execPath, [], {
          detached: true,
          stdio: 'ignore',
          shell: false
        });
        fallback.on?.('error', () => {});
        fallback.unref?.();
      } catch {
        // Best-effort relaunch fallback; ensure quitApp still executes cleanly.
      }
    };

    const systemdSucceeded = await new Promise<boolean>((resolveLaunch) => {
      let child: UpdaterChildProcess;
      try {
        child = spawnImpl(
          'systemd-run',
          ['--user', '--collect', '--quiet', '--', deps.execPath],
          { shell: false, stdio: 'ignore' }
        );
      } catch {
        resolveLaunch(false);
        return;
      }

      let settled = false;
      let waitTimer: ReturnType<typeof setTimeout> | null = null;

      const finish = (ok: boolean): void => {
        if (settled) {
          return;
        }
        settled = true;
        untrackTimer(waitTimer);
        waitTimer = null;
        child.removeListener?.('error', onError);
        child.removeListener?.('close', onExitOrClose);
        child.removeListener?.('exit', onExitOrClose);
        resolveLaunch(ok);
      };

      const onError = (): void => finish(false);
      const onExitOrClose = (code: number | null): void => finish(code === 0);

      waitTimer = trackTimer(
        setTimeout(() => {
          finish(false);
        }, RELAUNCH_WAIT_TIMEOUT_MS)
      );

      child.on('error', onError);
      child.on('close', onExitOrClose);
      child.on('exit', onExitOrClose);
    });

    if (!systemdSucceeded && !disposed) {
      launchDetachedFallback();
    }
  }

  return {
    getState,

    subscribe(listener) {
      if (disposed) {
        return () => {};
      }
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },

    async cleanupStaleUpdates(): Promise<void> {
      if (disposed || isBusy()) {
        return;
      }
      let entries;
      try {
        entries = await readdir(updatesDir, { withFileTypes: true });
      } catch {
        return;
      }

      for (const entry of entries) {
        if (!entry.isFile()) {
          continue;
        }
        if (!isStaleUpdateArtifact(entry.name, deps.currentVersion)) {
          continue;
        }
        const candidatePath = join(updatesDir, entry.name);
        if (!isDirectChildInDir(updatesDir, candidatePath)) {
          continue;
        }
        await rm(candidatePath, { force: true }).catch(() => {});
      }
    },

    async checkForUpdates(origin: 'auto' | 'manual' = 'manual'): Promise<UpdateState> {
      if (isBusy()) {
        return getState();
      }

      activeOperation = 'check';
      availableManifest = null;
      setState({
        status: 'checking',
        checkOrigin: origin,
        availableVersion: null,
        releaseUrl: null,
        downloadedFilePath: null,
        progressPercent: null,
        downloadedBytes: null,
        totalBytes: null,
        noticeMessage: null,
        errorMessage: null,
        errorStage: null
      });

      const controller = new AbortController();
      activeAbortControllers.add(controller);

      try {
        const manifestUrl = buildManifestUrl(repo);
        const response = await raceWithAbortTimeout(
          fetchImpl(manifestUrl, { signal: controller.signal }),
          manifestTimeoutMs,
          controller,
          'Tempo esgotado ao verificar atualizações.'
        );

        if (disposed) {
          return getState();
        }

        if (response.status === 404) {
          return applyUpToDate(now().toISOString());
        }

        if (!response.ok) {
          return applyCheckFailure(
            origin,
            'Não foi possível verificar atualizações no momento. Tente novamente mais tarde.'
          );
        }

        const yamlText = await raceWithAbortTimeout(
          response.text(),
          manifestTimeoutMs,
          controller,
          'Tempo esgotado ao ler o manifesto de atualização.'
        );

        if (disposed) {
          return getState();
        }

        if (yamlText.length > MAX_MANIFEST_BYTES) {
          return applyCheckFailure(
            origin,
            'O manifesto de atualização recebido é inválido.'
          );
        }

        const manifest = parseLatestLinuxYml(yamlText);
        if (!manifest) {
          return applyCheckFailure(
            origin,
            'Não foi possível validar os dados da atualização disponível.'
          );
        }

        const checkedAt = now().toISOString();
        if (!isNewerVersion(manifest.version, deps.currentVersion)) {
          return applyUpToDate(checkedAt);
        }

        availableManifest = manifest;
        const releaseUrl = buildReleasePageUrl(repo, manifest.version);
        const cachedPath = join(updatesDir, manifest.filename);
        const hasValidCache =
          isDirectChildInDir(updatesDir, cachedPath) &&
          (await verifyDebIntegrity(cachedPath, manifest));

        if (disposed) {
          return getState();
        }

        setState({
          status: 'available',
          availableVersion: manifest.version,
          releaseUrl,
          downloadedFilePath: hasValidCache ? cachedPath : null,
          lastCheckedAt: checkedAt,
          noticeMessage: null,
          errorMessage: null,
          errorStage: null
        });
        return getState();
      } catch {
        return applyCheckFailure(
          origin,
          'Não foi possível verificar atualizações. Verifique sua conexão e tente novamente.'
        );
      } finally {
        activeAbortControllers.delete(controller);
        activeOperation = null;
      }
    },

    async installAndRestart(): Promise<UpdateState> {
      if (isBusy()) {
        return getState();
      }

      const canInstallFromCurrentState =
        availableManifest !== null &&
        (state.status === 'available' ||
          (state.status === 'error' && state.errorStage !== 'check'));
      if (!canInstallFromCurrentState || !availableManifest) {
        return getState();
      }

      activeOperation = 'install';
      const manifest = availableManifest;
      const releaseUrl = buildReleasePageUrl(repo, manifest.version);
      const debPath = join(updatesDir, manifest.filename);
      const partPath = join(updatesDir, `${manifest.filename}.part`);

      try {
        if (!isDirectChildInDir(updatesDir, debPath) || !isDirectChildInDir(updatesDir, partPath)) {
          return applyInstallError(manifest, releaseUrl, 'Caminho de instalador inválido.', null);
        }

        const cacheValid = await verifyDebIntegrity(debPath, manifest);
        if (disposed) {
          return getState();
        }

        if (!cacheValid) {
          await rm(debPath, { force: true }).catch(() => {});
          const downloadedOk = await downloadDebArtifact(manifest, releaseUrl, debPath, partPath);
          if (!downloadedOk || disposed) {
            return getState();
          }

          // Revalidate existence + SHA-512 immediately before elevation to close any TOCTOU gap.
          const verifiedBeforeElevate = await verifyDebIntegrity(debPath, manifest);
          if (disposed) {
            return getState();
          }

          if (!verifiedBeforeElevate) {
            await rm(debPath, { force: true }).catch(() => {});
            return applyInstallError(
              manifest,
              releaseUrl,
              'O instalador não pôde ser validado antes da instalação. Tente novamente.',
              null
            );
          }
        }

        setState({
          status: 'installing',
          availableVersion: manifest.version,
          releaseUrl,
          downloadedFilePath: debPath,
          progressPercent: null,
          downloadedBytes: null,
          totalBytes: null,
          noticeMessage: null,
          errorMessage: null,
          errorStage: null
        });

        const pkexecOutcome = await runPkexecInstall(debPath);
        if (disposed) {
          return getState();
        }

        if (pkexecOutcome.kind === 'error') {
          const debExists = await isRegularFile(debPath);
          return applyInstallError(
            manifest,
            releaseUrl,
            pkexecOutcome.code === 'ENOENT'
              ? 'O utilitário de autorização do sistema (pkexec) não foi encontrado. Abra a pasta do instalador para instalar manualmente.'
              : 'Não foi possível iniciar o instalador do sistema. Tente novamente ou abra a pasta do instalador.',
            debExists ? debPath : null
          );
        }

        if (pkexecOutcome.code === 0) {
          await deps.onBeforeRelaunch?.();
          if (disposed) {
            return getState();
          }
          await relaunchUpdatedBinary();
          if (disposed) {
            return getState();
          }
          deps.quitApp?.();
          return getState();
        }

        if (isPkexecCanceled(pkexecOutcome.code, pkexecOutcome.stderr)) {
          const debStillValid = await verifyDebIntegrity(debPath, manifest);
          if (disposed) {
            return getState();
          }
          setState({
            status: 'available',
            availableVersion: manifest.version,
            releaseUrl,
            downloadedFilePath: debStillValid ? debPath : null,
            progressPercent: null,
            downloadedBytes: null,
            totalBytes: null,
            noticeMessage:
              'Instalação cancelada. Quando quiser, clique em Instalar e reiniciar novamente.',
            errorMessage: null,
            errorStage: null
          });
          return getState();
        }

        const debExists = await isRegularFile(debPath);
        return applyInstallError(
          manifest,
          releaseUrl,
          'Não foi possível concluir a instalação da atualização. Você pode tentar novamente ou abrir a pasta do instalador.',
          debExists ? debPath : null
        );
      } finally {
        activeOperation = null;
      }
    },

    async openReleasePage(): Promise<void> {
      if (disposed || !state.releaseUrl || !isAllowedReleaseUrl(state.releaseUrl, repo)) {
        return;
      }
      await deps.openExternal?.(state.releaseUrl);
    },

    async showDownloadedFile(): Promise<void> {
      if (disposed || !state.downloadedFilePath) {
        return;
      }
      const candidatePath = resolve(state.downloadedFilePath);
      if (
        !isDirectChildInDir(updatesDir, candidatePath) ||
        !candidatePath.endsWith('.deb') ||
        !(await isRegularFile(candidatePath))
      ) {
        setState({ downloadedFilePath: null });
        return;
      }
      deps.showItemInFolder?.(candidatePath);
    },

    dispose(): void {
      if (disposed) {
        return;
      }
      disposed = true;
      listeners.clear();
      for (const timer of activeTimers) {
        clearTimeout(timer);
      }
      activeTimers.clear();
      for (const controller of activeAbortControllers) {
        controller.abort();
      }
      activeAbortControllers.clear();
    }
  };
}
