import { afterEach, describe, expect, it, vi } from "vitest";
import { HYPERLIQUID_INFO_URL, HyperliquidPriceSource, extractMids, scaleMid } from "../src/hyperliquid.ts";

afterEach(() => {
  vi.unstubAllGlobals();
});

// Mirrors the live POST /info {"type":"allMids"} payload: a flat asset to mid
// string map covering perp markets (@N), spot pairs (#N/N) and main assets.
const REALISTIC_MIDS: Record<string, string> = {
  BTC: "91234.56",
  ETH: "3456.78",
  SOL: "178.9",
  ARB: "1.2345",
  DOGE: "0.12345",
  "@1": "0.05",
  "PURR/USDC": "12.3",
};

function stubMidsResponse(
  payload: Record<string, string> | { mids: Record<string, string> },
  status = 200,
): ReturnType<typeof vi.fn> {
  const fetchMock = vi.fn(async () => new Response(JSON.stringify(payload), { status }));
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

describe("HyperliquidPriceSource mapping", () => {
  it("maps a realistic allMids payload to scaled USD cent values", async () => {
    stubMidsResponse(REALISTIC_MIDS);
    const source = new HyperliquidPriceSource();
    await expect(source.fetchPrices(["BTC", "ETH", "SOL"])).resolves.toEqual([
      { key: "BTC", kind: "price", value: "9123456", decimals: 2 },
      { key: "ETH", kind: "price", value: "345678", decimals: 2 },
      { key: "SOL", kind: "price", value: "17890", decimals: 2 },
    ]);
  });

  it("sends a POST allMids request to the info endpoint", async () => {
    const fetchMock = stubMidsResponse(REALISTIC_MIDS);
    const source = new HyperliquidPriceSource();
    await source.fetchPrices(["BTC"]);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock).toHaveBeenCalledWith(HYPERLIQUID_INFO_URL, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: '{"type":"allMids"}',
    });
  });

  it("also accepts the documented mids wrapper shape", async () => {
    stubMidsResponse({ mids: REALISTIC_MIDS });
    const source = new HyperliquidPriceSource();
    await expect(source.fetchPrices(["BTC"])).resolves.toEqual([
      { key: "BTC", kind: "price", value: "9123456", decimals: 2 },
    ]);
  });

  it("rounds half up at the cent boundary", async () => {
    stubMidsResponse({ DOGE: "0.125" });
    const source = new HyperliquidPriceSource();
    await expect(source.fetchPrices(["DOGE"])).resolves.toEqual([
      { key: "DOGE", kind: "price", value: "13", decimals: 2 },
    ]);
  });
});

describe("HyperliquidPriceSource guards", () => {
  it("skips symbols that are missing, negative, zero, non finite or absurd", async () => {
    stubMidsResponse({
      BTC: "91234.56",
      ETH: "-1.5",
      SOL: "0",
      ARB: "NaN",
      DOGE: "10000000000000.01",
      JELLY: "0.0000123",
    });
    const source = new HyperliquidPriceSource();
    await expect(source.fetchPrices(["BTC", "ETH", "SOL", "ARB", "DOGE", "JELLY", "AAVE"])).resolves.toEqual([
      { key: "BTC", kind: "price", value: "9123456", decimals: 2 },
    ]);
  });

  it("rejects an HTTP error status with a concise message", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response("gateway timeout", { status: 500 })),
    );
    const source = new HyperliquidPriceSource();
    await expect(source.fetchPrices(["BTC"])).rejects.toThrow(/HTTP 500/);
  });

  it("rejects payloads with an unexpected shape", async () => {
    for (const bad of [{ error: "bad request" }, [1, 2, 3], { mids: { BTC: 5 } }]) {
      vi.stubGlobal(
        "fetch",
        vi.fn(async () => new Response(JSON.stringify(bad), { status: 200 })),
      );
      const source = new HyperliquidPriceSource();
      await expect(source.fetchPrices(["BTC"])).rejects.toThrow(/unexpected shape/);
    }
  });
});

describe("scaleMid", () => {
  it("scales valid quotes to integer cents with half up rounding", () => {
    expect(scaleMid("91234.56")).toBe(9123456n);
    expect(scaleMid("3456.789")).toBe(345679n);
    expect(scaleMid("178.9")).toBe(17890n);
    expect(scaleMid("10")).toBe(1000n);
    expect(scaleMid("0.005")).toBe(1n);
    expect(scaleMid("0.12345")).toBe(12n);
  });

  it("rejects quotes that are not plain positive decimals", () => {
    expect(scaleMid("0.004")).toBeNull();
    expect(scaleMid("0.0000123")).toBeNull();
    expect(scaleMid("-1.5")).toBeNull();
    expect(scaleMid("NaN")).toBeNull();
    expect(scaleMid("Infinity")).toBeNull();
    expect(scaleMid("1e5")).toBeNull();
    expect(scaleMid("")).toBeNull();
    expect(scaleMid("12.34.56")).toBeNull();
    expect(scaleMid(" 91234.56 ")).toBeNull();
  });

  it("keeps exactly 10^15 scaled and rejects anything above", () => {
    expect(scaleMid("10000000000000")).toBe(1000000000000000n);
    expect(scaleMid("10000000000000.01")).toBeNull();
    expect(scaleMid("99999999999999999")).toBeNull();
  });
});

describe("extractMids", () => {
  it("reads the live flat map, the wrapped variant, and nothing else", () => {
    expect(extractMids(REALISTIC_MIDS)).toEqual(REALISTIC_MIDS);
    expect(extractMids({ mids: REALISTIC_MIDS })).toEqual(REALISTIC_MIDS);
    expect(extractMids({ error: "x" })).toBeNull();
    expect(extractMids(null)).toBeNull();
    expect(extractMids([1])).toBeNull();
    expect(extractMids({ BTC: 1 })).toBeNull();
  });
});
