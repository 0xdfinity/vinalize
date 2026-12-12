const UNITS_PER_GNOT = 1_000_000n;

export type AmountParse =
  | { ok: true; ugnot: bigint }
  | { ok: false; reason: "empty" | "invalid" | "decimals" | "balance" };

export function calculateOdds(yesPool: bigint, noPool: bigint): [number, number] {
  if (yesPool < 0n || noPool < 0n) {
    throw new Error("Invalid pools");
  }
  const total = yesPool + noPool;
  if (total === 0n) {
    return [5000, 5000];
  }
  const yes = Number((yesPool * 10000n + total / 2n) / total);
  return [yes, 10000 - yes];
}

export function calculatePayout(
  stake: bigint,
  winningPool: bigint,
  totalPool: bigint,
  feeBps = 0n,
): bigint {
  if (stake === 0n) {
    return 0n;
  }
  if (stake < 0n || winningPool <= 0n || totalPool < winningPool) {
    throw new Error("Invalid payout input");
  }
  if (feeBps < 0n || feeBps > 10000n) {
    throw new Error("Invalid fee");
  }
  const gross = (stake * totalPool) / winningPool;
  return (gross * (10000n - feeBps)) / 10000n;
}

export function parseGnotToUgnot(input: string): bigint | null {
  const value = input.trim();
  if (value.length === 0) {
    return null;
  }
  const match = /^(0|[1-9]\d*)(?:\.(\d{1,6}))?$/.exec(value);
  if (!match) {
    return null;
  }
  const whole = BigInt(match[1]);
  const fraction = match[2] ? BigInt(match[2].padEnd(6, "0")) : 0n;
  return whole * UNITS_PER_GNOT + fraction;
}

/** The inverse of parseGnotToUgnot, so a stake can be typed back into a field. */
export function ugnotToDecimal(value: bigint): string {
  const negative = value < 0n;
  const absolute = negative ? -value : value;
  const whole = absolute / UNITS_PER_GNOT;
  const fraction = absolute % UNITS_PER_GNOT;
  const sign = negative ? "-" : "";
  if (fraction === 0n) {
    return `${sign}${whole}`;
  }
  return `${sign}${whole}.${fraction.toString().padStart(6, "0").replace(/0+$/, "")}`;
}

export function parseGnotAmount(input: string, balanceUgnot?: bigint): AmountParse {
  const trimmed = input.trim();
  if (trimmed.length === 0) {
    return { ok: false, reason: "empty" };
  }
  if (/\.\d{7,}$/.test(trimmed)) {
    return { ok: false, reason: "decimals" };
  }
  const ugnot = parseGnotToUgnot(trimmed);
  if (ugnot === null || ugnot <= 0n) {
    return { ok: false, reason: "invalid" };
  }
  if (balanceUgnot !== undefined && ugnot > balanceUgnot) {
    return { ok: false, reason: "balance" };
  }
  return { ok: true, ugnot };
}

export const GNOT_UNITS = UNITS_PER_GNOT;

export const MAX_INT64 = 9_223_372_036_854_775_807n;

export type BaseUnitParse =
  | { ok: true; amount: bigint }
  | { ok: false; reason: "invalid" | "too_large" };

export function parseBaseUnitAmount(input: string): BaseUnitParse {
  const trimmed = input.trim();
  if (!/^[0-9]+$/.test(trimmed)) {
    return { ok: false, reason: "invalid" };
  }
  const amount = BigInt(trimmed);
  if (amount <= 0n) {
    return { ok: false, reason: "invalid" };
  }
  if (amount > MAX_INT64) {
    return { ok: false, reason: "too_large" };
  }
  return { ok: true, amount };
}
