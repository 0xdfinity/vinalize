import { fireEvent, render, screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { MarketGrid } from "@/components/markets/market-grid";
import { AGENT_DEFINITION, EMPTY_AGENT_STATS, type AgentStats } from "@/lib/agents";
import { marketCategory } from "@/lib/market";
import { STARTER_BETS, starterRule } from "@/lib/starter-bets";
import { makeMarket, makeResolverMarket, RESOLVER_CASES } from "./fixtures";

const AGENT = "g1agent0000000000000000000000000000000000";
const unregistered: AgentStats = EMPTY_AGENT_STATS;

const stats = {
  totalVolumeUgnot: 1_500_000n,
  openMarkets: 1,
  resolvedMarkets: 1,
  totalBets: 7,
};

function comesBefore(earlier: Element, later: Element) {
  return (
    (earlier.compareDocumentPosition(later) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0
  );
}

function findCategoryTablist() {
  return screen.getByRole("tablist", { name: "Filter markets by category" });
}

describe("market grid", () => {
  it("renders live markets, odds and quick bet links", () => {
    render(
      <MarketGrid
        markets={[makeMarket({ id: 1n })]}
        stats={stats}
        status="ready"
        currentHeight={500n}
        onCreate={vi.fn()}
      />,
    );

    expect(screen.getAllByTestId("market-card")).toHaveLength(1);
    expect(
      screen.getByRole("link", {
        name: "YES on Will the target hold the threshold at settlement?",
      }),
    ).toHaveAttribute("href", "/market/1?side=yes");
    expect(
      screen.getByRole("link", {
        name: "NO on Will the target hold the threshold at settlement?",
      }),
    ).toHaveAttribute("href", "/market/1?side=no");
    expect(screen.getByText("YES 67%")).toBeInTheDocument();
    expect(screen.getAllByText("1.5 GNOT").length).toBeGreaterThan(0);
  });

  it("opens the board on the markets a visitor can still bet", () => {
    render(
      <MarketGrid
        markets={[
          makeMarket({ id: 1n }),
          makeMarket({
            id: 2n,
            question: "Did the target hold the threshold?",
            status: "resolved",
            outcome: "yes",
          }),
        ]}
        stats={stats}
        status="ready"
        currentHeight={500n}
        onCreate={vi.fn()}
      />,
    );

    expect(screen.getAllByTestId("market-card")).toHaveLength(1);
    expect(screen.getByText("Will the target hold the threshold at settlement?")).toBeInTheDocument();
    expect(within(findCategoryTablist()).getByRole("tab", { name: "All 1" })).toBeInTheDocument();
  });

  it.each(RESOLVER_CASES)(
    "shows a $kind market under its board category, not its creator label",
    (resolverCase) => {
      const market = makeResolverMarket(resolverCase);
      render(
        <MarketGrid
          markets={[market]}
          stats={stats}
          status="ready"
          currentHeight={500n}
          onCreate={vi.fn()}
        />,
      );

      const card = within(screen.getByTestId("market-card"));
      expect(card.getByText(marketCategory(market))).toBeInTheDocument();
      expect(card.queryByText(resolverCase.label)).not.toBeInTheDocument();
    },
  );

  it("renders the pool split bar only when pools exist", () => {
    render(
      <MarketGrid
        markets={[
          makeMarket({ id: 1n }),
          makeMarket({ id: 2n, yesPoolUgnot: 0n, noPoolUgnot: 0n, totalPoolUgnot: 0n }),
        ]}
        stats={stats}
        status="ready"
        onCreate={vi.fn()}
      />,
    );

    const bars = screen.getAllByRole("img", { name: /YES and/ });
    expect(bars).toHaveLength(1);
    expect(bars[0]).toHaveAccessibleName("67% YES and 33% NO");
    expect(screen.getAllByText("No bets yet")).toHaveLength(1);
  });

  it("rounds the two sides into one hundred", () => {
    render(
      <MarketGrid
        markets={[
          makeMarket({
            id: 1n,
            yesPoolUgnot: 384_600n,
            noPoolUgnot: 615_400n,
            totalPoolUgnot: 1_000_000n,
          }),
        ]}
        stats={stats}
        status="ready"
        onCreate={vi.fn()}
      />,
    );

    expect(screen.getByRole("img", { name: /YES and/ })).toHaveAccessibleName(
      "38% YES and 62% NO",
    );
  });

  it("shows category filters with live counts", () => {
    const govMarket = makeMarket({
      id: 2n,
      question: "Will GovDAO proposal 47 pass?",
      resolver: {
        kind: "gov_passes",
        target: "47",
        targetAmount: 0n,
        unit: "gov",
        description: "Resolves YES when GovDAO proposal 47 passes.",
      },
    });
    render(
      <MarketGrid
        markets={[makeMarket({ id: 1n }), govMarket]}
        stats={stats}
        status="ready"
        onCreate={vi.fn()}
      />,
    );

    const categoryList = findCategoryTablist();
    expect(within(categoryList).getByRole("tab", { name: "All 2" })).toBeInTheDocument();
    expect(within(categoryList).getByRole("tab", { name: "Governance 1" })).toBeInTheDocument();
    expect(within(categoryList).getByRole("tab", { name: "Wallets 1" })).toBeInTheDocument();
    expect(within(categoryList).queryByRole("tab", { name: "Validators 0" })).not.toBeInTheDocument();
    expect(within(categoryList).queryByRole("tab", { name: "Supply 0" })).not.toBeInTheDocument();
  });

  it("offers only the categories the board has markets in", () => {
    render(
      <MarketGrid
        markets={[
          makeMarket({
            id: 3n,
            question: "Will BTC be above $45,000 at Mon 7 Dec, 12:00 UTC?",
            resolver: {
              kind: "price_above",
              target: "BTC",
              targetAmount: 3_500_000n,
              unit: "scaled",
              description: "Resolves YES when the BTC feed reads above 45000 USD at settlement.",
            },
          }),
        ]}
        stats={stats}
        status="ready"
        onCreate={vi.fn()}
      />,
    );

    const categoryList = findCategoryTablist();
    expect(within(categoryList).getByRole("tab", { name: "Crypto 1" })).toBeInTheDocument();
    expect(within(categoryList).getByRole("tab", { name: "All 1" })).toBeInTheDocument();
    expect(within(categoryList).getAllByRole("tab")).toHaveLength(2);
  });

  it("combines the category filter with the status filter", () => {
    const govMarket = makeMarket({
      id: 2n,
      question: "Will GovDAO proposal 47 pass?",
      status: "resolved",
      outcome: "no",
      resolver: {
        kind: "gov_passes",
        target: "47",
        targetAmount: 0n,
        unit: "gov",
        description: "Resolves YES when GovDAO proposal 47 passes.",
      },
    });
    render(
      <MarketGrid
        markets={[makeMarket({ id: 1n }), govMarket]}
        stats={stats}
        status="ready"
        onCreate={vi.fn()}
      />,
    );

    fireEvent.click(screen.getByRole("tab", { name: "All 2" }));
    fireEvent.click(within(findCategoryTablist()).getByRole("tab", { name: "Governance 1" }));
    expect(screen.getAllByTestId("market-card")).toHaveLength(1);
    expect(screen.getByText("Will GovDAO proposal 47 pass?")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("tab", { name: "Open 1" }));
    expect(screen.queryByTestId("market-card")).not.toBeInTheDocument();
    expect(screen.getByText("No markets in this view.")).toBeInTheDocument();
    expect(within(findCategoryTablist()).getByRole("tab", { name: "Governance 0" })).toBeVisible();

    fireEvent.click(screen.getByRole("button", { name: "Show all markets" }));
    expect(screen.getAllByTestId("market-card")).toHaveLength(2);
  });

  it("shows an honest empty state when a filter has nothing left", () => {
    render(
      <MarketGrid
        markets={[makeMarket({ id: 1n })]}
        stats={stats}
        status="ready"
        onCreate={vi.fn()}
      />,
    );

    fireEvent.click(screen.getByRole("tab", { name: "Agent active 0" }));
    expect(screen.queryByTestId("market-card")).not.toBeInTheDocument();
    expect(screen.getByText("No markets in this view.")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Show all markets" }));
    expect(screen.getAllByTestId("market-card")).toHaveLength(1);
  });

  it("filters open, resolved and agent active markets", () => {
    const open = makeMarket({ id: 1n, status: "open" });
    const resolved = makeMarket({
      id: 2n,
      question: "Did the target hold the threshold?",
      status: "resolved",
      outcome: "no",
      resolver: { ...open.resolver, kind: "balance" },
    });
    render(
      <MarketGrid
        markets={[open, resolved]}
        stats={stats}
        agentMarketIds={["2"]}
        status="ready"
        onCreate={vi.fn()}
      />,
    );

    fireEvent.click(screen.getByRole("tab", { name: "All 2" }));
    expect(screen.getAllByTestId("market-card")).toHaveLength(2);
    fireEvent.click(screen.getByRole("tab", { name: "Resolved 1" }));
    expect(screen.getAllByTestId("market-card")).toHaveLength(1);
    expect(screen.getByText("Did the target hold the threshold?")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("tab", { name: "Agent active 1" }));
    expect(screen.getAllByTestId("market-card")).toHaveLength(1);
    expect(screen.getByText("Vinalize Agent")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("tab", { name: "Open 1" }));
    expect(screen.getByText("Will the target hold the threshold at settlement?")).toBeInTheDocument();
  });

  it("files a market past its close height under Settling, never Open", () => {
    const settling = makeMarket({
      id: 37n,
      question: "Will Resolver Counter report yes by Sat 5 Dec, 18:00 UTC?",
      closeHeight: 900n,
    });
    const takingBets = makeMarket({ id: 1n, closeHeight: 2_000n });
    render(
      <MarketGrid
        markets={[settling, takingBets]}
        stats={stats}
        status="ready"
        currentHeight={1_000n}
        onCreate={vi.fn()}
      />,
    );

    // The default Open view holds only markets still taking bets.
    expect(screen.getAllByTestId("market-card")).toHaveLength(1);
    expect(
      screen.getByText("Will the target hold the threshold at settlement?"),
    ).toBeInTheDocument();
    expect(screen.getByRole("tab", { name: "Open 1" })).toBeInTheDocument();
    expect(screen.getByRole("tab", { name: "Settling 1" })).toBeInTheDocument();

    fireEvent.click(screen.getByRole("tab", { name: "Settling 1" }));
    const card = within(screen.getByTestId("market-card"));
    expect(card.getByText("Settling")).toBeInTheDocument();
    expect(card.getByText("Closed 7 min ago")).toBeInTheDocument();
    expect(card.getByRole("link", { name: "Settle market" })).toHaveAttribute(
      "href",
      "/market/37",
    );
    expect(card.queryByRole("link", { name: /^YES on/ })).not.toBeInTheDocument();
  });

  it("keeps a twenty-four market board ordered and fully reachable", () => {
    const markets = Array.from({ length: 24 }, (_, index) =>
      makeMarket({
        id: BigInt(index + 1),
        question: `Will market ${index + 1} hold?`,
        closeHeight: BigInt(10_000 - index * 10),
        status: index >= 20 ? "resolved" : "open",
        outcome: index >= 20 ? "yes" : "unresolved",
      }),
    );
    render(
      <MarketGrid
        markets={markets}
        stats={{ ...stats, openMarkets: 20 }}
        status="ready"
        currentHeight={500n}
        onCreate={vi.fn()}
      />,
    );

    let cards = screen.getAllByTestId("market-card");
    expect(cards).toHaveLength(20);
    // The soonest to close leads, not the first id the chain returned.
    expect(within(cards[0]).getByText("Will market 20 hold?")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("tab", { name: "All 24" }));
    cards = screen.getAllByTestId("market-card");
    expect(cards).toHaveLength(24);
    expect(within(cards[0]).getByText("Will market 20 hold?")).toBeInTheDocument();
    expect(within(cards[23]).getByText("Will market 21 hold?")).toBeInTheDocument();
    expect(within(findCategoryTablist()).getByRole("tab", { name: "Wallets 24" })).toBeInTheDocument();
  });

  it("turns an empty board into bets you can start", () => {
    const onPickStarter = vi.fn();
    render(
      <MarketGrid
        markets={[]}
        stats={stats}
        status="ready"
        currentHeight={1_595_783n}
        onCreate={vi.fn()}
        onPickStarter={onPickStarter}
      />,
    );

    expect(screen.getByRole("heading", { name: "Start a bet" })).toBeInTheDocument();
    for (const starter of STARTER_BETS) {
      expect(screen.getByText(starter.question)).toBeInTheDocument();
      expect(screen.getByText(starterRule(starter))).toBeInTheDocument();
    }
    fireEvent.click(screen.getAllByRole("button", { name: "Start this bet" })[1]);
    expect(onPickStarter).toHaveBeenCalledWith(STARTER_BETS[1]);
  });

  it("keeps writing your own question as the quieter path", () => {
    const onCreate = vi.fn();
    render(
      <MarketGrid
        markets={[]}
        stats={stats}
        status="ready"
        onCreate={onCreate}
        onPickStarter={vi.fn()}
      />,
    );

    expect(screen.getByText("No markets yet.")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Write your own question" }));
    expect(onCreate).toHaveBeenCalledOnce();
  });

  it("leads with what a visitor can do", () => {
    render(<MarketGrid markets={[makeMarket({ id: 1n })]} stats={stats} status="ready" />);

    expect(
      screen.getByRole("heading", { name: "Bet on what happens next" }),
    ).toBeInTheDocument();
    expect(
      screen.getByText(
        "Prediction markets on Gno.land. Call it before the chain decides; winners share the pool.",
      ),
    ).toBeInTheDocument();
  });

  it("leads with the markets and the stats band as proof", () => {
    render(
      <MarketGrid markets={[makeMarket({ id: 1n })]} stats={stats} status="ready" onCreate={vi.fn()} />,
    );

    expect(screen.queryByTestId("board-proof")).not.toBeInTheDocument();
    const proof = screen.getByTestId("protocol-stats");
    expect(proof).toHaveTextContent("Markets");
    expect(proof).toHaveTextContent("Staked");

    const filters = screen.getByRole("tablist", { name: "Filter markets by status" });
    const card = screen.getAllByTestId("market-card")[0];
    expect(comesBefore(proof, filters)).toBe(true);
    expect(comesBefore(filters, card)).toBe(true);
  });

  it("keeps the agent band under the markets", () => {
    render(
      <MarketGrid
        markets={[makeMarket({ id: 1n })]}
        stats={stats}
        agentStats={{
          state: "betting",
          name: "Vinalize Agent",
          address: AGENT,
          betCount: 3,
          stakedUgnot: 4_000_000n,
          marketCount: 2,
          netUgnot: null,
        }}
        status="ready"
        onCreate={vi.fn()}
      />,
    );

    const card = screen.getAllByTestId("market-card")[0];
    expect(comesBefore(card, screen.getByTestId("agent-stat"))).toBe(true);
    expect(screen.queryByText("Total volume")).not.toBeInTheDocument();
    expect(screen.queryByText("Open markets")).not.toBeInTheDocument();
  });

  it("keeps an empty board to one clear next step", () => {
    render(
      <MarketGrid
        markets={[]}
        stats={stats}
        status="ready"
        onCreate={vi.fn()}
        onPickStarter={vi.fn()}
      />,
    );

    expect(screen.queryByRole("tablist")).not.toBeInTheDocument();
    expect(screen.queryByTestId("board-proof")).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Create market" }),
    ).not.toBeInTheDocument();
  });

  it("offers no starter bets once the board has markets", () => {    render(
      <MarketGrid
        markets={[makeMarket({ id: 1n })]}
        stats={stats}
        status="ready"
        onCreate={vi.fn()}
        onPickStarter={vi.fn()}
      />,
    );

    expect(screen.queryByRole("heading", { name: "Start a bet" })).not.toBeInTheDocument();
  });

  it("shows a retry state on failed reads and skeletons while loading", () => {
    const onRetry = vi.fn();
    const { rerender } = render(
      <MarketGrid markets={[]} status="error" onRetry={onRetry} />,
    );
    expect(screen.getByText("Can't reach the network")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(onRetry).toHaveBeenCalledOnce();

    rerender(<MarketGrid markets={[]} status="loading" />);
    expect(
      screen.getByRole("heading", { name: "Bet on what happens next" }),
    ).toBeInTheDocument();
    expect(screen.queryByText("No markets yet.")).not.toBeInTheDocument();
  });
});

describe("agent stat on the board", () => {
  const market = makeMarket({ id: 1n });

  function renderStats(agentStats?: AgentStats, withBoardTotal = true) {
    render(
      <MarketGrid
        markets={[market]}
        stats={withBoardTotal ? stats : undefined}
        agentStats={agentStats}
        status="ready"
        onCreate={vi.fn()}
      />,
    );
    return within(screen.getByTestId("agent-stat"));
  }

  it("says no agent is published instead of showing a zero that reads as no bets", () => {
    const stat = renderStats(unregistered);

    expect(stat.getByText("Bets by agents")).toBeInTheDocument();
    expect(stat.getByText("None")).toBeInTheDocument();
    expect(stat.getByText("No agent published")).toBeInTheDocument();
    expect(stat.queryByText("0")).not.toBeInTheDocument();
  });

  it("explains what makes an agent an agent on the same screen", () => {
    renderStats(unregistered);

    expect(screen.getByText(AGENT_DEFINITION)).toBeInTheDocument();
  });

  it("reaches the agent page in one tap", () => {
    renderStats(unregistered);

    expect(screen.getByRole("link", { name: "See agent bets" })).toHaveAttribute(
      "href",
      "/agent",
    );
  });

  it("counts the bets a published agent actually placed", () => {
    const stat = renderStats({
      state: "betting",
      name: "Vinalize Agent",
      address: AGENT,
      betCount: 3,
      stakedUgnot: 4_000_000n,
      marketCount: 2,
      netUgnot: null,
    });

    expect(stat.getByText("3")).toBeInTheDocument();
    expect(stat.getByText("3 of 7 bets")).toBeInTheDocument();
    expect(stat.queryByText("No agent published")).not.toBeInTheDocument();
  });

  it("names the agent and how wide it roamed when the board total is unknown", () => {
    const stat = renderStats(
      {
        state: "betting",
        name: "Vinalize Agent",
        address: AGENT,
        betCount: 3,
        stakedUgnot: 4_000_000n,
        marketCount: 2,
        netUgnot: null,
      },
      false,
    );

    expect(stat.getByText("Vinalize Agent on 2 markets")).toBeInTheDocument();
  });

  it("keeps a published agent with no bets at an honest zero", () => {
    const stat = renderStats({
      state: "no_bets",
      name: "Vinalize Agent",
      address: AGENT,
      betCount: 0,
      stakedUgnot: 0n,
      marketCount: 0,
      netUgnot: null,
    });

    expect(stat.getByText("0")).toBeInTheDocument();
    expect(stat.getByText("0 of 7 bets")).toBeInTheDocument();
    expect(stat.queryByText("No agent published")).not.toBeInTheDocument();
  });

  it("holds the stat blank while the board is still read", () => {
    const stat = renderStats(undefined);

    expect(stat.getByText("Bets by agents")).toBeInTheDocument();
    expect(stat.queryByText("None")).not.toBeInTheDocument();
    expect(stat.queryByText("No agent published")).not.toBeInTheDocument();
  });
});
