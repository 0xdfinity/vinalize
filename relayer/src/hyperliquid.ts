import type { DataPoint } from "./types.ts";

export const HYPERLIQUID_INFO_URL = "https://api.hyperliquid.xyz/info";

const PRICE_DECIMALS = 2;
const SCALE = 100n;
// Quotes above 10^15 scaled are treated as corrupted data, not prices.
const MAX_SCALED = 1_000_000_000_000_000n;
// Only plain non negative decimals are accepted, which also rejects NaN,
// Infinity, exponent notation, signs and surrounding whitespace.
const MID_PATTERN = /^\d+(\.\d+)?$/;

export type MidMap = Record<string, string>;

function isStringMap(value: unknown): value is Record<string, string> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return false;
  return Object.values(value as Record<string, unknown>).every(entry => typeof entry === "string");
}

// The flat fallback must not swallow error payloads like {"error": "..."}:
// a real mid map always carries at least one numeric looking value.
function looksLikeMidMap(value: unknown): value is Record<string, string> {
  if (!isStringMap(value)) return false;
  const entries = Object.values(value);
  if (entries.length === 0) return false;
  return entries.some(entry => /^\d+(\.\d+)?$/.test(entry));
}

// The live allMids endpoint answers with a flat asset to mid map (verified
// against api.hyperliquid.xyz, HTTP 200, all values strings), while some docs
// describe a {"mids": {...}} wrapper: accept both, prefer the wrapper only
// when its values are all strings.
export function extractMids(payload: unknown): MidMap | null {
  if (typeof payload !== "object" || payload === null || Array.isArray(payload)) return null;
  const record = payload as Record<string, unknown>;
  const wrapped = record["mids"];
  if (isStringMap(wrapped)) return wrapped;
  if (looksLikeMidMap(record)) return record;
  return null;
}

// Scales a mid quote to an integer with PRICE_DECIMALS places using exact
// decimal arithmetic: no float rounding surprises like 2.675 turning into 267.
// Returns null when a guard rejects the quote: non finite, negative, zero or
// above the absurd cap.
export function scaleMid(mid: string): bigint | null {
  if (!MID_PATTERN.test(mid)) return null;
  const dot = mid.indexOf(".");
  const intPart = dot === -1 ? mid : mid.slice(0, dot);
  const fracPart = dot === -1 ? "" : mid.slice(dot + 1);
  const kept = fracPart.slice(0, PRICE_DECIMALS).padEnd(PRICE_DECIMALS, "0");
  let scaled = BigInt(intPart) * SCALE + BigInt(kept);
  if (fracPart.length > PRICE_DECIMALS && Number(fracPart.charAt(PRICE_DECIMALS)) >= 5) {
    scaled += 1n;
  }
  if (scaled === 0n) return null;
  if (scaled > MAX_SCALED) return null;
  return scaled;
}

export class HyperliquidPriceSource {
  constructor(private readonly url: string = HYPERLIQUID_INFO_URL) {}

  async fetchAllMids(): Promise<MidMap> {
    const response = await fetch(this.url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ type: "allMids" }),
    });
    if (!response.ok) {
      throw new Error(`hyperliquid allMids request failed with HTTP ${response.status}`);
    }
    const payload: unknown = await response.json();
    const mids = extractMids(payload);
    if (mids === null) {
      throw new Error("hyperliquid allMids response has an unexpected shape");
    }
    return mids;
  }

  toDataPoints(mids: MidMap, symbols: readonly string[]): DataPoint[] {
    const points: DataPoint[] = [];
    for (const symbol of symbols) {
      // Hyperliquid names assets with upper case symbols.
      const key = symbol.toUpperCase();
      const mid = mids[key];
      if (mid === undefined) continue;
      const scaled = scaleMid(mid);
      if (scaled === null) continue;
      points.push({ key, kind: "price", value: scaled.toString(), decimals: PRICE_DECIMALS });
    }
    return points;
  }

  async fetchPrices(symbols: readonly string[]): Promise<DataPoint[]> {
    return this.toDataPoints(await this.fetchAllMids(), symbols);
  }
}
