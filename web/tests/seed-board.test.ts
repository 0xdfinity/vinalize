import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import type { Market, Resolver } from "@/lib/market";
import { clubDisplay } from "@/lib/match-id";
import { draftQuestion, lintQuestion, type MarketDraft } from "@/lib/questions";
import { FEED_PRICE_DECIMALS, formatFeedPrice } from "@/lib/resolvers";
import { describeRule } from "@/lib/rule-copy";

/**
 * The live board was seeded from this file, so it is the one place where a
 * question reaches the chain as text. These checks keep that text identical to
 * what the create form composes, and keep the settlement sentence a bettor reads
 * on the market page about the same figure the question asks about.
 */
type PlannedMarket = {
  label: string;
  creator: string;
  closeIso: string;
  draft: MarketDraft;
  chain: { kind: string; target: string; threshold: string };
  question: string;
};

type Plan = { markets: PlannedMarket[]; bets: { market: string; wallet: string; side: string; amount: string }[] };

const plan = JSON.parse(
  readFileSync(path.resolve(__dirname, "../../deployment/seed-board.json"), "utf8"),
) as Plan;

/** Dollars as typed, in the whole cents the feed realm stores. */
function cents(priceUsd: string): bigint {
  const [whole, fraction = ""] = priceUsd.replace(/,/g, "").split(".");
  return BigInt(`${whole}${fraction.padEnd(FEED_PRICE_DECIMALS, "0").slice(0, FEED_PRICE_DECIMALS)}`);
}

function pageMarket(entry: PlannedMarket): Market {
  return {
    id: 1n,
    question: entry.question,
    creator: entry.creator,
    closeHeight: 1n,
    yesPoolUgnot: 0n,
    noPoolUgnot: 0n,
    totalPoolUgnot: 0n,
    status: "open",
    outcome: "unresolved",
    resolver: {
      kind: entry.chain.kind,
      target: entry.chain.target,
      targetAmount: BigInt(entry.chain.threshold),
      unit: entry.chain.kind === "price_above" ? "scaled" : "outcome",
      description: entry.question,
    } as Resolver,
    activityCount: 0,
  } as Market;
}

describe("the seeded board", () => {
  it("carries a crypto price market, a full fixture twice, and a realm market", () => {
    const kinds = plan.markets.map((entry) => entry.chain.kind);
    expect(kinds.filter((kind) => kind === "price_above").length).toBeGreaterThanOrEqual(3);
    expect(kinds.filter((kind) => kind === "match_win").length).toBe(6);
    expect(kinds).toContain("external_report");
  });

  it("writes each on-chain question exactly as the create form composes it", () => {
    for (const entry of plan.markets) {
      // The board was broadcast before the create form dropped the governing
      // letters a fixture list carries, so the two are compared tidied.
      expect(`${entry.label}: ${clubDisplay(entry.question)}`).toBe(
        `${entry.label}: ${draftQuestion(entry.draft)}`,
      );
    }
  });

  it("carries no question the create flow would refuse", () => {
    const blocking = new Set(["unit_mismatch", "date_missing_year", "date_missing_utc"]);
    for (const entry of plan.markets) {
      const codes = lintQuestion(entry.question, entry.draft).map((warning) => warning.code);
      expect(
        codes.filter((code) => blocking.has(code)),
        entry.label,
      ).toEqual([]);
    }
  });

  it("keeps the close time a wall clock instant the height is derived from", () => {
    for (const entry of plan.markets) {
      const at = entry.draft as { closeMs?: number };
      expect(Date.parse(entry.closeIso)).toBe(at.closeMs);
      expect(at.closeMs).toBeGreaterThan(Date.parse("2026-12-05T00:00:00Z"));
    }
  });

  it("files the chain arguments the question describes", () => {
    for (const entry of plan.markets) {
      expect(entry.chain.kind).toBe(entry.draft.kind);
      if (entry.draft.kind === "price_above") {
        expect(entry.chain.target).toBe(entry.draft.symbol);
        expect(entry.chain.threshold).toBe(cents(entry.draft.priceUsd).toString());
      }
      if (entry.draft.kind === "match_win") {
        expect(entry.chain.target).toBe(`${entry.draft.matchId}:${entry.draft.leg}`);
      }
      if (entry.draft.kind === "external_report") {
        expect(entry.chain.target).toBe(entry.draft.realmPath);
      }
    }
  });

  it("settles on the same figure the question asks about", () => {
    for (const entry of plan.markets) {
      const draft = entry.draft;
      if (draft.kind === "price_above") {
        const rule = describeRule(pageMarket(entry));
        expect(rule).toContain(draft.symbol);
        expect(rule).toContain(formatFeedPrice(BigInt(entry.chain.threshold)));
        expect(rule).toContain("refunds every bet");
      }
      if (draft.kind === "match_win" && draft.names) {
        const rule = describeRule(pageMarket(entry), draft.names);
        expect(`${entry.label}: ${rule}`).toContain(draft.names.home);
        expect(`${entry.label}: ${rule}`).toContain(draft.names.away);
      }
      if (draft.kind === "external_report") {
        expect(describeRule(pageMarket(entry))).toContain(draft.realmPath.split("/").pop());
      }
    }
  });

  it("bets both sides of every market from wallets that did not create it", () => {
    const byMarket = new Map(plan.markets.map((entry) => [entry.label, entry]));
    const yes = new Set<string>();
    const no = new Set<string>();
    for (const bet of plan.bets) {
      const market = byMarket.get(bet.market);
      expect(market, `unknown market ${bet.market}`).toBeDefined();
      expect(bet.wallet).not.toBe(market?.creator);
      expect(Number(BigInt(bet.amount))).toBeGreaterThanOrEqual(100_000);
      (bet.side === "true" ? yes : no).add(bet.market);
    }
    for (const entry of plan.markets) {
      expect(yes.has(entry.label), `${entry.label} has no yes side`).toBe(true);
      expect(no.has(entry.label), `${entry.label} has no no side`).toBe(true);
    }
  });
});
