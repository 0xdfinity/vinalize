import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { ActivityFeed } from "@/components/markets/activity-feed";
import { BettorTag } from "@/components/markets/bettor-tag";
import { AGENT_DEFINITION } from "@/lib/agents";
import { truncateAddress } from "@/lib/format";
import { makeActivity } from "./fixtures";

const AGENT_ADDRESS = "g1a0000000000000000000000000000000000000";

const configMock = vi.hoisted(() => ({
  config: { agentAddress: "" as string, isConfigured: true },
}));

vi.mock("@/lib/config", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/config")>()),
  config: configMock.config,
}));

const ADDRESS = "g1jg8mtutu9khhfwc4nxmuhcpftf0pajdhfvsqf5";
const TRUNCATED = truncateAddress(ADDRESS);

const writeText = vi.fn(() => Promise.resolve());
Object.defineProperty(navigator, "clipboard", {
  value: { writeText },
  configurable: true,
});

function openProfile() {
  fireEvent.click(screen.getByRole("button", { name: `Bettor details for ${TRUNCATED}` }));
  return screen.getByRole("dialog", { name: "Bettor profile" });
}

describe("bettor profile popover", () => {
  it("links the address to the bettor profile page", () => {
    render(<BettorTag address={ADDRESS} />);

    const profile = screen.getByRole("link", { name: TRUNCATED });
    expect(profile).toHaveAttribute("href", `/bettor/${ADDRESS}`);
    expect(openProfile()).toBeInTheDocument();
  });

  it("opens with the address and realized net from the leaderboard", () => {
    render(<BettorTag address={ADDRESS} netUgnot={2_500_000n} />);

    const popover = openProfile();
    expect(within(popover).getByText(TRUNCATED)).toBeInTheDocument();
    expect(within(popover).getByText("Realized net")).toBeInTheDocument();
    expect(within(popover).getByText("2.5 GNOT")).toBeInTheDocument();
  });

  it("omits realized net when the address is not on the leaderboard", () => {
    render(<BettorTag address={ADDRESS} />);

    expect(openProfile()).toBeInTheDocument();
    expect(screen.queryByText("Realized net")).not.toBeInTheDocument();
  });

  it("copies the full address from the popover", async () => {
    render(<BettorTag address={ADDRESS} />);
    openProfile();

    fireEvent.click(screen.getByRole("button", { name: "Copy address" }));
    expect(writeText).toHaveBeenCalledWith(ADDRESS);
    await waitFor(() => expect(screen.getByText("Copied")).toBeInTheDocument());
  });

  it("closes on escape", () => {
    render(<BettorTag address={ADDRESS} />);
    openProfile();

    fireEvent.keyDown(document, { key: "Escape" });
    expect(screen.queryByRole("dialog", { name: "Bettor profile" })).not.toBeInTheDocument();
  });

  it("closes on a click outside", () => {
    render(
      <>
        <BettorTag address={ADDRESS} />
        <button type="button">Elsewhere</button>
      </>,
    );
    openProfile();

    fireEvent.mouseDown(screen.getByRole("button", { name: "Elsewhere" }));
    expect(screen.queryByRole("dialog", { name: "Bettor profile" })).not.toBeInTheDocument();
  });

  it("keeps the Mirror action clickable while the popover is open", () => {
    const onMirror = vi.fn();
    render(
      <ActivityFeed
        activities={[makeActivity({ id: 1n, bettor: "g1bettor", side: "no" })]}
        onMirror={onMirror}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: "Bettor details for g1bettor" }));
    expect(screen.getByRole("dialog", { name: "Bettor profile" })).toBeInTheDocument();

    const mirror = screen.getByRole("button", { name: "Mirror NO bet" });
    fireEvent.mouseDown(mirror);
    expect(screen.queryByRole("dialog", { name: "Bettor profile" })).not.toBeInTheDocument();
    fireEvent.click(mirror);
    expect(onMirror).toHaveBeenCalledWith("no", 1_000_000n);
  });
});

describe("agent badge on an activity row", () => {
  beforeEach(() => {
    localStorage.clear();
    configMock.config.agentAddress = "";
  });

  it("stays off every row while no agent wallet is published", () => {
    render(
      <ActivityFeed
        activities={[makeActivity({ id: 1n, bettor: AGENT_ADDRESS })]}
        agentAddress=""
      />,
    );

    expect(screen.queryByText("Vinalize Agent")).not.toBeInTheDocument();
  });

  it("falls back to the published wallet when the caller names none", () => {
    configMock.config.agentAddress = AGENT_ADDRESS;

    render(<ActivityFeed activities={[makeActivity({ id: 1n, bettor: AGENT_ADDRESS })]} />);

    expect(screen.getByText("Vinalize Agent")).toBeInTheDocument();
  });

  it("marks only the row a registered agent sent", () => {
    configMock.config.agentAddress = AGENT_ADDRESS;

    render(
      <ActivityFeed
        activities={[
          makeActivity({ id: 1n, bettor: AGENT_ADDRESS }),
          makeActivity({ id: 2n, bettor: ADDRESS }),
        ]}
      />,
    );

    const rows = screen.getAllByTestId("activity-row");
    expect(within(rows[0]).getByText("Vinalize Agent")).toBeInTheDocument();
    expect(within(rows[1]).queryByText("Vinalize Agent")).not.toBeInTheDocument();
  });

  it("explains itself the first time a reader meets it", () => {
    configMock.config.agentAddress = AGENT_ADDRESS;

    render(
      <ActivityFeed
        activities={[
          makeActivity({ id: 1n, bettor: AGENT_ADDRESS }),
          makeActivity({ id: 2n, bettor: ADDRESS }),
          makeActivity({ id: 3n, bettor: AGENT_ADDRESS, marketId: 12n }),
        ]}
      />,
    );

    const rows = screen.getAllByTestId("activity-row");
    expect(within(rows[0]).getByText("A wallet running the agent, not a person.")).toBeInTheDocument();
    expect(within(rows[2]).getByText("Vinalize Agent")).toBeInTheDocument();
    expect(within(rows[2]).queryByText("A wallet running the agent, not a person.")).not.toBeInTheDocument();
  });

  it("links the explanation to the agent page", () => {
    configMock.config.agentAddress = AGENT_ADDRESS;

    render(<ActivityFeed activities={[makeActivity({ id: 1n, bettor: AGENT_ADDRESS })]} />);

    expect(screen.getByRole("link", { name: "What is an agent?" })).toHaveAttribute(
      "href",
      "/agent",
    );
  });

  it("still shows the side, stake and bettor for an agent row", () => {
    configMock.config.agentAddress = AGENT_ADDRESS;

    render(<ActivityFeed activities={[makeActivity({ id: 1n, bettor: AGENT_ADDRESS })]} />);

    const row = screen.getByTestId("activity-row");
    expect(within(row).getByText("YES")).toBeInTheDocument();
    expect(within(row).getByText("1 GNOT")).toBeInTheDocument();
    expect(within(row).getByRole("link", { name: truncateAddress(AGENT_ADDRESS) })).toHaveAttribute(
      "href",
      `/bettor/${AGENT_ADDRESS}`,
    );
  });

  it("keeps the definition out of the row copy it does not belong to", () => {
    configMock.config.agentAddress = AGENT_ADDRESS;

    render(<ActivityFeed activities={[makeActivity({ id: 1n, bettor: ADDRESS })]} />);

    expect(screen.queryByText(AGENT_DEFINITION)).not.toBeInTheDocument();
  });
});

describe("activity feed states", () => {
  it("shows a failed read as an error with one retry, never as an empty list", () => {
    const onRetry = vi.fn();
    render(<ActivityFeed activities={[]} status="error" onRetry={onRetry} />);

    expect(screen.getByText("Can't reach the network")).toBeInTheDocument();
    expect(screen.queryByText("No bets recorded yet.")).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(onRetry).toHaveBeenCalledOnce();
  });
});
