import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Activity, LeaderboardEntry } from "@/lib/market";

const mocks = vi.hoisted(() => ({
  config: { agentAddress: "" as string },
}));

vi.mock("@/lib/config", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/config")>()),
  config: mocks.config,
}));

const AGENT = "g1a0000000000000000000000000000000000000";
const HUMAN = "g1jg8mtutu9khhfwc4nxmuhcpftf0pajdhfvsqf5";
const OTHER_AGENT = "g1b000000000000000000000000000000000000";

function activity(over: Partial<Activity> = {}): Activity {
  return {
    id: 1n,
    marketId: 10n,
    bettor: AGENT,
    side: "yes",
    stakeUgnot: 1_000_000n,
    height: 1_500_000n,
    ...over,
  };
}

function leaderboardRow(address: string, netUgnot: bigint): LeaderboardEntry {
  return { rank: 1, address, netUgnot };
}

beforeEach(() => {
  mocks.config.agentAddress = "";
});

describe("agent registry", () => {
  it("stays empty while no agent wallet is published", async () => {
    const { agentRegistry } = await import("@/lib/agents");

    expect(agentRegistry()).toEqual([]);
  });

  it("publishes exactly the configured wallet under one name", async () => {
    mocks.config.agentAddress = AGENT;
    const { AGENT_DISPLAY_NAME, agentRegistry } = await import("@/lib/agents");

    expect(agentRegistry()).toEqual([{ address: AGENT, name: AGENT_DISPLAY_NAME }]);
  });

  it("trims the configured value instead of dropping labels on whitespace", async () => {
    mocks.config.agentAddress = `  ${AGENT}  `;
    const { agentRegistry, isAgentAddress } = await import("@/lib/agents");

    expect(agentRegistry()[0].address).toBe(AGENT);
    expect(isAgentAddress(AGENT)).toBe(true);
  });
});

describe("classifying a bettor", () => {
  it("calls the published wallet an agent and everyone else a human", async () => {
    mocks.config.agentAddress = AGENT;
    const { bettorKind, isAgentAddress } = await import("@/lib/agents");

    expect(isAgentAddress(AGENT)).toBe(true);
    expect(bettorKind(AGENT)).toBe("agent");
    expect(isAgentAddress(HUMAN)).toBe(false);
    expect(bettorKind(HUMAN)).toBe("human");
  });

  it("treats every address as human while no agent is published", async () => {
    const { bettorKind, isAgentAddress } = await import("@/lib/agents");

    expect(isAgentAddress(AGENT)).toBe(false);
    expect(bettorKind(AGENT)).toBe("human");
  });

  it("never promotes an empty or near-miss address", async () => {
    mocks.config.agentAddress = AGENT;
    const { isAgentAddress } = await import("@/lib/agents");

    expect(isAgentAddress("")).toBe(false);
    expect(isAgentAddress(`${AGENT} `)).toBe(false);
    expect(isAgentAddress(AGENT.slice(0, -1))).toBe(false);
    expect(isAgentAddress(AGENT.toUpperCase())).toBe(false);
  });

  it("names the agent and returns null for a wallet it does not know", async () => {
    mocks.config.agentAddress = AGENT;
    const { AGENT_DISPLAY_NAME, agentName } = await import("@/lib/agents");

    expect(agentName(AGENT)).toBe(AGENT_DISPLAY_NAME);
    expect(agentName(HUMAN)).toBeNull();
  });

  it("accepts an explicit registry ahead of the configured one", async () => {
    const { isAgentAddress, agentName } = await import("@/lib/agents");
    const registry = [{ address: OTHER_AGENT, name: "Scout" }];

    expect(isAgentAddress(OTHER_AGENT, registry)).toBe(true);
    expect(isAgentAddress(AGENT, registry)).toBe(false);
    expect(agentName(OTHER_AGENT, registry)).toBe("Scout");
  });
});

describe("registryFor", () => {
  it("keeps the published wallet first and appends caller addresses once", async () => {
    mocks.config.agentAddress = AGENT;
    const { registryFor } = await import("@/lib/agents");

    expect(registryFor([AGENT, OTHER_AGENT, OTHER_AGENT, ""])).toEqual([
      { address: AGENT, name: "Vinalize Agent" },
      { address: OTHER_AGENT, name: "Vinalize Agent" },
    ]);
  });

  it("returns nothing when neither config nor caller supplies an address", async () => {
    const { registryFor } = await import("@/lib/agents");

    expect(registryFor([])).toEqual([]);
    expect(registryFor(["   "])).toEqual([]);
  });
});

describe("agent bets and derived statistics", () => {
  it("keeps only bets the registered wallet sent", async () => {
    mocks.config.agentAddress = AGENT;
    const { agentBets } = await import("@/lib/agents");

    const rows = [activity({ id: 1n }), activity({ id: 2n, bettor: HUMAN })];
    expect(agentBets(rows).map((row) => row.id)).toEqual([1n]);
  });

  it("counts bets, sums stakes and counts distinct markets", async () => {
    mocks.config.agentAddress = AGENT;
    const { deriveAgentStats } = await import("@/lib/agents");

    const stats = deriveAgentStats({
      activities: [
        activity({ id: 1n, marketId: 10n, stakeUgnot: 1_500_000n }),
        activity({ id: 2n, marketId: 10n, stakeUgnot: 500_000n }),
        activity({ id: 3n, marketId: 12n, stakeUgnot: 2_000_000n }),
        activity({ id: 4n, marketId: 12n, bettor: HUMAN, stakeUgnot: 9_000_000n }),
      ],
    });

    expect(stats.betCount).toBe(3);
    expect(stats.stakedUgnot).toBe(4_000_000n);
    expect(stats.marketCount).toBe(2);
    expect(stats.state).toBe("betting");
  });

  it("reports zero totals without claiming an unproven net", async () => {
    mocks.config.agentAddress = AGENT;
    const { deriveAgentStats } = await import("@/lib/agents");

    const stats = deriveAgentStats({ activities: [activity({ bettor: HUMAN })] });

    expect(stats.state).toBe("no_bets");
    expect(stats.betCount).toBe(0);
    expect(stats.stakedUgnot).toBe(0n);
    expect(stats.marketCount).toBe(0);
    expect(stats.netUgnot).toBeNull();
  });

  it("reads the realized net off the leaderboard rows only for the agent wallet", async () => {
    mocks.config.agentAddress = AGENT;
    const { deriveAgentStats } = await import("@/lib/agents");

    const rows = [leaderboardRow(HUMAN, 7_000_000n), leaderboardRow(AGENT, -250_000n)];
    const stats = deriveAgentStats({ activities: [activity()], leaderboard: rows });

    expect(stats.netUgnot).toBe(-250_000n);
  });

  it("leaves the net null when the agent wallet is not ranked", async () => {
    mocks.config.agentAddress = AGENT;
    const { deriveAgentStats } = await import("@/lib/agents");

    const stats = deriveAgentStats({
      activities: [activity()],
      leaderboard: [leaderboardRow(HUMAN, 7_000_000n)],
    });

    expect(stats.netUgnot).toBeNull();
    expect(stats.betCount).toBe(1);
  });

  it("stays unregistered and ignores chain rows entirely", async () => {
    const { EMPTY_AGENT_STATS, deriveAgentStats } = await import("@/lib/agents");

    const stats = deriveAgentStats({
      activities: [activity(), activity({ id: 2n })],
      leaderboard: [leaderboardRow(AGENT, 9_000_000n)],
    });

    expect(stats).toEqual(EMPTY_AGENT_STATS);
    expect(stats.state).toBe("unregistered");
  });

  it("carries the published name and address on a registered roll-up", async () => {
    mocks.config.agentAddress = AGENT;
    const { AGENT_DISPLAY_NAME, deriveAgentStats } = await import("@/lib/agents");

    const stats = deriveAgentStats({ activities: [activity()] });

    expect(stats.name).toBe(AGENT_DISPLAY_NAME);
    expect(stats.address).toBe(AGENT);
  });
});

describe("statsForBettor", () => {
  it("totals one wallet across markets and ignores other bettors", async () => {
    const { statsForBettor } = await import("@/lib/agents");

    const stats = statsForBettor(
      HUMAN,
      [
        activity({ id: 1n, bettor: HUMAN, marketId: 3n, stakeUgnot: 250_000n }),
        activity({ id: 2n, bettor: HUMAN, marketId: 3n, stakeUgnot: 750_000n }),
        activity({ id: 3n, bettor: HUMAN, marketId: 4n, stakeUgnot: 100_000n }),
        activity({ id: 4n, bettor: AGENT, marketId: 9n, stakeUgnot: 8_000_000n }),
      ],
      400_000n,
    );

    expect(stats).toEqual({
      betCount: 3,
      stakedUgnot: 1_100_000n,
      marketCount: 2,
      netUgnot: 400_000n,
    });
  });

  it("defaults the net to null rather than zero", async () => {
    const { statsForBettor } = await import("@/lib/agents");

    expect(statsForBettor(HUMAN, []).netUgnot).toBeNull();
  });
});

describe("agent copy", () => {
  it("states what an agent is without leaning on internal wording", async () => {
    const { AGENT_DEFINITION } = await import("@/lib/agents");

    expect(AGENT_DEFINITION).toContain("wallet");
    expect(AGENT_DEFINITION).not.toMatch(/oracle|resolver|relayer|feed/i);
    expect(AGENT_DEFINITION).not.toContain("--");
  });
});
