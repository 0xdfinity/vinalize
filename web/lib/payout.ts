import { formatAmountWithUnit } from "@/lib/format";
import { calculatePayout } from "@/lib/math";

export type PayoutSide = "yes" | "no";

export type PayoutIfSideWinsInput = {
  stakeUgnot: bigint;
  yesPoolUgnot: bigint;
  noPoolUgnot: bigint;
  side: PayoutSide;
  /** The realm's fee in basis points. `Claim` passes 0 today. */
  feeBps: bigint;
};

export type SidePayout = {
  payoutUgnot: bigint;
  /** Payout per staked ugnot in hundredths, floored so the figure never overpromises. */
  multipleHundredths: bigint;
};

export type PayoutPreview = {
  yes: SidePayout;
  no: SidePayout;
};

/**
 * What a claim would pay for this stake if `side` is the winning outcome.
 *
 * Mirrors the realm exactly: the stake is banked in its own side's pool first
 * (`placeBet`), then `CalculatePayout` splits the post-bet pools with integer
 * division at every step. No floating point touches a money figure.
 */
export function payoutIfSideWins({
  stakeUgnot,
  yesPoolUgnot,
  noPoolUgnot,
  side,
  feeBps,
}: PayoutIfSideWinsInput): bigint {
  if (yesPoolUgnot < 0n || noPoolUgnot < 0n) {
    throw new Error("Invalid pools");
  }
  if (stakeUgnot === 0n) {
    return 0n;
  }
  const yesAfter = yesPoolUgnot + (side === "yes" ? stakeUgnot : 0n);
  const noAfter = noPoolUgnot + (side === "no" ? stakeUgnot : 0n);
  const winningPool = side === "yes" ? yesAfter : noAfter;
  return calculatePayout(stakeUgnot, winningPool, yesAfter + noAfter, feeBps);
}

/** Payout per unit staked, in hundredths, floored like every money figure. */
export function payoutMultipleHundredths(
  stakeUgnot: bigint,
  payoutUgnot: bigint,
): bigint {
  if (stakeUgnot <= 0n || payoutUgnot <= 0n) {
    return 0n;
  }
  return (payoutUgnot * 100n) / stakeUgnot;
}

function sidePayout(
  input: Omit<PayoutIfSideWinsInput, "side">,
  side: PayoutSide,
): SidePayout {
  const payoutUgnot = payoutIfSideWins({ ...input, side });
  return {
    payoutUgnot,
    multipleHundredths: payoutMultipleHundredths(input.stakeUgnot, payoutUgnot),
  };
}

/**
 * Both sides quoted for one stake, each as if that side were the one backed
 * and won. The pools are post-bet per side, never the current ones.
 */
export function previewPayouts(
  input: Omit<PayoutIfSideWinsInput, "side">,
): PayoutPreview {
  return {
    yes: sidePayout(input, "yes"),
    no: sidePayout(input, "no"),
  };
}

/** The ticket line: "~0.42 GNOT back". The tilde marks a quote against today's pools. */
export function formatPayoutBack(payoutUgnot: bigint): string {
  return `~${formatAmountWithUnit(payoutUgnot)} back`;
}

/** A compact multiple ("1.4x", "1.15x", "1x") from hundredths. */
export function formatMultiple(multipleHundredths: bigint): string {
  const whole = multipleHundredths / 100n;
  const fraction = multipleHundredths % 100n;
  if (fraction === 0n) {
    return `${whole}x`;
  }
  if (fraction % 10n === 0n) {
    return `${whole}.${fraction / 10n}x`;
  }
  return `${whole}.${fraction.toString().padStart(2, "0")}x`;
}
