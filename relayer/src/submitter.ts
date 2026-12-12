import { execFile as execFileCallback } from "node:child_process";
import { readFile } from "node:fs/promises";
import { promisify } from "node:util";
import type { DataKind, DataPoint } from "./types.ts";

export const FEED_PKG_PATH = "gno.land/r/g15m4r7j2udel0ayxnvg77e5gesqjvqs4rna8plc/feed";
export const GNOKEY_REMOTE = "https://rpc.onyx.testnets.gno.land:443";
export const GNOKEY_CHAIN_ID = "onyx-1";
export const GNOKEY_GAS_FEE = "100000ugnot";
export const GNOKEY_BIN = "gnokey";

export type SubmitMode = "dry" | "broadcast";

export interface ExecResult {
  stdout: string;
  stderr: string;
}

export type ExecFn = (argv: readonly string[], password: string) => Promise<ExecResult>;

export interface SubmitOptions {
  gasWanted: string;
  gasFee?: string;
  keyName: string;
  mode: SubmitMode;
  gnokeyCmd?: readonly string[];
  attempts?: number;
  sleep?: (ms: number) => Promise<void>;
}

export function funcNameFor(kind: DataKind): "SubmitPrice" | "SubmitResult" {
  return kind === "price" ? "SubmitPrice" : "SubmitResult";
}

// Mirrors the feed realm signatures SubmitPrice(symbol string, value int64,
// decimals uint8) and SubmitResult(matchID string, outcome string).
export function callArgsFor(point: DataPoint): string[] {
  if (point.kind === "price") return [point.key, point.value, String(point.decimals ?? 0)];
  return [point.key, point.value];
}

// gnokey takes one -args flag per positional argument: its StringArr flag type
// appends raw values, so a single JSON array string would arrive as one
// argument and fail realm type decoding. In dry mode -simulate only makes
// gnokey simulate without broadcasting; broadcast mode signs, simulates with
// test and broadcasts, matching the verified scripts/lifecycle-onyx.sh flow.
export function buildArgv(point: DataPoint, options: SubmitOptions): string[] {
  const command = options.gnokeyCmd === undefined || options.gnokeyCmd.length === 0
    ? [GNOKEY_BIN]
    : [...options.gnokeyCmd];
  const argv: string[] = [
    ...command,
    "maketx",
    "call",
    "-pkgpath",
    FEED_PKG_PATH,
    "-func",
    funcNameFor(point.kind),
  ];
  for (const arg of callArgsFor(point)) {
    argv.push("-args", arg);
  }
  argv.push(
    "-remote",
    GNOKEY_REMOTE,
    "-chainid",
    GNOKEY_CHAIN_ID,
    "-gas-wanted",
    options.gasWanted,
    "-gas-fee",
    options.gasFee ?? GNOKEY_GAS_FEE,
  );
  if (options.mode === "broadcast") argv.push("-broadcast", "-simulate", "test");
  else argv.push("-simulate", "only");
  argv.push("-insecure-password-stdin=true", options.keyName);
  return argv;
}

export function commandString(argv: readonly string[]): string {
  return argv.join(" ");
}

// Strips carriage returns so Windows line endings do not corrupt the
// password; the trailing newline acts as the stdin line terminator.
export function readPasswordFile(path: string): Promise<string> {
  return readFile(path, "utf8").then(raw => raw.replace(/\r/g, ""));
}

const execFilePromise = promisify(execFileCallback);

// The host reaches the chain through a link that fails about one call in ten,
// and the failure shows up as a name lookup, an unreachable route, or a reset
// read. None of those mean the realm rejected anything, so the call is worth
// repeating. A realm rejection, by contrast, is a decision and repeating it
// would only waste gas.
const TRANSIENT_FAILURE = /no such host|network is unreachable|could not resolve|connection reset|connection refused|read tcp|write tcp|i\/o timeout|timed out|ECONNRESET|ETIMEDOUT|EOF/i;

export function isTransientFailure(message: string): boolean {
  return TRANSIENT_FAILURE.test(message);
}

export interface RetryOptions {
  attempts?: number;
  sleep?: (ms: number) => Promise<void>;
}

export async function withTransientRetry<T>(
  task: () => Promise<T>,
  options: RetryOptions = {},
): Promise<T> {
  const attempts = options.attempts ?? 3;
  const sleep = options.sleep ?? ((ms: number) => new Promise<void>(resolve => setTimeout(resolve, ms)));
  let lastError: unknown;
  for (let attempt = 1; attempt <= attempts; attempt += 1) {
    try {
      return await task();
    } catch (error) {
      lastError = error;
      const detail = error instanceof Error
        ? `${error.message} ${String((error as Error & { stderr?: string }).stderr ?? "")}`
        : String(error);
      if (!isTransientFailure(detail) || attempt === attempts) break;
      await sleep(2000 * attempt);
    }
  }
  throw lastError;
}

async function defaultExec(argv: readonly string[], password: string): Promise<ExecResult> {
  const bin = argv[0];
  if (bin === undefined) throw new Error("empty gnokey argv");
  const pending = execFilePromise(bin, [...argv.slice(1)], {
    encoding: "utf8",
    maxBuffer: 4 * 1024 * 1024,
    windowsHide: true,
  });
  // gnokey may exit before reading stdin, for example on bad flags: swallow
  // the resulting EPIPE so the exec error itself stays the failure reason.
  pending.child.stdin?.on("error", () => {});
  pending.child.stdin?.write(password);
  pending.child.stdin?.end();
  return pending;
}

export interface SubmitOutcome {
  mode: SubmitMode;
  executed: boolean;
  argv: string[];
  stdout?: string;
  stderr?: string;
}

export class GnokeySubmitter {
  constructor(private readonly options: SubmitOptions & { exec?: ExecFn }) {}

  buildArgv(point: DataPoint): string[] {
    return buildArgv(point, this.options);
  }

  async submit(point: DataPoint, password?: string): Promise<SubmitOutcome> {
    const argv = this.buildArgv(point);
    if (this.options.mode === "dry") {
      return { mode: "dry", executed: false, argv };
    }
    if (password === undefined) throw new Error("broadcast mode requires the key password");
    const exec = this.options.exec ?? defaultExec;
    const { stdout, stderr } = await withTransientRetry(() => exec(argv, password), {
      attempts: this.options.attempts,
      sleep: this.options.sleep,
    });
    return { mode: "broadcast", executed: true, argv, stdout, stderr };
  }
}
