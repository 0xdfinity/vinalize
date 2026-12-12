#!/usr/bin/env node
// Reads the board the battle driver has to work against: the chain height it
// must clear before settling, the id the next market will take, and which
// markets the battle wallet owns. Everything comes from the realm so a rerun
// finds the markets the last run left open instead of guessing at ids.
import { readFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const configPath = process.argv[2] ?? join(repoRoot, "deployment/onyx.json");
const creator = process.argv[3] ?? "";

function abciUrl(root, path, data) {
  const encoded = Buffer.from(data, "utf8").toString("base64");
  return `${root}/abci_query?path=%22${encodeURIComponent(path)}%22&data=%22${encodeURIComponent(encoded)}%22`;
}

function unwrap(raw) {
  let text = Buffer.from(raw, "base64").toString("utf8").trim();
  for (let step = 0; step < 6; step += 1) {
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

// Onyx reads blip from this host often enough to be expected, and a dropped
// read stops the battle driver from knowing what it is signing against, so
// every read retries with a backoff before the run is told the board is dark.
async function retry(label, work) {
  let last = new Error("unreachable");
  for (let attempt = 1; attempt <= 4; attempt += 1) {
    try {
      return await work();
    } catch (error) {
      last = error;
      if (attempt < 4) await new Promise((done) => setTimeout(done, 2500 * attempt));
    }
  }
  throw new Error(`${label}: ${last.message}`);
}

async function query(root, path, data) {
  const response = await fetch(abciUrl(root, path, data), {
    headers: { accept: "application/json" },
    signal: AbortSignal.timeout(20_000),
  });
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  const payload = await response.json();
  const base = payload?.result?.response?.ResponseBase;
  if (!base) throw new Error("missing ResponseBase");
  const error = base.Error ?? base.error ?? null;
  const code = base.Code ?? base.code;
  if (error !== null || base.Log || (code !== undefined && code !== 0 && code !== "0")) {
    throw new Error(error ?? base.Log ?? `code ${code}`);
  }
  return unwrap(base.Data);
}

async function main() {
  const config = JSON.parse(await readFile(configPath, "utf8"));
  const root = config.rpcUrl.replace(/\/+$/, "");
  const realm = config.realmPath;
  const board = await retry("markets", async () =>
    JSON.parse(await query(root, "vm/qeval", `${realm}.GetMarketsJSON()`)).markets,
  );
  const status = await retry("height", async () =>
    (await fetch(`${root}/status`, { signal: AbortSignal.timeout(20_000) })).json(),
  );
  const height = status?.result?.sync_info?.latest_block_height;
  if (!/^\d+$/.test(String(height))) throw new Error("chain height unreadable");

  const ids = board.map((market) => Number(market.id));
  const owned = board
    .filter((market) => creator === "" || market.creator === creator)
    .sort((a, b) => Number(a.id) - Number(b.id));

  console.log(`height\t${height}`);
  console.log(`next_market_id\t${(ids.length ? Math.max(...ids) : 0) + 1}`);
  for (const market of owned) {
    const state = market.status === "open" ? "open" : market.status;
    console.log(`${state}\t${market.id}\t${market.closeHeight}\t${market.resolver?.kind ?? "?"}`);
  }
}

main().catch((error) => {
  console.error(`BOARD-FAILED ${error.message}`);
  process.exitCode = 1;
});
