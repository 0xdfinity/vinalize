import { fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { BettorProfile } from "@/components/bettor/bettor-profile";
import { AGENT_DEFINITION } from "@/lib/agents";
import { isFollowing, listFollows } from "@/lib/follows";
import { truncateAddress } from "@/lib/format";
import type { Activity } from "@/lib/market";

const AGENT = "g1a0000000000000000000000000000000000000";

const configMock = vi.hoisted(() => ({
  config: { agentAddress: "" as string, isConfigured: true },
}));

vi.mock("@/lib/config", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/config")>()),
  config: configMock.config,
}));

const ADDRESS = "g1jg8mtutu9khhfwc4nxmuhcpftf0pajdhfvsqf5";

function activity(over: Partial<Activity> = {}): Activity {
  return {
    id: 7n,
    marketId: 41n,
    bettor: ADDRESS,
    side: "yes",
    stakeUgnot: 2500000n,
    height: 1591408n,
    ...over,
  };
}

describe("bettor profile page", () => {
  beforeEach(() => {
    localStorage.clear();
    configMock.config.agentAddress = "";
  });

  it("shows the address, the net, and each bet", () => {
    render(
      <BettorProfile
        address={ADDRESS}
        activities={[activity(), activity({ id: 8n, marketId: 44n, side: "no", stakeUgnot: 1000000n })]}
        netUgnot={4300000n}
        status="ready"
      />,
    );

    expect(screen.getByText(ADDRESS)).toBeInTheDocument();
    expect(screen.getByText("4.3 GNOT")).toBeInTheDocument();
    expect(screen.getAllByTestId("bettor-bet-row")).toHaveLength(2);
    expect(screen.getByRole("link", { name: "Market 41" })).toHaveAttribute(
      "href",
      "/market/41?side=yes",
    );
    expect(screen.getByRole("link", { name: "Market 44" })).toHaveAttribute(
      "href",
      "/market/44?side=no",
    );
  });

  it("leads with a short handle and leaves the full address for checking", () => {
    render(
      <BettorProfile address={ADDRESS} activities={[activity()]} netUgnot={null} status="ready" />,
    );

    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent(
      truncateAddress(ADDRESS),
    );
    expect(screen.getByTestId("bettor-full-address")).toHaveTextContent(ADDRESS);
  });

  it("labels a bet with the market question once the board is known", () => {
    render(
      <BettorProfile
        address={ADDRESS}
        activities={[activity(), activity({ id: 8n, marketId: 44n })]}
        netUgnot={null}
        status="ready"
        questions={new Map([["41", "Will BTC hold above $90,000 at the next block?"]])}
      />,
    );

    expect(
      screen.getByRole("link", { name: "Will BTC hold above $90,000 at the next block?" }),
    ).toHaveAttribute("href", "/market/41?side=yes");
    expect(screen.getByRole("link", { name: "Market 44" })).toBeInTheDocument();
  });

  it("keeps rows distinct when activity ids repeat across markets", () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => {});

    render(
      <BettorProfile
        address={ADDRESS}
        activities={[
          activity({ id: 1n, marketId: 24n }),
          activity({ id: 1n, marketId: 25n }),
          activity({ id: 2n, marketId: 25n }),
        ]}
        netUgnot={null}
        status="ready"
      />,
    );

    expect(screen.getAllByTestId("bettor-bet-row")).toHaveLength(3);
    expect(error).not.toHaveBeenCalledWith(
      expect.stringContaining("Encountered two children with the same key"),
    );
    error.mockRestore();
  });

  it("leaves the net out when the bettor is unranked", () => {
    render(<BettorProfile address={ADDRESS} activities={[activity()]} netUgnot={null} status="ready" />);

    expect(screen.queryByText("Realized net")).not.toBeInTheDocument();
  });

  it("says so when the bettor has no recorded bets", () => {
    render(<BettorProfile address={ADDRESS} activities={[]} netUgnot={null} status="ready" />);

    expect(screen.getByText("No bets recorded yet.")).toBeInTheDocument();
  });

  it("reports a failed read with one retry instead of an empty record", () => {
    const onRetry = vi.fn();
    render(
      <BettorProfile
        address={ADDRESS}
        activities={[]}
        netUgnot={null}
        status="error"
        onRetry={onRetry}
      />,
    );

    expect(screen.getByText("Can't read bets right now")).toBeInTheDocument();
    expect(screen.getByText("Can't reach the network")).toBeInTheDocument();
    expect(screen.queryByText("No bets recorded yet.")).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(onRetry).toHaveBeenCalledOnce();
  });

  it("follows from the profile header", () => {
    render(<BettorProfile address={ADDRESS} activities={[]} netUgnot={null} status="ready" />);

    fireEvent.click(screen.getByRole("button", { name: "Follow" }));
    expect(listFollows()).toEqual([ADDRESS]);
    expect(isFollowing(ADDRESS)).toBe(true);
    expect(screen.getByRole("button", { name: "Following" })).toBeInTheDocument();
  });

  it("rejects an address that is not a wallet", () => {
    render(<BettorProfile address="gno.land/r/demo/game" activities={[]} netUgnot={null} status="invalid" />);

    expect(screen.getByText("That is not a wallet address.")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Follow" })).not.toBeInTheDocument();
  });
});

describe("bettor profile agent identity", () => {
  beforeEach(() => {
    localStorage.clear();
    configMock.config.agentAddress = "";
  });

  it("says nothing about agents on a human wallet", () => {
    render(
      <BettorProfile address={ADDRESS} activities={[activity()]} netUgnot={null} status="ready" />,
    );

    expect(screen.queryByText("Vinalize Agent")).not.toBeInTheDocument();
    expect(screen.queryByText(/agent/i)).not.toBeInTheDocument();
  });

  it("does not call a wallet an agent just because a reader expects one", () => {
    render(<BettorProfile address={AGENT} activities={[activity({ bettor: AGENT })]} netUgnot={null} status="ready" />);

    expect(screen.queryByTestId("bettor-agent-badge")).not.toBeInTheDocument();
  });

  it("badges the wallet the registry publishes and explains the mark", () => {
    configMock.config.agentAddress = AGENT;

    render(<BettorProfile address={AGENT} activities={[activity({ bettor: AGENT })]} netUgnot={null} status="ready" />);

    const badge = screen.getByTestId("bettor-agent-badge");
    expect(badge).toHaveTextContent("Vinalize Agent");
    expect(badge).toHaveTextContent(AGENT_DEFINITION);
  });

  it("links the badge to the agent page", () => {
    configMock.config.agentAddress = AGENT;

    render(<BettorProfile address={AGENT} activities={[activity({ bettor: AGENT })]} netUgnot={null} status="ready" />);

    expect(screen.getByRole("link", { name: "How agents bet" })).toHaveAttribute("href", "/agent");
  });

  it("marks the published agent and leaves a human unmarked", () => {
    configMock.config.agentAddress = AGENT;

    const { rerender } = render(
      <BettorProfile address={AGENT} activities={[activity({ bettor: AGENT })]} netUgnot={null} status="ready" />,
    );
    expect(screen.getByTestId("bettor-agent-badge")).toBeInTheDocument();

    rerender(
      <BettorProfile address={ADDRESS} activities={[activity()]} netUgnot={null} status="ready" />,
    );
    expect(screen.queryByTestId("bettor-agent-badge")).not.toBeInTheDocument();
    expect(screen.queryByText(/agent/i)).not.toBeInTheDocument();
  });

  it("holds identity back until the bets are read", () => {
    configMock.config.agentAddress = AGENT;

    render(<BettorProfile address={AGENT} activities={[]} netUgnot={null} status="loading" />);

    expect(screen.queryByTestId("bettor-agent-badge")).not.toBeInTheDocument();
    expect(screen.queryByText(/agent/i)).not.toBeInTheDocument();
  });

  it("says nothing about agents when the address is not a wallet", () => {
    render(<BettorProfile address="gno.land/r/demo/game" activities={[]} netUgnot={null} status="invalid" />);

    expect(screen.queryByText(AGENT_DEFINITION)).not.toBeInTheDocument();
    expect(screen.queryByTestId("bettor-agent-badge")).not.toBeInTheDocument();
  });
});
