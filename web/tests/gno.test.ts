import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  CHAIN_READ_TIMEOUT_MS,
  ChainDataError,
  decodeEvalResult,
  readChainHeight,
  readView,
  viewExpressions,
} from "@/lib/gno";

const sdk = vi.hoisted(() => ({ evaluateExpression: vi.fn() }));

vi.mock("@gnolang/gno-js-client", () => ({
  GnoJSONRPCProvider: {
    create: async () => ({ evaluateExpression: sdk.evaluateExpression }),
  },
}));

/** Settles to the rejection value so a hanging promise reads as a failure, not a timeout. */
function outcome(promise: Promise<unknown>): Promise<unknown> {
  return promise.then(
    () => "resolved",
    (error: unknown) => error,
  );
}

describe("evaluation result decoding", () => {
  it("decodes a plain JSON response", () => {
    expect(decodeEvalResult('{"markets":[]}')).toEqual({ markets: [] });
  });

  it("unquotes a quoted response once", () => {
    const payload = JSON.stringify('{"markets":[],"note":"a \\"quoted\\" value"}');
    expect(decodeEvalResult(payload)).toEqual({
      markets: [],
      note: 'a "quoted" value',
    });
  });

  it("unquotes the SDK parenthesized string response", () => {
    const body = '{"markets":[],"note":"a \\"quoted\\" value"}';
    expect(decodeEvalResult(`(${JSON.stringify(body)})`)).toEqual({
      markets: [],
      note: 'a "quoted" value',
    });
  });

  it("unquotes the SDK typed Gno string response", () => {
    const body = '{"markets":[],"note":"a \\"quoted\\" value"}';
    expect(decodeEvalResult(`(${JSON.stringify(body)} string)`)).toEqual({
      markets: [],
      note: 'a "quoted" value',
    });
  });

  it("accepts the SDK response wrapper and a single-item array", () => {
    const body = '{"activity":[{"id":"1"}]}';
    expect(decodeEvalResult({ Response: body })).toEqual({ activity: [{ id: "1" }] });
    expect(decodeEvalResult([body])).toEqual({ activity: [{ id: "1" }] });
  });

  it("returns null for an absent position", () => {
    expect(decodeEvalResult("null")).toBeNull();
  });

  it("rejects empty and malformed responses with one interface error", () => {
    for (const value of ["", "not json", {}, ["a", "b"], 42]) {
      expect(() => decodeEvalResult(value)).toThrow(ChainDataError);
      expect(() => decodeEvalResult(value)).toThrow("Can't reach the network");
    }
  });
});

describe("view expressions", () => {
  it("builds bounded call expressions from the public contract", () => {
    expect(viewExpressions.stats).toBe("GetProtocolStatsJSON()");
    expect(viewExpressions.market("3")).toBe("GetMarketJSON(3)");
    expect(viewExpressions.activity("3", 500)).toBe("GetActivityJSON(3, 50)");
    expect(viewExpressions.leaderboard(500)).toBe("GetLeaderboardJSON(100)");
    expect(viewExpressions.position("3", 'g1"bad')).toBe(
      'GetPositionJSON(3, "g1\\"bad")',
    );
  });

  it("refuses injected identifiers", () => {
    expect(() => viewExpressions.market("3; bad")).toThrow(ChainDataError);
    expect(() => viewExpressions.activity("1e3", 10)).toThrow(ChainDataError);
  });
});

describe("chain read deadlines", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    sdk.evaluateExpression.mockReset();
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it("answers a view read that arrives inside the deadline", async () => {
    sdk.evaluateExpression.mockResolvedValue('{"markets":[]}');
    await expect(readView(viewExpressions.markets)).resolves.toEqual({ markets: [] });
  });

  it("gives up on a view read that never answers", async () => {
    sdk.evaluateExpression.mockImplementation(() => new Promise(() => {}));
    const settled = outcome(readView(viewExpressions.stats));
    await vi.advanceTimersByTimeAsync(CHAIN_READ_TIMEOUT_MS + 1_000);
    expect(await settled).toBeInstanceOf(ChainDataError);
  });

  it("gives up on a status request that never answers and cancels it", async () => {
    let cancelled = false;
    vi.stubGlobal(
      "fetch",
      vi.fn(
        (_url: string, init?: RequestInit) =>
          new Promise((_resolve, reject) => {
            init?.signal?.addEventListener("abort", () => {
              cancelled = true;
              reject(new DOMException("Aborted", "AbortError"));
            });
          }),
      ),
    );
    const settled = outcome(readChainHeight());
    await vi.advanceTimersByTimeAsync(CHAIN_READ_TIMEOUT_MS + 1_000);
    expect(await settled).toBeInstanceOf(ChainDataError);
    expect(cancelled).toBe(true);
  });
});
