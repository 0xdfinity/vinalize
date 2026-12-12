import { describe, expect, it } from "vitest";
import {
  callRecord,
  CLOSING_SOON_BLOCKS,
  closingSoon,
  HABIT_STRIP_CAP,
  settleReady,
} from "@/lib/habits";
import type { Market, Position } from "@/lib/market";
import { makeMarket, makePosition } from "./fixtures";

function positionsOf(entries: Array<[number, Position | null]>): Map<string, Position | null> {
  return new Map(entries.map(([id, value]) => [id.toString(), value]));
}

describe("closingSoon", () => {
  const now = 10_000n;

  it("keeps open markets inside the window, soonest first", () => {
    const markets = [
      makeMarket({ id: 1n, closeHeight: now + 700n }),
      makeMarket({ id: 2n, closeHeight: now + 10n }),
      makeMarket({ id: 3n, closeHeight: now + CLOSING_SOON_BLOCKS }),
    ];

    const result = closingSoon(markets, now);

    expect(result.items.map((market) => market.id)).toEqual([2n, 1n, 3n]);
    expect(result.total).toBe(3);
  });

  it("drops markets outside the window, already closed, or resolved", () => {
    const markets = [
      makeMarket({ id: 1n, closeHeight: now + CLOSING_SOON_BLOCKS + 1n }),
      makeMarket({ id: 2n, closeHeight: now }),
      makeMarket({ id: 3n, closeHeight: now + 100n, status: "resolved", outcome: "yes" }),
      makeMarket({ id: 4n, closeHeight: now + 100n }),
    ];

    const result = closingSoon(markets, now);

    expect(result.items.map((market) => market.id)).toEqual([4n]);
    expect(result.total).toBe(1);
  });

  it("caps the strip but keeps the honest total", () => {
    const markets = Array.from({ length: 7 }, (_, index) =>
      makeMarket({ id: BigInt(index + 1), closeHeight: now + BigInt(100 + index) }),
    );

    const result = closingSoon(markets, now);

    expect(result.items).toHaveLength(HABIT_STRIP_CAP);
    expect(result.total).toBe(7);
    expect(result.items.map((market) => market.id)).toEqual([1n, 2n, 3n]);
  });

  it("honours a custom window and cap", () => {
    const markets = [
      makeMarket({ id: 1n, closeHeight: now + 50n }),
      makeMarket({ id: 2n, closeHeight: now + 150n }),
    ];

    const result = closingSoon(markets, now, { windowBlocks: 100n, cap: 1 });

    expect(result.items.map((market) => market.id)).toEqual([1n]);
    expect(result.total).toBe(1);
  });

  it("derives nothing while the chain height is unknown", () => {
    const result = closingSoon([makeMarket({ closeHeight: 10n })], 0n);

    expect(result).toEqual({ items: [], total: 0 });
  });
});

describe("settleReady", () => {
  const now = 10_000n;

  it("lists open markets past their close height, oldest first", () => {
    const markets = [
      makeMarket({ id: 1n, closeHeight: now - 10n }),
      makeMarket({ id: 2n, closeHeight: now }),
      makeMarket({ id: 3n, closeHeight: now - 500n }),
    ];

    const result = settleReady(markets, now);

    expect(result.items.map((market) => market.id)).toEqual([3n, 1n, 2n]);
    expect(result.total).toBe(3);
  });

  it("leaves out markets still open for bets or already resolved", () => {
    const markets = [
      makeMarket({ id: 1n, closeHeight: now + 1n }),
      makeMarket({ id: 2n, closeHeight: now - 1n, status: "resolved", outcome: "no" }),
      makeMarket({ id: 3n, closeHeight: now - 1n }),
    ];

    const result = settleReady(markets, now);

    expect(result.items.map((market) => market.id)).toEqual([3n]);
  });

  it("caps the strip but keeps the honest total", () => {
    const markets = Array.from({ length: 5 }, (_, index) =>
      makeMarket({ id: BigInt(index + 1), closeHeight: now - BigInt(index) }),
    );

    const result = settleReady(markets, now);

    expect(result.items).toHaveLength(HABIT_STRIP_CAP);
    expect(result.total).toBe(5);
  });

  it("derives nothing while the chain height is unknown", () => {
    const result = settleReady([makeMarket({ closeHeight: 0n })], 0n);

    expect(result).toEqual({ items: [], total: 0 });
  });
});

describe("callRecord", () => {
  function resolvedMarket(overrides: Partial<Market> = {}): Market {
    return makeMarket({ status: "resolved", outcome: "yes", ...overrides });
  }

  it("counts a call as correct when the larger stake side won", () => {
    const markets = [resolvedMarket({ id: 1n, outcome: "yes" })];
    const positions = positionsOf([
      [1, makePosition({ yesStakeUgnot: 2_000_000n, noStakeUgnot: 500_000n })],
    ]);

    const record = callRecord({ markets, positions });

    expect(record).toMatchObject({
      correct: 1,
      wrong: 0,
      invalid: 0,
      resolved: 1,
      accuracy: 1,
      streak: 1,
    });
  });

  it("counts a call as wrong when the larger stake side lost", () => {
    const markets = [resolvedMarket({ id: 1n, outcome: "no" })];
    const positions = positionsOf([
      [1, makePosition({ yesStakeUgnot: 2_000_000n, noStakeUgnot: 500_000n })],
    ]);

    const record = callRecord({ markets, positions });

    expect(record).toMatchObject({ correct: 0, wrong: 1, resolved: 1, accuracy: 0, streak: 0 });
  });

  it("reads the larger side whichever way the wallet split its stake", () => {
    const markets = [resolvedMarket({ id: 1n, outcome: "no" })];
    const positions = positionsOf([
      [1, makePosition({ yesStakeUgnot: 100_000n, noStakeUgnot: 900_000n })],
    ]);

    expect(callRecord({ markets, positions }).correct).toBe(1);
  });

  it("skips a market with no stake and one with equal stakes on both sides", () => {
    const markets = [
      resolvedMarket({ id: 1n }),
      resolvedMarket({ id: 2n }),
      resolvedMarket({ id: 3n }),
    ];
    const positions = positionsOf([
      [1, makePosition({ yesStakeUgnot: 0n, noStakeUgnot: 0n })],
      [2, makePosition({ yesStakeUgnot: 500_000n, noStakeUgnot: 500_000n })],
      [3, makePosition({ yesStakeUgnot: 1_000_000n, noStakeUgnot: 0n })],
    ]);

    const record = callRecord({ markets, positions });

    expect(record.resolved).toBe(1);
    expect(record.correct).toBe(1);
  });

  it("counts invalid outcomes apart from accuracy and the streak", () => {
    const markets = [
      resolvedMarket({ id: 1n, outcome: "yes", closeHeight: 100n }),
      resolvedMarket({ id: 2n, outcome: "invalid", closeHeight: 200n }),
      resolvedMarket({ id: 3n, outcome: "yes", closeHeight: 300n }),
    ];
    const positions = positionsOf([
      [1, makePosition({ yesStakeUgnot: 1_000_000n })],
      [2, makePosition({ yesStakeUgnot: 1_000_000n })],
      [3, makePosition({ yesStakeUgnot: 1_000_000n })],
    ]);

    const record = callRecord({ markets, positions });

    expect(record).toMatchObject({
      correct: 2,
      wrong: 0,
      invalid: 1,
      resolved: 2,
      accuracy: 1,
      streak: 2,
    });
  });

  it("keeps the streak of correct calls ending at the latest settled market", () => {
    const markets = [
      resolvedMarket({ id: 1n, outcome: "yes", closeHeight: 100n }),
      resolvedMarket({ id: 2n, outcome: "no", closeHeight: 200n }),
      resolvedMarket({ id: 3n, outcome: "yes", closeHeight: 300n }),
      resolvedMarket({ id: 4n, outcome: "yes", closeHeight: 400n }),
    ];
    const positions = positionsOf([
      [1, makePosition({ yesStakeUgnot: 1_000_000n })],
      [2, makePosition({ yesStakeUgnot: 1_000_000n })],
      [3, makePosition({ yesStakeUgnot: 1_000_000n })],
      [4, makePosition({ yesStakeUgnot: 1_000_000n })],
    ]);

    const record = callRecord({ markets, positions });

    expect(record.correct).toBe(3);
    expect(record.wrong).toBe(1);
    expect(record.streak).toBe(2);
  });

  it("reads settlement order from the close height, not market id", () => {
    const markets = [
      resolvedMarket({ id: 9n, outcome: "no", closeHeight: 100n }),
      resolvedMarket({ id: 1n, outcome: "yes", closeHeight: 200n }),
    ];
    const positions = positionsOf([
      [9, makePosition({ yesStakeUgnot: 1_000_000n })],
      [1, makePosition({ yesStakeUgnot: 1_000_000n })],
    ]);

    const record = callRecord({ markets, positions });

    expect(record.correct).toBe(1);
    expect(record.wrong).toBe(1);
    // The latest settled market (id 1, closed at 200) was correct.
    expect(record.streak).toBe(1);
  });

  it("reports no accuracy while nothing has settled", () => {
    const record = callRecord({
      markets: [makeMarket({ id: 1n })],
      positions: positionsOf([[1, makePosition({ yesStakeUgnot: 1_000_000n })]]),
    });

    expect(record).toMatchObject({ correct: 0, wrong: 0, invalid: 0, resolved: 0, accuracy: null, streak: 0 });
  });
});
