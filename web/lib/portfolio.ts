import { claimableAmount, type Market, type Position } from "@/lib/market";

/** The realm serves at most 100 markets, so a wallet history reads that many. */
export const PORTFOLIO_MARKET_CAP = 100;

/** Position reads run in batches this wide so one wallet never floods the RPC. */
export const PORTFOLIO_BATCH_SIZE = 8;

/** A wallet's own history moves slowly, so it polls once a minute. */
export const PORTFOLIO_POLL_INTERVAL_MS = 60_000;

export type PortfolioStatus = "open" | "settling" | "resolved-yes" | "resolved-no" | "invalid";

/** One market as this wallet sees it: the chain state plus its own position. */
export type PortfolioEntry = {
  market: Market;
  position: Position | null;
  status: PortfolioStatus;
  yesStakeUgnot: bigint;
  noStakeUgnot: bigint;
  /** YES plus NO stake, zero when the wallet never bet on this market. */
  stakeUgnot: bigint;
  /** What this wallet can still claim, zero when there is nothing or it already claimed. */
  claimableUgnot: bigint;
  claimed: boolean;
};

export type PortfolioSummary = {
  /** Unclaimed positions in markets still taking bets or waiting to settle. */
  open: number;
  /** Unclaimed positions in settled markets that do not pay out. */
  resolved: number;
  /** Positions with money left to claim. */
  claimable: number;
  claimableUgnot: bigint;
};

export type Portfolio = {
  created: PortfolioEntry[];
  betted: PortfolioEntry[];
  summary: PortfolioSummary;
};

/** The one to three words a chip shows for a market in a wallet history. */
export function portfolioStatusLabel(status: PortfolioStatus): string {
  switch (status) {
    case "open":
      return "Open";
    case "settling":
      return "Settling";
    case "resolved-yes":
      return "Resolved YES";
    case "resolved-no":
      return "Resolved NO";
    case "invalid":
      return "Invalid";
  }
}

/**
 * Open while the market takes bets, settling once the close height passed and
 * anyone can settle it, then the settled outcome. An unknown chain height
 * never invents a settling state.
 */
export function portfolioStatus(market: Market, currentHeight: bigint): PortfolioStatus {
  if (market.status === "resolved") {
    if (market.outcome === "yes") return "resolved-yes";
    if (market.outcome === "no") return "resolved-no";
    return "invalid";
  }
  return currentHeight > 0n && currentHeight >= market.closeHeight ? "settling" : "open";
}

function entryOf(
  market: Market,
  position: Position | null,
  currentHeight: bigint,
): PortfolioEntry {
  const yesStakeUgnot = position?.yesStakeUgnot ?? 0n;
  const noStakeUgnot = position?.noStakeUgnot ?? 0n;
  return {
    market,
    position,
    status: portfolioStatus(market, currentHeight),
    yesStakeUgnot,
    noStakeUgnot,
    stakeUgnot: yesStakeUgnot + noStakeUgnot,
    claimableUgnot: claimableAmount(market, position),
    claimed: position?.claimed ?? false,
  };
}

const STATUS_ORDER: Record<PortfolioStatus, number> = {
  open: 0,
  settling: 1,
  "resolved-yes": 2,
  "resolved-no": 2,
  invalid: 2,
};

/**
 * What needs the wallet first: claimable money, then markets still live, then
 * settled history. Newest market first inside each group, so the order is
 * stable between polls.
 */
export function orderPortfolioEntries(
  entries: readonly PortfolioEntry[],
): PortfolioEntry[] {
  return [...entries].sort((left, right) => {
    const claimable =
      Number(right.claimableUgnot > 0n) - Number(left.claimableUgnot > 0n);
    if (claimable !== 0) {
      return claimable;
    }
    const status = STATUS_ORDER[left.status] - STATUS_ORDER[right.status];
    if (status !== 0) {
      return status;
    }
    if (left.market.id === right.market.id) {
      return 0;
    }
    return left.market.id > right.market.id ? -1 : 1;
  });
}

/**
 * Summarizes the entries a wallet holds. Only real, unclaimed positions count:
 * a market the wallet created without betting has no position to report.
 */
export function summarizePortfolio(entries: readonly PortfolioEntry[]): PortfolioSummary {
  let open = 0;
  let resolved = 0;
  let claimable = 0;
  let claimableUgnot = 0n;

  for (const entry of entries) {
    if (entry.stakeUgnot <= 0n || entry.claimed) {
      continue;
    }
    if (entry.status === "open" || entry.status === "settling") {
      open += 1;
    } else {
      resolved += 1;
    }
    if (entry.claimableUgnot > 0n) {
      claimable += 1;
      claimableUgnot += entry.claimableUgnot;
    }
  }

  return { open, resolved, claimable, claimableUgnot };
}

/**
 * Splits a market list and a position map into what this wallet made and what
 * it bet on. A market the wallet both created and bet on lives in `created`
 * only, still carrying its stake and claim hint, so one market never reads as
 * two rows. Positions are keyed by market id as a string.
 */
export function buildPortfolio(input: {
  address: string | null;
  markets: readonly Market[];
  positions: ReadonlyMap<string, Position | null>;
  currentHeight?: bigint;
}): Portfolio {
  const { address, markets, positions, currentHeight = 0n } = input;
  const wallet = address?.trim().toLowerCase() ?? "";
  const created: PortfolioEntry[] = [];
  const betted: PortfolioEntry[] = [];

  if (wallet.length > 0) {
    for (const market of markets.slice(0, PORTFOLIO_MARKET_CAP)) {
      const position = positions.get(market.id.toString()) ?? null;
      const entry = entryOf(market, position, currentHeight);
      const made = market.creator.toLowerCase() === wallet;
      if (made) {
        created.push(entry);
      } else if (entry.stakeUgnot > 0n) {
        betted.push(entry);
      }
    }
  }

  return {
    created: orderPortfolioEntries(created),
    betted: orderPortfolioEntries(betted),
    summary: summarizePortfolio([...created, ...betted]),
  };
}
