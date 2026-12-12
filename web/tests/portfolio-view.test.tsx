import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import {
  PortfolioView,
  type PortfolioViewProps,
} from "@/components/portfolio/portfolio-view";
import { formatAmountWithUnit } from "@/lib/format";
import type { Market, Position } from "@/lib/market";

const WALLET = "g1jg8mtutu9khhfwc4nxmuhcpftf0pajdhfvsqf5";
const OTHER = "g1103lx8v5figrpaq24adfcrgvjpe3nq493sq8l5";

function market(id: number, overrides: Omit<Partial<Market>, "id"> = {}): Market {
  return {
    id: BigInt(id),
    question: `Will market ${id} resolve yes?`,
    creator: OTHER,
    closeHeight: 1000n,
    yesPoolUgnot: 0n,
    noPoolUgnot: 0n,
    totalPoolUgnot: 0n,
    status: "open",
    outcome: "unresolved",
    resolver: {
      kind: "balance",
      target: OTHER,
      targetAmount: 1n,
      unit: "ugnot",
      description: "Reads a balance at the close height.",
    },
    activityCount: 0,
    ...overrides,
  };
}

function position(marketId: number, overrides: Partial<Position> = {}): Position {
  return {
    marketId: BigInt(marketId),
    account: WALLET,
    yesStakeUgnot: 0n,
    noStakeUgnot: 0n,
    claimed: false,
    ...overrides,
  };
}

function positionsOf(entries: Array<[number, Position | null]>): Map<string, Position | null> {
  return new Map(entries.map(([id, value]) => [id.toString(), value]));
}

function renderView(overrides: Partial<PortfolioViewProps> = {}) {
  const props: PortfolioViewProps = {
    address: WALLET,
    walletStatus: "connected",
    walletMessage: null,
    connect: vi.fn(async () => undefined),
    markets: [],
    positions: new Map(),
    failedReads: 0,
    status: "ready",
    currentHeight: 500n,
    onRetry: vi.fn(),
    ...overrides,
  };
  return { ...render(<PortfolioView {...props} />), props };
}

describe("portfolio view wallet states", () => {
  it("asks a disconnected visitor to connect instead of showing an empty history", () => {
    renderView({ address: null, walletStatus: "disconnected", status: "idle" });

    expect(
      screen.getByText("Connect Adena to see the markets you made and bet on."),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Connect Adena" }),
    ).toBeInTheDocument();
    expect(screen.queryByText("Markets you made")).not.toBeInTheDocument();
  });

  it("connects from the prompt", async () => {
    const user = userEvent.setup();
    const { props } = renderView({ address: null, walletStatus: "disconnected", status: "idle" });

    await user.click(screen.getByRole("button", { name: "Connect Adena" }));

    expect(props.connect).toHaveBeenCalledTimes(1);
  });

  it("points an uninstalled visitor at Adena", () => {
    renderView({ address: null, walletStatus: "unavailable", status: "idle" });

    expect(screen.getByText("Adena isn't installed in this browser.")).toBeInTheDocument();
    const install = screen.getByRole("link", { name: "Install Adena" });
    expect(install).toHaveAttribute("href", "https://adena.app");
    expect(install).toHaveAttribute("rel", "noopener noreferrer");
  });

  it("waits for the wallet instead of offering a dead connect", () => {
    renderView({ address: null, walletStatus: "checking", status: "idle" });

    expect(screen.getByRole("button", { name: "Checking wallet" })).toBeDisabled();
  });

  it("names the wallet address once connected", () => {
    renderView();

    expect(screen.getByText(/g1jg8mtut/)).toBeInTheDocument();
  });
});

describe("portfolio view history", () => {
  it("fills the page with row-shaped skeletons while the chain catches up", () => {
    renderView({ status: "loading" });

    expect(document.querySelector("[aria-busy='true']")).toBeInTheDocument();
    expect(screen.queryByText("Markets you made")).not.toBeInTheDocument();
  });

  it("says a failed read failed and offers a retry", async () => {
    const user = userEvent.setup();
    const { props } = renderView({ status: "error" });

    expect(screen.getByText("Can't reach the network")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Try again" }));

    expect(props.onRetry).toHaveBeenCalledTimes(1);
  });

  it("keeps the empty state to one honest line and a way to start", () => {
    renderView();

    expect(
      screen.getByText("Markets you create or bet on will show up here."),
    ).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Create market" })).toHaveAttribute("href", "/");
    expect(screen.queryByText("Markets you made")).not.toBeInTheDocument();
  });

  it("shows the markets made and the markets bet on as two ruled sections", () => {
    renderView({
      markets: [
        market(4, { creator: WALLET }),
        market(2),
        market(9, { status: "resolved", outcome: "invalid" }),
      ],
      positions: positionsOf([
        [2, position(2, { yesStakeUgnot: 1_000_000n, noStakeUgnot: 500_000n })],
        [9, position(9, { yesStakeUgnot: 700_000n })],
      ]),
    });

    expect(screen.getByRole("heading", { name: "Markets you made" })).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Markets you bet on" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Will market 4 resolve yes?" })).toHaveAttribute(
      "href",
      "/market/4",
    );
    expect(screen.getByText("YES 1 GNOT")).toBeInTheDocument();
    expect(screen.getByText("NO 0.5 GNOT")).toBeInTheDocument();
    expect(screen.getByText("Invalid")).toBeInTheDocument();
    expect(screen.getByText("Market #2")).toBeInTheDocument();
  });

  it("hides a section that has nothing in it", () => {
    renderView({
      markets: [market(1)],
      positions: positionsOf([[1, position(1, { yesStakeUgnot: 1_000_000n })]]),
    });

    expect(screen.queryByText("Markets you made")).not.toBeInTheDocument();
    expect(screen.getByText("Markets you bet on")).toBeInTheDocument();
  });

  it("chips a market as settling once its close height passed", () => {
    renderView({
      currentHeight: 1000n,
      markets: [market(1, { closeHeight: 1000n })],
      positions: positionsOf([[1, position(1, { yesStakeUgnot: 1_000_000n })]]),
    });

    expect(screen.getByText("Settling")).toBeInTheDocument();
    expect(screen.queryByText("Open")).not.toBeInTheDocument();
  });

  it("chips a resolved winner with its outcome", () => {
    renderView({
      markets: [market(1, { status: "resolved", outcome: "yes" })],
      positions: positionsOf([[1, position(1, { yesStakeUgnot: 1_000_000n })]]),
    });

    expect(screen.getByText("Resolved YES")).toBeInTheDocument();
  });

  it("hints at money to claim and links to the market that claims it", () => {
    renderView({
      markets: [
        market(5, {
          status: "resolved",
          outcome: "yes",
          yesPoolUgnot: 2_000_000n,
          noPoolUgnot: 1_000_000n,
          totalPoolUgnot: 3_000_000n,
        }),
      ],
      positions: positionsOf([[5, position(5, { yesStakeUgnot: 1_000_000n })]]),
    });

    expect(
      screen.getByRole("link", { name: `Claim ${formatAmountWithUnit(1_500_000n)}` }),
    ).toHaveAttribute("href", "/market/5");
    expect(screen.getByTestId("portfolio-claimable")).toHaveTextContent("1.5 GNOT");
  });

  it("says claimed instead of offering the claim again", () => {
    renderView({
      markets: [market(5, { status: "resolved", outcome: "yes" })],
      positions: positionsOf([[5, position(5, { yesStakeUgnot: 1_000_000n, claimed: true })]]),
    });

    expect(screen.getByText("Claimed")).toBeInTheDocument();
    expect(screen.queryByText(/^Claim /)).not.toBeInTheDocument();
  });

  it("counts what is open, resolved and claimable above the history", () => {
    renderView({
      markets: [
        market(1),
        market(2, { status: "resolved", outcome: "no" }),
      ],
      positions: positionsOf([
        [1, position(1, { yesStakeUgnot: 1_000_000n })],
        [2, position(2, { yesStakeUgnot: 1_000_000n })],
      ]),
    });

    expect(screen.getByText("Open positions")).toBeInTheDocument();
    expect(screen.getByText("Resolved")).toBeInTheDocument();
    expect(screen.getByText("To claim")).toBeInTheDocument();
  });

  it("keeps the rest of the history when some position reads failed", () => {
    renderView({
      failedReads: 2,
      markets: [market(1)],
      positions: positionsOf([[1, position(1, { yesStakeUgnot: 1_000_000n })]]),
    });

    expect(
      screen.getByText("2 position reads failed. The rest of your history is shown."),
    ).toBeInTheDocument();
    expect(screen.getByText("Market #1")).toBeInTheDocument();
  });

  it("shows no failure note when every read answered", () => {
    renderView({ markets: [market(1)], positions: positionsOf([[1, null]]) });

    expect(screen.queryByText(/failed/)).not.toBeInTheDocument();
  });
});
