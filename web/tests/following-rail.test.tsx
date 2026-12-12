import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { FollowingRail } from "@/components/social/following-rail";
import type { Activity } from "@/lib/market";

const FIRST = "g1jg8mtutu9khhfwc4nxmuhcpftf0pajdhfvsqf5";
const SECOND = "g1103lx8v5figrpaq24adfcrgvjpe3nq493sq8l5";

function makeActivity(overrides: Partial<Activity> = {}): Activity {
  return {
    id: 7n,
    marketId: 41n,
    bettor: FIRST,
    side: "yes",
    stakeUgnot: 4_000_000n,
    height: 1_284_500n,
    ...overrides,
  };
}

describe("following rail", () => {
  it("stays off the page when nobody is followed", () => {
    render(<FollowingRail entries={[]} status="ready" />);

    expect(screen.queryByText("Following")).not.toBeInTheDocument();
  });

  it("shows the latest bet of every followed bettor", () => {
    render(
      <FollowingRail
        status="ready"
        entries={[
          { address: FIRST, activity: makeActivity({ side: "yes", stakeUgnot: 4_000_000n }) },
          {
            address: SECOND,
            activity: makeActivity({ id: 9n, marketId: 12n, bettor: SECOND, side: "no", stakeUgnot: 900_000n }),
          },
        ]}
      />,
    );

    expect(screen.getByRole("heading", { name: "Following" })).toBeInTheDocument();
    expect(screen.getAllByTestId("following-row")).toHaveLength(2);
    expect(screen.getByText("YES")).toBeInTheDocument();
    expect(screen.getByText("NO")).toBeInTheDocument();
    expect(screen.getByText("4 GNOT")).toBeInTheDocument();
    expect(screen.getByText("0.9 GNOT")).toBeInTheDocument();
  });

  it("links a row to the market with the bettor side ready to copy", () => {
    render(
      <FollowingRail
        status="ready"
        entries={[{ address: FIRST, activity: makeActivity({ marketId: 41n, side: "no" }) }]}
      />,
    );

    expect(screen.getByRole("link", { name: /g1jg8mtut/ })).toHaveAttribute(
      "href",
      `/bettor/${FIRST}`,
    );
    expect(screen.getByRole("link", { name: "Copy NO on market 41" })).toHaveAttribute(
      "href",
      "/market/41?side=no",
    );
  });

  it("says when a followed bettor has not bet yet", () => {
    render(<FollowingRail status="ready" entries={[{ address: FIRST, activity: null }]} />);

    expect(screen.getByText("No bets yet")).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: /Copy / })).not.toBeInTheDocument();
  });

  it("fills the rail while the chain catches up", () => {
    render(<FollowingRail status="loading" entries={[]} />);

    expect(screen.getAllByTestId("following-skeleton")).toHaveLength(3);
    expect(screen.queryByText("No bets yet")).not.toBeInTheDocument();
  });

  it("says a failed read failed instead of calling it no bets", () => {
    render(
      <FollowingRail status="error" entries={[{ address: FIRST, activity: null }]} />,
    );

    expect(
      screen.getByText("Can't read their latest bets right now. The page retries on its own."),
    ).toBeInTheDocument();
    expect(screen.queryByText("No bets yet")).not.toBeInTheDocument();
  });
});
