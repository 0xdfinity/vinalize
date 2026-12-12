import { describe, expect, it } from "vitest";
import type { Market, Position } from "@/lib/market";
import {
  buildPortfolio,
  orderPortfolioEntries,
  PORTFOLIO_MARKET_CAP,
  portfolioStatus,
  portfolioStatusLabel,
  summarizePortfolio,
  type PortfolioEntry,
} from "@/lib/portfolio";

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

function portfolioOf(
  markets: Market[],
  positions: Map<string, Position | null> = new Map(),
  currentHeight = 500n,
) {
  return buildPortfolio({ address: WALLET, markets, positions, currentHeight });
}

function ids(entries: PortfolioEntry[]): string[] {
  return entries.map((entry) => entry.market.id.toString());
}

describe("portfolio status", () => {
  it("reads an open market below its close height as open", () => {
    expect(portfolioStatus(market(1, { closeHeight: 1000n }), 999n)).toBe("open");
  });

  it("reads an open market at or past its close height as settling", () => {
    expect(portfolioStatus(market(1, { closeHeight: 1000n }), 1000n)).toBe("settling");
    expect(portfolioStatus(market(1, { closeHeight: 1000n }), 1200n)).toBe("settling");
  });

  it("never invents a settling state from an unknown height", () => {
    expect(portfolioStatus(market(1, { closeHeight: 1000n }), 0n)).toBe("open");
  });

  it("reads a resolved market by its outcome", () => {
    expect(portfolioStatus(market(1, { status: "resolved", outcome: "yes" }), 0n)).toBe(
      "resolved-yes",
    );
    expect(portfolioStatus(market(1, { status: "resolved", outcome: "no" }), 0n)).toBe(
      "resolved-no",
    );
    expect(portfolioStatus(market(1, { status: "resolved", outcome: "invalid" }), 0n)).toBe(
      "invalid",
    );
  });

  it("labels every state in words a bettor reads", () => {
    expect(portfolioStatusLabel("open")).toBe("Open");
    expect(portfolioStatusLabel("settling")).toBe("Settling");
    expect(portfolioStatusLabel("resolved-yes")).toBe("Resolved YES");
    expect(portfolioStatusLabel("resolved-no")).toBe("Resolved NO");
    expect(portfolioStatusLabel("invalid")).toBe("Invalid");
  });
});

describe("buildPortfolio", () => {
  it("splits the board into markets made and markets bet on", () => {
    const portfolio = portfolioOf(
      [
        market(1, { creator: WALLET }),
        market(2),
        market(3),
        market(4, { creator: WALLET }),
      ],
      positionsOf([
        [2, position(2, { yesStakeUgnot: 2_000_000n })],
        [3, null],
      ]),
    );

    expect(ids(portfolio.created)).toEqual(["4", "1"]);
    expect(ids(portfolio.betted)).toEqual(["2"]);
  });

  it("keeps a market the wallet both made and bet on in one section, with its stake", () => {
    const portfolio = portfolioOf(
      [market(7, { creator: WALLET })],
      positionsOf([[7, position(7, { noStakeUgnot: 500_000n })]]),
    );

    expect(ids(portfolio.created)).toEqual(["7"]);
    expect(portfolio.betted).toHaveLength(0);
    expect(portfolio.created[0].noStakeUgnot).toBe(500_000n);
    expect(portfolio.created[0].stakeUgnot).toBe(500_000n);
  });

  it("matches the wallet address without caring about case", () => {
    const portfolio = buildPortfolio({
      address: WALLET.toUpperCase(),
      markets: [market(1, { creator: WALLET })],
      positions: new Map(),
    });

    expect(ids(portfolio.created)).toEqual(["1"]);
  });

  it("ignores a position with no stake on either side", () => {
    const portfolio = portfolioOf([market(1)], positionsOf([[1, position(1)]]));

    expect(portfolio.betted).toHaveLength(0);
  });

  it("counts a market only once even when a stake came in on both sides", () => {
    const portfolio = portfolioOf(
      [market(1)],
      positionsOf([
        [1, position(1, { yesStakeUgnot: 1_000_000n, noStakeUgnot: 250_000n })],
      ]),
    );

    expect(portfolio.betted).toHaveLength(1);
    expect(portfolio.betted[0].yesStakeUgnot).toBe(1_000_000n);
    expect(portfolio.betted[0].noStakeUgnot).toBe(250_000n);
    expect(portfolio.betted[0].stakeUgnot).toBe(1_250_000n);
  });

  it("stays inside the realm's 100 market window", () => {
    const markets = Array.from({ length: PORTFOLIO_MARKET_CAP }, (_, index) =>
      market(index + 1),
    );
    markets.push(market(PORTFOLIO_MARKET_CAP + 1, { creator: WALLET }));

    const portfolio = portfolioOf(markets);

    expect(portfolio.created).toHaveLength(0);
  });

  it("returns nothing for a wallet that is not connected", () => {
    const portfolio = buildPortfolio({
      address: null,
      markets: [market(1, { creator: WALLET })],
      positions: positionsOf([[1, position(1, { yesStakeUgnot: 1_000_000n })]]),
    });

    expect(portfolio.created).toHaveLength(0);
    expect(portfolio.betted).toHaveLength(0);
    expect(portfolio.summary).toEqual({
      open: 0,
      resolved: 0,
      claimable: 0,
      claimableUgnot: 0n,
    });
  });

  it("prices a winning position from the pools the chain holds", () => {
    const portfolio = portfolioOf(
      [
        market(5, {
          status: "resolved",
          outcome: "yes",
          yesPoolUgnot: 2_000_000n,
          noPoolUgnot: 1_000_000n,
          totalPoolUgnot: 3_000_000n,
        }),
      ],
      positionsOf([[5, position(5, { yesStakeUgnot: 1_000_000n })]]),
    );

    expect(portfolio.betted[0].claimableUgnot).toBe(1_500_000n);
  });

  it("refunds both sides of an invalid market", () => {
    const portfolio = portfolioOf(
      [market(5, { status: "resolved", outcome: "invalid" })],
      positionsOf([
        [5, position(5, { yesStakeUgnot: 400_000n, noStakeUgnot: 600_000n })],
      ]),
    );

    expect(portfolio.betted[0].claimableUgnot).toBe(1_000_000n);
  });

  it("offers nothing to claim once the wallet claimed", () => {
    const portfolio = portfolioOf(
      [
        market(5, {
          status: "resolved",
          outcome: "yes",
          yesPoolUgnot: 2_000_000n,
          totalPoolUgnot: 2_000_000n,
        }),
      ],
      positionsOf([[5, position(5, { yesStakeUgnot: 1_000_000n, claimed: true })]]),
    );

    expect(portfolio.betted[0].claimed).toBe(true);
    expect(portfolio.betted[0].claimableUgnot).toBe(0n);
  });

  it("puts claimable money first, then live markets, then settled history", () => {
    const markets = [
      market(2),
      market(7),
      market(3, {
        status: "resolved",
        outcome: "yes",
        yesPoolUgnot: 1_000_000n,
        totalPoolUgnot: 1_000_000n,
      }),
      market(9, { status: "resolved", outcome: "no" }),
    ];
    const positions = positionsOf([
      [2, position(2, { yesStakeUgnot: 1_000_000n })],
      [7, position(7, { noStakeUgnot: 1_000_000n })],
      [3, position(3, { yesStakeUgnot: 1_000_000n })],
      [9, position(9, { yesStakeUgnot: 1_000_000n })],
    ]);

    const entries = orderPortfolioEntries(
      buildPortfolio({ address: WALLET, markets, positions }).betted,
    );

    expect(ids(entries)).toEqual(["3", "7", "2", "9"]);
  });
});

describe("summarizePortfolio", () => {
  it("counts open positions, resolved positions and the money left to claim", () => {
    const portfolio = portfolioOf(
      [
        market(1),
        market(2, { closeHeight: 100n }),
        market(3, {
          status: "resolved",
          outcome: "yes",
          yesPoolUgnot: 2_000_000n,
          totalPoolUgnot: 3_000_000n,
          noPoolUgnot: 1_000_000n,
        }),
        market(4, { status: "resolved", outcome: "no" }),
        market(5, {
          status: "resolved",
          outcome: "yes",
          yesPoolUgnot: 1_000_000n,
          totalPoolUgnot: 1_000_000n,
        }),
        market(6, { creator: WALLET }),
      ],
      positionsOf([
        [1, position(1, { yesStakeUgnot: 1_000_000n })],
        [2, position(2, { noStakeUgnot: 500_000n })],
        [3, position(3, { yesStakeUgnot: 1_000_000n })],
        [4, position(4, { yesStakeUgnot: 700_000n })],
        [5, position(5, { yesStakeUgnot: 1_000_000n, claimed: true })],
      ]),
      500n,
    );

    expect(portfolio.summary).toEqual({
      open: 2,
      resolved: 2,
      claimable: 1,
      claimableUgnot: 1_500_000n,
    });
  });

  it("summarizes an empty history as zeroes", () => {
    expect(summarizePortfolio([])).toEqual({
      open: 0,
      resolved: 0,
      claimable: 0,
      claimableUgnot: 0n,
    });
  });
});
