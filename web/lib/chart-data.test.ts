import { describe, expect, it } from "vitest";
import { buildPoolSeries } from "@/lib/chart-data";
import type { Activity } from "@/lib/market";

const activity = (overrides: Partial<Activity>): Activity => ({
  id: 1n,
  marketId: 1n,
  bettor: "g1bettor",
  side: "yes",
  stakeUgnot: 1_000_000n,
  height: 1n,
  ...overrides,
});

describe("buildPoolSeries", () => {
  it("returns no points without activity", () => {
    expect(buildPoolSeries([])).toEqual([]);
  });

  it("accumulates a single side from a zero seed", () => {
    expect(buildPoolSeries([activity({ height: 5n, stakeUgnot: 2n })])).toEqual([
      { height: 5n, yesUgnot: 0n, noUgnot: 0n, totalUgnot: 0n },
      { height: 5n, yesUgnot: 2n, noUgnot: 0n, totalUgnot: 2n },
    ]);
  });

  it("tracks both sides in height order", () => {
    const series = buildPoolSeries([
      activity({ id: 1n, height: 4n, side: "yes", stakeUgnot: 3n }),
      activity({ id: 2n, height: 6n, side: "no", stakeUgnot: 1n }),
      activity({ id: 3n, height: 5n, side: "yes", stakeUgnot: 2n }),
    ]);
    expect(series.map((point) => point.height)).toEqual([4n, 4n, 5n, 6n]);
    expect(series[2]).toEqual({ height: 5n, yesUgnot: 5n, noUgnot: 0n, totalUgnot: 5n });
    expect(series[3]).toEqual({ height: 6n, yesUgnot: 5n, noUgnot: 1n, totalUgnot: 6n });
  });

  it("breaks same height ties by input order", () => {
    const series = buildPoolSeries([
      activity({ id: 1n, height: 4n, side: "yes", stakeUgnot: 1n }),
      activity({ id: 2n, height: 4n, side: "no", stakeUgnot: 2n }),
    ]);
    expect(series.map((point) => [point.yesUgnot, point.noUgnot])).toEqual([
      [0n, 0n],
      [1n, 0n],
      [1n, 2n],
    ]);
  });
});
