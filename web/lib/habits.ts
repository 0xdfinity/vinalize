import type { Market, Position, Side } from "@/lib/market";

/**
 * One hour of Onyx blocks. The chain runs at roughly 3.7 s per block (see
 * BLOCK_SECONDS in lib/format), so 720 blocks is about 44 minutes: the window
 * where "closing soon" still leaves time to read the question and bet.
 */
export const CLOSING_SOON_BLOCKS = 720n;

/** Rows a strip shows before the board's own filters take over. */
export const HABIT_STRIP_CAP = 3;

/** A shortlist plus the full count, so a capped strip can still say "12". */
export type HabitList = {
  /** The first entries in reading order, capped for the strip. */
  items: Market[];
  /** Everything that qualified before the cap. */
  total: number;
};

/** Soonest close first; the id keeps equal heights stable between polls. */
function byCloseThenId(left: Market, right: Market): number {
  if (left.closeHeight !== right.closeHeight) {
    return left.closeHeight < right.closeHeight ? -1 : 1;
  }
  if (left.id === right.id) {
    return 0;
  }
  return left.id < right.id ? -1 : 1;
}

function capped(sorted: readonly Market[], cap: number): HabitList {
  const size = Math.max(0, Math.trunc(cap));
  return { items: sorted.slice(0, size), total: sorted.length };
}

/**
 * Open markets that close inside the next window of blocks, soonest first.
 * A market already at or past its close height is not closing soon; it is
 * waiting to settle, so it belongs to `settleReady` instead. An unknown chain
 * height derives nothing rather than guessing.
 */
export function closingSoon(
  markets: readonly Market[],
  currentHeight: bigint,
  options: { windowBlocks?: bigint; cap?: number } = {},
): HabitList {
  const windowBlocks = options.windowBlocks ?? CLOSING_SOON_BLOCKS;
  const cap = options.cap ?? HABIT_STRIP_CAP;
  if (currentHeight <= 0n) {
    return { items: [], total: 0 };
  }
  const qualifying = markets.filter((market) => {
    if (market.status !== "open") {
      return false;
    }
    const remaining = market.closeHeight - currentHeight;
    return remaining > 0n && remaining <= windowBlocks;
  });
  return capped(qualifying.sort(byCloseThenId), cap);
}

/**
 * Open markets whose close height has passed: anyone can settle them now.
 * Oldest close first, because it has waited longest. Unknown height derives
 * nothing.
 */
export function settleReady(
  markets: readonly Market[],
  currentHeight: bigint,
  options: { cap?: number } = {},
): HabitList {
  const cap = options.cap ?? HABIT_STRIP_CAP;
  if (currentHeight <= 0n) {
    return { items: [], total: 0 };
  }
  const qualifying = markets.filter(
    (market) => market.status === "open" && currentHeight >= market.closeHeight,
  );
  return capped(qualifying.sort(byCloseThenId), cap);
}

/** How a wallet's own settled calls have gone. */
export type CallRecord = {
  /** Resolved calls whose larger stake side matched the outcome. */
  correct: number;
  /** Resolved calls whose larger stake side did not. */
  wrong: number;
  /** Resolved markets that refunded both sides. Counted apart from accuracy. */
  invalid: number;
  /** correct + wrong: the accuracy sample. */
  resolved: number;
  /** correct / resolved, or null while no call has settled. */
  accuracy: number | null;
  /** Consecutive correct calls ending at the latest settled market. */
  streak: number;
};

type SettledCall = {
  market: Market;
  correct: boolean;
  invalid: boolean;
};

/**
 * Reads how the wallet's positions performed where the markets are already
 * resolved. A call is the side holding the larger stake; equal stakes name no
 * side and are skipped. Invalid markets refund both sides, so they are counted
 * separately and neither extend nor break the streak. Settlement order is read
 * from the close height, the only ordering the market record carries, with the
 * id as tiebreaker. Only positions with a stake count: a market the wallet
 * merely created is not a call.
 */
export function callRecord(input: {
  markets: readonly Market[];
  positions: ReadonlyMap<string, Position | null>;
}): CallRecord {
  const calls: SettledCall[] = [];

  for (const market of input.markets) {
    if (market.status !== "resolved") {
      continue;
    }
    const position = input.positions.get(market.id.toString()) ?? null;
    if (!position || (position.yesStakeUgnot <= 0n && position.noStakeUgnot <= 0n)) {
      continue;
    }
    if (market.outcome === "invalid") {
      calls.push({ market, correct: false, invalid: true });
      continue;
    }
    if (market.outcome !== "yes" && market.outcome !== "no") {
      continue;
    }
    if (position.yesStakeUgnot === position.noStakeUgnot) {
      continue;
    }
    const called: Side = position.yesStakeUgnot > position.noStakeUgnot ? "yes" : "no";
    calls.push({ market, correct: called === market.outcome, invalid: false });
  }

  calls.sort((left, right) => byCloseThenId(left.market, right.market));

  let correct = 0;
  let wrong = 0;
  let invalid = 0;
  for (const call of calls) {
    if (call.invalid) {
      invalid += 1;
    } else if (call.correct) {
      correct += 1;
    } else {
      wrong += 1;
    }
  }

  // The current streak reads backwards from the latest settled call: a refund
  // is skipped, and the first wrong call ends it.
  let streak = 0;
  for (let index = calls.length - 1; index >= 0; index -= 1) {
    const call = calls[index];
    if (call.invalid) {
      continue;
    }
    if (!call.correct) {
      break;
    }
    streak += 1;
  }

  const resolved = correct + wrong;
  return {
    correct,
    wrong,
    invalid,
    resolved,
    accuracy: resolved === 0 ? null : correct / resolved,
    streak,
  };
}
