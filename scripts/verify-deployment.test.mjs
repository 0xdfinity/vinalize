import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdtemp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const scriptsDirectory = dirname(fileURLToPath(import.meta.url));
const verifierPath = join(scriptsDirectory, "verify-deployment.mjs");
const deployerAddress = "g1pymrz428hx9fwat04ahwxe9y9hlvetjw7y0p2t";
const packagePath = `gno.land/p/${deployerAddress}/vinalize`;
const realmPath = `gno.land/r/${deployerAddress}/vinalize`;
const feedPath = `gno.land/r/${deployerAddress}/feed`;
const hostPath = `gno.land/r/${deployerAddress}/vinalize_host`;
const resolverCounterPath = `gno.land/r/${deployerAddress}/resolver_counter`;
const legacyCounterPath = `gno.land/r/${deployerAddress}/verdict_counter`;
const wrappedGnotPath = "gno.land/r/gnoland/wugnot";
const reviewedCommit = "fc79041f4cd1a7b3ed4b316dc5ac14162eb78730";
const OTHER_ADDRESS = "g1m0rgan0rla00ygmdmp55f5m0unvsvknluyg2a4";

function uvarint(value) {
  const bytes = [];
  do {
    const next = value & 0x7f;
    value = Math.floor(value / 128);
    bytes.push(next | (value > 0 ? 0x80 : 0));
  } while (value > 0);
  return Buffer.from(bytes);
}

function field(number, value) {
  const bytes = typeof value === "string" ? Buffer.from(value) : value;
  return Buffer.concat([uvarint((number << 3) | 2), uvarint(bytes.length), bytes]);
}

function aminoTransaction(typeUrl, message) {
  const any = Buffer.concat([field(1, typeUrl), field(2, message)]);
  const fee = Buffer.from([0x08, 0x01]);
  const signature = Buffer.concat([field(1, deployerAddress), field(2, Buffer.alloc(64, 7))]);
  const tx = Buffer.concat([field(1, any), field(2, fee), field(3, signature)]);
  return { tx, hash: createHash("sha256").update(tx).digest("base64") };
}

function addPackageTransaction(path, sources, {
  creator = deployerAddress,
  send = "",
  maxDeposit = "1000000ugnot",
  packageTypeMarker = false,
} = {}) {
  const name = path.slice(path.lastIndexOf("/") + 1);
  const files = [...sources]
    .filter(([remotePath]) => remotePath.startsWith(`${path}/`))
    .filter(([remotePath]) => remotePath.endsWith(".gno") || remotePath.endsWith("/gnomod.toml"))
    .map(([remotePath, body]) => [remotePath.slice(remotePath.lastIndexOf("/") + 1), body])
    .sort(([left], [right]) => left < right ? -1 : left > right ? 1 : 0)
    .map(([file, body]) => Buffer.concat([field(1, file), field(2, body)]));
  const pkg = Buffer.concat([
    field(1, name),
    field(2, path),
    ...files.map((file) => field(3, file)),
    ...(packageTypeMarker
      ? [field(4, Buffer.concat([field(1, "/gno.MemPackageType"), field(2, field(1, "MPUserAll"))]))]
      : []),
  ]);
  const message = Buffer.concat([
    field(1, creator),
    field(2, pkg),
    ...(send ? [field(3, send)] : []),
    field(4, maxDeposit),
  ]);
  return aminoTransaction("/vm.m_addpkg", message);
}

function callTransaction({ caller = deployerAddress, send = "", pkgPath = realmPath, func, args }) {
  const message = Buffer.concat([
    field(1, caller),
    ...(send ? [field(2, send)] : []),
    field(4, pkgPath),
    field(5, func),
    ...args.map((arg) => field(6, arg)),
  ]);
  return aminoTransaction("/vm.m_call", message);
}

function sourceEntries(sources, path) {
  return [...sources]
    .filter(([remotePath]) => remotePath.startsWith(`${path}/`))
    .map(([remotePath, body]) => [remotePath.slice(path.length + 1), body]);
}

function qevalPayload(view) {
  return `(${JSON.stringify(JSON.stringify(view))} string)`;
}

function abciResponse(data) {
  return {
    result: {
      response: {
        ResponseBase: {
          Code: 0,
          Log: "",
          Error: null,
          Data: Buffer.from(data, "utf8").toString("base64"),
          Events: null,
          Info: "",
        },
      },
    },
  };
}

async function createFixture(t) {
  const repoRoot = await mkdtemp(join(tmpdir(), "verdict-verifier-"));
  t.after(() => rm(repoRoot, { recursive: true, force: true }));

  const moduleDirectories = new Map([
    [packagePath, "p/vinalize"],
    [feedPath, "r/feed"],
    [realmPath, "r/vinalize"],
    [hostPath, "examples/vinalize-host"],
    [resolverCounterPath, "examples/resolver-counter"],
  ]);
  const localSources = new Map([
    [`${packagePath}/gnomod.toml`, `module = "${packagePath}"\ngno = "0.9"\n`],
    [`${packagePath}/math.gno`, "package vinalize\n\nfunc CalculateOdds() {}\n"],
    [`${feedPath}/gnomod.toml`, `module = "${feedPath}"\ngno = "0.9"\n`],
    [`${feedPath}/feed.gno`, "package feed\n\nfunc GetPrice(symbol string) int64 { return 0 }\n"],
    [`${realmPath}/gnomod.toml`, `module = "${realmPath}"\ngno = "0.9"\n`],
    [`${realmPath}/realm.gno`, "package vinalize\n\nfunc Render(path string) string { return path }\n"],
    [`${hostPath}/gnomod.toml`, `module = "${hostPath}"\ngno = "0.9"\n`],
    [`${hostPath}/host.gno`, `package vinalizehost\n\nimport "vinalize"\n\nfunc OpenMarket(question string) { vinalize.CreateMarketHost(question) }\n`],
    [`${resolverCounterPath}/gnomod.toml`, `module = "${resolverCounterPath}"\ngno = "0.9"\n`],
    [`${resolverCounterPath}/resolver_counter.gno`, `package resolver_counter\n\nimport "vinalize"\n\nimport "counter"\n\nfunc Trigger(cur realm, marketID uint64, threshold int64) {\n\tif counter.Count() >= threshold {\n\t\tvinalize.Report(cross(cur), marketID, "yes")\n\t} else {\n\t\tvinalize.Report(cross(cur), marketID, "no")\n\t}\n}\n`],
  ]);
  const wrappedSources = new Map([
    [`${wrappedGnotPath}/gnomod.toml`, `module = "${wrappedGnotPath}"\ngno = "0.9"\n`],
    [`${wrappedGnotPath}/wugnot.gno`, "package wugnot\n\nfunc TotalSupply() int64 { return 0 }\n"],
    [`${wrappedGnotPath}/z0_filetest.gno`, "package wugnot\n"],
  ]);

  for (const [remotePath, source] of localSources) {
    const modulePath = [...moduleDirectories.keys()].find((path) => remotePath.startsWith(`${path}/`));
    const relativePath = moduleDirectories.get(modulePath);
    const localPath = join(repoRoot, relativePath, remotePath.slice(remotePath.lastIndexOf("/") + 1));
    await mkdir(dirname(localPath), { recursive: true });
    await writeFile(localPath, source);
  }

  await mkdir(join(repoRoot, "dependencies"), { recursive: true });
  const wrappedFiles = Object.fromEntries(
    [...wrappedSources]
      .filter(([path]) => path.endsWith(".gno"))
      .map(([path, source]) => [
        path.slice(path.lastIndexOf("/") + 1),
        createHash("sha256").update(source).digest("hex"),
      ]),
  );
  await writeFile(
    join(repoRoot, "dependencies/wugnot.json"),
    JSON.stringify({ path: wrappedGnotPath, reviewedCommit, files: wrappedFiles }),
  );
  const remoteSources = new Map([...localSources, ...wrappedSources]);
  const deploymentMetadata = [
    { path: packagePath, height: "5" },
    { path: feedPath, height: "6" },
    { path: realmPath, height: "7" },
    { path: hostPath, height: "8" },
    { path: resolverCounterPath, height: "9" },
  ];
  for (const { path, height } of deploymentMetadata) {
    const key = `${path}/gnomod.toml`;
    remoteSources.set(key, `${localSources.get(key)}\n[addpkg]\n  creator = "${deployerAddress}"\n  height = ${height}\n  max_deposit = "1000000ugnot"\n`);
  }

  const transactions = deploymentMetadata.map(({ path, height }) => ({
    path,
    send: "",
    maxDeposit: "1000000ugnot",
    ...addPackageTransaction(path, localSources),
    height,
  }));
  const resolverTemplates = [
    { kind: "balance", target: deployerAddress, targetAmount: "1", unit: "ugnot", outcome: "yes", noStake: "1000000" },
    { kind: "wrapped_balance", target: deployerAddress, targetAmount: "1", unit: "wugnot", outcome: "yes", noStake: "1000000" },
    { kind: "supply", target: "", targetAmount: "1", unit: "ugnot", outcome: "yes", noStake: "1000000" },
    { kind: "wrapped_supply", target: "", targetAmount: "1", unit: "wugnot", outcome: "yes", noStake: "1000000" },
    { kind: "balance", target: deployerAddress, targetAmount: "9223372036854775807", unit: "ugnot", outcome: "invalid", noStake: "0" },
    { kind: "gov_passes", target: "4", targetAmount: "0", unit: "gov", outcome: "yes", noStake: "1000000" },
    { kind: "gov_denied", target: "4", targetAmount: "0", unit: "gov", outcome: "no", noStake: "1000000" },
    { kind: "valset_count", target: "", targetAmount: "1", unit: "validators", outcome: "yes", noStake: "1000000" },
    { kind: "valset_count", target: "", targetAmount: "1000", unit: "validators", outcome: "no", noStake: "1000000" },
    { kind: "price_above", target: "BTC", targetAmount: "3500000", unit: "scaled", outcome: "yes", noStake: "1000000" },
    { kind: "match_win", target: "epl-tot-ful-2026-12-03:draw", targetAmount: "0", unit: "outcome", outcome: "yes", noStake: "1000000" },
    { kind: "external_report", target: resolverCounterPath, targetAmount: "0", unit: "report", outcome: "yes", noStake: "1000000" },
  ];
  const allActivities = [];
  const marketTemplates = resolverTemplates.map((resolver, index) => {
    const marketId = String(index + 1);
    const marketActivities = [
      {
        id: "1",
        marketId,
        bettor: deployerAddress,
        side: "yes",
        stakeUgnot: "1000000",
        height: String(20 + allActivities.length),
      },
    ];
    allActivities.push(marketActivities[0]);
    if (resolver.noStake !== "0") {
      const noActivity = {
        id: "2",
        marketId,
        bettor: deployerAddress,
        side: "no",
        stakeUgnot: "1000000",
        height: String(20 + allActivities.length),
      };
      marketActivities.push(noActivity);
      allActivities.push(noActivity);
    }
    const noPoolUgnot = resolver.noStake;
    const market = {
      id: marketId,
      question: "Will the deployer hold one GNOT at settlement?",
      creator: deployerAddress,
      closeHeight: "28",
      yesPoolUgnot: "1000000",
      noPoolUgnot,
      totalPoolUgnot: String(1_000_000 + Number(noPoolUgnot)),
      status: "resolved",
      outcome: resolver.outcome,
      resolver: {
        kind: resolver.kind,
        target: resolver.target,
        targetAmount: resolver.targetAmount,
        unit: resolver.unit,
        description: `At settlement, resolves YES when ${resolver.kind} meets ${resolver.targetAmount} ${resolver.unit}.`,
      },
      activityCount: marketActivities.length,
    };
    if (resolver.kind === "external_report") {
      market.external = { resolver: resolverCounterPath, reported: resolver.outcome };
    }
    return {
      market,
      activities: marketActivities,
    };
  });
  const stats = {
    totalVolumeUgnot: "23000000",
    openMarkets: 0,
    resolvedMarkets: 12,
    totalBets: 23,
  };

  let lifecycleHeight = 10;
  function lifecycleEntry(action, marketId, call) {
    const tx = callTransaction({ ...call, pkgPath: call.pkgPath ?? realmPath });
    return {
      action,
      ...(marketId === undefined ? {} : { marketId }),
      call,
      ...tx,
      height: String(lifecycleHeight++),
    };
  }

  const lifecycleTransactions = [
    lifecycleEntry("Seed wrapped GNOT", undefined, {
      caller: deployerAddress,
      pkgPath: wrappedGnotPath,
      send: "1000000ugnot",
      func: "Deposit",
      args: [],
    }),
  ];

  for (const { market } of marketTemplates) {
    lifecycleTransactions.push(lifecycleEntry(`Create market ${market.id}`, market.id, {
      caller: deployerAddress,
      func: "CreateMarket",
      args: [
        market.question,
        market.closeHeight,
        market.resolver.kind,
        market.resolver.target,
        market.resolver.targetAmount,
      ],
      send: "",
    }));
  }

  for (const { market, activities } of marketTemplates) {
    for (const activity of activities) {
      activity.height = String(lifecycleHeight);
      lifecycleTransactions.push(lifecycleEntry(`Bet ${activity.side.toUpperCase()} market ${market.id}`, market.id, {
        caller: deployerAddress,
        func: "Bet",
        args: [market.id, activity.side === "yes" ? "true" : "false"],
        send: `${activity.stakeUgnot}ugnot`,
      }));
    }
  }

  for (const { market } of marketTemplates) {
    if (market.resolver.kind === "external_report") {
      lifecycleTransactions.push(lifecycleEntry(`Count legacy counter for market ${market.id}`, market.id, {
        caller: deployerAddress,
        pkgPath: legacyCounterPath,
        func: "Increment",
        args: [],
        send: "",
      }));
      lifecycleTransactions.push(lifecycleEntry(`Trigger resolver for market ${market.id}`, market.id, {
        caller: deployerAddress,
        pkgPath: resolverCounterPath,
        func: "Trigger",
        args: [market.id, "1"],
        send: "",
      }));
    }
    lifecycleTransactions.push(lifecycleEntry(`Settle market ${market.id}`, market.id, {
      caller: deployerAddress,
      func: "Settle",
      args: [market.id],
      send: "",
    }));
    lifecycleTransactions.push(lifecycleEntry(`Claim market ${market.id}`, market.id, {
      caller: deployerAddress,
      func: "Claim",
      args: [market.id],
      send: "",
    }));
  }
  const agentActivityEntries = allActivities.slice(-10);
  const state = {
    receiptSuccess: true,
    receiptLog: null,
    txOverride: null,
    receiptHashOverride: null,
    omitTx: false,
    positionYesStakeUgnot: "1000000",
    resolverKind: "balance",
    marketCount: 12,
    activityCount: 2,
    leaderboardCount: 0,
    protocolStats: null,
    sourceOverrides: new Map(),
    qfileErrors: new Set(),
  };
  let rpcUrl;

  const server = createServer(async (request, response) => {
    const url = new URL(request.url, "http://127.0.0.1");
    response.setHeader("content-type", "application/json");

    if (url.pathname === "/status") {
      response.end(JSON.stringify({
        result: {
          node_info: { network: "onyx-1" },
          sync_info: { catching_up: false, latest_block_height: "100" },
        },
      }));
      return;
    }

    if (url.pathname === "/tx") {
      const hex = url.searchParams.get("hash").replace(/^0x/, "");
      const transaction = [...transactions, ...lifecycleTransactions].find(
        (entry) => Buffer.from(entry.hash, "base64").toString("hex") === hex,
      );
      if (!transaction) {
        response.statusCode = 404;
        response.end(JSON.stringify({ error: "not found" }));
        return;
      }
      response.end(JSON.stringify({
        result: {
          hash: state.receiptHashOverride ?? transaction.hash,
          height: transaction.height,
          ...(state.omitTx ? {} : { tx: (state.txOverride ?? transaction.tx).toString("base64") }),
          tx_result: {
            ResponseBase: {
              Error: null,
              Log: state.receiptLog ?? `msg:0,success:${state.receiptSuccess},log:,events:[]`,
            },
          },
        },
      }));
      return;
    }

    if (url.pathname === "/abci_query") {
      const path = url.searchParams.get("path").replaceAll('"', "");
      const data = url.searchParams.get("data").replaceAll('"', "");
      const decoded = Buffer.from(decodeURIComponent(data), "base64").toString("utf8");

      if (path === "vm/qfile") {
        if (state.qfileErrors.has(decoded)) {
          response.end(JSON.stringify({
            result: { response: { ResponseBase: { Code: 1, Log: "injected qfile failure", Error: null, Data: null } } },
          }));
          return;
        }
        const override = state.sourceOverrides.get(decoded);
        if (override !== undefined) {
          response.end(JSON.stringify(abciResponse(override)));
          return;
        }
        if (remoteSources.has(decoded)) {
          response.end(JSON.stringify(abciResponse(remoteSources.get(decoded))));
          return;
        }
        const prefix = `${decoded}/`;
        const listing = [...remoteSources.keys()]
          .filter((key) => key.startsWith(prefix))
          .map((key) => key.slice(prefix.length))
          .join("\n");
        if (listing) {
          response.end(JSON.stringify(abciResponse(`${listing}\n`)));
          return;
        }
      }

      if (path === "vm/qeval") {
        const expression = decoded.slice(realmPath.length + 1);
        const markets = marketTemplates.map(({ market }, index) => {
          if (index !== 0) return market;
          if (state.resolverKind === "balance") return market;
          if (state.resolverKind === "counter") {
            return { ...market, resolver: { ...market.resolver, kind: "counter" } };
          }
          return {
            ...market,
            resolver: {
              kind: state.resolverKind,
              target: "",
              targetAmount: "1",
              unit: "wugnot",
              description: "Changed resolver without matching evidence.",
            },
          };
        });
        while (markets.length < state.marketCount) {
          markets.push({ ...markets[0], id: String(markets.length + 1) });
        }
        const firstActivities = state.activityCount <= 2
          ? marketTemplates[0].activities.slice(0, state.activityCount)
          : Array.from({ length: state.activityCount }, (_, index) => ({
              ...marketTemplates[0].activities[0],
              id: String(index + 1),
            }));
        const globalActivities = state.activityCount === 2 ? agentActivityEntries : firstActivities;
        const entries = Array.from({ length: state.leaderboardCount }, (_, index) => ({
          rank: index + 1,
          address: deployerAddress,
          netUgnot: "0",
        }));
        const views = {
          "GetMarketsJSON()": { markets },
          "GetProtocolStatsJSON()": state.protocolStats ?? stats,
          "GetLeaderboardJSON(10)": { entries },
          [`GetAgentActivityJSON("${deployerAddress}", 10)`]: { activity: globalActivities },
        };
        for (const { market, activities } of marketTemplates) {
          const marketId = market.id;
          views[`GetMarketJSON(${marketId})`] = markets.find((entry) => entry.id === marketId);
          views[`GetPositionJSON(${marketId}, "${deployerAddress}")`] = {
            marketId,
            account: deployerAddress,
            yesStakeUgnot: marketId === "1" ? state.positionYesStakeUgnot : "1000000",
            noStakeUgnot: market.noPoolUgnot,
            claimed: true,
          };
          views[`GetActivityJSON(${marketId}, 10)`] = {
            activity: marketId === "1" ? firstActivities : activities,
          };
        }
        if (Object.hasOwn(views, expression)) {
          response.end(JSON.stringify(abciResponse(qevalPayload(views[expression]))));
          return;
        }
      }

      response.statusCode = 400;
      response.end(JSON.stringify({ error: `unexpected query ${path} ${decoded}` }));
      return;
    }

    response.statusCode = 404;
    response.end(JSON.stringify({ error: "not found" }));
  });

  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  t.after(() => new Promise((resolve) => server.close(resolve)));
  rpcUrl = `http://127.0.0.1:${server.address().port}`;

  const config = {
    network: "onyx-1",
    rpcUrl,
    deployerAddress,
    packagePath,
    realmPath,
    feedPath,
    hostPath,
    resolverCounterPath,
    legacyCounterPath,
    deploymentTransactions: transactions,
    lifecycleTransactions,
    liveEvidence: "deployment/verification.json",
  };
  const configPath = join(repoRoot, "deployment/onyx.json");
  await mkdir(dirname(configPath), { recursive: true });
  await writeFile(configPath, JSON.stringify(config));
  await writeFile(join(repoRoot, config.liveEvidence), JSON.stringify({
    liveMarkets: marketTemplates.map(({ market, activities }) => ({
      ...market,
      marketId: market.id,
      account: deployerAddress,
      resolverKind: market.resolver.kind,
      positionYesStakeUgnot: "1000000",
      positionNoStakeUgnot: market.noPoolUgnot,
      claimed: true,
      ...(market.resolver.kind === "external_report" ? { triggerThreshold: "1" } : {}),
      activity: activities,
      agentActivity: agentActivityEntries,
      protocolStats: stats,
      leaderboardEntries: 0,
    })),
  }));

  return {
    repoRoot,
    configPath,
    config,
    state,
    realmPath,
    localSources,
    wrappedSources,
    remoteSources,
    transactions,
    lifecycleTransactions,
  };
}

async function runVerifier(fixture) {
  const env = {
    ...process.env,
    VERDICT_DEPLOYMENT_CONFIG: fixture.configPath,
    VINALIZE_REPO_ROOT: fixture.repoRoot,
  };
  delete env.NEXT_PUBLIC_GNO_RPC_URL;
  delete env.NEXT_PUBLIC_REALM_PATH;

  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [verifierPath], { cwd: fixture.repoRoot, env });
    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (chunk) => { stdout += chunk; });
    child.stderr.on("data", (chunk) => { stderr += chunk; });
    child.on("error", reject);
    child.on("close", (code) => {
      try {
        resolve({ code, result: JSON.parse(stdout), stderr });
      } catch (error) {
        reject(new Error(`invalid verifier output: ${stdout}\n${stderr}`, { cause: error }));
      }
    });
  });
}

async function replaceTransaction(fixture, kind, index, tx) {
  const entry = fixture[kind][index];
  const hash = createHash("sha256").update(tx).digest("base64");
  const others = [...fixture.transactions, ...fixture.lifecycleTransactions].filter((candidate) => candidate !== entry);
  assert.ok(!others.some((candidate) => candidate.hash === hash), "fixture mutation reused an existing transaction hash");
  entry.tx = tx;
  entry.hash = hash;
  await writeFile(fixture.configPath, JSON.stringify(fixture.config));
}

test("verifies the configured release without public environment variables", async (t) => {
  const fixture = await createFixture(t);
  const { code, result } = await runVerifier(fixture);
  assert.equal(code, 0, result.error);
  assert.equal(result.ok, true);
  assert.equal(result.network, "onyx-1");
  assert.equal(result.receipts.verified, 67);
  assert.equal(result.sources.verified, 5);
  assert.equal(result.hostPath, hostPath);
  assert.equal(result.resolverCounterPath, resolverCounterPath);
  assert.deepEqual(Object.keys(result.views).sort(), [
    "GetLeaderboardJSON",
    "GetMarketsJSON",
    "GetProtocolStatsJSON",
    "markets",
  ]);
  assert.deepEqual(Object.keys(result.views.markets), Array.from({ length: 12 }, (_, index) => String(index + 1)));
  assert.deepEqual(Object.keys(result.views.markets["1"]).sort(), [
    "GetActivityJSON",
    "GetAgentActivityJSON",
    "GetMarketJSON",
    "GetPositionJSON",
  ]);
  assert.equal(result.sources.wrappedGnot.files, 2);
});

test("rejects a transaction receipt that did not execute successfully", async (t) => {
  const fixture = await createFixture(t);
  fixture.state.receiptSuccess = false;
  const { code, result } = await runVerifier(fixture);
  assert.equal(code, 1);
  assert.equal(result.ok, false);
  assert.match(result.error, /transaction .* did not succeed/);
});

test("rejects a receipt with missing Amino transaction bytes", async (t) => {
  const fixture = await createFixture(t);
  fixture.state.omitTx = true;
  const { code, result } = await runVerifier(fixture);
  assert.equal(code, 1);
  assert.match(result.error, /Amino transaction bytes/);
});

test("rejects a receipt whose transaction bytes do not match its hash", async (t) => {
  const fixture = await createFixture(t);
  fixture.state.txOverride = Buffer.from(fixture.transactions[0].tx);
  fixture.state.txOverride[10] ^= 1;
  const { code, result } = await runVerifier(fixture);
  assert.equal(code, 1);
  assert.match(result.error, /transaction hash does not match/);
});

test("rejects a receipt hash that differs from the configured hash", async (t) => {
  const fixture = await createFixture(t);
  fixture.state.receiptHashOverride = Buffer.alloc(32, 9).toString("base64");
  const { code, result } = await runVerifier(fixture);
  assert.equal(code, 1);
  assert.match(result.error, /returned a different hash/);
});

test("rejects malformed Amino transaction bytes", async (t) => {
  const fixture = await createFixture(t);
  await replaceTransaction(fixture, "transactions", 0, Buffer.from([0xff]));
  const { code, result } = await runVerifier(fixture);
  assert.equal(code, 1);
  assert.match(result.error, /invalid Amino data/);
});

test("rejects the wrong message type for a deployment", async (t) => {
  const fixture = await createFixture(t);
  const call = callTransaction({ func: "Claim", args: ["13"] });
  await replaceTransaction(fixture, "transactions", 1, call.tx);
  const { code, result } = await runVerifier(fixture);
  assert.equal(code, 1);
  assert.match(result.error, /expected \/vm\.m_addpkg/);
});

test("rejects a deployment created by another account", async (t) => {
  const fixture = await createFixture(t);
  const tx = addPackageTransaction(packagePath, fixture.localSources, { creator: OTHER_ADDRESS });
  await replaceTransaction(fixture, "transactions", 0, tx.tx);
  const { code, result } = await runVerifier(fixture);
  assert.equal(code, 1);
  assert.match(result.error, /creator does not match/);
});

test("rejects a deployment for another package path", async (t) => {
  const fixture = await createFixture(t);
  const otherPath = `gno.land/p/${deployerAddress}/verdict9`;
  const sources = new Map([...fixture.localSources].map(([path, body]) => [
    path.replace(packagePath, otherPath),
    body,
  ]));
  const tx = addPackageTransaction(otherPath, sources);
  await replaceTransaction(fixture, "transactions", 0, tx.tx);
  const { code, result } = await runVerifier(fixture);
  assert.equal(code, 1);
  assert.match(result.error, /package path does not match/);
});

test("rejects a deployment whose signed source differs from the repository", async (t) => {
  const fixture = await createFixture(t);
  const sources = new Map(fixture.localSources);
  sources.set(`${realmPath}/realm.gno`, "package vinalize\n\nfunc Render() {}\n");
  const tx = addPackageTransaction(realmPath, sources);
  await replaceTransaction(fixture, "transactions", 2, tx.tx);
  const { code, result } = await runVerifier(fixture);
  assert.equal(code, 1);
  assert.match(result.error, /signed source mismatch/);
});

test("rejects a deployment with a different storage deposit cap", async (t) => {
  const fixture = await createFixture(t);
  const tx = addPackageTransaction(packagePath, fixture.localSources, { maxDeposit: "2000000ugnot" });
  await replaceTransaction(fixture, "transactions", 0, tx.tx);
  const { code, result } = await runVerifier(fixture);
  assert.equal(code, 1);
  assert.match(result.error, /package max deposit does not match/);
});

test("accepts the package type marker that Gno v1.8.0 adds to a deployment", async (t) => {
  const fixture = await createFixture(t);
  const tx = addPackageTransaction(packagePath, fixture.localSources, { packageTypeMarker: true });
  await replaceTransaction(fixture, "transactions", 0, tx.tx);
  const { code, result } = await runVerifier(fixture);
  assert.equal(code, 0, result.error);
  assert.equal(result.ok, true);
  assert.equal(result.receipts.verified, 67);
});

test("rejects a deployment with attached funds", async (t) => {
  const fixture = await createFixture(t);
  const tx = addPackageTransaction(packagePath, fixture.localSources, { send: "1ugnot" });
  await replaceTransaction(fixture, "transactions", 0, tx.tx);
  const { code, result } = await runVerifier(fixture);
  assert.equal(code, 1);
  assert.match(result.error, /package send does not match/);
});

test("rejects altered generated package deposit metadata", async (t) => {
  const fixture = await createFixture(t);
  const key = `${packagePath}/gnomod.toml`;
  fixture.state.sourceOverrides.set(
    key,
    fixture.remoteSources.get(key).replace('max_deposit = "1000000ugnot"', 'max_deposit = "2000000ugnot"'),
  );
  const { code, result } = await runVerifier(fixture);
  assert.equal(code, 1);
  assert.match(result.error, /source mismatch for .*gnomod\.toml/);
});

test("rejects unexpected generated package metadata", async (t) => {
  const fixture = await createFixture(t);
  const key = `${realmPath}/gnomod.toml`;
  fixture.state.sourceOverrides.set(key, `${fixture.remoteSources.get(key)}unexpected = true\n`);
  const { code, result } = await runVerifier(fixture);
  assert.equal(code, 1);
  assert.match(result.error, /source mismatch for .*gnomod\.toml/);
});

test("rejects a lifecycle call from another account", async (t) => {
  const fixture = await createFixture(t);
  const index = fixture.lifecycleTransactions.findIndex((entry) => entry.call.func === "Bet");
  const tx = callTransaction({
    caller: OTHER_ADDRESS,
    send: "1000000ugnot",
    func: "Bet",
    args: ["1", "true"],
  });
  await replaceTransaction(fixture, "lifecycleTransactions", index, tx.tx);
  const { code, result } = await runVerifier(fixture);
  assert.equal(code, 1);
  assert.match(result.error, /caller does not match/);
});

test("rejects a lifecycle call to another realm", async (t) => {
  const fixture = await createFixture(t);
  const index = fixture.lifecycleTransactions.findIndex((entry) => entry.call.func === "Bet");
  const tx = callTransaction({
    pkgPath: `gno.land/r/${deployerAddress}/verdict4`,
    send: "1000000ugnot",
    func: "Bet",
    args: ["1", "true"],
  });
  await replaceTransaction(fixture, "lifecycleTransactions", index, tx.tx);
  const { code, result } = await runVerifier(fixture);
  assert.equal(code, 1);
  assert.match(result.error, /realm path does not match/);
});

test("rejects a lifecycle call to another function", async (t) => {
  const fixture = await createFixture(t);
  const index = fixture.lifecycleTransactions.findIndex((entry) => entry.call.func === "Bet");
  const tx = callTransaction({ func: "Claim", args: ["13"] });
  await replaceTransaction(fixture, "lifecycleTransactions", index, tx.tx);
  const { code, result } = await runVerifier(fixture);
  assert.equal(code, 1);
  assert.match(result.error, /function does not match/);
});

test("rejects a lifecycle call with different arguments", async (t) => {
  const fixture = await createFixture(t);
  const index = fixture.lifecycleTransactions.findIndex((entry) => entry.call.func === "Bet");
  const tx = callTransaction({ send: "1000000ugnot", func: "Bet", args: ["13", "true"] });
  await replaceTransaction(fixture, "lifecycleTransactions", index, tx.tx);
  const { code, result } = await runVerifier(fixture);
  assert.equal(code, 1);
  assert.match(result.error, /arguments do not match/);
});

test("rejects a lifecycle call with a different attached stake", async (t) => {
  const fixture = await createFixture(t);
  const index = fixture.lifecycleTransactions.findIndex((entry) => entry.call.func === "Bet");
  const tx = callTransaction({ send: "1ugnot", func: "Bet", args: ["1", "true"] });
  await replaceTransaction(fixture, "lifecycleTransactions", index, tx.tx);
  const { code, result } = await runVerifier(fixture);
  assert.equal(code, 1);
  assert.match(result.error, /send does not match/);
});

test("rejects duplicate transaction hashes", async (t) => {
  const fixture = await createFixture(t);
  fixture.lifecycleTransactions[0].hash = fixture.transactions[0].hash;
  await writeFile(fixture.configPath, JSON.stringify(fixture.config));
  const { code, result } = await runVerifier(fixture);
  assert.equal(code, 1);
  assert.match(result.error, /duplicate transaction hash/);
});

test("rejects transaction heights that are not strictly increasing", async (t) => {
  const fixture = await createFixture(t);
  fixture.lifecycleTransactions[0].height = "11";
  await writeFile(fixture.configPath, JSON.stringify(fixture.config));
  const { code, result } = await runVerifier(fixture);
  assert.equal(code, 1);
  assert.match(result.error, /strictly increasing/);
});

test("rejects a partially failed message log", async (t) => {
  const fixture = await createFixture(t);
  fixture.state.receiptLog = "msg:0,success:false,log:failed;msg:1,success:true,log:,events:[]";
  const { code, result } = await runVerifier(fixture);
  assert.equal(code, 1);
  assert.match(result.error, /transaction .* did not succeed/);
});

test("rejects deployed source drift", async (t) => {
  const fixture = await createFixture(t);
  fixture.state.sourceOverrides.set(`${fixture.realmPath}/realm.gno`, "package verdict4\n");
  const { code, result } = await runVerifier(fixture);
  assert.equal(code, 1);
  assert.equal(result.ok, false);
  assert.match(result.error, /source mismatch/);
});

test("rejects unsupported resolver data", async (t) => {
  const fixture = await createFixture(t);
  fixture.state.resolverKind = "counter";
  const { code, result } = await runVerifier(fixture);
  assert.equal(code, 1);
  assert.equal(result.ok, false);
  assert.match(result.error, /resolver\.kind is invalid/);
});

test("rejects a market view beyond its bounded limit", async (t) => {
  const fixture = await createFixture(t);
  fixture.state.marketCount = 101;
  const { code, result } = await runVerifier(fixture);
  assert.equal(code, 1);
  assert.equal(result.ok, false);
  assert.match(result.error, /at most 100/);
});

test("rejects activity beyond the requested limit", async (t) => {
  const fixture = await createFixture(t);
  fixture.state.activityCount = 11;
  const { code, result } = await runVerifier(fixture);
  assert.equal(code, 1);
  assert.equal(result.ok, false);
  assert.match(result.error, /at most 10/);
});

test("rejects leaderboard entries beyond the requested limit", async (t) => {
  const fixture = await createFixture(t);
  fixture.state.leaderboardCount = 11;
  const { code, result } = await runVerifier(fixture);
  assert.equal(code, 1);
  assert.equal(result.ok, false);
  assert.match(result.error, /at most 10/);
});

test("rejects lifecycle state that differs from recorded evidence", async (t) => {
  const fixture = await createFixture(t);
  fixture.state.positionYesStakeUgnot = "999999";
  const { code, result } = await runVerifier(fixture);
  assert.equal(code, 1);
  assert.equal(result.ok, false);
  assert.match(result.error, /GetPositionJSON\(1\) does not match/);
});

test("rejects a release configured for another network", async (t) => {
  const fixture = await createFixture(t);
  await writeFile(fixture.configPath, JSON.stringify({
    ...JSON.parse(await (await import("node:fs/promises")).readFile(fixture.configPath, "utf8")),
    network: "mainnet",
  }));
  const { code, result } = await runVerifier(fixture);
  assert.equal(code, 1);
  assert.equal(result.ok, false);
  assert.match(result.error, /network must be onyx-1/);
});

test("rejects wrapped GNOT source drift", async (t) => {
  const fixture = await createFixture(t);
  fixture.state.sourceOverrides.set(`${wrappedGnotPath}/wugnot.gno`, "package wugnot\n\nfunc TotalSupply() int64 { return 1 }\n");
  const { code, result } = await runVerifier(fixture);
  assert.equal(code, 1);
  assert.equal(result.ok, false);
  assert.match(result.error, /wrapped GNOT source hash mismatch/);
});

test("rejects live resolver state that differs from recorded evidence", async (t) => {
  const fixture = await createFixture(t);
  fixture.state.resolverKind = "wrapped_supply";
  const { code, result } = await runVerifier(fixture);
  assert.equal(code, 1);
  assert.equal(result.ok, false);
  assert.match(result.error, /does not match liveMarkets\.resolverKind/);
});

test("rejects incomplete lifecycle coverage", async (t) => {
  const fixture = await createFixture(t);
  const claimIndex = fixture.lifecycleTransactions.findIndex((entry) => entry.call.func === "Claim");
  fixture.lifecycleTransactions.splice(claimIndex, 1);
  await writeFile(fixture.configPath, JSON.stringify(fixture.config));
  const { code, result } = await runVerifier(fixture);
  assert.equal(code, 1);
  assert.equal(result.ok, false);
  assert.match(result.error, /lifecycleTransactions must contain exactly 62 transactions/);
});

test("rejects evidence that leaves a resolver kind unproven", async (t) => {
  const fixture = await createFixture(t);
  const evidencePath = join(fixture.repoRoot, fixture.config.liveEvidence);
  const evidence = JSON.parse(await readFile(evidencePath, "utf8"));
  const price = evidence.liveMarkets[9];
  price.resolverKind = "balance";
  price.resolver = { ...evidence.liveMarkets[0].resolver };
  await writeFile(evidencePath, JSON.stringify(evidence));
  const { code, result } = await runVerifier(fixture);
  assert.equal(code, 1);
  assert.equal(result.ok, false);
  assert.match(result.error, /missing price_above/);
});

test("rejects an external report market that settles before the last market", async (t) => {
  const fixture = await createFixture(t);
  const evidencePath = join(fixture.repoRoot, fixture.config.liveEvidence);
  const evidence = JSON.parse(await readFile(evidencePath, "utf8"));
  const gov = evidence.liveMarkets[5];
  const report = evidence.liveMarkets[11];
  const carried = ["resolverKind", "resolver", "external", "triggerThreshold"];
  const govSnapshot = Object.fromEntries(carried.map((key) => [key, gov[key]]));
  const reportSnapshot = Object.fromEntries(carried.map((key) => [key, report[key]]));
  for (const key of carried) {
    delete gov[key];
    delete report[key];
    if (reportSnapshot[key] !== undefined) gov[key] = reportSnapshot[key];
    if (govSnapshot[key] !== undefined) report[key] = govSnapshot[key];
  }
  await writeFile(evidencePath, JSON.stringify(evidence));
  const { code, result } = await runVerifier(fixture);
  assert.equal(code, 1);
  assert.equal(result.ok, false);
  assert.match(result.error, /must end with the external_report market/);
});

test("verifies a board that grew after the release lifecycle was recorded", async (t) => {
  const fixture = await createFixture(t);
  fixture.state.marketCount = 15;
  fixture.state.protocolStats = {
    totalVolumeUgnot: "40000000",
    openMarkets: 3,
    resolvedMarkets: 12,
    totalBets: 40,
  };
  fixture.state.leaderboardCount = 4;
  const { code, result } = await runVerifier(fixture);
  assert.equal(code, 0, result.error);
  assert.equal(result.ok, true);
  assert.equal(result.views.GetMarketsJSON.markets, 15);
});

test("rejects protocol stats that shrank below the recorded lifecycle", async (t) => {
  const fixture = await createFixture(t);
  fixture.state.protocolStats = { totalVolumeUgnot: "1000", openMarkets: 0, resolvedMarkets: 12, totalBets: 5 };
  const { code, result } = await runVerifier(fixture);
  assert.equal(code, 1);
  assert.equal(result.ok, false);
  assert.match(result.error, /below the recorded lifecycle/);
});

test("rejects create arguments that differ from market evidence", async (t) => {
  const fixture = await createFixture(t);
  fixture.lifecycleTransactions[1].call.args[2] = "supply";
  await writeFile(fixture.configPath, JSON.stringify(fixture.config));
  const { code, result } = await runVerifier(fixture);
  assert.equal(code, 1);
  assert.equal(result.ok, false);
  assert.match(result.error, /CreateMarket arguments do not match liveMarkets/);
});

test("rejects release markets without claim evidence", async (t) => {
  const fixture = await createFixture(t);
  const evidencePath = join(fixture.repoRoot, fixture.config.liveEvidence);
  const evidence = JSON.parse(await readFile(evidencePath, "utf8"));
  evidence.liveMarkets[0].claimed = false;
  await writeFile(evidencePath, JSON.stringify(evidence));
  const { code, result } = await runVerifier(fixture);
  assert.equal(code, 1);
  assert.equal(result.ok, false);
  assert.match(result.error, /claimed must be true/);
});

test("rejects settlement before the market close height", async (t) => {
  const fixture = await createFixture(t);
  const evidencePath = join(fixture.repoRoot, fixture.config.liveEvidence);
  const evidence = JSON.parse(await readFile(evidencePath, "utf8"));
  evidence.liveMarkets[0].closeHeight = "90";
  fixture.lifecycleTransactions[1].call.args[1] = "90";
  await writeFile(evidencePath, JSON.stringify(evidence));
  await writeFile(fixture.configPath, JSON.stringify(fixture.config));
  const { code, result } = await runVerifier(fixture);
  assert.equal(code, 1);
  assert.equal(result.ok, false);
  assert.match(result.error, /settlement height is before market 1 closeHeight/);
});

test("verifies a wrapped GNOT setup call against its explicit package path", async (t) => {
  const fixture = await createFixture(t);
  fixture.lifecycleTransactions[0].call = {
    caller: deployerAddress,
    pkgPath: wrappedGnotPath,
    send: "1000000ugnot",
    func: "Deposit",
    args: [],
  };
  const tx = callTransaction({
    pkgPath: wrappedGnotPath,
    send: "1000000ugnot",
    func: "Deposit",
    args: [],
  });
  await replaceTransaction(fixture, "lifecycleTransactions", 0, tx.tx);
  const { code, result } = await runVerifier(fixture);
  assert.equal(code, 0, result.error);
  assert.equal(result.ok, true);
});

test("pins the committed wrapped GNOT manifest to the deployed file names", async () => {
  const manifest = JSON.parse(await readFile(join(scriptsDirectory, "../dependencies/wugnot.json"), "utf8"));
  assert.equal(manifest.path, wrappedGnotPath);
  assert.equal(manifest.reviewedCommit, reviewedCommit);
  assert.deepEqual(Object.keys(manifest.files).sort(), ["wugnot.gno", "z0_filetest.gno"]);
  for (const [name, hash] of Object.entries(manifest.files)) {
    assert.match(hash, /^[0-9a-f]{64}$/, `${name} hash is not a lowercase sha256`);
  }
});

test("rejects a wrapped GNOT file listing that differs from the manifest", async (t) => {
  const fixture = await createFixture(t);
  fixture.state.sourceOverrides.set(wrappedGnotPath, "gnomod.toml\nwugnot.gno\nz0_filetest.gno\nupgrade.gno\n");
  const { code, result } = await runVerifier(fixture);
  assert.equal(code, 1);
  assert.equal(result.ok, false);
  assert.match(result.error, /deployed file list differs from the reviewed manifest/);
});

test("rejects a wrapped GNOT manifest pinned to another commit", async (t) => {
  const fixture = await createFixture(t);
  const manifestPath = join(fixture.repoRoot, "dependencies/wugnot.json");
  const manifest = JSON.parse(await readFile(manifestPath, "utf8"));
  manifest.reviewedCommit = "0".repeat(64);
  await writeFile(manifestPath, JSON.stringify(manifest));
  const { code, result } = await runVerifier(fixture);
  assert.equal(code, 1);
  assert.equal(result.ok, false);
  assert.match(result.error, /unexpected reviewed commit/);
});

test("rejects a failed wrapped GNOT source query", async (t) => {
  const fixture = await createFixture(t);
  fixture.state.qfileErrors.add(wrappedGnotPath);
  const { code, result } = await runVerifier(fixture);
  assert.equal(code, 1);
  assert.equal(result.ok, false);
  assert.match(result.error, /gno\.land\/r\/gnoland\/wugnot: injected qfile failure/);
});

test("rejects a lifecycle call with an invalid package path", async (t) => {
  const fixture = await createFixture(t);
  fixture.config.lifecycleTransactions[0].call.pkgPath = "verdict";
  await writeFile(fixture.configPath, JSON.stringify(fixture.config));
  const { code, result } = await runVerifier(fixture);
  assert.equal(code, 1);
  assert.equal(result.ok, false);
  assert.match(result.error, /call\.pkgPath is invalid/);
});

for (const [label, marketIndex, mutate, pattern] of [
  ["zero resolver threshold", 0, (market) => { market.resolver.targetAmount = "0"; }, /resolver\.targetAmount is invalid/],
  ["oversized resolver threshold", 0, (market) => { market.resolver.targetAmount = "9223372036854775808"; }, /resolver\.targetAmount is invalid/],
  ["wrapped unit on a native resolver", 0, (market) => { market.resolver.unit = "wugnot"; }, /resolver\.unit does not match its kind/],
  ["target on a supply resolver", 2, (market) => { market.resolver.target = deployerAddress; }, /resolver\.target does not match its kind/],
]) {
  test(`rejects release evidence with a ${label}`, async (t) => {
    const fixture = await createFixture(t);
    const evidencePath = join(fixture.repoRoot, fixture.config.liveEvidence);
    const evidence = JSON.parse(await readFile(evidencePath, "utf8"));
    mutate(evidence.liveMarkets[marketIndex]);
    await writeFile(evidencePath, JSON.stringify(evidence));
    const { code, result } = await runVerifier(fixture);
    assert.equal(code, 1);
    assert.equal(result.ok, false);
    assert.match(result.error, pattern);
  });
}
