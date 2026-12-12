import { describe, expect, it } from "vitest";
import {
  acceptsPriceSubmission,
  acceptsResultSubmission,
  isValidMatchId,
  isValidOutcome,
  isValidSymbol,
  MAX_DECIMALS,
} from "../src/feed-shape.ts";

// These shapes are the intersection of r/feed/submit.gno (isValidSymbol,
// isValidMatchID, isValidOutcome) and r/vinalize/create.gno (validatedPriceSymbol,
// validatedMatchTarget via validFeedPart). Both realms agree, so the relayer
// must not be looser than either.
describe("isValidSymbol", () => {
  it("accepts 1 to 16 upper case letters and digits", () => {
    for (const symbol of ["BTC", "ETH", "SOL", "XRP", "DOGE", "BNB", "A", "USDC", "1234"]) {
      expect(isValidSymbol(symbol)).toBe(true);
    }
  });

  it("rejects empty, oversized, lower case, punctuated and spaced symbols", () => {
    expect(isValidSymbol("")).toBe(false);
    expect(isValidSymbol("A".repeat(17))).toBe(false);
    expect(isValidSymbol("A".repeat(16))).toBe(true);
    expect(isValidSymbol("btc")).toBe(false);
    expect(isValidSymbol("BTC-USDC")).toBe(false);
    expect(isValidSymbol("BTC ")).toBe(false);
    expect(isValidSymbol("ÉTH")).toBe(false);
  });
});

describe("isValidMatchId", () => {
  it("accepts 4 to 64 lower case letters, digits and hyphens", () => {
    expect(isValidMatchId("epl-liv-sun-2026-12-02")).toBe(true);
    expect(isValidMatchId("abcd")).toBe(true);
    expect(isValidMatchId("m".repeat(64))).toBe(true);
    expect(isValidMatchId("match-1")).toBe(true);
  });

  it("rejects the shapes both realms reject", () => {
    expect(isValidMatchId("")).toBe(false);
    expect(isValidMatchId("abc")).toBe(false);
    expect(isValidMatchId("m".repeat(65))).toBe(false);
    expect(isValidMatchId("MATCH1")).toBe(false);
    expect(isValidMatchId("match_1")).toBe(false);
    expect(isValidMatchId("match 1")).toBe(false);
    expect(isValidMatchId("match:1")).toBe(false);
  });
});

describe("isValidOutcome", () => {
  it("accepts 1 to 32 lower case letters and hyphens but never digits", () => {
    expect(isValidOutcome("home")).toBe(true);
    expect(isValidOutcome("away")).toBe(true);
    expect(isValidOutcome("draw")).toBe(true);
    expect(isValidOutcome("o".repeat(32))).toBe(true);
    expect(isValidOutcome("HOME")).toBe(false);
    expect(isValidOutcome("HOME_WIN")).toBe(false);
    expect(isValidOutcome("home2")).toBe(false);
    expect(isValidOutcome("1-0")).toBe(false);
    expect(isValidOutcome("")).toBe(false);
    expect(isValidOutcome("o".repeat(33))).toBe(false);
  });
});

describe("acceptsPriceSubmission", () => {
  it("mirrors the realm guards on value sign and decimals", () => {
    expect(acceptsPriceSubmission("BTC", "9123456", 2)).toBe(true);
    expect(acceptsPriceSubmission("BTC", "1", 0)).toBe(true);
    expect(acceptsPriceSubmission("BTC", "0", 2)).toBe(false);
    expect(acceptsPriceSubmission("BTC", "-5", 2)).toBe(false);
    expect(acceptsPriceSubmission("BTC", "1.5", 2)).toBe(false);
    expect(acceptsPriceSubmission("btc", "5", 2)).toBe(false);
    expect(acceptsPriceSubmission("BTC", "5", MAX_DECIMALS + 1)).toBe(false);
    expect(acceptsPriceSubmission("BTC", "5", 1.5)).toBe(false);
    expect(acceptsPriceSubmission("BTC", "", 2)).toBe(false);
  });
});

describe("acceptsResultSubmission", () => {
  it("requires both parts to satisfy the realm charset", () => {
    expect(acceptsResultSubmission("epl-liv-sun-2026-12-02", "home")).toBe(true);
    expect(acceptsResultSubmission("epl-liv-sun-2026-12-02", "HOME")).toBe(false);
    expect(acceptsResultSubmission("EPL-liv-sun", "home")).toBe(false);
    expect(acceptsResultSubmission("ab", "home")).toBe(false);
    expect(acceptsResultSubmission("epl-liv-sun", "1-0")).toBe(false);
    // Shape only: the house scheme in match-id.ts is what insists on a
    // competition prefix and a date, the realm accepts any 4 to 64 character
    // lower case id, so the guard must not invent extra rules.
    expect(acceptsResultSubmission("liv-sun", "home")).toBe(true);
  });
});
