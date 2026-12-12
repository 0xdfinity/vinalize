import { fireEvent, render, screen, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import LeaderboardPage from "@/app/leaderboard/page";
import { accentColor } from "@/components/leaderboard/address-avatar";
import { AGENT_DEFINITION } from "@/lib/agents";
import { listFollows } from "@/lib/follows";
import { truncateAddress } from "@/lib/format";
import type { LeaderboardEntry } from "@/lib/market";

const FIRST = "g167pgfdgfrtk8ywkqgerr9dt7srv6wxwrrmnwru";
const SECOND = "g1jg8mtutu9khhfwc4nxmuhcpftf0pajdhfvsqf5";
const THIRD = "g1ahov29gnu18fmt07elsz6dkry5cjqx4bipw3ah";
const FOURTH = "g1t07elsz6dkry5cjqx4bipw3ahov29gnu18fmt0";

const mocks = vi.hoisted(() => ({
  useLeaderboard: vi.fn(),
  useAdena: vi.fn(),
  push: vi.fn(),
  config: {
    isConfigured: true,
    agentAddress: "",
    realmPath: "",
    rpcUrl: "",
    chainId: "",
  },
}));

vi.mock("@/hooks/use-markets", () => ({ useLeaderboard: mocks.useLeaderboard }));
vi.mock("@/hooks/use-adena", () => ({ useAdena: mocks.useAdena }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: mocks.push }) }));
vi.mock("@/lib/config", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/config")>()),
  config: mocks.config,
}));

const ENTRIES: LeaderboardEntry[] = [
  { rank: 1, address: FIRST, netUgnot: 12_500_000n },
  { rank: 2, address: SECOND, netUgnot: 6_250_000n },
  { rank: 3, address: THIRD, netUgnot: -1_000_000n },
  { rank: 4, address: FOURTH, netUgnot: 0n },
];

type QueryOver = Partial<{ data: LeaderboardEntry[]; isPending: boolean; isError: boolean }>;

function query(over: QueryOver = {}) {
  const isPending = over.isPending ?? false;
  const isError = over.isError ?? false;
  return {
    data: isPending || isError ? undefined : (over.data ?? ENTRIES),
    isPending,
    isError,
    isSuccess: !isPending && !isError,
    refetch: vi.fn(async () => undefined),
  };
}

function renderPage(over: QueryOver = {}) {
  mocks.useLeaderboard.mockReturnValue(query(over));
  return render(<LeaderboardPage />);
}

function rows() {
  return screen.getAllByTestId("leaderboard-row");
}

beforeEach(() => {
  localStorage.clear();
  mocks.config.isConfigured = true;
  mocks.config.agentAddress = "";
  mocks.push.mockReset();
  mocks.useAdena.mockReset();
  mocks.useAdena.mockReturnValue({ status: "unavailable", address: null, connect: vi.fn() });
});

describe("leaderboard page", () => {
  it("reads the chain leaderboard once", () => {
    renderPage();

    expect(mocks.useLeaderboard).toHaveBeenCalledWith(50);
    expect(screen.getByRole("heading", { name: "Leaderboard" })).toBeInTheDocument();
  });

  it("tells a person what the number means", () => {
    renderPage();

    expect(screen.getByText("Who has won and lost on bets that already paid out.")).toBeInTheDocument();
  });

  it("renders every row as a link to that bettor", () => {
    renderPage();

    expect(rows()).toHaveLength(4);
    for (const [index, entry] of ENTRIES.entries()) {
      const link = within(rows()[index]).getByRole("link", { name: truncateAddress(entry.address) });
      expect(link).toHaveAttribute("href", `/bettor/${entry.address}`);
    }
  });

  it("gives every row a deterministic color mark", () => {
    renderPage();

    expect(screen.getAllByTestId("bettor-avatar")).toHaveLength(4);
    const [first, second] = screen.getAllByTestId("bettor-avatar");
    expect(first).toHaveStyle({ backgroundColor: accentColor(FIRST) });
    expect(second).toHaveStyle({ backgroundColor: accentColor(SECOND) });
  });

  it("opens the bettor when any part of the row is clicked", () => {
    renderPage();

    fireEvent.click(rows()[1]);
    expect(mocks.push).toHaveBeenCalledWith(`/bettor/${SECOND}`);
  });

  it("keeps the follow popover its own control", () => {
    renderPage();

    const row = rows()[0];
    fireEvent.click(within(row).getByRole("button", { name: /^Bettor details for/ }));

    expect(mocks.push).not.toHaveBeenCalled();
    const popover = within(row).getByTestId("bettor-popover");
    expect(within(popover).getByText("12.5 GNOT")).toBeInTheDocument();

    fireEvent.click(within(popover).getByRole("button", { name: "Follow" }));
    expect(listFollows()).toEqual([FIRST]);
    expect(mocks.push).not.toHaveBeenCalled();
  });

  it("lifts the top three and leaves the rest calm", () => {
    renderPage();

    const marks = screen.getAllByTestId("rank-mark");
    expect(marks.slice(0, 3).every((mark) => mark.dataset.podium === "true")).toBe(true);
    expect(marks[3].dataset.podium).toBe("false");
    expect(within(rows()[0]).getByTestId("net-bar")).toBeInTheDocument();
  });

  it("shows the result as a signed amount and zero as neutral", () => {
    renderPage();

    expect(within(rows()[0]).getByText("+12.5 GNOT")).toBeInTheDocument();
    expect(within(rows()[2]).getByText("-1 GNOT")).toHaveClass("text-no");
    expect(within(rows()[3]).getByText("0 GNOT")).toHaveClass("text-muted");
  });

  it("marks the connected wallet in its own row", () => {
    mocks.useAdena.mockReturnValue({ status: "connected", address: THIRD, connect: vi.fn() });
    renderPage();

    expect(within(rows()[2]).getByText("You")).toBeInTheDocument();
    expect(within(rows()[0]).queryByText("You")).not.toBeInTheDocument();
  });

  it("never puts a double hyphen on the page", () => {
    const { container } = renderPage();

    expect(container.textContent).not.toMatch(/--/);
  });

  it("fills the list while the chain catches up", () => {
    renderPage({ data: undefined, isPending: true });

    expect(screen.getAllByTestId("leaderboard-skeleton")).toHaveLength(6);
    expect(screen.queryByTestId("leaderboard-row")).not.toBeInTheDocument();
  });

  it("offers one retry when the read fails", () => {
    const refetch = vi.fn(async () => undefined);
    mocks.useLeaderboard.mockReturnValue({
      data: undefined,
      isPending: false,
      isError: true,
      isSuccess: false,
      refetch,
    });
    render(<LeaderboardPage />);

    expect(screen.getByText("Can't reach the network")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(refetch).toHaveBeenCalledOnce();
  });

  it("stays neutral without a retry when the deployment is not configured", () => {
    mocks.config.isConfigured = false;
    renderPage({ data: undefined, isPending: true });

    expect(screen.getByText("Can't reach the network")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Try again" })).not.toBeInTheDocument();
  });

  it("says when nobody has been paid out and points at the markets", () => {
    renderPage({ data: [] });

    expect(screen.getByText("Nobody has been paid out yet.")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Browse markets" })).toHaveAttribute("href", "/");
    expect(screen.queryByTestId("leaderboard-row")).not.toBeInTheDocument();
  });
});

describe("address accent color", () => {
  it("is stable for the same address", () => {
    expect(accentColor(FIRST)).toBe(accentColor(FIRST));
  });

  it("spreads a list of bettors across several colors", () => {
    const addresses = [FIRST, SECOND, THIRD, FOURTH, "g1anh3apjm62zjet9khhfwc4nxmuhcpftf0paq"];
    const colors = new Set(addresses.map(accentColor));
    expect(colors.size).toBeGreaterThanOrEqual(3);
    expect(accentColor(FIRST)).toMatch(/^hsl\(\d+, 62%, 58%\)$/);
  });
});

/** The chain view carries rank, address and net only, so that is all a row may show. */
function readBoard() {
  return rows().map((row) => ({
    rank: within(row).getByTestId("rank-mark").textContent,
    address: within(row).getByRole("link").getAttribute("href"),
    net: within(row).getByText(/^[+-]?[\d,.]+ GNOT$/).textContent,
    bar: Boolean(within(row).queryByTestId("net-bar")),
    avatar: within(row).getByTestId("bettor-avatar").getAttribute("style"),
  }));
}

describe("leaderboard agent marking", () => {
  it("leaves every row unmarked while no agent wallet is published", () => {
    renderPage();

    expect(screen.queryByTestId("leaderboard-agent-badge")).not.toBeInTheDocument();
    expect(screen.queryByText(AGENT_DEFINITION)).not.toBeInTheDocument();
  });

  it("marks the published wallet and no one else", () => {
    mocks.config.agentAddress = SECOND;
    renderPage();

    const marked = screen.getAllByTestId("leaderboard-agent-badge");
    expect(marked).toHaveLength(1);
    expect(within(rows()[1]).getByText("Vinalize Agent")).toBeInTheDocument();
    expect(within(rows()[0]).queryByText("Vinalize Agent")).not.toBeInTheDocument();
  });

  it("renders the same board once an agent is present", () => {
    const { unmount } = renderPage();
    const before = readBoard();
    unmount();

    mocks.config.agentAddress = FIRST;
    renderPage();

    expect(readBoard()).toEqual(before);
    expect(rows()).toHaveLength(4);
  });

  it("adds no column the chain cannot fill", () => {
    mocks.config.agentAddress = FIRST;
    const { container } = renderPage();

    expect(screen.queryAllByRole("columnheader")).toHaveLength(0);
    expect(screen.queryByText(/wins|losses|win rate|volume/i)).not.toBeInTheDocument();
    expect(rows().every((row) => row.querySelectorAll("a").length === 1)).toBe(true);
    expect(rows().every((row) => row.querySelectorAll("[data-testid='net-bar']").length === 1)).toBe(
      true,
    );
    expect(container.querySelectorAll("th")).toHaveLength(0);
  });

  it("explains the mark and points at the agent page", () => {
    mocks.config.agentAddress = THIRD;
    renderPage();

    expect(screen.getByText(AGENT_DEFINITION)).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "See agent bets" })).toHaveAttribute("href", "/agent");
  });

  it("keeps the rank, avatar and signed result intact on the agent row", () => {
    mocks.config.agentAddress = FIRST;
    renderPage();

    const row = rows()[0];
    expect(within(row).getByTestId("rank-mark").textContent).toBe("1");
    expect(within(row).getByText("+12.5 GNOT")).toBeInTheDocument();
    expect(within(row).getByTestId("bettor-avatar")).toHaveStyle({
      backgroundColor: accentColor(FIRST),
    });
  });

  it("carries the badge beside a You mark without displacing either", () => {
    mocks.config.agentAddress = FIRST;
    mocks.useAdena.mockReturnValue({ status: "connected", address: FIRST, connect: vi.fn() });
    renderPage();

    const row = rows()[0];
    expect(within(row).getByText("Vinalize Agent")).toBeInTheDocument();
    expect(within(row).getByText("You")).toBeInTheDocument();
  });

  it("never puts a double hyphen on the page once an agent is marked", () => {
    mocks.config.agentAddress = FIRST;
    const { container } = renderPage();

    expect(container.textContent).not.toMatch(/--/);
  });
});
