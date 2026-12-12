import { describe, expect, it } from "vitest";
import { describeRule } from "@/lib/rule-copy";
import type { Market, Resolver } from "@/lib/market";
import { formatFeedPrice, RESOLVER_KINDS } from "@/lib/resolvers";

function ruleMarket(resolver: Partial<Resolver> & { kind: Resolver["kind"] }): Market {
  return {
    id: 26n,
    question: "Will BTC reach the strike?",
    creator: "g1creator",
    closeHeight: 1631835n,
    yesPoolUgnot: 1_000_000n,
    noPoolUgnot: 500_000n,
    totalPoolUgnot: 1_500_000n,
    status: "open",
    outcome: "unresolved",
    resolver: {
      target: "",
      targetAmount: 1n,
      unit: "outcome",
      description: "At settlement on or after block 1631835, resolves YES when the placeholder.",
      ...resolver,
    },
    activityCount: 2,
  };
}

describe("describeRule", () => {
  it("reads the balance threshold in GNOT", () => {
    expect(
      describeRule(
        ruleMarket({ kind: "balance", unit: "ugnot", target: "g1wallet", targetAmount: 1_000_000n }),
      ),
    ).toBe("Yes if this wallet holds at least 1 GNOT when the market closes.");
  });

  it("reads the wrapped balance threshold in whole wrapped GNOT", () => {
    expect(
      describeRule(
        ruleMarket({
          kind: "wrapped_balance",
          unit: "wugnot",
          target: "g1wallet",
          targetAmount: 250_000n,
        }),
      ),
    ).toBe("Yes if this wallet holds at least 250,000 wrapped GNOT when the market closes.");
  });

  it("reads the GNOT supply threshold", () => {
    expect(
      describeRule(ruleMarket({ kind: "supply", unit: "ugnot", targetAmount: 500_000_000_000n })),
    ).toBe("Yes if total GNOT supply is at least 500,000 GNOT when the market closes.");
  });

  it("reads the wrapped supply threshold", () => {
    expect(
      describeRule(ruleMarket({ kind: "wrapped_supply", unit: "wugnot", targetAmount: 10_000n })),
    ).toBe("Yes if total wrapped GNOT supply is at least 10,000 wrapped GNOT when the market closes.");
  });

  it("names the proposal for gov_passes", () => {
    expect(describeRule(ruleMarket({ kind: "gov_passes", unit: "gov", target: "47" }))).toBe(
      "Yes when GovDAO proposal 47 is accepted. A proposal that never reaches a decision refunds every bet.",
    );
  });

  it("names the proposal for gov_denied", () => {
    expect(describeRule(ruleMarket({ kind: "gov_denied", unit: "gov", target: "12" }))).toBe(
      "Yes when GovDAO proposal 12 is denied. A proposal that never reaches a decision refunds every bet.",
    );
  });

  it("counts active validators for valset_count", () => {
    expect(
      describeRule(ruleMarket({ kind: "valset_count", unit: "validators", targetAmount: 50n })),
    ).toBe("Yes if the chain has at least 50 active validators when the market closes.");
    expect(
      describeRule(ruleMarket({ kind: "valset_count", unit: "validators", targetAmount: 1n })),
    ).toBe("Yes if the chain has at least 1 active validator when the market closes.");
  });

  it("converts the feed price threshold to dollars", () => {
    expect(
      describeRule(
        ruleMarket({ kind: "price_above", unit: "scaled", target: "BTC", targetAmount: 3_500_000n }),
      ),
    ).toBe(
      "Yes if BTC is at or above $35,000 when the market closes. A coin with no price on record refunds every bet.",
    );
    expect(formatFeedPrice(4_459_250n)).toBe("$44,592.50");
  });

  it("names the two teams for a match_win fixture", () => {
    expect(
      describeRule(
        ruleMarket({
          kind: "match_win",
          unit: "outcome",
          target: "epl-arsenal-chelsea-2026-12-06:home",
        }),
      ),
    ).toBe("Yes if Arsenal beat Chelsea on 6 Dec 2026. A match whose result is never recorded refunds every bet.");
    expect(
      describeRule(
        ruleMarket({
          kind: "match_win",
          unit: "outcome",
          target: "epl-arsenal-chelsea-2026-12-06:away",
        }),
      ),
    ).toBe("Yes if Chelsea beat Arsenal on 6 Dec 2026. A match whose result is never recorded refunds every bet.");
    expect(
      describeRule(
        ruleMarket({
          kind: "match_win",
          unit: "outcome",
          target: "epl-arsenal-chelsea-2026-12-06:draw",
        }),
      ),
    ).toBe("Yes if Arsenal and Chelsea draw on 6 Dec 2026. A match whose result is never recorded refunds every bet.");
  });

  it("expands short club codes and names the fixture day", () => {
    expect(
      describeRule(
        ruleMarket({ kind: "match_win", unit: "outcome", target: "epl-liv-son-2026-12-02:home" }),
      ),
    ).toBe("Yes if LIV beat SON on 2 Dec 2026. A match whose result is never recorded refunds every bet.");
  });

  it("falls back to the side when a fixture slug has no readable teams", () => {
    expect(
      describeRule(ruleMarket({ kind: "match_win", unit: "outcome", target: "epl-2026:home" })),
    ).toBe("Yes if the home side wins when the market closes. A match whose result is never recorded refunds every bet.");
    expect(
      describeRule(ruleMarket({ kind: "match_win", unit: "outcome", target: "epl-2026:draw" })),
    ).toBe("Yes if the match ends in a draw when the market closes. A match whose result is never recorded refunds every bet.");
  });

  it("names the realm for external_report without implying a human", () => {
    expect(
      describeRule(
        ruleMarket({
          kind: "external_report",
          unit: "realm",
          target: "gno.land/r/demo/resolver_game",
        }),
      ),
    ).toBe(
      "Yes when resolver_game publishes yes for this market. A realm that never reports refunds every bet.",
    );
  });

  it("follows a display name the page passes for a realm", () => {
    const market = ruleMarket({
      kind: "external_report",
      unit: "realm",
      target: "gno.land/r/g15m4r7j2udel0ayxnvg77e5gesqjvqs4rna8plc/resolver_counter",
    });

    expect(describeRule(market, null, "Resolver Counter")).toBe(
      "Yes when Resolver Counter publishes yes for this market. A realm that never reports refunds every bet.",
    );
    expect(describeRule(market)).toContain("resolver_counter");
  });

  it("covers every resolver kind and never leaks internal units", () => {
    const samples: Record<(typeof RESOLVER_KINDS)[number], Partial<Resolver>> = {
      balance: { unit: "ugnot", target: "g1wallet", targetAmount: 1_000_000n },
      wrapped_balance: { unit: "wugnot", target: "g1wallet", targetAmount: 2n },
      supply: { unit: "ugnot", targetAmount: 2_000_000n },
      wrapped_supply: { unit: "wugnot", targetAmount: 3n },
      gov_passes: { unit: "gov", target: "47" },
      gov_denied: { unit: "gov", target: "48" },
      valset_count: { unit: "validators", targetAmount: 50n },
      price_above: { unit: "scaled", target: "BTC", targetAmount: 3_500_000n },
      match_win: { unit: "outcome", target: "epl-arsenal-chelsea:home" },
      external_report: { unit: "realm", target: "gno.land/r/demo/resolver_game" },
    };
    for (const kind of RESOLVER_KINDS) {
      const sentence = describeRule(ruleMarket({ kind, ...samples[kind] }));
      expect(sentence.length).toBeGreaterThan(0);
      expect(sentence).not.toMatch(/scaled units|block [0-9]+|ugnot|realm path|gno\.land/);
      expect(sentence).not.toContain("--");
    }
  });
});
