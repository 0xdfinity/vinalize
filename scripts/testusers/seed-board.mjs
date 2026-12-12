#!/usr/bin/env node
// Seeds the live board from deployment/seed-board.json so the site shows markets
// a visitor can bet on today, not a history of settled ones.
//
// Runs where the keybase lives, for example:
//   SEED_PASSWORD_FILE=/path/to/test-users.pass node scripts/testusers/seed-board.mjs
//
// Dry mode prints the plan and simulates every creation. Broadcast additionally
// requires SEED_BROADCAST=yes. Nothing is signed against a board or a wallet
// balance that this script has not just read.
import { execFile } from "node:child_process";
import { readFile, writeFile, mkdir } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);
const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), "../..");

const MODE = process.env.SEED_MODE ?? "dry";
const PHASE = process.env.SEED_PHASE ?? "all";
const PLAN_PATH = process.env.SEED_PLAN ?? join(repoRoot, "deployment/seed-board.json");
const CONFIG_PATH = process.env.SEED_CONFIG ?? join(repoRoot, "deployment/onyx.json");
const WALLETS_PATH = process.env.SEED_WALLETS ?? join(repoRoot, "scripts/testusers/wallets.txt");
const GNOKEY_BIN = process.env.GNOKEY_BIN ?? "gnokey";
const GAS_WANTED = process.env.SEED_GAS ?? "70000000";
const GAS_FEE = process.env.SEED_GAS_FEE ?? "70000";
const PASSWORD_FILE = process.env.SEED_PASSWORD_FILE ?? "";
// A create bills the caller for the storage it adds, measured at 449,700ugnot on
// the release board, so a wallet needs that much headroom above its fee.
const CREATE_STORAGE = 449_700n;
// A deadline inside this many blocks cannot hold a bet that lands before the
// chain reaches it, so the plan is pushed further out instead.
const MIN_MARGIN_BLOCKS = 60n;
// Measured Onyx cadence, the same figure the web app times its status words from.
const BLOCK_SECONDS = 3.5;

if (MODE !== "dry" && MODE !== "broadcast") {
  fail('SEED_MODE must be "dry" or "broadcast"');
}
if (MODE === "broadcast" && process.env.SEED_BROADCAST !== "yes") {
  fail('broadcast additionally requires SEED_BROADCAST=yes');
}
// Even a dry run signs the transaction to simulate it, so the passphrase file is
// needed here; without one the plan is printed and nothing is sent to the node.
if (MODE === "broadcast" && !PASSWORD_FILE) {
  fail("SEED_PASSWORD_FILE must name the test wallet passphrase file");
}

async function walletPassword() {
  if (!PASSWORD_FILE) return "";
  return (await readFile(PASSWORD_FILE, "utf8")).replace(/\r/g, "");
}

function fail(message) {
  console.error(message);
  process.exit(2);
}

async function fetchJson(url) {
  let last;
  for (let attempt = 1; attempt <= 4; attempt += 1) {
    try {
      const response = await fetch(url, {
        headers: { accept: "application/json" },
        signal: AbortSignal.timeout(20_000),
      });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      return await response.json();
    } catch (error) {
      last = error;
      await sleep(2_500 * attempt);
    }
  }
  throw new Error(`${url}: ${last?.message ?? "unreadable"}`);
}

function sleep(ms) {
  return new Promise((done) => setTimeout(done, ms));
}

function unwrap(raw) {
  let text = Buffer.from(raw, "base64").toString("utf8").trim();
  for (let step = 0; step < 6; step += 1) {
    let changed = false;
    if (text.startsWith("(") && text.endsWith(")")) {
      text = text.slice(1, -1);
      changed = true;
    }
    const quoted = text.match(/^"(?:[^"\\]|\\.)*"/);
    if (quoted) {
      text = JSON.parse(quoted[0]);
      changed = true;
    }
    if (!changed) break;
  }
  return text.trim();
}

async function qeval(root, realm, expr) {
  const encoded = Buffer.from(`${realm}.${expr}`, "utf8").toString("base64");
  const url = `${root}/abci_query?path=%22vm%2Fqeval%22&data=%22${encodeURIComponent(encoded)}%22`;
  const payload = await fetchJson(url);
  const base = payload?.result?.response?.ResponseBase;
  if (!base) throw new Error("missing ResponseBase");
  if (base.Error ?? base.error ?? base.Log) {
    throw new Error(String(base.Error ?? base.error ?? base.Log));
  }
  return unwrap(base.Data);
}

async function board(root, realm) {
  return JSON.parse(await qeval(root, realm, "GetMarketsJSON()")).markets;
}

async function chainTime(root) {
  const status = await fetchJson(`${root}/status`);
  const info = status?.result?.sync_info;
  const height = BigInt(String(info?.latest_block_height ?? "0"));
  const ms = Date.parse(String(info?.latest_block_time ?? ""));
  if (height <= 0n || Number.isNaN(ms)) throw new Error("chain height or time unreadable");
  return { height, ms };
}

async function balanceOf(root, address) {
  const url = `${root}/abci_query?path=%22bank%2Fbalances%2F${address}%22&data=%22%22`;
  const payload = await fetchJson(url);
  const text = Buffer.from(payload?.result?.response?.ResponseBase?.Data ?? "", "base64")
    .toString("utf8")
    .replace(/"/g, "");
  const coin = text.split(",").find((entry) => entry.endsWith("ugnot"));
  return coin ? BigInt(coin.replace("ugnot", "")) : 0n;
}

async function gnokey(args, password) {
  const pending = execFileAsync(GNOKEY_BIN, args, {
    encoding: "utf8",
    maxBuffer: 4 * 1024 * 1024,
  });
  pending.child.stdin?.on("error", () => {});
  pending.child.stdin?.write(`${password ?? ""}\n`);
  pending.child.stdin?.end();
  try {
    return await pending;
  } catch (error) {
    return { stdout: error.stdout ?? "", stderr: error.stderr ?? error.message, failed: true };
  }
}

function receiptFrom(stdout) {
  const hash = stdout.match(/TX HASH:\s*([A-Za-z0-9+/=]+)/)?.[1] ?? "";
  const gas = stdout.match(/GAS USED:\s*(\d+)/)?.[1] ?? "";
  const storage = stdout.match(/STORAGE FEE:\s*(\d+)ugnot/)?.[1] ?? "";
  // The chain's own total, fee and storage deposit included. The only figure a
  // wallet can be checked against, because a guess has to cover both.
  const total = stdout.match(/TOTAL TX COST:\s*(\d+)ugnot/)?.[1] ?? "";
  return { hash, gasUsed: gas, storageFeeUgnot: storage, totalCostUgnot: total };
}

// The whole rejection goes into the receipts so a run can be re-read later.
function failureFrom(stdout, stderr) {
  return `${stdout} ${stderr}`.replace(/\s+/g, " ").trim();
}

// The chain puts the reason inside its error banner and the call trace under it.
// The text before the banner is gnokey's own noise, so the brief keeps the Data
// clause and the first trace message and drops the file path.
function brief(detail) {
  const inBanner = detail.match(/--= Error =--([\s\S]*?)--= \/Error =--/)?.[1] ?? detail;
  return inBanner
    .replace(/Msg Traces?:\s*\d+\s+\S+\s+-\s+/, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 220);
}

async function call({ realm, remote, chainId, func, key, args, send, password, broadcast }) {
  const argv = [
    "maketx",
    "call",
    "-pkgpath",
    realm,
    "-func",
    func,
    ...(send > 0n ? ["-send", `${send}ugnot`] : []),
    "-remote",
    remote,
    "-chainid",
    chainId,
    "-gas-wanted",
    GAS_WANTED,
    "-gas-fee",
    `${GAS_FEE}ugnot`,
  ];
  for (const arg of args) argv.push("-args", arg);
  if (broadcast) argv.push("-broadcast", "-simulate", "test");
  else argv.push("-simulate", "only");
  argv.push("-insecure-password-stdin=true", key);
  const result = await gnokey(argv, password);
  const text = `${result.stdout ?? ""}${result.stderr ?? ""}`;
  // gnokey exits non-zero when the realm refuses the call, and a passing run
  // answers either with the simulated result or with the broadcast hash.
  const ok = !result.failed && /OK!|TX HASH:/.test(text);
  if (!ok) {
    // A simulation that fails on an unread board is a stop, not a skip: signing
    // the same call blind would only spend gas to be refused again.
    return { ok: false, detail: failureFrom(result.stdout ?? "", result.stderr ?? text), text };
  }
  return { ok: true, ...receiptFrom(result.stdout ?? ""), text };
}

const plan = JSON.parse(await readFile(PLAN_PATH, "utf8"));
const config = JSON.parse(await readFile(CONFIG_PATH, "utf8"));
const remote = config.rpcUrl.replace(/\/+$/, "");
const realm = config.realmPath;
const walletLines = (await readFile(WALLETS_PATH, "utf8"))
  .split(/\r?\n/)
  .map((line) => line.trim())
  .filter((line) => /^g1[0-9a-z]+$/.test(line));
const addresses = new Map(walletLines.map((address, index) => [`testuser${String(index + 1).padStart(2, "0")}`, address]));

const { height, ms: chainMs } = await chainTime(remote);
console.log(`Chain height ${height} at ${new Date(chainMs).toISOString()} (${MODE})`);

const wanted = new Map();
for (const entry of plan.markets) {
  const blocks = BigInt(Math.ceil((Date.parse(entry.closeIso) - chainMs) / 1000 / BLOCK_SECONDS));
  wanted.set(entry.label, {
    ...entry,
    closeHeight: height + (blocks < MIN_MARGIN_BLOCKS ? MIN_MARGIN_BLOCKS : blocks),
  });
}

const balances = new Map();
for (const name of new Set([
  ...plan.markets.map((entry) => entry.creator),
  ...plan.bets.map((bet) => bet.wallet),
])) {
  const address = addresses.get(name);
  if (!address) fail(`${name} is not in ${WALLETS_PATH}`);
  balances.set(name, await balanceOf(remote, address));
}

const receipts = [];
const password = await walletPassword();
const existing = new Map();
for (const market of await board(remote, realm)) existing.set(market.question, market);

if (PHASE === "all" || PHASE === "create") {
  for (const entry of wanted.values()) {
    const already = existing.get(entry.question);
    if (already) {
      console.log(`have ${entry.label}: market ${already.id} carries this question`);
      receipts.push({ action: "create", label: entry.label, marketId: already.id, skipped: true });
      continue;
    }
    const creator = balances.get(entry.creator);
    const needed = BigInt(GAS_FEE) + CREATE_STORAGE;
    if (creator < needed) {
      console.log(`skip ${entry.label}: ${entry.creator} holds ${creator}, needs ${needed}`);
      continue;
    }
    const args = [entry.question, String(entry.closeHeight), entry.chain.kind, entry.chain.target, entry.chain.threshold];
    if (MODE === "dry") {
      if (!password) {
        console.log(`plan ${entry.label}: CreateMarket ${JSON.stringify(args)} as ${entry.creator}`);
        receipts.push({ action: "create", label: entry.label, question: entry.question, planned: true });
        continue;
      }
      const sim = await call({
        realm,
        remote,
        chainId: config.network,
        func: "CreateMarket",
        key: entry.creator,
        args,
        send: 0n,
        password,
        broadcast: false,
      });
      console.log(`simulate ${entry.label}: ${sim.ok ? "ok" : `FAILED ${brief(sim.detail)}`}`);
      receipts.push({ action: "create", label: entry.label, question: entry.question, simulated: sim.ok });
      continue;
    }
    const sim = await call({
      realm,
      remote,
      chainId: config.network,
      func: "CreateMarket",
      key: entry.creator,
      args,
      send: 0n,
      password,
      broadcast: false,
    });
    if (!sim.ok) {
      console.log(`refuse ${entry.label}: simulation failed (${brief(sim.detail)})`);
      receipts.push({ action: "create", label: entry.label, refused: sim.detail });
      continue;
    }
    const sent = await call({
      realm,
      remote,
      chainId: config.network,
      func: "CreateMarket",
      key: entry.creator,
      args,
      send: 0n,
      password,
      broadcast: true,
    });
    console.log(`create ${entry.label}: ${sent.ok ? `tx ${sent.hash}` : `FAILED ${brief(sent.detail)}`}`);
    receipts.push({ action: "create", label: entry.label, question: entry.question, ...sent });
    await sleep(6_000);
  }
}

if (PHASE === "all" || PHASE === "bet") {
  const onBoard = new Map();
  for (const market of await board(remote, realm)) onBoard.set(market.question, market);
  for (const bet of plan.bets) {
    const entry = wanted.get(bet.market);
    const market = entry ? onBoard.get(entry.question) : undefined;
    if (!market || market.status !== "open") {
      console.log(`skip bet ${bet.wallet} ${bet.market}: the market is not on the board yet`);
      continue;
    }
    if (BigInt(market.closeHeight) <= height + MIN_MARGIN_BLOCKS) {
      console.log(`skip bet ${bet.wallet} ${bet.market}: closes at ${market.closeHeight}`);
      continue;
    }
    const wallet = balances.get(bet.wallet);
    if (MODE === "dry") {
      console.log(`plan bet ${bet.wallet} ${bet.market} ${bet.side} ${bet.amount} at market ${market.id}`);
      receipts.push({ action: "bet", label: `${bet.market}-${bet.wallet}`, marketId: market.id, side: bet.side, amount: bet.amount });
      continue;
    }
    const args = [String(market.id), bet.side];
    const sim = await call({
      realm,
      remote,
      chainId: config.network,
      func: "Bet",
      key: bet.wallet,
      args,
      send: BigInt(bet.amount),
      password,
      broadcast: false,
    });
    if (!sim.ok) {
      console.log(`refuse bet ${bet.wallet} ${bet.market}: ${brief(sim.detail)}`);
      receipts.push({ action: "bet", label: `${bet.market}-${bet.wallet}`, marketId: market.id, refused: sim.detail });
      continue;
    }
    // A bet costs the stake plus the fee plus what the realm grows for it, and
    // only the simulation knows the last term, so the balance is checked here.
    const cost = sim.totalCostUgnot === "" ? BigInt(bet.amount) + BigInt(GAS_FEE) : BigInt(sim.totalCostUgnot);
    if (wallet < cost) {
      console.log(`skip bet ${bet.wallet} ${bet.market}: holds ${wallet}, the chain asks ${cost}`);
      receipts.push({ action: "bet", label: `${bet.market}-${bet.wallet}`, marketId: market.id, shortUgnot: String(cost - wallet) });
      continue;
    }
    const sent = await call({
      realm,
      remote,
      chainId: config.network,
      func: "Bet",
      key: bet.wallet,
      args,
      send: BigInt(bet.amount),
      password,
      broadcast: true,
    });
    console.log(`bet ${bet.wallet} ${bet.market} ${bet.side}: ${sent.ok ? `tx ${sent.hash}` : `FAILED ${brief(sent.detail)}`}`);
    receipts.push({ action: "bet", label: `${bet.market}-${bet.wallet}`, marketId: market.id, ...sent });
    balances.set(bet.wallet, wallet - (sent.ok ? cost : 0n));
    await sleep(6_000);
  }
}

const outDir = join(repoRoot, "deployment/broadcast");
await mkdir(outDir, { recursive: true });
const outFile = join(outDir, `seed-board-${MODE}.json`);
await writeFile(outFile, `${JSON.stringify({ mode: MODE, phase: PHASE, heights: { start: String(height) }, receipts }, null, 2)}\n`);
console.log(`\nReceipts: ${outFile}`);
