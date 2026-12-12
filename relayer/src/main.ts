import { loadConfig } from "./config.ts";
import { HyperliquidPriceSource } from "./hyperliquid.ts";
import { PolymarketResultSource } from "./polymarket.ts";
import { Deduplicator, ResultLedger, combinePoints, isAlreadyStoredFailure } from "./pipeline.ts";
import { redactSecrets } from "./redact.ts";
import { GnokeySubmitter, commandString, readPasswordFile } from "./submitter.ts";
import type { DataPoint } from "./types.ts";
import type { SubmitOutcome } from "./submitter.ts";

// A realm panic runs to forty lines; the reason a submission failed is in the
// first sentence, and the log has to stay readable across a day of rounds.
function shortWords(detail: string): string {
  return detail.replace(/\s+/g, " ").trim().slice(0, 300);
}

const config = loadConfig(process.env);

if (!/^\d+$/.test(config.gasWanted)) {
  console.error("RELAYER_GAS_WANTED must be a non negative integer");
  process.exit(1);
}
if (!/^\d+ugnot$/.test(config.gasFee)) {
  console.error("RELAYER_GAS_FEE must look like 30000ugnot");
  process.exit(1);
}
if (config.broadcast && config.passwordFile === null) {
  console.error("RELAYER_PASSWORD_FILE is required when RELAYER_BROADCAST is yes");
  process.exit(1);
}

const mode = config.broadcast ? "broadcast" : "dry";
const source = new HyperliquidPriceSource();
// An empty competition list switches sports results off entirely.
const resultSource = config.competitions.length > 0 ? new PolymarketResultSource() : null;
const dedup = new Deduplicator();
const results = new ResultLedger();
const submitter = new GnokeySubmitter({
  gasWanted: config.gasWanted,
  gasFee: config.gasFee,
  keyName: config.keyName,
  mode,
  gnokeyCmd: config.gnokeyCmd,
});
const password = config.broadcast && config.passwordFile !== null
  ? await readPasswordFile(config.passwordFile)
  : undefined;

let round = 0;

async function pollOnce(): Promise<void> {
  round += 1;
  // A fixture API that is down for a minute must not cancel the price half of
  // the round, so each source fails on its own and an empty list is a valid
  // answer for one round.
  const [prices, matches] = await Promise.all([
    source.fetchPrices(config.symbols).catch((error: unknown) => {
      console.error(`prices unavailable: ${error instanceof Error ? error.message : String(error)}`);
      return [] as DataPoint[];
    }),
    resultSource === null
      ? Promise.resolve([] as DataPoint[])
      : resultSource.fetchResults(config.competitions, {
        limit: config.matchLimit,
        windowHours: config.windowHours,
      }).catch((error: unknown) => {
        console.error(`fixtures unavailable: ${error instanceof Error ? error.message : String(error)}`);
        return [] as DataPoint[];
      }),
  ]);
  const decisions = combinePoints([...prices, ...matches], round, dedup, results);
  for (const decision of decisions) {
    const point: DataPoint = {
      key: decision.key,
      kind: decision.kind,
      value: decision.scaled,
      decimals: decision.decimals,
    };
    let outcome: SubmitOutcome;
    try {
      outcome = await submitter.submit(point, password);
    } catch (error) {
      // One refusal is one data point's failure, not the round's. Everything queued
      // behind it still has to reach the feed, and a fixture that never landed is
      // released so a later round can carry its result.
      const detail = error instanceof Error
        ? `${error.message} ${String((error as Error & { stderr?: string }).stderr ?? "")}`
        : String(error);
      if (isAlreadyStoredFailure(detail)) {
        console.log(
          JSON.stringify({ key: decision.key, kind: decision.kind, status: "already stored" }),
        );
        continue;
      }
      if (decision.kind === "result") results.forget(decision.key);
      console.error(
        `${decision.kind} ${decision.key} not submitted: ${redactSecrets(shortWords(detail), [password])}`,
      );
      continue;
    }
    console.log(
      JSON.stringify({
        key: decision.key,
        kind: decision.kind,
        scaled: decision.scaled,
        decimals: decision.decimals,
        mode,
        simulated: mode === "dry",
      }),
    );
    if (outcome.executed) {
      if (outcome.stdout !== undefined && outcome.stdout.length > 0) {
        console.log(redactSecrets(outcome.stdout, [password]));
      }
      if (outcome.stderr !== undefined && outcome.stderr.length > 0) {
        console.error(redactSecrets(outcome.stderr, [password]));
      }
    } else {
      console.log(commandString(outcome.argv));
    }
  }
}

async function loop(): Promise<void> {
  while (true) {
    const startedAt = Date.now();
    try {
      await pollOnce();
    } catch (error) {
      console.error(error instanceof Error ? error.message : String(error));
    }
    if (config.once) return;
    const elapsedMs = Date.now() - startedAt;
    const waitMs = Math.max(0, config.pollSeconds * 1000 - elapsedMs);
    await new Promise(resolve => setTimeout(resolve, waitMs));
  }
}

loop().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exit(1);
});
