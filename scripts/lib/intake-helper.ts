/**
 * Shared access to the macOS Swift intake helper.
 *
 * CLI paths use the synchronous builder. The live server uses the async
 * builder: compilation is a bounded child process and never blocks the event
 * loop. On macOS, the first execution of a freshly built Vision helper can
 * spend many seconds in one-time framework initialization, so the async
 * builder warms the new binary once inside the same 30 s preparation cap.
 * The separate OCR timeout starts only after the helper is ready.
 */
import { execFile, execFileSync, spawn, spawnSync } from 'node:child_process';
import type { ChildProcess } from 'node:child_process';
import { accessSync, constants, existsSync, mkdirSync, renameSync, rmSync, statSync } from 'node:fs';
import { access, mkdir, mkdtemp, rename, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const SWIFT_SRC = join(ROOT, 'scripts/intake/main.swift');
const BIN = join(ROOT, '.build/plainpaper-intake');
const MAX_BUFFER = 32 * 1024 * 1024;
const MAX_BUILD_BUFFER = 1024 * 1024;

export const DEFAULT_HELPER_BUILD_TIMEOUT_MS = 30_000;

/** Tiny readable page used to warm a freshly built helper's first OCR call. */
const WARMUP_PNG_BASE64 = 'iVBORw0KGgoAAAANSUhEUgAAAaQAAABuCAYAAABoSGdTAAAAAXNSR0IArs4c6QAAADhlWElmTU0AKgAAAAgAAYdpAAQAAAABAAAAGgAAAAAAAqACAAQAAAABAAABpKADAAQAAAABAAAAbgAAAABOW/wnAAAXhklEQVR4Ae2dBazlthKGvWVmxi0zM29JZWZUteWqqtqqDNtWKnOr8qpqu2VmZmZmZmbm5s2f95w3dpKTnHPPuTd2/5Gukji2Y38+N2OPx86gRMRQSIAESIAESGCACYw0wM/n40mABEiABEggJUCFxB8CCZAACZBAIwhQITWiGVgIEiABEiABKiT+BkiABEiABBpBgAqpEc3AQpAACZAACVAh8TdAAiRAAiTQCAJUSI1oBhaCBEiABEiACom/ARIgARIggUYQoEJqRDOwECRAAiRAAlRI/A2QAAmQAAk0ggAVUiOagYUgARIgARKgQuJvgARIgARIoBEEqJAa0QwsBAmQAAmQABUSfwMkQAIkQAKNIECF1IhmYCFIgARIgASokPgbIAESIAESaAQBKqRGNAMLQQIkQAIkMEq3EXz66afmrbfeyrKdeOKJzZxzzpldl538+eef5rHHHnNuL7jggmbsscd2woou3n77bfPJJ59kt6aZZhozwwwzZNf+CT6S+/DDDxv9sVzER7p25NFHHzV//fVX7SSjjjqqAY9JJpnETDjhhLXSffTRR+bdd9914iKfxRdf3Amre/Hss8+an376yYk+7bTTmsGDBzthv/32m3nyySezsEknndTMPvvs2XWdky+//NK89tprWdQZZ5zRTD311Nk1Tv7++28DjrotnAgFF1NMMYVBXiOPPHLBXQaRAAkES0BeBF2VY445Bp9Ez/7mnnvuWvnfddddWRqbfsSIEbXSrrzyyk7aHXbYoWW6Bx54wImP56233not0/g35aWey8OWu85xuummS3bZZZfkmWee8bN2rvfcc8/C54iScuLVufjxxx+TMcccM5fftttum0suSsKJN2TIkFycqoBTTjnFyWPffffNJXnnnXecOHXYIc5oo42WSEcnOfroo5M//vgjl283A37//ffk8MMPT/9OOumkjrL+/PPPk3POOScBg6233jrZbLPNkoMPPji5+OKLk6effjrBM+rKP//8k9x///3Jsccem+yxxx7J0KFDkwMPPDAZPnx4gv8jtDOFBEIkgJ5pV+Xxxx93XjCDBg1Kvvnmm8pn7L333k46vHS22GKLynQyQknGHXdcJ+2ll17aMh3+gf0XH15wdcppM+6rQrLPl15+stdeeyV4yRRJmUKC4m9XLrnkkly9UY4QFZLlh+Nss82WyIi3XRy1419//fUZNxmx106HiFBEG264YYJ21mX2z6Fcn3rqqcq8r7zyykRGtC3zkhF4gt8HfqMUEgiJQNfnkBZaaCEz/vjjy//bf0VgpCYZe112vP3223O37rzzzkpTzosvvmikR5ilFQVoVlhhhezaP/n555+N/FP7wUZ62eaKK67Ihfc6ACar448/3kgPt61HXX755W3FR+SBqF/bhewgweuvv27WXXddAxNhL0RGMR1l+8orr5h5553XXHXVValpslUmiAsz7FFHHVUabdiwYWajjTYyH374YWkc3Pjqq6+MjMQM/hd982zLhLxJAgNMoOsKCXZ9Me841cJ8TSvBvNMLL7yQi/LFF18YzHm0Ej9vMRGaySabrDTJ1Vdf7SgwHfHCCy/Ul22dTzXVVOb5558v/XvuuecMlK6YWYyYa3LzH2J6cubeqh4upr624v/www/mtttuq8p2wO/PM888pQxlBGHuuOMOI6ZAs9hiizllhTLaeeednbBuXFx22WWFHZiqvKEINthgAyMjJCcqOkyYi1txxRVzc5aYjzzggAPMfffd56TBxU033WTEbJgLxxzrEkssYcANc4taoKi33357HcRzEmg2gV4M50499VTHpLDsssu2fMz555/vxBdi2fWRRx7ZMu2mm26axUW63XffvWX85ZdfPos/0kgjJeOMM052jfTiINEyvb3pm+zEKcLeqnWUEU4iLxDn2fIyyqUtM9mhrJjXqCuibJ1nacZNMtmJoqlVJXGCSTbffPNcnd5///1a6VtFEoeOdI4Gc5Ew5WpWdU12Mup10iEPzHd9/fXXzqNvuOGGnAkO5jt/Xgxzsbocs846azr/KCPsLL8PPvigkAnmAykkEAKBro+Q5J8m7f3haAXeWvCiKxNtrpMXgIEXlRV9z4bpoz9CWmmllfRt5/y9995zep8YycEEouWiiy7Slz0733jjjc1OO+3k5A/zY5Vor8N2zHbaXDfWWGNVPabx90cZZRSDEe0ss8zilPXll192rtu5EOVvZp555tSzc7nlljPihJCactvJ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';

export interface HelperPhotoLine {
  start: number;
  end: number;
  rect: { x: number; y: number; width: number; height: number };
}

export interface HelperReply {
  ok?: boolean;
  error?: string;
  message?: string;
  text?: string;
  kind?: string;
  pages?: number;
  lines?: number | HelperPhotoLine[];
  characters?: number;
  average_confidence?: number;
  width?: number;
  height?: number;
  mime_type?: string;
  image_base64?: string;
  pdf?: string;
  png?: string;
  jpg?: string;
  rotated?: string;
  blank?: string;
  note?: string;
}

export class HelperTimeoutError extends Error {
  code = 'ocr_timeout' as const;
  constructor() {
    super('OCR timed out');
    this.name = 'HelperTimeoutError';
  }
}

export type HelperUnavailableReason = 'build_failed' | 'build_timeout' | 'helper_failed';

export class HelperUnavailableError extends Error {
  code = 'tool_unavailable' as const;
  reason: HelperUnavailableReason;
  constructor(reason: HelperUnavailableReason = 'helper_failed') {
    super(reason === 'build_timeout' ? 'Intake helper build timed out' : 'Intake helper unavailable');
    this.name = 'HelperUnavailableError';
    this.reason = reason;
  }
}

export interface HelperBuildOptions {
  bin?: string;
  sourcePath?: string;
  buildTimeoutMs?: number;
  swiftc?: string;
}

export interface RunHelperOptions extends HelperBuildOptions {
  timeoutMs: number;
}

function buildArgs(sourcePath: string, bin: string): string[] {
  return [
    '-O',
    sourcePath,
    '-o',
    bin,
    '-framework',
    'PDFKit',
    '-framework',
    'Vision',
    '-framework',
    'AppKit',
    '-framework',
    'ImageIO',
  ];
}

function tempOutputPath(bin: string): string {
  return join(
    dirname(bin),
    `.${basename(bin)}.${process.pid}.${Date.now()}.${Math.random().toString(36).slice(2)}.tmp`,
  );
}

function binaryFreshSync(bin: string, sourcePath: string): boolean {
  if (!existsSync(bin)) return false;
  try {
    accessSync(bin, constants.X_OK);
  } catch {
    return false;
  }
  if (!existsSync(sourcePath)) return true;
  return statSync(bin).mtimeMs >= statSync(sourcePath).mtimeMs;
}

/** CLI-only synchronous builder. Server request paths use the async builder. */
export function ensureIntakeBinary(): void {
  if (binaryFreshSync(BIN, SWIFT_SRC)) return;
  mkdirSync(dirname(BIN), { recursive: true });
  const tempBin = tempOutputPath(BIN);
  try {
    const result = spawnSync('swiftc', buildArgs(SWIFT_SRC, tempBin), {
      stdio: 'pipe',
      timeout: DEFAULT_HELPER_BUILD_TIMEOUT_MS,
      killSignal: 'SIGKILL',
      detached: process.platform !== 'win32',
      maxBuffer: MAX_BUILD_BUFFER,
      encoding: 'utf8',
    });
    if (result.error || result.status !== 0) {
      if (result.pid && process.platform !== 'win32') {
        try {
          process.kill(-result.pid, 'SIGKILL');
        } catch {
          // already exited
        }
      }
      const err = result.error as (NodeJS.ErrnoException & { killed?: boolean; signal?: string }) | undefined;
      if (
        err?.killed ||
        err?.signal === 'SIGKILL' ||
        err?.code === 'ETIMEDOUT' ||
        result.signal === 'SIGKILL'
      ) {
        throw new HelperUnavailableError('build_timeout');
      }
      throw new HelperUnavailableError('build_failed');
    }
    renameSync(tempBin, BIN);
  } catch (error) {
    rmSync(tempBin, { force: true });
    if (error instanceof HelperUnavailableError) throw error;
    throw new HelperUnavailableError('build_failed');
  }
}

export function runHelperSync(args: string[]): HelperReply {
  try {
    ensureIntakeBinary();
    const out = execFileSync(BIN, args, { encoding: 'utf8', maxBuffer: MAX_BUFFER });
    return JSON.parse(out) as HelperReply;
  } catch (error) {
    const err = error as { stdout?: string };
    if (err.stdout) {
      try {
        return JSON.parse(err.stdout) as HelperReply;
      } catch {
        // fall through
      }
    }
    return { ok: false, error: 'helper_failed', message: 'The local intake helper failed.' };
  }
}

class BuildTimeoutError extends Error {}

async function freshBinaryMtime(bin: string, sourcePath: string): Promise<number | null> {
  try {
    const binStat = await stat(bin);
    if (!binStat.isFile()) return null;
    await access(bin, constants.X_OK);
    const srcStat = await stat(sourcePath).catch(() => null);
    if (srcStat && binStat.mtimeMs < srcStat.mtimeMs) return null;
    return binStat.mtimeMs;
  } catch {
    return null;
  }
}

function killBuildProcess(child: ChildProcess): void {
  if (child.pid && process.platform !== 'win32') {
    try {
      // swiftc is a driver that spawns swift-frontend/ld. A negative PID
      // targets the whole process group so timeout leaves no orphans.
      process.kill(-child.pid, 'SIGKILL');
    } catch {
      // fall back to the direct child below
    }
  }
  try {
    child.kill('SIGKILL');
  } catch {
    // already exited
  }
}

function runBuildProcess(swiftc: string, args: string[], timeoutMs: number): Promise<void> {
  return new Promise<void>((resolvePromise, reject) => {
    let settled = false;
    let timer: ReturnType<typeof setTimeout>;
    // spawn (not execFile) so detached creates a real process group; swiftc
    // spawns swift-frontend/ld, and the timeout must kill the whole group.
    const child = spawn(swiftc, args, { stdio: 'ignore', detached: process.platform !== 'win32' });
    const finish = (error?: Error) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (error) reject(error);
      else resolvePromise();
    };
    child.once('error', (error) => finish(error));
    child.once('exit', (code, signal) => {
      if (code === 0) finish();
      else finish(new Error(`intake helper build failed (code=${code ?? 'null'}, signal=${signal ?? 'null'})`));
    });
    timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      killBuildProcess(child);
      reject(new BuildTimeoutError());
    }, timeoutMs);
  });
}

function runWarmupProcess(bin: string, imagePath: string, timeoutMs: number): Promise<void> {
  return new Promise<void>((resolvePromise, reject) => {
    let settled = false;
    let timer: ReturnType<typeof setTimeout>;
    let stdout = '';
    const child = spawn(bin, ['photo', imagePath], {
      stdio: ['ignore', 'pipe', 'ignore'],
      detached: process.platform !== 'win32',
    });
    child.stdout?.setEncoding('utf8');
    child.stdout?.on('data', (chunk: string) => {
      if (stdout.length < MAX_BUFFER) stdout += chunk;
    });
    child.once('error', () => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      reject(new HelperUnavailableError('build_failed'));
    });
    child.once('close', () => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      let parsed: HelperReply | null = null;
      try {
        parsed = JSON.parse(stdout) as HelperReply;
      } catch {
        // not a helper reply
      }
      // Accept only outcomes that prove Vision actually ran. A non-zero
      // exit is fine only when it is the expected ocr_empty result.
      if (parsed && (parsed.ok === true || parsed.error === 'ocr_empty')) resolvePromise();
      else reject(new HelperUnavailableError('build_failed'));
    });
    timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      killBuildProcess(child);
      reject(new BuildTimeoutError());
    }, timeoutMs);
  });
}

async function warmUpHelper(bin: string, timeoutMs: number): Promise<void> {
  const dir = await mkdtemp(join(tmpdir(), 'plainpaper-helper-warmup-'));
  const imagePath = join(dir, 'warmup.png');
  try {
    await writeFile(imagePath, Buffer.from(WARMUP_PNG_BASE64, 'base64'), { mode: 0o600 });
    await runWarmupProcess(bin, imagePath, timeoutMs);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

const pendingBuilds = new Map<string, Promise<void>>();
const warmedBinaries = new Map<string, number>();

/**
 * Build the helper asynchronously when missing or stale, then warm it once
 * per process (keyed by binary mtime) before the separate OCR timeout starts.
 * Concurrent callers for the same paths share one bounded child process.
 */
export function ensureIntakeBinaryAsync(opts: HelperBuildOptions = {}): Promise<void> {
  const bin = opts.bin ?? BIN;
  const sourcePath = opts.sourcePath ?? SWIFT_SRC;
  const swiftc = opts.swiftc ?? 'swiftc';
  const buildTimeoutMs = opts.buildTimeoutMs ?? DEFAULT_HELPER_BUILD_TIMEOUT_MS;
  const key = `${bin}\0${sourcePath}\0${swiftc}\0${buildTimeoutMs}`;
  const existing = pendingBuilds.get(key);
  if (existing) return existing;

  const pending = (async () => {
    const deadline = Date.now() + buildTimeoutMs;
    let mtime = await freshBinaryMtime(bin, sourcePath);
    if (mtime === null) {
      const tempBin = tempOutputPath(bin);
      try {
        await mkdir(dirname(bin), { recursive: true });
        await runBuildProcess(swiftc, buildArgs(sourcePath, tempBin), Math.max(1, deadline - Date.now()));
        await rename(tempBin, bin);
        const built = await stat(bin).catch(() => null);
        if (!built || !built.isFile()) throw new HelperUnavailableError('build_failed');
        await access(bin, constants.X_OK);
        mtime = built.mtimeMs;
      } catch (error) {
        if (error instanceof HelperUnavailableError) throw error;
        if (error instanceof BuildTimeoutError) throw new HelperUnavailableError('build_timeout');
        throw new HelperUnavailableError('build_failed');
      } finally {
        await rm(tempBin, { force: true });
      }
    }
    // A prebuilt or sync-built fresh binary has not been warmed in this
    // process yet; warm it before the OCR timeout starts.
    if (warmedBinaries.get(bin) === mtime) return;
    const remaining = deadline - Date.now();
    if (remaining <= 0) throw new HelperUnavailableError('build_timeout');
    try {
      await warmUpHelper(bin, remaining);
      warmedBinaries.set(bin, mtime);
    } catch (error) {
      if (error instanceof HelperUnavailableError) throw error;
      if (error instanceof BuildTimeoutError) throw new HelperUnavailableError('build_timeout');
      throw new HelperUnavailableError('build_failed');
    }
  })().finally(() => {
    pendingBuilds.delete(key);
  });

  pendingBuilds.set(key, pending);
  return pending;
}

export async function runHelperAsync(args: string[], opts: RunHelperOptions): Promise<HelperReply> {
  const bin = opts.bin ?? BIN;
  const needsBuild =
    opts.bin === undefined ||
    opts.sourcePath !== undefined ||
    opts.swiftc !== undefined ||
    opts.buildTimeoutMs !== undefined;
  if (needsBuild) {
    await ensureIntakeBinaryAsync({
      bin: opts.bin,
      sourcePath: opts.sourcePath,
      swiftc: opts.swiftc,
      buildTimeoutMs: opts.buildTimeoutMs,
    });
  }

  // The OCR timeout starts here, after the helper is available. Compilation
  // has its own bounded timeout in ensureIntakeBinaryAsync().
  return new Promise<HelperReply>((resolvePromise, reject) => {
    execFile(
      bin,
      args,
      {
        encoding: 'utf8',
        timeout: opts.timeoutMs,
        killSignal: 'SIGKILL',
        maxBuffer: MAX_BUFFER,
      },
      (error, stdout) => {
        if (error) {
          const err = error as NodeJS.ErrnoException & { killed?: boolean; signal?: string };
          if (err.killed || err.signal === 'SIGKILL' || err.code === 'ETIMEDOUT') {
            reject(new HelperTimeoutError());
            return;
          }
          if (typeof stdout === 'string' && stdout) {
            try {
              resolvePromise(JSON.parse(stdout) as HelperReply);
              return;
            } catch {
              // fall through
            }
          }
          reject(new HelperUnavailableError('helper_failed'));
          return;
        }
        try {
          resolvePromise(JSON.parse(stdout) as HelperReply);
        } catch {
          reject(new HelperUnavailableError('helper_failed'));
        }
      },
    );
  });
}
