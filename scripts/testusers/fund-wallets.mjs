#!/usr/bin/env node

// Claims Onyx testnet GNOT from the public faucet for the generated test
// wallets. Claims are plain HTTP requests (no key material involved), spaced
// out because the faucet rate-limits by source IP.
import { readFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const FAUCET = process.env.TEST_USERS_FAUCET_URL ?? "https://faucet.onyx.testnets.gno.land";
const WALLET_LIST_FILE = process.env.TEST_USERS_WALLET_FILE
  ?? resolve(dirname(fileURLToPath(import.meta.url)), "..", "testusers", "wallets.txt");
const CLAIM_TIMEOUT_MS = 30_000;
const RETRY_DELAYS_MS = (process.env.TEST_USERS_RETRY_DELAYS_MS ?? "30000,60000,120000,300000")
  .split(",")
  .map((value) => Number.parseInt(value, 10))
  .filter((value) => Number.isFinite(value) && value > 0);

function fail(message) {
  console.error(message);
  process.exitCode = 1;
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function requestJson(url, options) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), CLAIM_TIMEOUT_MS);
  try {
    const response = await fetch(url, options);
    const text = await response.text();
    let payload = null;
    try {
      payload = JSON.parse(text);
    } catch {
      payload = null;
    }
    return { status: response.status, text, payload };
  } finally {
    clearTimeout(timer);
  }
}

async function walletAddresses() {
  const text = await readFile(WALLET_LIST_FILE, "utf8");
  const addresses = text.split(/\r?\n/).map((line) => line.trim()).filter((line) => /^g1[0-9a-z]+$/.test(line));
  if (addresses.length === 0) throw new Error(`no addresses in ${WALLET_LIST_FILE}`);
  return addresses;
}

async function claim(address) {
  for (let attempt = 0; attempt <= RETRY_DELAYS_MS.length; attempt += 1) {
    let result;
    try {
      result = await requestJson(`${FAUCET}/`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ to_address: address }),
      });
    } catch (error) {
      result = { status: 0, text: `network error: ${error.message}`, payload: null };
    }
    if (result.status === 200) {
      // The faucet answers 200 with a JSON-RPC error body when a request is
      // not shaped the way it expects, so the status alone proves nothing.
      const rejected = result.payload?.error ?? result.payload?.message ?? null;
      if (rejected) {
        return { ok: false, detail: "rejected: " + JSON.stringify(rejected).slice(0, 160), permanent: true };
      }
      return { ok: true, detail: result.text.slice(0, 200) };
    }
    if (result.status === 404) {
      return { ok: false, detail: `endpoint missing (${result.status})`, permanent: true };
    }
    if (attempt < RETRY_DELAYS_MS.length) {
      const delay = RETRY_DELAYS_MS[attempt];
      console.log(`  ${address} attempt ${attempt + 1} failed (${result.status} ${result.text.slice(0, 80)}), retrying in ${Math.round(delay / 1000)}s`);
      await sleep(delay);
    } else {
      return { ok: false, detail: `${result.status} ${result.text.slice(0, 120)}` };
    }
  }
  return { ok: false, detail: "unreachable" };
}

const addresses = process.env.TEST_USERS_ADDRESSES
  ? process.env.TEST_USERS_ADDRESSES.split(",").map((value) => value.trim()).filter(Boolean)
  : await walletAddresses();

if (addresses.length === 0) {
  fail("no test wallet addresses found; run scripts/testusers/generate-wallets.sh first");
  process.exit(1);
}

console.log(`Claiming faucet funds for ${addresses.length} wallet(s) from ${FAUCET}`);

const results = [];
for (const address of addresses) {
  const outcome = await claim(address);
  results.push({ address, ...outcome });
  console.log(`${outcome.ok ? "OK " : "ERR"} ${address} ${outcome.detail}`);
  if (!outcome.ok && outcome.permanent) break;
}

const funded = results.filter((result) => result.ok).length;
console.log(`\nFunded ${funded}/${addresses.length}`);
if (funded < addresses.length) {
  fail("some wallets remain unfunded; rerun this script later to retry only those");
}
