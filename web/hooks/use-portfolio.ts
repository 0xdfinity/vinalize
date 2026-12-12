"use client";

import { useQuery } from "@tanstack/react-query";
import { config } from "@/lib/config";
import { readView, viewExpressions } from "@/lib/gno";
import { mapMarkets, mapOptionalPosition, type Market, type Position } from "@/lib/market";
import {
  PORTFOLIO_BATCH_SIZE,
  PORTFOLIO_MARKET_CAP,
  PORTFOLIO_POLL_INTERVAL_MS,
} from "@/lib/portfolio";

export type PortfolioRead = {
  markets: Market[];
  /** Positions keyed by market id as a string. A market with no position maps to null. */
  positions: ReadonlyMap<string, Position | null>;
  /** Position reads that failed. The markets that answered are still returned. */
  failed: number;
};

export type PortfolioQuery = PortfolioRead & {
  status: "idle" | "loading" | "ready" | "error";
  refetch: () => void;
};

const EMPTY_POSITIONS: ReadonlyMap<string, Position | null> = new Map();

/**
 * Reads one position per market in bounded batches. A single failed read is
 * counted and dropped, never thrown: the rest of the wallet history survives.
 */
async function readPositions(
  address: string,
  marketIds: readonly string[],
  signal?: AbortSignal,
): Promise<{ positions: Map<string, Position | null>; failed: number }> {
  const positions = new Map<string, Position | null>();
  let failed = 0;

  for (let start = 0; start < marketIds.length; start += PORTFOLIO_BATCH_SIZE) {
    if (signal?.aborted) {
      break;
    }
    const batch = marketIds.slice(start, start + PORTFOLIO_BATCH_SIZE);
    const results = await Promise.allSettled(
      batch.map(async (id) =>
        mapOptionalPosition(await readView(viewExpressions.position(id, address))),
      ),
    );
    results.forEach((result, index) => {
      if (result.status === "fulfilled") {
        positions.set(batch[index], result.value);
      } else {
        failed += 1;
        positions.set(batch[index], null);
      }
    });
  }

  return { positions, failed };
}

/** One wallet's history: the market board read once, then that address's positions. */
export async function readPortfolio(
  address: string,
  signal?: AbortSignal,
): Promise<PortfolioRead> {
  const wallet = address.trim().toLowerCase();
  const markets = (
    await mapMarkets(await readView(viewExpressions.markets))
  ).slice(0, PORTFOLIO_MARKET_CAP);
  const ids = markets.map((market) => market.id.toString());
  const { positions, failed } = await readPositions(wallet, ids, signal);
  return { markets, positions, failed };
}

/**
 * The connected wallet's portfolio, cached per address and refreshed once a
 * minute. Reads stay capped at the realm's 100 market window and run eight at
 * a time, so a long history never floods the RPC.
 */
export function usePortfolio(address: string | null): PortfolioQuery {
  const wallet = address?.trim().toLowerCase() ?? "";
  const query = useQuery<PortfolioRead>({
    queryKey: ["portfolio", wallet],
    enabled: config.isConfigured && wallet.length > 0,
    refetchInterval: PORTFOLIO_POLL_INTERVAL_MS,
    refetchOnWindowFocus: true,
    retry: 1,
    queryFn: ({ signal }) => readPortfolio(wallet, signal),
  });

  return {
    markets: query.data?.markets ?? [],
    positions: query.data?.positions ?? EMPTY_POSITIONS,
    failed: query.data?.failed ?? 0,
    status:
      wallet.length === 0
        ? "idle"
        : !config.isConfigured || query.isError
          ? "error"
          : query.isPending
            ? "loading"
            : "ready",
    refetch: () => void query.refetch(),
  };
}
