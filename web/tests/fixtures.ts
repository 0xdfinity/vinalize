import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createElement, type ReactNode } from "react";
import { queryKeys } from "@/hooks/use-markets";
import type { WalletView } from "@/hooks/use-adena";
import type { Activity, Market, Position } from "@/lib/market";

export function makeMarket(overrides: Partial<Market> = {}): Market {
  return {
    id: 1n,
    question: "Will the target hold the threshold at settlement?",
    creator: "g1creator",
    closeHeight: 1000n,
    yesPoolUgnot: 1_000_000n,
    noPoolUgnot: 500_000n,
    totalPoolUgnot: 1_500_000n,
    status: "open",
    outcome: "unresolved",
    resolver: {
      kind: "balance",
      target: "g1jg8mtutu9khhfwc4nxmuhcpftf0pajdhfvsqf5",
      targetAmount: 250_000_000_000n,
      unit: "ugnot",
      description:
        "At settlement on or after block 1000, resolves YES when g1jg8mtutu9khhfwc4nxmuhcpftf0pajdhfvsqf5 holds at least 250000 GNOT.",
    },
    activityCount: 0,
    ...overrides,
  };
}

export const RESOLVER_CASES = [
  {
    kind: "balance",
    label: "GNOT balance",
    unit: "ugnot",
    target: "g1jg8mtutu9khhfwc4nxmuhcpftf0pajdhfvsqf5",
    targetAmount: 250_000_000_000n,
  },
  {
    kind: "wrapped_balance",
    label: "Wrapped GNOT balance",
    unit: "wugnot",
    target: "g1jg8mtutu9khhfwc4nxmuhcpftf0pajdhfvsqf5",
    targetAmount: 250_000_000_000n,
  },
  {
    kind: "supply",
    label: "GNOT total supply",
    unit: "ugnot",
    target: "",
    targetAmount: 250_000_000_000n,
  },
  {
    kind: "wrapped_supply",
    label: "Wrapped GNOT total supply",
    unit: "wugnot",
    target: "",
    targetAmount: 250_000_000_000n,
  },
  {
    kind: "gov_passes",
    label: "GovDAO proposal passes",
    unit: "gov",
    target: "47",
    targetAmount: 0n,
  },
  {
    kind: "gov_denied",
    label: "GovDAO proposal denied",
    unit: "gov",
    target: "12",
    targetAmount: 0n,
  },
  {
    kind: "valset_count",
    label: "Validator count",
    unit: "validators",
    target: "",
    targetAmount: 50n,
  },
  {
    kind: "external_report",
    label: "Any realm",
    unit: "realm",
    target: "gno.land/r/demo/resolver_game",
    targetAmount: 0n,
  },
] as const;

export type ResolverCase = (typeof RESOLVER_CASES)[number];

/** A market whose resolver view is shaped like the given native resolver kind. */
export function makeResolverMarket(item: ResolverCase): Market {
  const base = makeMarket();
  return makeMarket({
    resolver: {
      ...base.resolver,
      kind: item.kind,
      target: item.target,
      targetAmount: item.targetAmount,
      unit: item.unit,
    },
  });
}

export function makeActivity(overrides: Partial<Activity> = {}): Activity {
  return {
    id: 1n,
    marketId: 1n,
    bettor: "g1bettor",
    side: "yes",
    stakeUgnot: 1_000_000n,
    height: 900n,
    ...overrides,
  };
}

export function makePosition(overrides: Partial<Position> = {}): Position {
  return {
    marketId: 1n,
    account: "g1holder",
    yesStakeUgnot: 1_000_000n,
    noStakeUgnot: 0n,
    claimed: false,
    ...overrides,
  };
}

export function makeWallet(overrides: Partial<WalletView> = {}): WalletView {
  return {
    status: "connected",
    address: "g1holder",
    balanceUgnot: 10_000_000n,
    chainId: "onyx-1",
    message: null,
    connect: async () => undefined,
    ...overrides,
  };
}

/**
 * A provider whose cache already holds the feed quotes a test names, so a price
 * level is on screen on the first render instead of after a round trip to a node.
 * A coin left out reads through the mocked chain path, which is how an unquoted
 * coin is reached.
 */
export function feedWrapper(quotes: Record<string, string> = {}) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  for (const [symbol, units] of Object.entries(quotes)) {
    client.setQueryData(queryKeys.feedPrice(symbol), {
      symbol,
      units: BigInt(units),
      height: 1_634_065,
    });
  }
  return function FeedProviders({ children }: { children: ReactNode }) {
    return createElement(QueryClientProvider, { client }, children);
  };
}
