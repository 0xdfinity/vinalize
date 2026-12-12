import { groupThousands } from "@/lib/match-id";
import { ugnotToDecimal } from "@/lib/math";

export function formatUgnot(value: bigint): string {
  const decimal = ugnotToDecimal(value);
  const dot = decimal.indexOf(".");
  const wholeText = dot === -1 ? decimal : decimal.slice(0, dot);
  const fractionText = dot === -1 ? "" : decimal.slice(dot);
  const sign = wholeText.startsWith("-") ? "-" : "";
  const digits = sign ? wholeText.slice(1) : wholeText;
  return `${sign}${digits.replace(/\B(?=(\d{3})+(?!\d))/g, ",")}${fractionText}`;
}

export function formatAmountWithUnit(value: bigint): string {
  return `${formatUgnot(value)} GNOT`;
}

/**
 * Wugnot is the wrapped GNOT token and is 1:1 with ugnot, not with GNOT:
 * 1 wugnot = 1 ugnot = 0.000001 GNOT. It has 0 decimals, so the stored integer
 * is the amount, and calling it whole GNOT overstates it a million times.
 */
export function formatWugnot(value: bigint): string {
  return `${groupThousands(value)} wugnot`;
}

/** The GNOT worth of a wugnot figure, at the 6 decimals the unit has. */
export function formatWugnotInGnot(value: bigint): string {
  return `${formatUgnot(value)} GNOT`;
}

export function formatPercent(bps: number): string {
  return `${Math.round(bps / 100)}%`;
}

export function formatBasisPoints(bps: number): string {
  return `${(bps / 100).toFixed(2)}%`;
}

export function formatBlock(height: bigint): string {
  return `#${height.toString()}`;
}

/**
 * Measured Onyx block time in seconds. Two independent windows on the live RPC
 * agree: 43 blocks over 158.9s and 696 blocks over 43 minutes, both 3.70 s.
 * Every timing word a bettor reads, and every deadline the create flow converts
 * to a block height, is derived from this one figure.
 */
export const BLOCK_SECONDS = 3.7;

/** Blocks that fill one minute at the Onyx cadence. */
const BLOCKS_PER_MINUTE = BigInt(Math.round(60 / BLOCK_SECONDS));

/** Whole minutes covered by a block distance, always rounding up so a gap never reads as zero. */
export function blocksToMinutes(blocks: bigint): number {
  if (blocks <= 0n) {
    return 0;
  }
  // Integer ceil keeps bigint math exact at whatever cadence BLOCK_SECONDS states.
  return Number((blocks + BLOCKS_PER_MINUTE - 1n) / BLOCKS_PER_MINUTE);
}

/** Compact duration words ("4 min", "2 h", "3 d") from a block distance. */
export function formatBlockDistance(blocks: bigint): string {
  const minutes = blocksToMinutes(blocks);
  if (minutes < 60) {
    return `${minutes} min`;
  }
  if (minutes < 60 * 24) {
    return `${Math.round(minutes / 60)} h`;
  }
  return `${Math.round(minutes / (60 * 24))} d`;
}

/** When a market closes or closed, in consumer status words. Never a raw block number. */
export function closeStatus(closeHeight: bigint, currentHeight: bigint): string {
  if (currentHeight >= closeHeight) {
    const elapsed = currentHeight - closeHeight;
    if (elapsed < BLOCKS_PER_MINUTE) {
      return "Closed just now";
    }
    return `Closed ${formatBlockDistance(elapsed)} ago`;
  }
  const remaining = closeHeight - currentHeight;
  if (blocksToMinutes(remaining) <= 2) {
    return "Closes soon";
  }
  return `Closes in ${formatBlockDistance(remaining)}`;
}

/** When a bet was placed, in consumer time words derived from block distance. */
export function timeAgo(height: bigint, currentHeight: bigint): string {
  if (currentHeight <= 0n || height >= currentHeight) {
    return "just now";
  }
  const elapsed = currentHeight - height;
  if (elapsed < BLOCKS_PER_MINUTE) {
    return "just now";
  }
  return `${formatBlockDistance(elapsed)} ago`;
}

/**
 * The hero timing line for a market. The badge beside the headline already
 * states the outcome, so this never repeats it. Returns an empty string until
 * the chain height is known.
 */
export function marketStatusLine(
  market: { closeHeight: bigint },
  currentHeight: bigint,
): string {
  if (currentHeight <= 0n) {
    return "";
  }
  return `${closeStatus(market.closeHeight, currentHeight)}.`;
}

export function truncateAddress(address: string): string {
  if (address.length <= 16) {
    return address;
  }
  return `${address.slice(0, 9)}…${address.slice(-6)}`;
}

export function formatCount(value: number): string {
  return value.toLocaleString("en-US");
}
