"use client";

import { useQueries, useQuery } from "@tanstack/react-query";
import { config } from "@/lib/config";
import { parseGetPrice, type FeedPrice } from "@/lib/feed";
import { useFollows } from "@/lib/follows";
import {
  readChainHeight,
  readFeedPrice,
  readView,
  viewExpressions,
} from "@/lib/gno";
import {
  mapActivities,
  mapLeaderboard,
  mapMarkets,
  mapOptionalMarket,
  mapOptionalPosition,
  mapProtocolStats,
  type Activity,
  type FollowingEntry,
  type LeaderboardEntry,
  type Market,
  type Position,
  type ProtocolStats,
} from "@/lib/market";
import {
  countWallets,
  WALLET_ACTIVITY_LIMIT,
  WALLET_LEADERBOARD_LIMIT,
  WALLET_MARKET_CAP,
  type WalletCount,
} from "@/lib/stats";

export const POLL_INTERVAL_MS = 15_000;

export const queryKeys = {
  stats: ["protocol-stats"] as const,
  markets: ["markets"] as const,
  market: (id: string) => ["market", id] as const,
  activity: (id: string) => ["activity", id] as const,
  position: (id: string, address: string) => ["position", id, address] as const,
  leaderboard: (limit: number) => ["leaderboard", limit] as const,
  agentActivity: (address: string, limit: number) => ["agent-activity", address, limit] as const,
  height: ["chain-height"] as const,
  feedPrice: (symbol: string) => ["feed-price", symbol] as const,
};

const queryDefaults = {
  enabled: config.isConfigured,
  refetchInterval: POLL_INTERVAL_MS,
  refetchOnWindowFocus: true,
  retry: 1,
};

export function useProtocolStats() {
  return useQuery<ProtocolStats>({
    queryKey: queryKeys.stats,
    ...queryDefaults,
    queryFn: async () => mapProtocolStats(await readView(viewExpressions.stats)),
  });
}

/**
 * What the feed realm currently holds for a coin, so a price question is written
 * against a number the market can actually settle on. Null means the feed has no
 * observation for it, which the create flow shows instead of a guessed level.
 */
export function useFeedPrice(symbol: string) {
  return useQuery<FeedPrice | null>({
    queryKey: queryKeys.feedPrice(symbol),
    ...queryDefaults,
    enabled: queryDefaults.enabled && symbol.length > 0,
    queryFn: async () => parseGetPrice(symbol, await readFeedPrice(symbol)),
  });
}

export function useMarkets() {
  return useQuery<Market[]>({
    queryKey: queryKeys.markets,
    ...queryDefaults,
    queryFn: async () => mapMarkets(await readView(viewExpressions.markets)),
  });
}

export function useMarket(id: string) {
  return useQuery<Market | null>({
    queryKey: queryKeys.market(id),
    ...queryDefaults,
    enabled: queryDefaults.enabled && /^[0-9]+$/.test(id),
    queryFn: async () => mapOptionalMarket(await readView(viewExpressions.market(id))),
  });
}

export function useActivity(id: string) {
  return useQuery<Activity[]>({
    queryKey: queryKeys.activity(id),
    ...queryDefaults,
    enabled: queryDefaults.enabled && /^[0-9]+$/.test(id),
    queryFn: async () => mapActivities(await readView(viewExpressions.activity(id, 20))),
  });
}

export function usePosition(id: string, address: string | null) {
  return useQuery<Position | null>({
    queryKey: queryKeys.position(id, address ?? "none"),
    ...queryDefaults,
    enabled: queryDefaults.enabled && Boolean(address) && /^[0-9]+$/.test(id),
    queryFn: async () =>
      mapOptionalPosition(await readView(viewExpressions.position(id, address ?? ""))),
  });
}

export function useLeaderboard(limit = 20) {
  return useQuery<LeaderboardEntry[]>({
    queryKey: queryKeys.leaderboard(limit),
    ...queryDefaults,
    queryFn: async () => mapLeaderboard(await readView(viewExpressions.leaderboard(limit))),
  });
}

export function useAgentActivity(address = config.agentAddress, limit = 1) {
  return useQuery<Activity[]>({
    queryKey: queryKeys.agentActivity(address, limit),
    ...queryDefaults,
    enabled: queryDefaults.enabled && address.length > 0,
    queryFn: async () => mapActivities(await readView(viewExpressions.agentActivity(address, limit))),
  });
}

export function useChainHeight() {
  return useQuery<bigint>({
    queryKey: queryKeys.height,
    ...queryDefaults,
    queryFn: readChainHeight,
  });
}

/** Wallet counting is a slow-moving total, so it polls a quarter as often as prices. */
export const WALLET_POLL_INTERVAL_MS = 60_000;

const walletQueryDefaults = {
  ...queryDefaults,
  refetchInterval: WALLET_POLL_INTERVAL_MS,
};

/**
 * How many distinct wallets the protocol has seen, derived from records the
 * realm already exposes: market creators, leaderboard claimants, the bettors
 * of each open market's recent activity, and the published agent once it has
 * bet. There is no unique-wallet counter on chain, so this is a union of
 * named addresses, not an estimate.
 *
 * `capped` is true when any read filled its window, because that union is then
 * a floor: more markets, claimants or bets exist beyond what was read.
 */
export function useWalletCount(input: {
  markets: readonly Market[];
  agentAddress?: string;
  agentHasActivity?: boolean;
}): WalletCount {
  const { markets, agentAddress = "", agentHasActivity = false } = input;
  const openMarkets = markets.filter((market) => market.status === "open");
  const sampledMarkets = openMarkets.slice(0, WALLET_MARKET_CAP);

  const leaderboard = useQuery<LeaderboardEntry[]>({
    queryKey: queryKeys.leaderboard(WALLET_LEADERBOARD_LIMIT),
    ...walletQueryDefaults,
    queryFn: async () =>
      mapLeaderboard(await readView(viewExpressions.leaderboard(WALLET_LEADERBOARD_LIMIT))),
  });

  const activities = useQueries({
    queries: sampledMarkets.map((market) => {
      const id = market.id.toString();
      return {
        // Same resource as the market page's feed, read through a wider window.
        queryKey: queryKeys.activity(id),
        ...walletQueryDefaults,
        queryFn: async () =>
          mapActivities(await readView(viewExpressions.activity(id, WALLET_ACTIVITY_LIMIT))),
      };
    }),
  });

  if (leaderboard.isPending || activities.some((query) => query.isPending)) {
    return { status: "loading", count: null, capped: false };
  }
  if (leaderboard.isError || activities.some((query) => query.isError)) {
    return { status: "error", count: null, capped: false };
  }

  const activityLists = activities.map((query) => query.data ?? []);
  const capped =
    openMarkets.length > WALLET_MARKET_CAP ||
    (leaderboard.data?.length ?? 0) >= WALLET_LEADERBOARD_LIMIT ||
    activityLists.some((list) => list.length >= WALLET_ACTIVITY_LIMIT);

  return {
    status: "ready",
    count: countWallets({
      markets,
      leaderboard: leaderboard.data ?? [],
      activities: activityLists.flat(),
      agentAddress,
      agentHasActivity,
    }),
    capped,
  };
}

/** Each rail row costs one chain view call, so the rail reads a few bettors. */
export const FOLLOWING_RAIL_LIMIT = 4;

export function useFollowingActivity(): {
  entries: FollowingEntry[];
  status: "loading" | "ready" | "error";
} {
  const addresses = useFollows().slice(0, FOLLOWING_RAIL_LIMIT);
  const queries = useQueries({
    queries: addresses.map((address) => ({
      queryKey: queryKeys.agentActivity(address, 1),
      ...queryDefaults,
      queryFn: async () =>
        mapActivities(await readView(viewExpressions.agentActivity(address, 1))),
    })),
  });

  return {
    entries: addresses.map((address, index) => ({
      address,
      activity: queries[index]?.data?.[0] ?? null,
    })),
    status:
      addresses.length > 0 && queries.some((query) => query.isPending)
        ? "loading"
        : queries.some((query) => query.isError)
          ? "error"
          : "ready",
  };
}
