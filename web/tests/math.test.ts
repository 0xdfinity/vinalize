import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import {
  calculateOdds,
  calculatePayout,
  parseBaseUnitAmount,
  parseGnotAmount,
  parseGnotToUgnot,
  ugnotToDecimal,
} from "@/lib/math";
import { formatUgnot } from "@/lib/format";

type OddsVector = {
  name: string;
  yesPool: number;
  noPool: number;
  yesBps: number;
  noBps: number;
};

type PayoutVector = {
  name: string;
  stake: number;
  winningPool: number;
  totalPool: number;
  feeBps: number;
  payout: number;
};

const parityPath = resolve(process.cwd(), "..", "p", "vinalize", "testdata", "parity.json");
const parity = JSON.parse(readFileSync(parityPath, "utf8")) as {
  odds: OddsVector[];
  payouts: PayoutVector[];
};

describe("shared protocol vectors", () => {
  it("matches every odds vector", () => {
    for (const vector of parity.odds) {
      expect(calculateOdds(BigInt(vector.yesPool), BigInt(vector.noPool)), vector.name).toEqual([
        vector.yesBps,
        vector.noBps,
      ]);
    }
  });

  it("matches every payout vector", () => {
    for (const vector of parity.payouts) {
      const result = calculatePayout(
        BigInt(vector.stake),
        BigInt(vector.winningPool),
        BigInt(vector.totalPool),
        BigInt(vector.feeBps),
      );
      expect(result, vector.name).toBe(BigInt(vector.payout));
    }
  });

  it("rejects invalid financial inputs", () => {
    expect(() => calculateOdds(-1n, 0n)).toThrow();
    expect(() => calculatePayout(-1n, 10n, 10n)).toThrow();
    expect(() => calculatePayout(1n, 0n, 10n)).toThrow();
    expect(() => calculatePayout(1n, 10n, 9n)).toThrow();
    expect(() => calculatePayout(1n, 10n, 10n, 10001n)).toThrow();
  });
});

describe("decimal amount conversion", () => {
  it("converts whole GNOT to ugnot with bigint", () => {
    expect(parseGnotToUgnot("25")).toBe(25_000_000n);
    expect(parseGnotToUgnot("1.5")).toBe(1_500_000n);
    expect(parseGnotToUgnot("0.000001")).toBe(1n);
  });

  it("rejects more than six decimals and invalid text", () => {
    expect(parseGnotAmount("1.0000001")).toEqual({ ok: false, reason: "decimals" });
    expect(parseGnotAmount("abc")).toEqual({ ok: false, reason: "invalid" });
    expect(parseGnotAmount("0")).toEqual({ ok: false, reason: "invalid" });
    expect(parseGnotAmount("")).toEqual({ ok: false, reason: "empty" });
  });

  it("caps an amount at the connected balance", () => {
    expect(parseGnotAmount("5", 4_000_000n)).toEqual({ ok: false, reason: "balance" });
    expect(parseGnotAmount("4", 4_000_000n)).toEqual({ ok: true, ugnot: 4_000_000n });
  });

  it("formats amounts without floating point loss", () => {
    expect(formatUgnot(1_500_000n)).toBe("1.5");
    expect(formatUgnot(250_000_000_000n)).toBe("250,000");
    expect(formatUgnot(1n)).toBe("0.000001");
  });

  it("writes a plain decimal that the amount field reads back", () => {
    expect(ugnotToDecimal(180_000n)).toBe("0.18");
    expect(ugnotToDecimal(2_500_000_000n)).toBe("2500");
    expect(parseGnotToUgnot(ugnotToDecimal(1_000_000_003n))).toBe(1_000_000_003n);
  });
});

describe("parseBaseUnitAmount", () => {
  it.each([
    ["1", 1n],
    ["1000000", 1_000_000n],
    [" 1000000 ", 1_000_000n],
    ["00001000000", 1_000_000n],
    ["9223372036854775807", 9_223_372_036_854_775_807n],
  ])("accepts %s", (input, want) => {
    expect(parseBaseUnitAmount(input)).toEqual({ ok: true, amount: want });
  });

  it.each(["", " ", "0", "-1", "+5", "1.5", "1e6", "abc", "1_000", "١٢٣", "１２３"])(
    "rejects %s as invalid",
    (input) => {
      expect(parseBaseUnitAmount(input)).toEqual({ ok: false, reason: "invalid" });
    },
  );

  it.each(["9223372036854775808", "99999999999999999999999"])(
    "rejects %s above the chain bound",
    (input) => {
      expect(parseBaseUnitAmount(input)).toEqual({ ok: false, reason: "too_large" });
    },
  );
});
