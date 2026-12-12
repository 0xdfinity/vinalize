import { render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import HomePage from "@/app/page";
import { AGENT_DEFINITION } from "@/lib/agents";
import type { Activity, Market, ProtocolStats } from "@/lib/market";

const AGENT = "g1a0000000000000000000000000000000000000";
const HUMAN = "g1jg8mtutu9khhfwc4nxmuhcpftf0pajdhfvsqf5";

const mocks = vi.hoisted(() => ({
  useMarkets: vi.fn(),
  useProtocolStats: vi.fn(),
  useAgentActivity: vi.fn(),
  useChainHeight: vi.fn(),
  useFollowingActivity: vi.fn(),
  useFixtures: vi.fn(),
  useAdena: vi.fn(),
  useCreateMarketAction: vi.fn(),
  useCreateMarketsAction: vi.fn(),
  config: {
    isConfigured: true,
    agentAddress: "" as string,
    realmPath: "",
    rpcUrl: "",
    chainId: "",
  },
}));

vi.mock("@/hooks/use-markets", () => ({
  useMarkets: mocks.useMarkets,
  useProtocolStats: mocks.useProtocolStats,
  useAgentActivity: mocks.useAgentActivity,
  useChainHeight: mocks.useChainHeight,
  useFollowingActivity: mocks.useFollowingActivity,
  useWalletCount: () => undefined,
  useCreateMarketAction: mocks.useCreateMarketAction,
  useCreateMarketsAction: mocks.useCreateMarketsAction,
}));
vi.mock("@/hooks/use-adena", () => ({ useAdena: mocks.useAdena }));
vi.mock("@/hooks/use-fixtures", () => ({ useFixtures: mocks.useFixtures }));
vi.mock("@/components/markets/create-market-dialog", () => ({
  CreateMarketDialog: () => null,
  useCreateMarketAction: mocks.useCreateMarketAction,
  useCreateMarketsAction: mocks.useCreateMarketsAction,
}));
vi.mock("@/lib/config", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/config")>()),
  config: mocks.config,
}));

const STATS: ProtocolStats = {
  totalVolumeUgnot: 28_230_000n,
  openMarkets: 0,
  resolvedMarkets: 27,
  totalBets: 46,
};

function market(over: Partial<Market> = {}): Market {
  return {
    id: 1n,
    question: "Will the target hold the threshold at settlement?",
    creator: HUMAN,
    closeHeight: 1000n,
    yesPoolUgnot: 1_000_000n,
    noPoolUgnot: 500_000n,
    totalPoolUgnot: 1_500_000n,
    status: "open",
    outcome: "unresolved",
    resolver: {
      kind: "balance",
      target: HUMAN,
      targetAmount: 250_000_000_000n,
      unit: "ugnot",
      description: "Settles from the balance at the close.",
    },
    activityCount: 1,
    ...over,
  };
}

function activity(over: Partial<Activity> = {}): Activity {
  return {
    id: 1n,
    marketId: 1n,
    bettor: AGENT,
    side: "yes",
    stakeUgnot: 1_500_000n,
    height: 900n,
    ...over,
  };
}

function ready<T>(data: T) {
  return {
    data,
    isPending: false,
    isError: false,
    isSuccess: true,
    refetch: vi.fn(async () => undefined),
  };
}

function renderHome(agentRows: Activity[]) {
  mocks.useMarkets.mockReturnValue(ready([market()]));
  mocks.useProtocolStats.mockReturnValue(ready(STATS));
  mocks.useAgentActivity.mockReturnValue(ready(agentRows));
  mocks.useChainHeight.mockReturnValue(ready(1000n));
  mocks.useFollowingActivity.mockReturnValue({ entries: [], status: "ready" });
  mocks.useFixtures.mockReturnValue(ready([]));
  return render(<HomePage />);
}

beforeEach(() => {
  localStorage.clear();
  mocks.config.isConfigured = true;
  mocks.config.agentAddress = "";
  mocks.useCreateMarketAction.mockReturnValue(vi.fn());
  mocks.useAdena.mockReturnValue({ status: "unavailable", address: null, connect: vi.fn() });
});

describe("homepage agent stat", () => {
  it("names the stat after who placed the bets", () => {
    renderHome([]);

    expect(screen.getByText("Bets by agents")).toBeInTheDocument();
  });

  it("says no agent is published when the registry is empty", () => {
    renderHome([activity(), activity({ id: 2n })]);

    const stat = screen.getByTestId("agent-stat");
    expect(stat).toHaveTextContent("None");
    expect(stat).toHaveTextContent("No agent published");
    expect(stat).not.toHaveTextContent("Vinalize Agent");
  });

  it("still defines an agent on the page and links one tap to the agent route", () => {
    renderHome([]);

    expect(screen.getByText(AGENT_DEFINITION)).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "See agent bets" })).toHaveAttribute("href", "/agent");
  });

  it("counts the published wallet bets off the activity it already read", () => {
    mocks.config.agentAddress = AGENT;
    renderHome([
      activity({ id: 1n, marketId: 1n }),
      activity({ id: 2n, marketId: 4n, stakeUgnot: 500_000n }),
      activity({ id: 3n, bettor: HUMAN, marketId: 9n }),
    ]);

    const stat = screen.getByTestId("agent-stat");
    expect(stat).toHaveTextContent("2");
    expect(stat).toHaveTextContent("2 of 46 bets");
  });

  it("reads a published wallet with no bets as zero, not as unpublished", () => {
    mocks.config.agentAddress = AGENT;
    renderHome([activity({ bettor: HUMAN })]);

    const stat = screen.getByTestId("agent-stat");
    expect(stat).toHaveTextContent("0 of 46 bets");
    expect(stat).not.toHaveTextContent("No agent published");
  });

  it("keeps the honest stat while the deployment is unconfigured", () => {
    mocks.config.isConfigured = false;
    renderHome([activity()]);

    expect(screen.queryByText("Can't reach the network")).toBeInTheDocument();
    expect(screen.queryByTestId("agent-stat")).not.toBeInTheDocument();
  });
});
