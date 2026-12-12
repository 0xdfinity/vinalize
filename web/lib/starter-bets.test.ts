import { describe, expect, it } from "vitest";
import {
  isResolverThresholdValid,
  isResolverTargetValid,
} from "@/lib/resolvers";
import {
  STARTER_BETS,
  starterInput,
  starterRule,
  type StarterBet,
} from "@/lib/starter-bets";

const HEIGHT = 1_595_783n;
const WALLET = "g1jg8mtutu9khhfwc4nxmuhcpftf0pajdhfvsqf5";
const UNSUPPORTED_KINDS = ["price_above", "match_win", "external_report"];

describe("starter bets", () => {
  it("offers at least three bets to start from", () => {
    expect(STARTER_BETS.length).toBeGreaterThanOrEqual(3);
  });

  it("gives every starter a unique id", () => {
    const ids = STARTER_BETS.map((starter) => starter.id);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it("uses only resolvers that settle from chain state today", () => {
    for (const starter of STARTER_BETS) {
      expect(UNSUPPORTED_KINDS).not.toContain(starter.resolverKind);
    }
  });

  it("asks a question the realm accepts", () => {
    for (const starter of STARTER_BETS) {
      expect(starter.question.trim().length).toBeGreaterThanOrEqual(8);
      expect(starter.question.length).toBeLessThanOrEqual(160);
      expect(starter.question.endsWith("?")).toBe(true);
    }
  });

  it("closes far enough ahead to bet on", () => {
    for (const starter of STARTER_BETS) {
      const input = starterInput(starter, { currentHeight: HEIGHT, walletAddress: WALLET });
      expect(BigInt(input.closeHeight)).toBeGreaterThan(HEIGHT + 119n);
    }
  });

  it("keeps thresholds inside the realm limits", () => {
    for (const starter of STARTER_BETS) {
      const input = starterInput(starter, { currentHeight: HEIGHT, walletAddress: WALLET });
      expect(isResolverThresholdValid(starter.resolverKind, input.threshold)).toBe(true);
      expect(isResolverTargetValid(starter.resolverKind, input.target)).toBe(true);
    }
  });

  it("leaves the target blank for the wallet to fill", () => {
    const walletStarter: StarterBet | undefined = STARTER_BETS.find(
      (starter) => starter.usesWalletTarget,
    );
    expect(walletStarter).toBeDefined();
    const input = starterInput(walletStarter as StarterBet, {
      currentHeight: HEIGHT,
      walletAddress: "",
    });
    expect(input.target).toBe("");
  });

  it("states the rule in short plain words", () => {
    for (const starter of STARTER_BETS) {
      const rule = starterRule(starter);
      expect(rule.length).toBeGreaterThan(0);
      expect(rule.length).toBeLessThanOrEqual(90);
      expect(rule).not.toMatch(/--/);
      expect(rule.toLowerCase()).not.toContain("block height");
      expect(rule.toLowerCase()).not.toContain("resolver");
    }
  });
});
