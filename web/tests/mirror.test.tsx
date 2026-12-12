import { fireEvent, render, screen, within } from "@testing-library/react";
import { useState } from "react";
import { describe, expect, it, vi } from "vitest";
import { ActivityFeed } from "@/components/markets/activity-feed";
import { MarketLeaderboard } from "@/components/markets/market-leaderboard";
import { TradeTicket } from "@/components/markets/trade-ticket";
import { bettorStandings, type Activity, type Side } from "@/lib/market";
import { ugnotToDecimal } from "@/lib/math";
import { makeActivity, makeMarket, makeWallet } from "./fixtures";

function ticketHandlers() {
  return {
    onBet: vi.fn(async () => undefined),
    onSettle: vi.fn(async () => undefined),
    onClaim: vi.fn(async () => undefined),
  };
}

/** Wires the market page: Mirror preselects the trade ticket side and stake. */
function MirrorHarness({
  activities,
  mirrorable = true,
}: {
  activities: Activity[];
  mirrorable?: boolean;
}) {
  const [initialSide, setInitialSide] = useState<Side>("yes");
  const [initialAmount, setInitialAmount] = useState("");
  const onMirror = mirrorable
    ? (side: Side, stakeUgnot: bigint) => {
        setInitialSide(side);
        setInitialAmount(ugnotToDecimal(stakeUgnot));
      }
    : undefined;
  return (
    <>
      <ActivityFeed activities={activities} onMirror={onMirror} />
      <MarketLeaderboard entries={bettorStandings(activities)} onMirror={onMirror} />
      <TradeTicket
        market={makeMarket()}
        position={null}
        wallet={makeWallet()}
        currentHeight={500n}
        initialSide={initialSide}
        initialAmount={initialAmount}
        {...ticketHandlers()}
      />
    </>
  );
}

describe("mirror bet", () => {
  it("prefills the trade ticket with the mirrored side", () => {
    render(
      <MirrorHarness activities={[makeActivity({ id: 1n, bettor: "g1mirror", side: "no" })]} />,
    );

    const row = screen.getAllByTestId("activity-row")[0];
    fireEvent.click(within(row).getByRole("button", { name: "Mirror NO bet" }));

    expect(screen.getByRole("button", { name: "NO" })).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByRole("button", { name: "YES" })).toHaveAttribute("aria-pressed", "false");
  });

  it("copies the stake too, so a mirror is one tap not two", () => {
    render(
      <MirrorHarness activities={[makeActivity({ id: 1n, bettor: "g1mirror", side: "no", stakeUgnot: 180_000n })]} />,
    );

    const row = screen.getAllByTestId("activity-row")[0];
    fireEvent.click(within(row).getByRole("button", { name: "Mirror NO bet" }));

    expect((screen.getByLabelText("Amount") as HTMLInputElement).value).toBe("0.18");
  });

  it("mirrors a leaderboard entry's latest side and stake total", () => {
    render(
      <MirrorHarness
        activities={[
          makeActivity({ id: 1n, bettor: "g1mirror", side: "yes", stakeUgnot: 1_000_000n, height: 900n }),
          makeActivity({ id: 2n, bettor: "g1mirror", side: "no", stakeUgnot: 2_000_000n, height: 901n }),
        ]}
      />,
    );

    const row = screen.getAllByTestId("market-leaderboard-row")[0];
    expect(within(row).getByText("3 GNOT")).toBeInTheDocument();
    fireEvent.click(within(row).getByRole("button", { name: "Mirror NO bet" }));

    expect(screen.getByRole("button", { name: "NO" })).toHaveAttribute("aria-pressed", "true");
  });

  it("does not render Mirror on a resolved market", () => {
    render(<MirrorHarness activities={[makeActivity()]} mirrorable={false} />);
    expect(screen.queryByRole("button", { name: /Mirror/ })).not.toBeInTheDocument();
  });

  it("renders no leaderboard without bets", () => {
    render(<MirrorHarness activities={[]} />);
    expect(screen.queryByTestId("market-leaderboard-row")).not.toBeInTheDocument();
  });
});
