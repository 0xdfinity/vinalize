import { describe, expect, it } from "vitest";
import {
  countWallets,
  protocolBandCells,
  walletAddresses,
  WALLET_SOURCE_NOTE,
  type WalletCount,
} from "@/lib/stats";

const READY: WalletCount = { status: "ready", count: 41, capped: false };

const CREATOR = "g1creator0000000000000000000000000000000";
const CLAIMANT = "g1claimant000000000000000000000000000000";
const BETTOR = "g1bettor00000000000000000000000000000000";
const AGENT = "g1agent000000000000000000000000000000000";

describe("wallet union", () => {
  it("counts every source the realm names: creators, claimants, bettors, agent", () => {
    expect(
      walletAddresses({
        markets: [{ creator: CREATOR }],
        leaderboard: [{ address: CLAIMANT }],
        activities: [{ bettor: BETTOR }],
        agentAddress: AGENT,
        agentHasActivity: true,
      }),
    ).toEqual([CREATOR, CLAIMANT, BETTOR, AGENT]);
  });

  it("counts a wallet once no matter how many records name it", () => {
    expect(
      walletAddresses({
        markets: [{ creator: CREATOR }, { creator: CREATOR }],
        leaderboard: [{ address: CREATOR }],
        activities: [{ bettor: CREATOR }, { bettor: BETTOR }],
        agentAddress: BETTOR,
        agentHasActivity: true,
      }),
    ).toEqual([CREATOR, BETTOR]);
  });

  it("keeps first-seen order instead of sorting addresses", () => {
    expect(
      walletAddresses({
        markets: [{ creator: BETTOR }],
        leaderboard: [{ address: CREATOR }],
        activities: [{ bettor: CLAIMANT }],
      }),
    ).toEqual([BETTOR, CREATOR, CLAIMANT]);
  });

  it("trims an address before comparing it, so padded records dedupe", () => {
    expect(
      walletAddresses({
        markets: [{ creator: `  ${CREATOR}  ` }],
        activities: [{ bettor: CREATOR }],
      }),
    ).toEqual([CREATOR]);
  });

  it("never counts a blank address", () => {
    expect(
      walletAddresses({
        markets: [{ creator: "" }],
        leaderboard: [{ address: "   " }],
        activities: [{ bettor: "" }],
        agentAddress: "  ",
        agentHasActivity: true,
      }),
    ).toEqual([]);
  });

  it("leaves a configured agent out until it has placed a bet", () => {
    expect(
      walletAddresses({ agentAddress: AGENT, agentHasActivity: false }),
    ).toEqual([]);
    expect(
      countWallets({ agentAddress: AGENT, agentHasActivity: true }),
    ).toBe(1);
  });

  it("is zero on an empty board", () => {
    expect(countWallets({})).toBe(0);
  });
});

const STATS = {
  totalVolumeUgnot: 35_670_000n,
  openMarkets: 20,
  resolvedMarkets: 27,
  totalBets: 94,
};

describe("protocol band formatting", () => {
  it("formats the realm counters under their labels, in order", () => {
    const cells = protocolBandCells({
      stats: STATS,
      walletCount: READY,
      agentStats: {
        state: "betting",
        betCount: 3,
      },
    });

    expect(cells.map((cell) => [cell.label, cell.value])).toEqual([
      ["Users", "41"],
      ["Markets", "47"],
      ["Settled", "27"],
      ["Staked", "35.67 GNOT"],
      ["Bets", "94"],
      ["AI agent", "3"],
    ]);
  });

  it("shows a skeleton value, not a zero, while wallets are still counted", () => {
    const [wallets] = protocolBandCells({
      stats: STATS,
      walletCount: { status: "loading", count: null, capped: false },
    });
    expect(wallets.value).toBeNull();
  });

  it("says the wallet count is unavailable instead of showing a partial one", () => {
    const [wallets] = protocolBandCells({
      stats: STATS,
      walletCount: { status: "error", count: null, capped: false },
    });
    expect(wallets.value).toBe("n/a");
    expect(wallets.tone).toBe("muted");
  });

  it("marks a capped wallet count as a floor, never as the exact set", () => {
    const capped = protocolBandCells({
      stats: STATS,
      walletCount: { status: "ready", count: 21, capped: true },
    })[0];
    expect(capped.value).toBe("21+");

    const complete = protocolBandCells({
      stats: STATS,
      walletCount: { status: "ready", count: 21, capped: false },
    })[0];
    expect(complete.value).toBe("21");
  });

  it("names where the wallet number comes from on the cell", () => {
    const [wallets] = protocolBandCells({ stats: STATS, walletCount: READY });
    expect(wallets.note).toBe(WALLET_SOURCE_NOTE);
  });

  it("marks the agent live only while it is betting", () => {
    const agentCell = (state: "unregistered" | "no_bets" | "betting", betCount: number) =>
      protocolBandCells({ agentStats: { state, betCount } }).find(
        (cell) => cell.key === "agent",
      );

    expect(agentCell("unregistered", 0)?.value).toBe("None");
    expect(agentCell("unregistered", 0)?.live).toBeUndefined();

    expect(agentCell("no_bets", 0)?.value).toBe("0");
    expect(agentCell("no_bets", 0)?.live).toBe(false);

    const live = agentCell("betting", 3);
    expect(live?.value).toBe("3");
    expect(live?.live).toBe(true);
    expect(live?.tone).toBe("agent");
  });

  it("holds every chain figure as a skeleton until stats answer", () => {
    const cells = protocolBandCells({ walletCount: READY });
    for (const cell of cells.filter((item) => item.key !== "wallets" && item.key !== "agent")) {
      expect(cell.value).toBeNull();
    }
  });
});
