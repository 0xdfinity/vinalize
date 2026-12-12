import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import {
  buildArgv,
  commandString,
  FEED_PKG_PATH,
  GNOKEY_CHAIN_ID,
  GNOKEY_GAS_FEE,
  GNOKEY_REMOTE,
  GnokeySubmitter,
  readPasswordFile,
  withTransientRetry,
  isTransientFailure,
} from "../src/submitter.ts";
import type { ExecResult } from "../src/submitter.ts";

const PRICE_POINT = { key: "BTC", kind: "price" as const, value: "9123456", decimals: 2 };

describe("buildArgv", () => {
  it("builds the exact dry mode argv with simulate only", () => {
    const argv = buildArgv(PRICE_POINT, { gasWanted: "2000000", keyName: "vinalize-relayer", mode: "dry" });
    expect(argv).toEqual([
      "gnokey",
      "maketx",
      "call",
      "-pkgpath",
      FEED_PKG_PATH,
      "-func",
      "SubmitPrice",
      "-args",
      "BTC",
      "-args",
      "9123456",
      "-args",
      "2",
      "-remote",
      GNOKEY_REMOTE,
      "-chainid",
      GNOKEY_CHAIN_ID,
      "-gas-wanted",
      "2000000",
      "-gas-fee",
      GNOKEY_GAS_FEE,
      "-simulate",
      "only",
      "-insecure-password-stdin=true",
      "vinalize-relayer",
    ]);
  });

  it("builds the exact broadcast mode argv with broadcast and simulate test", () => {
    const argv = buildArgv(PRICE_POINT, { gasWanted: "7777", keyName: "vinalize-relayer", mode: "broadcast" });
    expect(argv).toEqual([
      "gnokey",
      "maketx",
      "call",
      "-pkgpath",
      FEED_PKG_PATH,
      "-func",
      "SubmitPrice",
      "-args",
      "BTC",
      "-args",
      "9123456",
      "-args",
      "2",
      "-remote",
      GNOKEY_REMOTE,
      "-chainid",
      GNOKEY_CHAIN_ID,
      "-gas-wanted",
      "7777",
      "-gas-fee",
      GNOKEY_GAS_FEE,
      "-broadcast",
      "-simulate",
      "test",
      "-insecure-password-stdin=true",
      "vinalize-relayer",
    ]);
  });

  it("always places the key name last", () => {
    for (const mode of ["dry", "broadcast"] as const) {
      const argv = buildArgv(PRICE_POINT, { gasWanted: "1", keyName: "k", mode });
      expect(argv.at(-1)).toBe("k");
    }
  });

  it("never puts a password into the argv", () => {
    for (const mode of ["dry", "broadcast"] as const) {
      const argv = buildArgv(PRICE_POINT, { gasWanted: "1", keyName: "vinalize-relayer", mode });
      expect(argv.join(" ")).not.toContain("hunter2");
    }
  });

  it("targets SubmitResult with match id and outcome for result points", () => {
    const argv = buildArgv({ key: "epl-liv-sun-2026-12-02", kind: "result", value: "home" }, {
      gasWanted: "2000000",
      keyName: "vinalize-relayer",
      mode: "dry",
    });
    expect(argv).toContain("SubmitResult");
    expect(argv.filter(a => a === "-args")).toHaveLength(2);
    expect(argv).toEqual(
      expect.arrayContaining(["-args", "epl-liv-sun-2026-12-02", "-args", "home"]),
    );
    expect(argv).not.toContain("SubmitPrice");
  });

  it("defaults missing decimals to zero for prices", () => {
    const argv = buildArgv({ key: "BTC", kind: "price", value: "5" }, {
      gasWanted: "2000000",
      keyName: "k",
      mode: "dry",
    });
    const index = argv.indexOf("-args", argv.indexOf("-args", argv.indexOf("-args") + 1) + 1);
    expect(argv[index + 1]).toBe("0");
  });

  it("renders a copyable command string", () => {
    const argv = buildArgv(PRICE_POINT, { gasWanted: "2000000", keyName: "vinalize-relayer", mode: "dry" });
    expect(commandString(argv).startsWith("gnokey maketx call -pkgpath ")).toBe(true);
  });

  it("uses the configured gas fee", () => {
    const argv = buildArgv(PRICE_POINT, {
      gasWanted: "6000000",
      gasFee: "30000ugnot",
      keyName: "vinalize-relayer",
      mode: "broadcast",
    });
    const index = argv.indexOf("-gas-fee");
    expect(argv.slice(index, index + 2)).toEqual(["-gas-fee", "30000ugnot"]);
  });

  it("falls back to the shared gas fee constant", () => {
    const argv = buildArgv(PRICE_POINT, { gasWanted: "6000000", keyName: "vinalize-relayer", mode: "broadcast" });
    expect(argv[argv.indexOf("-gas-fee") + 1]).toBe(GNOKEY_GAS_FEE);
  });
});

describe("GnokeySubmitter", () => {
  it("does not execute anything in dry mode", async () => {
    const exec = vi.fn();
    const submitter = new GnokeySubmitter({ gasWanted: "2000000", keyName: "vinalize-relayer", mode: "dry", exec });
    const outcome = await submitter.submit(PRICE_POINT, "hunter2");
    expect(outcome.executed).toBe(false);
    expect(outcome.mode).toBe("dry");
    expect(exec).not.toHaveBeenCalled();
  });

  it("executes via execFile in broadcast mode and feeds the password through stdin", async () => {
    const exec = vi.fn(async (_argv: readonly string[], _password: string) => ({
      stdout: "OK!\nHEIGHT: 42\n",
      stderr: "warn",
    }));
    const submitter = new GnokeySubmitter({ gasWanted: "2000000", keyName: "vinalize-relayer", mode: "broadcast", exec });
    const outcome = await submitter.submit(PRICE_POINT, "hunter2");
    expect(outcome.executed).toBe(true);
    expect(outcome.mode).toBe("broadcast");
    expect(outcome.stdout).toContain("HEIGHT: 42");
    expect(outcome.stderr).toBe("warn");
    expect(exec).toHaveBeenCalledTimes(1);
    expect(exec.mock.calls[0]?.[1]).toBe("hunter2");
    const execArgv = exec.mock.calls[0]?.[0] ?? [];
    expect(execArgv).toEqual(outcome.argv);
    expect(execArgv.join(" ")).not.toContain("hunter2");
    expect(execArgv[0]).toBe("gnokey");
  });

  it("refuses to broadcast without a password", async () => {
    const exec = vi.fn();
    const submitter = new GnokeySubmitter({ gasWanted: "2000000", keyName: "vinalize-relayer", mode: "broadcast", exec });
    await expect(submitter.submit(PRICE_POINT)).rejects.toThrow(/password/);
    expect(exec).not.toHaveBeenCalled();
  });
});

describe("readPasswordFile", () => {
  it("reads the password and strips carriage returns", async () => {
    const dir = await mkdtemp(join(tmpdir(), "vinalize-relayer-test-"));
    try {
      const file = join(dir, "password.txt");
      await writeFile(file, "s3cr3t\r\n", "utf8");
      await expect(readPasswordFile(file)).resolves.toBe("s3cr3t\n");
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});

describe("gnokey command wrapper", () => {
  it("puts the wrapper tokens first and keeps every gnokey argument", () => {
    const argv = buildArgv(PRICE_POINT, {
      gasWanted: "2000000",
      keyName: "vinalize-relayer",
      mode: "dry",
      gnokeyCmd: ["wsl.exe", "-e", "/usr/local/bin/gnokey"],
    });
    expect(argv.slice(0, 3)).toEqual(["wsl.exe", "-e", "/usr/local/bin/gnokey"]);
    expect(argv[3]).toBe("maketx");
    expect(argv).toContain("SubmitPrice");
    expect(argv).toContain("vinalize-relayer");
    expect(argv).not.toContain("gnokey");
  });

  it("spawns the wrapper binary with the gnokey arguments", async () => {
    const exec = vi.fn(async (argv: readonly string[]) => ({ stdout: "OK!\n", stderr: "" }));
    const submitter = new GnokeySubmitter({
      gasWanted: "2000000",
      keyName: "vinalize-relayer",
      mode: "broadcast",
      gnokeyCmd: ["wsl.exe", "-e", "/usr/local/bin/gnokey"],
      exec,
    });
    const outcome = await submitter.submit(PRICE_POINT, "hunter2");
    expect(outcome.argv[0]).toBe("wsl.exe");
    expect(outcome.argv[1]).toBe("-e");
    const callArgv = exec.mock.calls[0]?.[0] as string[];
    expect(callArgv.slice(0, 3)).toEqual(["wsl.exe", "-e", "/usr/local/bin/gnokey"]);
    expect(callArgv.join(" ")).not.toContain("hunter2");
  });
});


describe("transient broadcast failures", () => {
  it("recognizes the failure modes seen against Onyx", () => {
    expect(isTransientFailure("lookup rpc.onyx.testnets.gno.land: no such host")).toBe(true);
    expect(isTransientFailure("dial tcp: network is unreachable")).toBe(true);
    expect(isTransientFailure("read tcp 172.31.123.227:49334->104.20.18.193:443: connection reset")).toBe(true);
    expect(isTransientFailure("i/o timeout")).toBe(true);
  });

  it("leaves realm rejections alone", () => {
    expect(isTransientFailure("deliver transaction failed: out of gas error")).toBe(false);
    expect(isTransientFailure("insufficient funds")).toBe(false);
    expect(isTransientFailure("unauthorized: not a submitter")).toBe(false);
  });

  it("retries a transient failure and returns the eventual result", async () => {
    const sleeps: number[] = [];
    let calls = 0;
    const result = await withTransientRetry(async () => {
      calls += 1;
      if (calls < 3) throw new Error("no such host");
      return "ok";
    }, { attempts: 3, sleep: async (ms: number) => { sleeps.push(ms); } });
    expect(result).toBe("ok");
    expect(calls).toBe(3);
    expect(sleeps).toEqual([2000, 4000]);
  });

  it("stops at the attempt limit", async () => {
    let calls = 0;
    await expect(withTransientRetry(async () => {
      calls += 1;
      throw new Error("network is unreachable");
    }, { attempts: 2, sleep: async () => {} })).rejects.toThrow("network is unreachable");
    expect(calls).toBe(2);
  });

  it("never retries a rejection the realm would reject anyway", async () => {
    let calls = 0;
    await expect(withTransientRetry(async () => {
      calls += 1;
      throw new Error("out of gas error");
    }, { attempts: 3, sleep: async () => {} })).rejects.toThrow("out of gas error");
    expect(calls).toBe(1);
  });

  it("submit retries a transient exec failure before giving up the point", async () => {
    const exec = vi.fn(async (argv: readonly string[]): Promise<ExecResult> => {
      if (exec.mock.calls.length < 2) throw new Error("Command failed: read tcp: connection reset");
      return { stdout: "OK!\n", stderr: "" };
    });
    const submitter = new GnokeySubmitter({
      gasWanted: "6000000",
      keyName: "vinalize-relayer",
      mode: "broadcast",
      exec,
      sleep: async () => {},
    });
    const outcome = await submitter.submit(PRICE_POINT, "hunter2");
    expect(exec).toHaveBeenCalledTimes(2);
    expect(outcome.stdout).toBe("OK!\n");
  });
});
