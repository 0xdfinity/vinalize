/**
 * Deterministic, fail-closed bet selection policy for the Vinalize agent.
 *
 * All token amounts and heights are bigint and stay whole ugnot. This module
 * performs no RPC calls, holds no credentials, and never signs or broadcasts
 * anything. A caller must pass the resulting Bet to a separately scoped,
 * human-authorized session. `broadcastIfAllowed` is the only path in this
 * module from a decision to a broadcast callback, and `selectBet` is the only
 * source of a permitted bet.
 */

export type Bet = {
  marketId: bigint;
  side: boolean;
  amount: bigint;
};

export type Candidate = {
  marketId: bigint;
  closeHeight: bigint;
  currentHeight: bigint;
  actual: bigint;
  target: bigint;
  yesBps: number;
  noBps: number;
  stakeUgnot: bigint;
  remainingBudget: bigint;
  resolverKind: "balance";
};

export type Broadcast = (bet: Bet) => unknown;

const BPS_MAX = 10_000;
const BPS_HALF = BPS_MAX / 2;

const BIGINT_FIELDS = [
  "marketId",
  "closeHeight",
  "currentHeight",
  "actual",
  "target",
  "stakeUgnot",
  "remainingBudget",
] as const;

type BigintField = (typeof BIGINT_FIELDS)[number];
type BpsField = "yesBps" | "noBps";

/** Require a bigint amount. Numbers (integer or fractional) are rejected. */
function requireAmount(value: unknown, field: BigintField): bigint {
  if (typeof value === "bigint") return value;
  if (typeof value === "number") {
    throw new TypeError(
      `${field} must be a bigint; numeric values are not accepted as amounts`,
    );
  }
  throw new TypeError(`${field} must be a bigint`);
}

/** Explicit negative guard. Heights, amounts and ids are all unsigned. */
function requireNonNegativeAmount(value: unknown, field: BigintField): bigint {
  const amount = requireAmount(value, field);
  if (amount < 0n) {
    throw new RangeError(`${field} must not be negative`);
  }
  return amount;
}

/** Explicit integer/range guard for implied probabilities. */
function requireBps(value: unknown, field: BpsField): number {
  if (typeof value !== "number" || !Number.isInteger(value)) {
    throw new TypeError(`${field} must be an integer number of basis points`);
  }
  if (!Number.isFinite(value) || value < 0 || value > BPS_MAX) {
    throw new RangeError(`${field} must be between 0 and ${BPS_MAX}`);
  }
  return value;
}

/**
 * Validate and normalize a candidate. Throws on malformed, negative,
 * non-integer, or out-of-range input so callers can audit the exact reason.
 */
export function validateCandidate(candidate: unknown): Candidate {
  if (candidate === null || typeof candidate !== "object" || Array.isArray(candidate)) {
    throw new TypeError("candidate must be an object");
  }
  const source = candidate as Record<string, unknown>;

  // The deciding value differs per resolver kind. Only a native GNOT balance
  // market is settled by the balance read this agent performs, so any other
  // kind is an unobserved condition and is rejected before amount checks.
  if (!Object.prototype.hasOwnProperty.call(source, "resolverKind")) {
    throw new TypeError("candidate is missing resolverKind");
  }
  if (source.resolverKind !== "balance") {
    throw new TypeError("resolverKind must be balance");
  }

  for (const field of BIGINT_FIELDS) {
    if (!Object.prototype.hasOwnProperty.call(source, field)) {
      throw new TypeError(`candidate is missing ${field}`);
    }
  }
  if (!Object.prototype.hasOwnProperty.call(source, "yesBps")) {
    throw new TypeError("candidate is missing yesBps");
  }
  if (!Object.prototype.hasOwnProperty.call(source, "noBps")) {
    throw new TypeError("candidate is missing noBps");
  }

  return {
    marketId: requireNonNegativeAmount(source.marketId, "marketId"),
    closeHeight: requireNonNegativeAmount(source.closeHeight, "closeHeight"),
    currentHeight: requireNonNegativeAmount(source.currentHeight, "currentHeight"),
    actual: requireNonNegativeAmount(source.actual, "actual"),
    target: requireNonNegativeAmount(source.target, "target"),
    yesBps: requireBps(source.yesBps, "yesBps"),
    noBps: requireBps(source.noBps, "noBps"),
    stakeUgnot: requireNonNegativeAmount(source.stakeUgnot, "stakeUgnot"),
    remainingBudget: requireNonNegativeAmount(source.remainingBudget, "remainingBudget"),
    resolverKind: "balance",
  };
}

/**
 * Select one capped bet, or null. Fail closed: any invalid candidate is
 * rejected rather than producing a bet.
 */
export function selectBet(candidate: Candidate): Bet | null {
  let c: Candidate;
  try {
    c = validateCandidate(candidate);
  } catch {
    return null;
  }

  // Market is closed at or after the close height.
  if (c.closeHeight <= c.currentHeight) return null;

  // Stake must be positive, whole ugnot, and within the remaining budget.
  if (c.stakeUgnot <= 0n) return null;
  if (c.stakeUgnot > c.remainingBudget) return null;

  const factualYes = c.actual >= c.target;

  // Buy the side whose implied probability is below 50/50 relative to the
  // verifiable on-chain value. A price exactly at the threshold is no edge.
  if (factualYes && c.yesBps < BPS_HALF) {
    return { marketId: c.marketId, side: true, amount: c.stakeUgnot };
  }
  if (!factualYes && c.noBps < BPS_HALF) {
    return { marketId: c.marketId, side: false, amount: c.stakeUgnot };
  }
  return null;
}

/**
 * The only path from a decision to a broadcast callback. A rejected or
 * invalid candidate can never reach the callback, and no signing happens
 * here: the callback is supplied and controlled by the scoped session layer.
 */
export function broadcastIfAllowed(candidate: Candidate, broadcast: Broadcast): boolean {
  const bet = selectBet(candidate);
  if (bet === null) return false;
  broadcast(bet);
  return true;
}
