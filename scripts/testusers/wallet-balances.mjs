#!/usr/bin/env node
// One line per test wallet: name, address, ugnot. The battle driver and the
// funding pass both act on this, so it reads the chain rather than a cache.
import { readFile } from "node:fs/promises";

const root = (process.env.TEST_USERS_REMOTE ?? "https://rpc.onyx.testnets.gno.land:443").replace(/\/+$/, "");
const walletPath = process.argv[2] ?? "scripts/testusers/wallets.txt";
const names = process.argv[3] ?? "testuser";

const wallets = (await readFile(walletPath, "utf8"))
  .split(/\r?\n/)
  .map((line) => line.trim())
  .filter((line) => /^g1[0-9a-z]+$/.test(line));

async function held(address) {
  const url = `${root}/abci_query?path=%22bank%2Fbalances%2F${address}%22&data=%22%22`;
  const response = await fetch(url, { headers: { accept: "application/json" }, signal: AbortSignal.timeout(20_000) });
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  const payload = await response.json();
  const data = payload?.result?.response?.ResponseBase?.Data ?? "";
  const text = Buffer.from(data, "base64").toString("utf8").replace(/"/g, "");
  const coin = text.split(",").find((entry) => entry.endsWith("ugnot"));
  return coin ? coin.replace("ugnot", "") : "0";
}

const rows = [];
for (const [index, address] of wallets.entries()) {
  const label = `${names}${String(index + 1).padStart(2, "0")}`;
  let amount = "error";
  for (let attempt = 1; attempt <= 3; attempt += 1) {
    try {
      amount = await held(address);
      break;
    } catch {
      if (attempt === 3) amount = "unreadable";
      else await new Promise((done) => setTimeout(done, 1_500 * attempt));
    }
  }
  rows.push({ label, address, amount });
  console.log(`${label}\t${address}\t${amount}`);
}

const funded = rows.filter((row) => BigInt(row.amount === "unreadable" || row.amount === "error" ? "0" : row.amount) >= 3_000_000n).length;
console.log(`\n${funded} of ${rows.length} wallets hold at least 3 GNOT`);
