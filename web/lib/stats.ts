import { formatCount, formatUgnot } from "@/lib/format";
import type { Activity, LeaderboardEntry, Market, ProtocolStats } from "@/lib/market";
import type { AgentStats } from "@/lib/agents";

/** How many open markets one wallet read walks, so the union stays bounded. */
export const WALLET_MARKET_CAP = 25;

/** The widest activity window the realm serves, read once per open market. */
export const WALLET_ACTIVITY_LIMIT = 50;

/** The leaderboard window, read at its fullest so no claimant is missed. */
export const WALLET_LEADERBOARD_LIMIT = 100;

/**
 * Where the wallet number comes from, in one sentence. Each source is a chain
 * record that names an address; none of them is a unique-wallet counter.
 */
export const WALLET_SOURCE_NOTE =
  "Unique users from market creators, ranked bettors and recent activity across open markets.";

/** The wallet union as the band reads it. */
export type WalletCount = {
  status: "loading" | "ready" | "error";
  /** Distinct wallets seen. Only meaningful when status is ready. */
  count: number | null;
  /** True when a read hit its window, so count is a floor, not the whole set. */
  capped: boolean;
};

/**
 * The realm reports protocol counters and market records, but it has no
 * unique-wallet counter. A wallet set is the strongest number the app can
 * honestly show: every address some chain record already names, deduped.
 */
export type WalletSources = {
  /** Market creators. Every market names the wallet that opened it. */
  markets?: readonly Pick<Market, "creator">[];
  /** Leaderboard claimants, keyed by address. */
  leaderboard?: readonly Pick<LeaderboardEntry, "address">[];
  /** Bettors from activity lists the app already read. */
  activities?: readonly Pick<Activity, "bettor">[];
  /** The one published agent wallet. */
  agentAddress?: string;
  /** A configured agent only counts once it has placed a bet. */
  agentHasActivity?: boolean;
};

function cleanAddress(value: string | null | undefined): string | null {
  const address = value?.trim() ?? "";
  return address.length > 0 ? address : null;
}

/**
 * Every wallet the board can prove exists, once each, in first-seen order.
 * Sources overlap on purpose: a creator usually bets on their own market, and
 * the agent appears both in activity and in the registry.
 */
export function walletAddresses(sources: WalletSources): string[] {
  const wallets = new Set<string>();
  const add = (value: string | null | undefined) => {
    const address = cleanAddress(value);
    if (address !== null) {
      wallets.add(address);
    }
  };

  for (const market of sources.markets ?? []) add(market.creator);
  for (const entry of sources.leaderboard ?? []) add(entry.address);
  for (const activity of sources.activities ?? []) add(activity.bettor);
  if (sources.agentHasActivity) add(sources.agentAddress);

  return [...wallets];
}

/** How many distinct wallets the given records name. */
export function countWallets(sources: WalletSources): number {
  return walletAddresses(sources).length;
}

export type StatCellKey = "wallets" | "markets" | "settled" | "staked" | "bets" | "agent";

export type StatCellTone = "default" | "muted" | "agent";

export type StatCell = {
  key: StatCellKey;
  label: string;
  /** Formatted value, or null while the read is still in flight. */
  value: string | null;
  tone: StatCellTone;
  /** The agent cell carries a live dot only while the agent is betting. */
  live?: boolean;
  /** One plain sentence naming where the value comes from, shown as the cell title. */
  note?: string;
};

export type ProtocolBandInput = {
  stats?: ProtocolStats;
  /** The wallet union: undefined while counting, or a tally with its status. */
  walletCount?: WalletCount;
  agentStats?: Pick<AgentStats, "state" | "betCount">;
};

function walletCell(wallet: WalletCount | undefined): StatCell {
  const base = { key: "wallets" as const, label: "Users", note: WALLET_SOURCE_NOTE };
  if (!wallet || wallet.status === "loading") {
    return { ...base, value: null, tone: "default" };
  }
  if (wallet.status === "error" || wallet.count === null) {
    // The count is a union of several reads. A failed read blanks it rather
    // than showing a smaller number that reads as the whole protocol.
    return { ...base, value: "n/a", tone: "muted" };
  }
  return {
    ...base,
    value: `${formatCount(wallet.count)}${wallet.capped ? "+" : ""}`,
    tone: "default",
  };
}

function agentCell(agentStats: Pick<AgentStats, "state" | "betCount"> | undefined): StatCell {
  if (!agentStats) {
    return { key: "agent", label: "AI agent", value: null, tone: "default" };
  }
  if (agentStats.state === "unregistered") {
    return { key: "agent", label: "AI agent", value: "None", tone: "muted" };
  }
  const live = agentStats.state === "betting";
  return {
    key: "agent",
    label: "AI agent",
    value: formatCount(agentStats.betCount),
    tone: live ? "agent" : "muted",
    live,
  };
}

/**
 * The six figures the first-visit band shows, already formatted. A null value
 * means "not read yet" and renders as a skeleton, never as a zero.
 */
export function protocolBandCells({
  stats,
  walletCount,
  agentStats,
}: ProtocolBandInput): StatCell[] {
  return [
    walletCell(walletCount),
    {
      key: "markets",
      label: "Markets",
      value: stats ? formatCount(stats.openMarkets + stats.resolvedMarkets) : null,
      tone: "default",
    },
    {
      key: "settled",
      label: "Settled",
      value: stats ? formatCount(stats.resolvedMarkets) : null,
      tone: "default",
    },
    {
      key: "staked",
      label: "Staked",
      value: stats ? `${formatUgnot(stats.totalVolumeUgnot)} GNOT` : null,
      tone: "default",
    },
    {
      key: "bets",
      label: "Bets",
      value: stats ? formatCount(stats.totalBets) : null,
      tone: "default",
    },
    agentCell(agentStats),
  ];
}
