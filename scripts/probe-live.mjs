#!/usr/bin/env node
// Scratch probe: prove the five published paths resolve on-chain and the realm answers a view.
const ROOT = "https://rpc.onyx.testnets.gno.land:443";
const ADDR = "g15m4r7j2udel0ayxnvg77e5gesqjvqs4rna8plc";
const PATHS = [
  `gno.land/p/${ADDR}/vinalize`,
  `gno.land/r/${ADDR}/feed`,
  `gno.land/r/${ADDR}/vinalize`,
  `gno.land/r/${ADDR}/vinalize_host`,
  `gno.land/r/${ADDR}/resolver_counter`,
];
const REALM = `gno.land/r/${ADDR}/vinalize`;

function url(path, data) {
  const encoded = Buffer.from(data, "utf8").toString("base64");
  return `${ROOT}/abci_query?path=%22${encodeURIComponent(path)}%22&data=%22${encodeURIComponent(encoded)}%22`;
}

async function query(path, data, label) {
  const response = await fetch(url(path, data), { headers: { accept: "application/json" } });
  if (!response.ok) throw new Error(`${label}: HTTP ${response.status}`);
  const payload = await response.json();
  const base = payload?.result?.response?.ResponseBase;
  if (!base) throw new Error(`${label}: missing ResponseBase`);
  const error = base.Error ?? base.error ?? null;
  const code = base.Code ?? base.code;
  if (error !== null || (code !== undefined && code !== 0 && code !== "0") || base.Log) {
    throw new Error(`${label}: ${error ?? base.Log ?? `code ${code}`}`);
  }
  return base.Data;
}

function decode(raw) {
  let text = Buffer.from(raw, "base64").toString("utf8").trim();
  for (let i = 0; i < 6; i += 1) {
    let changed = false;
    if (text.startsWith("(") && text.endsWith(")")) {
      text = text.slice(1, -1).trim();
      changed = true;
    }
    const quoted = text.match(/^"(?:[^"\\]|\\.)*"/);
    if (quoted) {
      text = JSON.parse(quoted[0]).trim();
      changed = true;
    }
    if (!changed) break;
  }
  return text;
}

async function main() {
  const status = await (await fetch(`${ROOT}/status`)).json();
  console.log(`network=${status?.result?.node_info?.network} height=${status?.result?.sync_info?.latest_block_height}`);
  for (const path of PATHS) {
    const listing = Buffer.from(await query("vm/qfile", path, path), "base64").toString("utf8").trim();
    console.log(`LIVE ${path} :: ${listing.split(/\r?\n/).join(" ")}`);
  }
  console.log(`stats ${decode(await query("vm/qeval", `${REALM}.GetProtocolStatsJSON()`, "stats"))}`);
  console.log(`markets ${decode(await query("vm/qeval", `${REALM}.GetMarketsJSON()`, "markets"))}`);
}

main().catch((error) => {
  console.error(`PROBE-FAILED ${error.message}`);
  process.exitCode = 1;
});
