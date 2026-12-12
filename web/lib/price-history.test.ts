import { describe, expect, it, vi } from "vitest";
import { createPriceHistory } from "@/lib/price-history";

describe("createPriceHistory", () => {
  it("replaces an existing sample at the same height", () => {
    const history = createPriceHistory(async () => null);
    history.record({ height: 4n, value: 0.4 });
    const series = history.record({ height: 4n, value: 0.6 });

    expect(series).toEqual([{ height: 4n, value: 0.6 }]);
    expect(history.latest()).toEqual({ height: 4n, value: 0.6 });
    expect(history.samples()).toEqual([{ height: 4n, value: 0.6 }]);
  });

  it("keeps only the most recent samples within the cap", () => {
    const history = createPriceHistory(async () => null, { cap: 2 });
    history.record({ height: 1n, value: 0.1 });
    history.record({ height: 2n, value: 0.2 });
    const series = history.record({ height: 3n, value: 0.3 });

    expect(series).toEqual([
      { height: 2n, value: 0.2 },
      { height: 3n, value: 0.3 },
    ]);
  });

  it("ignores malformed poll results", () => {
    const history = createPriceHistory(async () => null);
    expect(history.record(null)).toEqual([]);
    expect(history.record({ height: -1n, value: 0.5 })).toEqual([]);
    expect(history.record({ height: 1n, value: Number.NaN })).toEqual([]);
    expect(history.latest()).toBeNull();
  });

  it("keeps prior samples when the poll fails", async () => {
    const poll = vi.fn(async () => {
      throw new Error("offline");
    });
    const history = createPriceHistory(poll);
    history.record({ height: 1n, value: 0.5 });

    await expect(history.refresh()).resolves.toEqual([{ height: 1n, value: 0.5 }]);
    expect(history.latest()).toEqual({ height: 1n, value: 0.5 });
    expect(poll).toHaveBeenCalledTimes(1);
  });
});
