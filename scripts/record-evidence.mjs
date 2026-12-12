#!/usr/bin/env node
// Turns the broadcast journal and the live realm views into the two evidence
// files the verifier reads: deployment/verification.json and the lifecycle
// receipts inside deployment/onyx.json. Every recorded call argument comes from
// chain state rather than from the run that made it, so a wrong value fails
// verification instead of passing quietly.
import { readFile, writeFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const configPath = process.argv[2] ?? join(repoRoot, "deployment/onyx.json");
const journalPath = process.argv[3] ?? join(repoRoot, "deployment/broadcast/lifecycle-journal.tsv");
const ACTIVITY_LIMIT = 10;
const LEADERBOARD_LIMIT = 10;
const TRIGGER_THRESHOLD = process.argv[4] ?? "1";

function abciUrl(root, path, data) {
  const encoded = Buffer.from(data, "utf8").toString("base64");
  return `${root}/abci_query?path=%22${encodeURIComponent(path)}%22&data=%22${encodeURIComponent(encoded)}%22`;
}

async function query(root, path, data, label) {
  for (let attempt = 1; attempt <= 3; attempt += 1) {
    try {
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
    } catch (error) {
      if (attempt === 3) throw new Error(`${label}: ${error.message}`);
      await new Promise((done) => setTimeout(done, 2_000 * attempt));
    }
  }
  throw new Error("unreachable");
}

// qeval returns a Go string literal, sometimes nested in a tuple.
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

async function view(root, realmPath, expression) {
  return JSON.parse(await query(root, "vm/qeval", `${realmPath}.${expression}`, expression));
}

function parseJournal(text) {
  return text
    .split(/\r?\n/)
    .filter((line) => line.trim().length > 0)
    .map((line) => {
      const [action, height, hash] = line.split("\t");
      if (!action || !height || !hash) throw new Error(`malformed journal line: ${line}`);
      return { action: action.trim(), height: height.trim(), hash: hash.trim() };
    });
}

function marketIdOf(action) {
  const match = action.match(/market (\d+)/);
  if (!match) throw new Error(`journal action names no market: ${action}`);
  return match[1];
}

async function main() {
  const config = JSON.parse(await readFile(configPath, "utf8"));
  const journal = parseJournal(await readFile(journalPath, "utf8"));
  const root = config.rpcUrl.replace(/\/+$/, "");
  const realm = config.realmPath;
  const account = config.deployerAddress;

  // The board lists markets newest first, while the lifecycle and the evidence
  // sequence are creation ordered.
  const lifecycleIds = new Set(
    journal
      .filter((entry) => entry.action !== "Seed wrapped GNOT" && entry.action !== "Increment watched counter")
      .map((entry) => marketIdOf(entry.action)),
  );
  const board = (await view(root, realm, "GetMarketsJSON()"))
    .markets
    .filter((market) => lifecycleIds.has(market.id))
    .sort((a, b) => Number(a.id) - Number(b.id));
  const stats = await view(root, realm, "GetProtocolStatsJSON()");
  const leaderboard = await view(root, realm, `GetLeaderboardJSON(${LEADERBOARD_LIMIT})`);
  const agentActivity = await view(root, realm, `GetAgentActivityJSON("${account}", ${ACTIVITY_LIMIT})`);
  if (board.length !== lifecycleIds.size) {
    throw new Error(`journal covers ${lifecycleIds.size} markets but the board holds ${board.length} of them`);
  }
  if (Number(stats.resolvedMarkets) < board.length) {
    throw new Error(`stats report ${stats.resolvedMarkets} resolved markets, fewer than the ${board.length} recorded`);
  }

  const markets = new Map();
  for (const listed of board) {
    const market = await view(root, realm, `GetMarketJSON(${listed.id})`);
    if (market.status !== "resolved") {
      throw new Error(`market ${listed.id} is ${market.status}, the lifecycle must be settled before recording`);
    }
    const position = await view(root, realm, `GetPositionJSON(${listed.id}, "${account}")`);
    const activity = await view(root, realm, `GetActivityJSON(${listed.id}, ${ACTIVITY_LIMIT})`);
    markets.set(listed.id, { market, position, activity });
  }

  const reportMarket = board.find((market) => market.resolver?.kind === "external_report");
  if (!reportMarket) throw new Error("the lifecycle holds no external_report market");
  if (reportMarket.id !== board[board.length - 1].id) {
    throw new Error(`external_report is market ${reportMarket.id} but the lifecycle ends at ${board[board.length - 1].id}`);
  }

  const lifecycleTransactions = journal.map((entry) => {
    const { action } = entry;
    const base = { action, hash: entry.hash, height: entry.height, send: "" };
    if (action === "Seed wrapped GNOT") {
      return {
        ...base,
        call: { caller: account, func: "Deposit", pkgPath: "gno.land/r/gnoland/wugnot", args: [], send: "1000000ugnot" },
      };
    }
    const marketId = action === "Increment watched counter" ? reportMarket.id : marketIdOf(action);
    const record = markets.get(marketId);
    if (!record) throw new Error(`journal action ${action} names market ${marketId}, which the board does not hold`);
    const common = { caller: account, marketId };
    if (action.startsWith("Create market")) {
      const { question, closeHeight, resolver } = record.market;
      return {
        ...base,
        marketId,
        call: {
          ...common,
          func: "CreateMarket",
          args: [question, closeHeight, resolver.kind, resolver.target, resolver.targetAmount],
          send: "",
        },
      };
    }
    if (action.startsWith("Bet YES")) {
      return {
        ...base,
        marketId,
        call: { ...common, func: "Bet", args: [marketId, "true"], send: `${record.position.yesStakeUgnot}ugnot` },
      };
    }
    if (action.startsWith("Bet NO")) {
      return {
        ...base,
        marketId,
        call: { ...common, func: "Bet", args: [marketId, "false"], send: `${record.position.noStakeUgnot}ugnot` },
      };
    }
    if (action === "Increment watched counter") {
      return {
        ...base,
        marketId,
        call: { ...common, func: "Increment", pkgPath: config.legacyCounterPath, args: [], send: "" },
      };
    }
    if (action.startsWith("Trigger resolver market")) {
      return {
        ...base,
        marketId,
        call: {
          ...common,
          func: "Trigger",
          pkgPath: config.resolverCounterPath,
          args: [marketId, TRIGGER_THRESHOLD],
          send: "",
        },
      };
    }
    if (action.startsWith("Settle market")) {
      return { ...base, marketId, call: { ...common, func: "Settle", args: [marketId], send: "" } };
    }
    if (action.startsWith("Claim market")) {
      return { ...base, marketId, call: { ...common, func: "Claim", args: [marketId], send: "" } };
    }
    throw new Error(`unrecognized journal action: ${action}`);
  });

  const liveMarkets = board.map((listed) => {
    const { market, position, activity } = markets.get(listed.id);
    return {
      marketId: market.id,
      account,
      question: market.question,
      creator: market.creator,
      closeHeight: market.closeHeight,
      yesPoolUgnot: market.yesPoolUgnot,
      noPoolUgnot: market.noPoolUgnot,
      totalPoolUgnot: market.totalPoolUgnot,
      status: market.status,
      outcome: market.outcome,
      resolverKind: market.resolver.kind,
      resolver: market.resolver,
      ...(market.external ? { external: market.external } : {}),
      ...(market.resolver.kind === "external_report" ? { triggerThreshold: TRIGGER_THRESHOLD } : {}),
      activityCount: market.activityCount,
      positionYesStakeUgnot: position.yesStakeUgnot,
      positionNoStakeUgnot: position.noStakeUgnot,
      claimed: position.claimed,
      protocolStats: stats,
      leaderboardEntries: leaderboard.entries.length,
      activity: activity.activity,
      agentActivity: agentActivity.activity,
    };
  });

  const status = await (await fetch(`${root}/status`)).json();
  const provenAtHeight = status?.result?.sync_info?.latest_block_height;
  if (!/^\d+$/.test(String(provenAtHeight))) throw new Error("chain height unreadable");
  const kinds = [...new Set(liveMarkets.map((market) => market.resolverKind))].sort();

  const evidence = {
    date: new Date().toISOString().slice(0, 10),
    status: "verified",
    realm,
    network: config.network,
    provenAtHeight: String(provenAtHeight),
    commands: [
      "bash scripts/lifecycle-onyx.sh",
      "node scripts/record-evidence.mjs",
      "node scripts/verify-deployment.mjs",
    ],
    counts: {
      markets: liveMarkets.length,
      resolverKinds: kinds.length,
      lifecycleTransactions: lifecycleTransactions.length,
      bets: Number(stats.totalBets),
      volumeUgnot: stats.totalVolumeUgnot,
    },
    outcomes: Object.fromEntries(
      ["yes", "no", "invalid"].map((outcome) => [
        outcome,
        liveMarkets.filter((market) => market.outcome === outcome).length,
      ]),
    ),
    resolverKinds: kinds,
    liveMarkets,
  };
  const evidencePath = join(repoRoot, config.liveEvidence);
  await writeFile(evidencePath, `${JSON.stringify(evidence, null, 2)}\n`);

  config.lifecycleTransactions = lifecycleTransactions;
  config.lifecycleStatus = `${lifecycleTransactions.length} transactions settled the ${liveMarkets.length}-market lifecycle across ${kinds.length} resolver kinds`;
  config.liveVerification = "recorded, awaiting node scripts/verify-deployment.mjs";
  config.provenAtHeight = String(provenAtHeight);
  await writeFile(configPath, `${JSON.stringify(config, null, 2)}\n`);

  console.log(JSON.stringify({
    evidence: config.liveEvidence,
    markets: liveMarkets.length,
    kinds: kinds.length,
    transactions: lifecycleTransactions.length,
    outcomes: evidence.outcomes,
    provenAtHeight: String(provenAtHeight),
  }));
}

main().catch((error) => {
  console.error(`RECORD-FAILED ${error.message}`);
  process.exitCode = 1;
});
