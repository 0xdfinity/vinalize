import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import {
  formatMultiple,
  formatPayoutBack,
  payoutIfSideWins,
  payoutMultipleHundredths,
  previewPayouts,
} from "@/lib/payout";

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
  payouts: PayoutVector[];
};

describe("payoutIfSideWins", () => {
  it("returns the stake when both pools are empty", () => {
    expect(
      payoutIfSideWins({
        stakeUgnot: 10n,
        yesPoolUgnot: 0n,
        noPoolUgnot: 0n,
        side: "yes",
        feeBps: 0n,
      }),
    ).toBe(10n);
  });

  it("pays the whole one-sided pool when backing the empty side", () => {
    // 10 staked into an empty YES pool against 100 NO: 10 * 110 / 10.
    expect(
      payoutIfSideWins({
        stakeUgnot: 10n,
        yesPoolUgnot: 0n,
        noPoolUgnot: 100n,
        side: "yes",
        feeBps: 0n,
      }),
    ).toBe(110n);
    // Backing the already funded NO side only returns the stake: 10 * 110 / 110.
    expect(
      payoutIfSideWins({
        stakeUgnot: 10n,
        yesPoolUgnot: 0n,
        noPoolUgnot: 100n,
        side: "no",
        feeBps: 0n,
      }),
    ).toBe(10n);
  });

  it("adds the stake to the side it is placed on before the split", () => {
    const pools = { stakeUgnot: 10n, yesPoolUgnot: 90n, noPoolUgnot: 0n, feeBps: 0n };
    // YES: 10 * 100 / 100; NO: 10 * 100 / 10.
    expect(payoutIfSideWins({ ...pools, side: "yes" })).toBe(10n);
    expect(payoutIfSideWins({ ...pools, side: "no" })).toBe(100n);
  });

  it("handles a stake larger than either pool", () => {
    // Pools 5 + 5 grow to 105 + 5: 100 * 110 / 105 = 104.76, floored.
    expect(
      payoutIfSideWins({
        stakeUgnot: 100n,
        yesPoolUgnot: 5n,
        noPoolUgnot: 5n,
        side: "yes",
        feeBps: 0n,
      }),
    ).toBe(104n);
  });

  it("rounds down like the realm, never up", () => {
    // 1 * 10 / 4 = 2.5 -> 2.
    expect(
      payoutIfSideWins({
        stakeUgnot: 1n,
        yesPoolUgnot: 3n,
        noPoolUgnot: 6n,
        side: "yes",
        feeBps: 0n,
      }),
    ).toBe(2n);
  });

  it("applies the fee after the split with integer math", () => {
    // Gross 10 * 100 / 50 = 20, then a 2% fee: 19.6 -> 19.
    expect(
      payoutIfSideWins({
        stakeUgnot: 10n,
        yesPoolUgnot: 40n,
        noPoolUgnot: 50n,
        side: "yes",
        feeBps: 200n,
      }),
    ).toBe(19n);
  });

  it("returns zero for a zero stake", () => {
    expect(
      payoutIfSideWins({
        stakeUgnot: 0n,
        yesPoolUgnot: 0n,
        noPoolUgnot: 0n,
        side: "no",
        feeBps: 0n,
      }),
    ).toBe(0n);
  });

  it("rejects negative pools and an impossible fee", () => {
    expect(() =>
      payoutIfSideWins({
        stakeUgnot: 1n,
        yesPoolUgnot: -1n,
        noPoolUgnot: 0n,
        side: "yes",
        feeBps: 0n,
      }),
    ).toThrow();
    expect(() =>
      payoutIfSideWins({
        stakeUgnot: 1n,
        yesPoolUgnot: 0n,
        noPoolUgnot: 0n,
        side: "yes",
        feeBps: 10_001n,
      }),
    ).toThrow();
  });

  it("matches every shared realm payout vector", () => {
    for (const vector of parity.payouts) {
      const stake = BigInt(vector.stake);
      const winningPool = BigInt(vector.winningPool);
      const totalPool = BigInt(vector.totalPool);
      // Rebuild the pools the vector implies: the stake sits in its own side.
      expect(
        payoutIfSideWins({
          stakeUgnot: stake,
          yesPoolUgnot: winningPool - stake,
          noPoolUgnot: totalPool - winningPool,
          side: "yes",
          feeBps: BigInt(vector.feeBps),
        }),
        vector.name,
      ).toBe(BigInt(vector.payout));
    }
  });
});

describe("payoutMultipleHundredths", () => {
  it("floors the multiple to hundredths", () => {
    expect(payoutMultipleHundredths(2_275_000n, 2_622_328n)).toBe(115n);
    expect(payoutMultipleHundredths(3n, 10n)).toBe(333n);
  });

  it("is zero without a stake or a payout", () => {
    expect(payoutMultipleHundredths(0n, 10n)).toBe(0n);
    expect(payoutMultipleHundredths(10n, 0n)).toBe(0n);
  });
});

describe("previewPayouts", () => {
  it("quotes both sides from the post-bet pools", () => {
    const preview = previewPayouts({
      stakeUgnot: 2_275_000n,
      yesPoolUgnot: 1_000_000n,
      noPoolUgnot: 500_000n,
      feeBps: 0n,
    });
    expect(preview.yes).toEqual({ payoutUgnot: 2_622_328n, multipleHundredths: 115n });
    expect(preview.no).toEqual({ payoutUgnot: 3_094_819n, multipleHundredths: 136n });
  });

  it("carries the fee through both sides", () => {
    const preview = previewPayouts({
      stakeUgnot: 10n,
      yesPoolUgnot: 40n,
      noPoolUgnot: 50n,
      feeBps: 200n,
    });
    // YES: gross 20 -> 19. NO: gross 16 -> 15.68 -> 15.
    expect(preview.yes.payoutUgnot).toBe(19n);
    expect(preview.no.payoutUgnot).toBe(15n);
  });

  it("quotes nothing for a zero stake", () => {
    const preview = previewPayouts({
      stakeUgnot: 0n,
      yesPoolUgnot: 1_000_000n,
      noPoolUgnot: 500_000n,
      feeBps: 0n,
    });
    expect(preview.yes.payoutUgnot).toBe(0n);
    expect(preview.no.payoutUgnot).toBe(0n);
  });
});

describe("payout formatting", () => {
  it("writes the amount back line", () => {
    expect(formatPayoutBack(420_000n)).toBe("~0.42 GNOT back");
    expect(formatPayoutBack(2_622_328n)).toBe("~2.622328 GNOT back");
  });

  it("trims a multiple to the shortest exact form", () => {
    expect(formatMultiple(115n)).toBe("1.15x");
    expect(formatMultiple(140n)).toBe("1.4x");
    expect(formatMultiple(100n)).toBe("1x");
    expect(formatMultiple(99n)).toBe("0.99x");
    expect(formatMultiple(5n)).toBe("0.05x");
    expect(formatMultiple(1_000n)).toBe("10x");
  });
});
