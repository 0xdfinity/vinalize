#!/usr/bin/env node

// Two modes, one transport. The default and --pending forms are the pre-flight
// for scripts/init-feed-onyx.sh: they refuse to sign anything once the feed
// already has a submitter, because the admin seat that adds one is permanent.
// --expect is the proof asked for afterwards, that the address the run just
// registered is really the one the realm now accepts.

const DEFAULT_RPC = "https://rpc.onyx.testnets.gno.land:443";
const DEFAULT_FEED_PATH = "gno.land/r/g15m4r7j2udel0ayxnvg77e5gesqjvqs4rna8plc/feed";
const TIMEOUT_MS = 15_000;
const ADDRESS = /\b(g1[0-9a-z]{38})\b/g;

function isObject(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function unwrap(raw) {
  let text = String(raw).trim();
  for (let index = 0; index < 6; index += 1) {
    const previous = text;
    if (text.startsWith("(") && text.endsWith(")")) text = text.slice(1, -1).trim();
    const quoted = text.match(/^"(?:[^"\\]|\\.)*"/);
    if (quoted) text = JSON.parse(quoted[0]).trim();
    if (text === previous) break;
  }
  return text;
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

export function submittersOf(text) {
  return [...String(text).matchAll(ADDRESS)].map((match) => match[1]);
}

async function querySubmitters(feedPath, remote) {
  const root = new URL(remote);
  if (root.protocol !== "https:" && root.protocol !== "http:") throw new Error("invalid RPC protocol");
  const data = Buffer.from(`${feedPath}.GetSubmitters()`, "utf8").toString("base64");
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
  return submittersOf(unwrap(Buffer.from(responseBase.Data ?? "", "base64").toString("utf8")));
}

async function main() {
  const positional = process.argv.slice(2).filter((value) => !value.startsWith("--"));
  const flags = process.argv.slice(2).filter((value) => value.startsWith("--"));
  if (flags.length > 1) {
    console.error("use either --pending or --expect, not both");
    process.exitCode = 2;
    return;
  }
  const feedPath = positional[0] ?? DEFAULT_FEED_PATH;
  const remote = positional[1] ?? process.env.GNO_REMOTE ?? DEFAULT_RPC;
  const flag = flags[0];
  const submitter = flag ? positional[2] : undefined;
  if (!feedPath.startsWith("gno.land/r/")) {
    console.error(
      "usage: node scripts/assert-feed-open.mjs [gno.land/r/.../feed] [rpc-url] [--pending <addr> | --expect <addr>]",
    );
    process.exitCode = 2;
    return;
  }
  if (submitter !== undefined && !/^g1[0-9a-z]{38}$/.test(submitter)) {
    console.error(`submitter is not a wallet address: ${submitter}`);
    process.exitCode = 2;
    return;
  }

  try {
    const submitters = await querySubmitters(feedPath, remote);
    if (flag === "--expect") {
      if (!submitters.includes(submitter)) {
        console.error(`${submitter} is not a registered submitter of ${feedPath}`);
        process.exitCode = 1;
        return;
      }
      console.log(JSON.stringify({ ok: true, feedPath, registered: submitter, submitters }));
      return;
    }
    if (submitters.length > 0) {
      console.error(`${feedPath} already has submitters: ${submitters.join(", ")}`);
      process.exitCode = 1;
      return;
    }
    console.log(JSON.stringify({ ok: true, feedPath, submitters: 0, pendingSubmitter: submitter ?? null }));
  } catch (error) {
    console.error(`cannot confirm an open feed ${feedPath}: ${error.message}`);
    process.exitCode = 2;
  }
}

if (process.argv[1] && process.argv[1].endsWith("assert-feed-open.mjs")) main();
