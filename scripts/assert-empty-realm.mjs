#!/usr/bin/env node

const DEFAULT_RPC = "https://rpc.onyx.testnets.gno.land:443";
const TIMEOUT_MS = 15_000;

function isObject(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function decodeQeval(data) {
  let text = Buffer.from(data, "base64").toString("utf8").trim();
  for (let index = 0; index < 6; index += 1) {
    const previous = text;
    if (text.startsWith("(") && text.endsWith(")")) text = text.slice(1, -1).trim();
    const quoted = text.match(/^"(?:[^"\\]|\\.)*"/);
    if (quoted) text = JSON.parse(quoted[0]).trim();
    if (text === previous) break;
  }
  return JSON.parse(text);
}

function abciFailure(base) {
  const error = base.Error ?? base.error ?? null;
  const log = base.Log ?? base.log ?? "";
  const code = base.Code ?? base.code;
  const parts = [];
  if (typeof error === "string" && error !== "") parts.push(error);
  else if (isObject(error)) {
    const detail = error.message || error["@type"];
    if (detail) parts.push(String(detail));
  }
  if (log !== "") parts.push(String(log));
  if (parts.length === 0) parts.push(`ABCI code ${code}`);
  return parts.join(": ");
}

async function main() {
  const realmPath = process.argv[2];
  const remote = process.argv[3] ?? process.env.GNO_REMOTE ?? DEFAULT_RPC;
  if (!realmPath || !realmPath.startsWith("gno.land/r/")) {
    console.error("usage: node scripts/assert-empty-realm.mjs gno.land/r/... [rpc-url]");
    process.exitCode = 2;
    return;
  }

  try {
    const root = new URL(remote);
    if (root.protocol !== "https:" && root.protocol !== "http:") throw new Error("invalid RPC protocol");
    const data = Buffer.from(`${realmPath}.GetMarketsJSON()`, "utf8").toString("base64");
    const base = root.toString().replace(/\/+$/, "");
    const url = `${base}/abci_query?path=%22${encodeURIComponent("vm/qeval")}%22&data=%22${encodeURIComponent(data)}%22`;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
    let payload;
    try {
      const response = await fetch(url, { headers: { accept: "application/json" }, signal: controller.signal });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      payload = await response.json();
    } finally {
      clearTimeout(timer);
    }

    const responseBase = payload?.result?.response?.ResponseBase;
    if (!isObject(responseBase)) throw new Error("missing ResponseBase");
    const error = responseBase.Error ?? responseBase.error ?? null;
    const code = responseBase.Code ?? responseBase.code;
    const log = responseBase.Log ?? responseBase.log ?? "";
    if (error !== null || (code !== undefined && code !== 0 && code !== "0") || log !== "") {
      throw new Error(abciFailure(responseBase));
    }
    const view = decodeQeval(responseBase.Data);
    if (!isObject(view) || !Array.isArray(view.markets)) throw new Error("GetMarketsJSON did not return a markets array");
    if (view.markets.length !== 0) {
      console.error(`${realmPath} is not empty: ${view.markets.length} markets`);
      process.exitCode = 1;
      return;
    }
    console.log(JSON.stringify({ ok: true, realmPath, markets: 0 }));
  } catch (error) {
    console.error(`cannot confirm empty realm ${realmPath}: ${error.message}`);
    process.exitCode = 2;
  }
}

main();
