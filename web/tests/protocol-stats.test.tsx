import { render, screen, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { ProtocolStatsBand } from "@/components/markets/protocol-stats";
import type { AgentStats } from "@/lib/agents";
import type { ProtocolStats } from "@/lib/market";
import { WALLET_SOURCE_NOTE, type WalletCount } from "@/lib/stats";

const AGENT = "g1agent000000000000000000000000000000000";

const STATS: ProtocolStats = {
  totalVolumeUgnot: 35_670_000n,
  openMarkets: 20,
  resolvedMarkets: 27,
  totalBets: 94,
};

const WALLETS: WalletCount = { status: "ready", count: 41, capped: false };

function agentStats(over: Partial<AgentStats> = {}): AgentStats {
  return {
    state: "betting",
    name: "Vinalize Agent",
    address: AGENT,
    betCount: 3,
    stakedUgnot: 4_000_000n,
    marketCount: 2,
    netUgnot: null,
    ...over,
  };
}

function cell(label: string) {
  return screen.getByRole("group", { name: label });
}

describe("protocol stats band", () => {
  it("shows the realm's own numbers with one labelled cell each", () => {
    render(
      <ProtocolStatsBand stats={STATS} walletCount={WALLETS} agentStats={agentStats()} />,
    );

    expect(cell("Users")).toHaveTextContent("41");
    expect(cell("Markets")).toHaveTextContent("47");
    expect(cell("Settled")).toHaveTextContent("27");
    expect(cell("Staked")).toHaveTextContent("35.67 GNOT");
    expect(cell("Bets")).toHaveTextContent("94");
    expect(cell("AI agent")).toHaveTextContent("3");
  });

  it("keeps two columns on mobile and one row on desktop", () => {
    render(<ProtocolStatsBand stats={STATS} walletCount={WALLETS} />);

    expect(screen.getByTestId("protocol-stats")).toHaveClass(
      "grid-cols-2",
      "lg:grid-cols-6",
    );
  });

  it("holds the wallet cell as a skeleton while the count is in flight", () => {
    render(
      <ProtocolStatsBand
        stats={STATS}
        walletCount={{ status: "loading", count: null, capped: false }}
      />,
    );

    const wallets = within(cell("Users"));
    expect(wallets.getByText("Users")).toBeInTheDocument();
    expect(wallets.queryByText(/[0-9]/)).not.toBeInTheDocument();
  });

  it("says the wallet count is unavailable rather than showing a partial union", () => {
    render(
      <ProtocolStatsBand
        stats={STATS}
        walletCount={{ status: "error", count: null, capped: false }}
      />,
    );

    expect(cell("Users")).toHaveTextContent("n/a");
  });

  it("shows a capped count as a floor with a plus, and a full read plainly", () => {
    const { rerender } = render(
      <ProtocolStatsBand
        stats={STATS}
        walletCount={{ status: "ready", count: 21, capped: true }}
      />,
    );
    expect(cell("Users")).toHaveTextContent("21+");

    rerender(
      <ProtocolStatsBand
        stats={STATS}
        walletCount={{ status: "ready", count: 21, capped: false }}
      />,
    );
    expect(cell("Users")).toHaveTextContent("21");
    expect(cell("Users")).not.toHaveTextContent("21+");
  });

  it("explains the wallet source in one sentence on the cell", () => {
    render(<ProtocolStatsBand stats={STATS} walletCount={WALLETS} />);

    expect(cell("Users")).toHaveAttribute("title", WALLET_SOURCE_NOTE);
  });

  it("never shows a zero for a chain figure it has not read yet", () => {
    render(<ProtocolStatsBand />);

    for (const label of ["Markets", "Settled", "Staked", "Bets"]) {
      expect(within(cell(label)).queryByText(/[0-9]/)).not.toBeInTheDocument();
    }
  });

  it("names an unconfigured agent as none instead of a zero", () => {
    render(
      <ProtocolStatsBand stats={STATS} agentStats={agentStats({ state: "unregistered", betCount: 0 })} />,
    );

    expect(cell("AI agent")).toHaveTextContent("None");
    expect(within(cell("AI agent")).queryByTestId("agent-live-dot")).not.toBeInTheDocument();
  });

  it("marks a betting agent with a live dot", () => {
    render(<ProtocolStatsBand stats={STATS} agentStats={agentStats()} />);

    expect(within(cell("AI agent")).getByTestId("agent-live-dot")).toBeInTheDocument();
  });

  it("keeps a published agent with no bets dotless", () => {
    render(
      <ProtocolStatsBand stats={STATS} agentStats={agentStats({ state: "no_bets", betCount: 0 })} />,
    );

    expect(cell("AI agent")).toHaveTextContent("0");
    expect(within(cell("AI agent")).queryByTestId("agent-live-dot")).not.toBeInTheDocument();
  });
});
