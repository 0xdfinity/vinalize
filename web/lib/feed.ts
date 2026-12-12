import { FEED_PRICE_DECIMALS } from "@/lib/resolvers";

/** A price the feed realm holds for a symbol, in the cents unit a market stores. */
export type FeedPrice = {
  symbol: string;
  units: bigint;
  /** Chain height the median observation was stamped at. */
  height: number;
};

const TUPLE_ENTRY = /^\((\S+) [a-z0-9]+\)$/;

/**
 * GetPrice answers one line per return value, `(4415850 int64)`. Verified against
 * the live feed realm on 2026-12-05. A symbol with no observations answers with a
 * false flag rather than an error, so the flag decides and a zero never reads as a
 * price of nothing.
 */
export function parseGetPrice(symbol: string, raw: string): FeedPrice | null {
  const values = raw
    .split("\n")
    .map((line) => line.trim().match(TUPLE_ENTRY)?.[1])
    .filter((value): value is string => value !== undefined);
  if (values.length < 4 || values[3] !== "true") {
    return null;
  }
  // A realm answer is external input, and a value BigInt cannot hold exactly, such
  // as an exponent, throws rather than reading as a price.
  let value: bigint;
  try {
    value = BigInt(values[0]);
  } catch {
    return null;
  }
  const decimals = Number(values[1]);
  const height = Number(values[2]);
  if (!Number.isInteger(decimals) || decimals < 0 || !Number.isInteger(height)) {
    return null;
  }
  return { symbol, units: toCents(value, decimals), height };
}

function toCents(value: bigint, decimals: number): bigint {
  const difference = FEED_PRICE_DECIMALS - decimals;
  if (difference >= 0) {
    return value * 10n ** BigInt(difference);
  }
  const divisor = 10n ** BigInt(-difference);
  return (value + divisor / 2n) / divisor;
}

/** Cents rendered without trailing zeros a user would never type: $44,158.50. */
export function feedPriceToInput(units: bigint): string {
  const whole = units / 100n;
  const cents = units % 100n;
  if (cents === 0n) {
    return whole.toString();
  }
  return `${whole}.${cents.toString().padStart(2, "0")}`.replace(/0$/, "");
}
