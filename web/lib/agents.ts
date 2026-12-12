import { config } from "@/lib/config";
import { isAgentBet, type Activity, type LeaderboardEntry } from "@/lib/market";

/**
 * A realm bet carries exactly one piece of identity: the address that sent it.
 * Nothing on chain says "agent", so an agent is only ever a wallet whose address
 * an operator published in `NEXT_PUBLIC_AGENT_ADDRESS`. This module is the single
 * place that mapping lives, so no screen can invent its own idea of who is a bot.
 */

/** Display name for the published agent wallet. */
export const AGENT_DISPLAY_NAME = "Vinalize Agent";

/** Says what an agent is and what actually marks one. Shown next to every agent label. */
export const AGENT_DEFINITION =
  "An agent is a wallet whose owner published it and runs the Vinalize agent from it. Every other wallet is a person.";

/** Label for the homepage metric. Answers "bets made by whom?" without jargon. */
export const AGENT_STAT_LABEL = "Bets by agents";

export type AgentEntry = {
  address: string;
  name: string;
};

export type BettorKind = "agent" | "human";

/**
 * One entry when an agent wallet is published, none when it is not. An empty
 * configuration is a real state, not a gap to fill with a guess.
 */
export function agentRegistry(): readonly AgentEntry[] {
  const address = config.agentAddress.trim();
  if (address.length === 0) {
    return [];
  }
  return [{ address, name: AGENT_DISPLAY_NAME }];
}

/** Builds a registry from addresses a caller already holds, so props stay authoritative. */
export function registryFor(addresses: readonly string[]): readonly AgentEntry[] {
  const named = new Map<string, string>();
  for (const entry of agentRegistry()) {
    named.set(entry.address, entry.name);
  }
  const out: AgentEntry[] = [];
  for (const raw of addresses) {
    const address = raw.trim();
    if (address.length === 0 || named.has(address)) {
      continue;
    }
    named.set(address, AGENT_DISPLAY_NAME);
    out.push({ address, name: AGENT_DISPLAY_NAME });
  }
  return [...agentRegistry(), ...out];
}

/** True only for an address the registry names. Malformed or unknown input is never an agent. */
export function isAgentAddress(
  address: string,
  registry: readonly AgentEntry[] = agentRegistry(),
): boolean {
  return registry.some((entry) => isAgentBet(address, entry.address));
}

/** The registry name for an agent address, or null when the address is not an agent. */
export function agentName(
  address: string,
  registry: readonly AgentEntry[] = agentRegistry(),
): string | null {
  return registry.find((entry) => isAgentBet(address, entry.address))?.name ?? null;
}

/**
 * Everyone who is not a published agent wallet is treated as a person, which is
 * the strongest claim the chain supports. It is not proof of a human.
 */
export function bettorKind(
  address: string,
  registry: readonly AgentEntry[] = agentRegistry(),
): BettorKind {
  return isAgentAddress(address, registry) ? "agent" : "human";
}

/** Bets in `activities` that came from a registered agent wallet. */
export function agentBets(
  activities: readonly Activity[],
  registry: readonly AgentEntry[] = agentRegistry(),
): Activity[] {
  return activities.filter((activity) => isAgentAddress(activity.bettor, registry));
}

export type BettorStats = {
  betCount: number;
  stakedUgnot: bigint;
  marketCount: number;
  /** Realized net for this wallet, or null until the chain reports one. */
  netUgnot: bigint | null;
};

/**
 * Totals for one wallet from bets the app already read. Every field is a count or
 * a sum of chain records; nothing here estimates what the realm does not report.
 */
export function statsForBettor(
  address: string,
  activities: readonly Activity[],
  netUgnot: bigint | null = null,
): BettorStats {
  const mine = activities.filter((activity) => isAgentBet(activity.bettor, address));
  const markets = new Set(mine.map((activity) => activity.marketId.toString()));
  return {
    betCount: mine.length,
    stakedUgnot: mine.reduce((total, activity) => total + activity.stakeUgnot, 0n),
    marketCount: markets.size,
    netUgnot,
  };
}

export type AgentStats = BettorStats & {
  /** "unregistered" until an agent wallet is published, then reads from chain data. */
  state: "unregistered" | "no_bets" | "betting";
  name: string;
  address: string;
};

export const EMPTY_AGENT_STATS: AgentStats = {
  state: "unregistered",
  name: "",
  address: "",
  betCount: 0,
  stakedUgnot: 0n,
  marketCount: 0,
  netUgnot: null,
};

function unregisteredStats(): AgentStats {
  return { ...EMPTY_AGENT_STATS };
}

/**
 * Rolls the published agent wallet up out of data the app already reads. The net
 * figure comes from the leaderboard view, so it stays null while that wallet has
 * no settled result rather than falling back to a sum the realm never made.
 */
export function deriveAgentStats(input: {
  activities: readonly Activity[];
  leaderboard?: readonly LeaderboardEntry[];
  registry?: readonly AgentEntry[];
}): AgentStats {
  const registry = input.registry ?? agentRegistry();
  const entry = registry[0];
  if (!entry) {
    return unregisteredStats();
  }

  const settled =
    input.leaderboard?.find((row) => isAgentBet(entry.address, row.address))?.netUgnot ?? null;
  const stats = statsForBettor(entry.address, input.activities, settled);

  return {
    ...stats,
    state: stats.betCount === 0 ? "no_bets" : "betting",
    name: entry.name,
    address: entry.address,
  };
}
