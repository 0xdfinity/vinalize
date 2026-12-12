import { describe, expect, it } from "vitest";
import { MAX_INT64 } from "@/lib/math";
import {
  FEED_PRICE_DECIMALS,
  GOV_PROPOSAL_ID_MAX,
  isFeedMatchId,
  isFeedOutcome,
  isGovProposalId,
  isRealmPath,
  isResolverTargetValid,
  isResolverThresholdValid,
  isValsetCount,
  RESOLVER_KINDS,
  RESOLVER_OPTIONS,
  resolverAmountMode,
  resolverDefaultAmount,
  resolverHint,
  resolverInputLabel,
  resolverTargetMode,
  splitMatchTarget,
  usdToFeedUnits,
  VALSET_COUNT_MAX,
} from "@/lib/resolvers";

const ADDRESS = "g1jg8mtutu9khhfwc4nxmuhcpftf0pajdhfvsqf5";

describe("resolver options", () => {
  it("lists every supported kind exactly once", () => {
    expect(RESOLVER_KINDS).toEqual([
      "balance",
      "wrapped_balance",
      "supply",
      "wrapped_supply",
      "gov_passes",
      "gov_denied",
      "valset_count",
      "price_above",
      "match_win",
      "external_report",
    ]);
  });

  it("labels the governance and validator kinds", () => {
    expect(RESOLVER_OPTIONS.map((option) => option.label)).toEqual([
      "GNOT balance",
      "Wrapped GNOT balance (wugnot)",
      "GNOT total supply",
      "Wrapped GNOT total supply (wugnot)",
      "GovDAO proposal passes",
      "GovDAO proposal denied",
      "Validator count",
      "Crypto price above",
      "Match result",
      "Any realm",
    ]);
  });

  it("gives the new kinds their units and defaults", () => {
    expect(resolverDefaultAmount("gov_passes")).toBe("1");
    expect(resolverDefaultAmount("gov_denied")).toBe("1");
    expect(resolverDefaultAmount("valset_count")).toBe("50");
    expect(resolverHint("gov_passes")).toBe("Proposal number on GovDAO");
    expect(resolverHint("gov_denied")).toBe("Proposal number on GovDAO");
    expect(resolverHint("valset_count")).toBe("Count of validators required");
    expect(resolverHint("wrapped_balance")).toBe(
      "Enter whole wugnot (base units). 1 wugnot = 0.000001 GNOT.",
    );
    expect(resolverInputLabel("gov_passes")).toBe("Proposal ID");
    expect(resolverInputLabel("gov_denied")).toBe("Proposal ID");
    expect(resolverInputLabel("valset_count")).toBe("Validator threshold");
    expect(resolverInputLabel("balance")).toBe("Threshold (GNOT base units)");
    expect(resolverInputLabel("wrapped_supply")).toBe("Threshold (wugnot)");
  });

  it("keeps the input modes per kind", () => {
    expect(resolverTargetMode("balance")).toBe("address");
    expect(resolverTargetMode("wrapped_balance")).toBe("address");
    expect(resolverTargetMode("gov_passes")).toBe("proposal");
    expect(resolverTargetMode("gov_denied")).toBe("proposal");
    expect(resolverTargetMode("supply")).toBe("none");
    expect(resolverTargetMode("wrapped_supply")).toBe("none");
    expect(resolverTargetMode("valset_count")).toBe("none");
    expect(resolverAmountMode("gov_passes")).toBe("none");
    expect(resolverAmountMode("gov_denied")).toBe("none");
    expect(resolverAmountMode("valset_count")).toBe("validators");
    expect(resolverAmountMode("supply")).toBe("ugnot");
    expect(resolverAmountMode("wrapped_balance")).toBe("wugnot");
  });
});

describe("resolver target validation", () => {
  it.each([
    ["balance", ADDRESS, true],
    ["balance", "", false],
    ["wrapped_balance", ADDRESS, true],
    ["gov_passes", "47", true],
    ["gov_passes", "1", true],
    ["gov_passes", String(GOV_PROPOSAL_ID_MAX), true],
    ["gov_denied", "47", true],
    ["gov_passes", "0", false],
    ["gov_passes", "047", false],
    ["gov_passes", "1234567", false],
    ["gov_passes", "1000000", false],
    ["gov_passes", "", false],
    ["gov_passes", ADDRESS, false],
    ["gov_passes", "-1", false],
    ["gov_denied", "047", false],
    ["valset_count", "", true],
    ["valset_count", "47", false],
    ["valset_count", ADDRESS, false],
    ["supply", "", true],
    ["supply", ADDRESS, false],
  ] as const)("validates a %s target of %j as %s", (kind, target, valid) => {
    expect(isResolverTargetValid(kind, target)).toBe(valid);
  });
});

describe("resolver threshold validation", () => {
  it("accepts only zero for the governance kinds", () => {
    expect(isResolverThresholdValid("gov_passes", 0n)).toBe(true);
    expect(isResolverThresholdValid("gov_denied", 0n)).toBe(true);
    expect(isResolverThresholdValid("gov_passes", 1n)).toBe(false);
    expect(isResolverThresholdValid("gov_passes", -1n)).toBe(false);
    expect(isResolverThresholdValid("gov_passes", MAX_INT64)).toBe(false);
  });

  it("bounds the valset count between 1 and 1000", () => {
    expect(isValsetCount(1n)).toBe(true);
    expect(isValsetCount(50n)).toBe(true);
    expect(isValsetCount(BigInt(VALSET_COUNT_MAX))).toBe(true);
    expect(isValsetCount(0n)).toBe(false);
    expect(isValsetCount(1001n)).toBe(false);
    expect(isResolverThresholdValid("valset_count", 1n)).toBe(true);
    expect(isResolverThresholdValid("valset_count", 1000n)).toBe(true);
    expect(isResolverThresholdValid("valset_count", 0n)).toBe(false);
    expect(isResolverThresholdValid("valset_count", 1001n)).toBe(false);
  });

  it("keeps balance thresholds positive and inside the chain bound", () => {
    expect(isResolverThresholdValid("balance", 1n)).toBe(true);
    expect(isResolverThresholdValid("supply", MAX_INT64)).toBe(true);
    expect(isResolverThresholdValid("balance", 0n)).toBe(false);
    expect(isResolverThresholdValid("supply", MAX_INT64 + 1n)).toBe(false);
  });
});

describe("gov proposal id format", () => {
  it("accepts ids from 1 to 999999 without leading zeros", () => {
    expect(isGovProposalId("47")).toBe(true);
    expect(isGovProposalId("999999")).toBe(true);
    expect(isGovProposalId("0")).toBe(false);
    expect(isGovProposalId("047")).toBe(false);
    expect(isGovProposalId("1234567")).toBe(false);
    expect(isGovProposalId("")).toBe(false);
    expect(isGovProposalId("4 7")).toBe(false);
  });
});

describe("realm path format", () => {
  it("accepts a gno.land realm with a namespace and a name", () => {
    expect(isRealmPath("gno.land/r/demo/game")).toBe(true);
    expect(isRealmPath("gno.land/r/user/my_realm")).toBe(true);
    expect(isRealmPath("gno.land/r/demo/rps/boards")).toBe(true);
    expect(isRealmPath("  gno.land/r/demo/game  ")).toBe(true);
  });

  it("rejects a package, a bare realm root, and anything not on gno.land", () => {
    expect(isRealmPath("gno.land/p/demo/token")).toBe(false);
    expect(isRealmPath("gno.land/r/demo")).toBe(false);
    expect(isRealmPath("gno.land/r/Demo/Game")).toBe(false);
    expect(isRealmPath("https://gno.land/r/demo/game")).toBe(false);
    expect(isRealmPath("")).toBe(false);
  });
});

describe("feed resolver kinds", () => {
  it("keeps the feed input modes per kind", () => {
    expect(resolverTargetMode("price_above")).toBe("symbol");
    expect(resolverTargetMode("match_win")).toBe("match");
    expect(resolverAmountMode("price_above")).toBe("usd");
    expect(resolverAmountMode("match_win")).toBe("none");
    expect(resolverInputLabel("price_above")).toBe("Price above (USD)");
    expect(resolverInputLabel("match_win")).toBe("Expected outcome");
    expect(resolverHint("price_above")).toBe("Enter the price in dollars. It is stored in cents.");
    expect(resolverHint("match_win")).toBe("Pick the result the feed must report.");
  });

  it.each([
    ["price_above", "BTC", true],
    ["price_above", "DOGE1", true],
    ["price_above", "A".repeat(16), true],
    ["price_above", "A".repeat(17), false],
    ["price_above", "btc", false],
    ["price_above", "BTC-USDT", false],
    ["price_above", "BTC USDT", false],
    ["price_above", "", false],
    ["match_win", "epl-arsenal-chelsea:home", true],
    ["match_win", "ucl-rmadrid-inter-draw", false],
    ["match_win", "epl-arsenal-chelsea:1-0", false],
    ["match_win", "epl-arsenal-chelsea:", false],
    ["match_win", "abc:home", false],
    ["match_win", "EPL-arsenal-chelsea:home", false],
    ["match_win", "epl-arsenal-chelsea:home:away", false],
  ] as const)("validates a %s target of %j as %s", (kind, target, valid) => {
    expect(isResolverTargetValid(kind, target)).toBe(valid);
  });

  it("requires a positive price threshold and no match threshold", () => {
    expect(isResolverThresholdValid("price_above", 1n)).toBe(true);
    expect(isResolverThresholdValid("price_above", MAX_INT64)).toBe(true);
    expect(isResolverThresholdValid("price_above", 0n)).toBe(false);
    expect(isResolverThresholdValid("price_above", MAX_INT64 + 1n)).toBe(false);
    expect(isResolverThresholdValid("match_win", 0n)).toBe(true);
    expect(isResolverThresholdValid("match_win", 1n)).toBe(false);
  });

  it("splits a match target into the feed id and the outcome", () => {
    expect(splitMatchTarget("epl-arsenal-chelsea:home")).toEqual({
      matchId: "epl-arsenal-chelsea",
      outcome: "home",
    });
    expect(splitMatchTarget("no-separator")).toBeNull();
    expect(isFeedMatchId("epl-arsenal-chelsea")).toBe(true);
    expect(isFeedMatchId("ucl-2026-final")).toBe(true);
    expect(isFeedMatchId("abc")).toBe(false);
    expect(isFeedMatchId("x".repeat(65))).toBe(false);
    expect(isFeedMatchId("EPL-arsenal")).toBe(false);
    expect(isFeedOutcome("home")).toBe(true);
    expect(isFeedOutcome("draw")).toBe(true);
    expect(isFeedOutcome("1-0")).toBe(false);
    expect(isFeedOutcome("")).toBe(false);
  });

  it("converts a dollar quote into the cents the feed reports", () => {
    expect(FEED_PRICE_DECIMALS).toBe(2);
    expect(usdToFeedUnits("100000")).toBe(10000000n);
    expect(usdToFeedUnits("2.4")).toBe(240n);
    expect(usdToFeedUnits("0.5")).toBe(50n);
    expect(usdToFeedUnits("0.01")).toBe(1n);
    expect(usdToFeedUnits("2.415")).toBeNull();
    expect(usdToFeedUnits("0")).toBeNull();
    expect(usdToFeedUnits("-1")).toBeNull();
    expect(usdToFeedUnits("1,000")).toBeNull();
    expect(usdToFeedUnits("")).toBeNull();
  });
});
