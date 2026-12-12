#!/usr/bin/env node

const DEFAULT_RPC = "https://rpc.onyx.testnets.gno.land:443";
const TIMEOUT_MS = 15_000;

const realmPath = process.argv[2];
const remote = process.env.GNO_REMOTE ?? DEFAULT_RPC;

function isObject(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function classify(payload) {
  const base = payload?.result?.response?.ResponseBase;
  if (!isObject(base)) return "unknown";
  const error = base.Error ?? base.error ?? null;
  const errorType = typeof error === "string" ? error : isObject(error) ? error["@type"] : null;
  const log = base.Log ?? base.log;
  const code = base.Code ?? base.code;
  const success = error === null && (code === undefined || code === 0 || code === "0");
  if (success && (log === undefined || log === "")) return "deployed";
  // The RPC wraps the message in a multi-line diagnostic ("--= Error =--",
  // Msg Traces, Stack Trace), so the sentence is matched as a substring that
  // still names this exact realm path.
  if (
    errorType === "/vm.InvalidPackageError" &&
    typeof log === "string" &&
    log.includes(`package "${realmPath}" is not available`)
  ) {
    return "available";
  }
  return "unknown";
}

function remoteUrl() {
  const root = new URL(remote);
  if (root.protocol !== "https:" && root.protocol !== "http:") throw new Error("invalid RPC protocol");
  const data = Buffer.from(realmPath, "utf8").toString("base64");
  const base = root.toString().replace(/\/+$/, "");
  return `${base}/abci_query?path=%22vm%2Fqfile%22&data=%22${encodeURIComponent(data)}%22`;
}

async function main() {
  if (!realmPath || !realmPath.startsWith("gno.land/r/")) {
    console.error("usage: node scripts/check-realm-available.mjs gno.land/r/...");
    process.exitCode = 2;
    return;
  }

  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
    let payload;
    try {
      const response = await fetch(remoteUrl(), {
        headers: { accept: "application/json" },
        signal: controller.signal,
      });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      payload = await response.json();
    } finally {
      clearTimeout(timer);
    }

    const state = classify(payload);
    if (state === "deployed") {
      console.error(`${realmPath} is already deployed`);
      process.exitCode = 1;
      return;
    }
    if (state === "available") {
      console.log(`${realmPath} is available`);
      process.exitCode = 0;
      return;
    }
    throw new Error("unexpected ABCI response");
  } catch (error) {
    console.error(`cannot determine availability for ${realmPath}: ${error.message}`);
    process.exitCode = 2;
  }
}

main();
