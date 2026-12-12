import { describe, expect, it } from "vitest";
import {
  combinePoints,
  Deduplicator,
  medianOf,
  ResultLedger,
  StalenessGuard,
  isAlreadyStoredFailure,
  assessStaleness,
} from "../src/pipeline.ts";
import type { DataPoint } from "../src/types.ts";

function point(key: string, value: string, kind: "price" | "result" = "price", decimals?: number): DataPoint {
  return decimals === undefined ? { key, kind, value } : { key, kind, value, decimals };
}

describe("ResultLedger", () => {
  it("lets a fixture that never landed be planned again", () => {
    const results = new ResultLedger();
    expect(results.alreadyReported("epl-che-liv-2026-12-05")).toBe(false);
    expect(results.alreadyReported("epl-che-liv-2026-12-05")).toBe(true);
    results.forget("epl-che-liv-2026-12-05");
    expect(results.alreadyReported("epl-che-liv-2026-12-05")).toBe(false);
    expect(results.size()).toBe(1);
  });

  it("reads the chain's own refusal as a result on record", () => {
    expect(
      isAlreadyStoredFailure(
        'Command failed: gnokey ... Data: errors.FmtError{format:"result already stored"}',
      ),
    ).toBe(true);
  });

  it("does not mistake a dropped connection for a stored result", () => {
    expect(isAlreadyStoredFailure('Post "https://rpc.onyx.testnets.gno.land:443": context deadline exceeded')).toBe(false);
    expect(isAlreadyStoredFailure("submit price rejected: bad submitter")).toBe(false);
  });
});

describe("medianOf", () => {
  it("takes the middle element for odd counts", () => {
    expect(medianOf(["3", "1", "2"])).toBe("2");
    expect(medianOf(["42"])).toBe("42");
    expect(medianOf(["5", "5", "1"])).toBe("5");
    expect(medianOf(["9", "1", "7", "3", "5"])).toBe("5");
  });

  it("uses integer division of the middle two for even counts", () => {
    expect(medianOf(["1", "2"])).toBe("1");
    expect(medianOf(["1", "3"])).toBe("2");
    expect(medianOf(["10", "20", "30", "40"])).toBe("25");
    expect(medianOf(["1", "2", "4", "5"])).toBe("3");
    expect(medianOf(["999999999999998", "999999999999999"])).toBe("999999999999998");
  });

  it("throws on an empty value list", () => {
    expect(() => medianOf([])).toThrow(/empty/);
  });
});

describe("Deduplicator", () => {
  it("reports a duplicate only for a repeated key and round pair", () => {
    const dedup = new Deduplicator();
    expect(dedup.isDuplicate("BTC", 1)).toBe(false);
    expect(dedup.isDuplicate("BTC", 1)).toBe(true);
    expect(dedup.isDuplicate("BTC", 2)).toBe(false);
    expect(dedup.isDuplicate("ETH", 1)).toBe(false);
  });
});

describe("combinePoints", () => {
  it("medians multiple observations per key from one source list", () => {
    const dedup = new Deduplicator();
    const decisions = combinePoints([point("BTC", "9123456", "price", 2), point("BTC", "9123458", "price", 2)], 1, dedup, new ResultLedger());
    expect(decisions).toEqual([{ key: "BTC", kind: "price", scaled: "9123457", decimals: 2 }]);
  });

  it("emits each key at most once per round and keeps later keys alive", () => {
    const dedup = new Deduplicator();
    const results = new ResultLedger();
    expect(combinePoints([point("BTC", "9123456")], 1, dedup, results)).toHaveLength(1);
    expect(combinePoints([point("ETH", "345678")], 1, dedup, results)).toHaveLength(1);
    expect(combinePoints([point("BTC", "9123456")], 1, dedup, results)).toEqual([]);
    expect(combinePoints([point("BTC", "9123456")], 2, dedup, results)).toHaveLength(1);
  });

  it("preserves first appearance order across keys", () => {
    const dedup = new Deduplicator();
    const decisions = combinePoints([point("B", "2"), point("A", "1"), point("C", "3")], 1, dedup, new ResultLedger());
    expect(decisions.map(d => d.key)).toEqual(["B", "A", "C"]);
  });

  it("passes result points through with zero decimals", () => {
    const dedup = new Deduplicator();
    const decisions = combinePoints([point("epl-liv-sun-2026-12-02", "home", "result")], 1, dedup, new ResultLedger());
    expect(decisions).toEqual([{ key: "epl-liv-sun-2026-12-02", kind: "result", scaled: "home", decimals: 0 }]);
  });

  it("drops a result the feed realm would reject outright", () => {
    const dedup = new Deduplicator();
    const results = new ResultLedger();
    const rejected = [
      point("epl-liv-sun-2026-12-02", "HOME_WIN", "result"),
      point("epl-liv-sun-2026-12-02", "1-0", "result"),
      point("EPL-LIV-SUN", "home", "result"),
      point("liv", "home", "result"),
      point("match_1", "home", "result"),
    ];
    expect(combinePoints(rejected, 1, dedup, results)).toEqual([]);
  });

  it("drops a price the feed realm would reject outright", () => {
    const dedup = new Deduplicator();
    const results = new ResultLedger();
    expect(combinePoints([point("btc", "5", "price", 2)], 1, dedup, results)).toEqual([]);
    expect(combinePoints([point("BTC", "0", "price", 2)], 2, dedup, results)).toEqual([]);
    expect(combinePoints([point("BTC", "-5", "price", 2)], 3, dedup, results)).toEqual([]);
    expect(combinePoints([point("BTC", "5", "price", 19)], 4, dedup, results)).toEqual([]);
    expect(combinePoints([point("BTC".repeat(6), "5", "price", 2)], 5, dedup, results)).toEqual([]);
    expect(combinePoints([point("BTC", "5", "price", 18)], 6, dedup, results)).toHaveLength(1);
  });

  it("resubmits a price in the next round but never a finished result", () => {
    const dedup = new Deduplicator();
    const results = new ResultLedger();
    const price = point("BTC", "9123456", "price", 2);
    const result = point("epl-liv-sun-2026-12-02", "home", "result");
    expect(combinePoints([price, result], 1, dedup, results)).toHaveLength(2);
    expect(combinePoints([price, result], 2, dedup, results)).toEqual([
      { key: "BTC", kind: "price", scaled: "9123456", decimals: 2 },
    ]);
    expect(combinePoints([result], 3, dedup, results)).toEqual([]);
  });
});

describe("ResultLedger", () => {
  it("records a match id once and reports every repeat", () => {
    const ledger = new ResultLedger();
    expect(ledger.alreadyReported("epl-liv-sun-2026-12-02")).toBe(false);
    expect(ledger.alreadyReported("epl-liv-sun-2026-12-02")).toBe(true);
    expect(ledger.alreadyReported("epl-bre-ars-2026-12-02")).toBe(false);
  });

  it("keeps price keys out of the result space", () => {
    const ledger = new ResultLedger();
    expect(ledger.alreadyReported("BTC")).toBe(false);
    expect(ledger.alreadyReported("BTC")).toBe(true);
    expect(ledger.size()).toBe(1);
  });
});

describe("staleness comparator", () => {
  it("marks the newest observation stale only when it is older than the limit", () => {
    expect(assessStaleness(100, 105, 5)).toEqual({ stale: false, ageBlocks: 5 });
    expect(assessStaleness(100, 106, 5)).toEqual({ stale: true, ageBlocks: 6 });
    expect(assessStaleness(100, 100, 5)).toEqual({ stale: false, ageBlocks: 0 });
    expect(assessStaleness(106, 100, 5)).toEqual({ stale: false, ageBlocks: -6 });
  });

  it("never blocks when heights are unknown", () => {
    expect(assessStaleness(null, 100, 5)).toEqual({ stale: false, ageBlocks: null });
    expect(assessStaleness(100, null, 5)).toEqual({ stale: false, ageBlocks: null });
  });

  it("exposes the comparator through the guard", () => {
    const guard = new StalenessGuard(10);
    expect(guard.check(0, 11)).toEqual({ stale: true, ageBlocks: 11 });
    expect(guard.check(2, 11)).toEqual({ stale: false, ageBlocks: 9 });
  });
});
