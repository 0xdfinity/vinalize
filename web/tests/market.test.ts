import { describe, expect, it } from "vitest";
import {
  calculateOdds,
} from "@/lib/math";
import {
  closeStatus,
  formatBlockDistance,
  marketStatusLine,
  timeAgo,
} from "@/lib/format";
import { realmWords } from "@/lib/questions";
import { clubDisplay } from "@/lib/match-id";
import {
  bettorStandings,
  claimableAmount,
  externalReportStatus,
  fixtureNamesLookup,
  fixtureView,
  isAgentBet,
  canSettle,
  mapActivities,
  mapLeaderboard,
  mapMarket,
  mapMarkets,
  mapOptionalMarket,
  mapOptionalPosition,
  mapProtocolStats,
  MARKET_CATEGORIES,
  marketCategory,
  marketPhase,
  marketQuestion,
  marketStatusWord,
  matchFixture,
  orderBoardMarkets,
  ViewMappingError,
  type Activity,
  type Market,
  type Position,
} from "@/lib/market";

const rawMarket = {
  id: "3",
  question: "Will the target hold the threshold at settlement?",
  creator: "g1creator",
  closeHeight: "123456",
  yesPoolUgnot: "1000000",
  noPoolUgnot: "500000",
  totalPoolUgnot: "1500000",
  status: "open",
  outcome: "unresolved",
  resolver: {
    kind: "balance",
    target: "g1jg8mtutu9khhfwc4nxmuhcpftf0pajdhfvsqf5",
    targetAmount: "250000000000",
    unit: "ugnot",
    description: "At settlement on or after block 123456, resolves YES when g1jg8mtutu9khhfwc4nxmuhcpftf0pajdhfvsqf5 holds at least 250000 GNOT.",
  },
  activityCount: 3,
};

const malformedResolvers: readonly Partial<
  Record<keyof typeof rawMarket.resolver, unknown>
>[] = [
  { kind: "counter" },
  { kind: "oracle" },
  { kind: "wrapped_balance", unit: "ugnot" },
  { kind: "supply", target: "g1jg8mtutu9khhfwc4nxmuhcpftf0pajdhfvsqf5" },
  { kind: "balance", target: "not-an-address" },
  { kind: "balance", target: "g1jg8mtutu9khhfwc4nxmuhcpftf0pajdhfvsqf5x" },
  { kind: "wrapped_balance", target: "", unit: "wugnot" },
  { targetAmount: "0" },
  { targetAmount: "9223372036854775808" },
  { targetAmount: undefined },
  { kind: "gov_passes" },
  { kind: "gov_passes", unit: "ugnot" },
  { kind: "gov_passes", target: "g1jg8mtutu9khhfwc4nxmuhcpftf0pajdhfvsqf5", unit: "gov" },
  { kind: "gov_passes", target: "0", targetAmount: "0", unit: "gov" },
  { kind: "gov_passes", target: "047", targetAmount: "0", unit: "gov" },
  { kind: "gov_passes", target: "1234567", targetAmount: "0", unit: "gov" },
  { kind: "gov_denied", target: "47", targetAmount: "1", unit: "gov" },
  { kind: "valset_count", targetAmount: "250000000000", unit: "validators" },
  { kind: "valset_count", target: "g1jg8mtutu9khhfwc4nxmuhcpftf0pajdhfvsqf5", targetAmount: "50", unit: "validators" },
  { kind: "valset_count", target: "", targetAmount: "0", unit: "validators" },
  { kind: "valset_count", target: "", targetAmount: "1001", unit: "validators" },
  { kind: "valset_count", target: "", targetAmount: "50", unit: "ugnot" },
  { kind: "external_report", target: "not-a-path", targetAmount: "0" },
  { kind: "external_report", target: "gno.land/r/demo/resolver_game", targetAmount: "1" },
];

describe("public view mapping", () => {
  it("maps the contract market shape into bigint domain values", () => {
    const markets = mapMarkets({ markets: [rawMarket] });
    expect(markets).toHaveLength(1);
    expect(markets[0].id).toBe(3n);
    expect(markets[0].yesPoolUgnot).toBe(1_000_000n);
    expect(markets[0].resolver.targetAmount).toBe(250_000_000_000n);
    expect(markets[0].resolver.unit).toBe("ugnot");
    expect(markets[0].resolver.description).toContain("settlement");
  });

  it.each([
    ["balance", "g1jg8mtutu9khhfwc4nxmuhcpftf0pajdhfvsqf5", "ugnot"],
    ["wrapped_balance", "g1jg8mtutu9khhfwc4nxmuhcpftf0pajdhfvsqf5", "wugnot"],
    ["supply", "", "ugnot"],
    ["wrapped_supply", "", "wugnot"],
  ] as const)("maps the %s resolver", (kind, target, unit) => {
    const raw = structuredClone(rawMarket);
    raw.resolver = { ...raw.resolver, kind, target, unit };
    expect(mapMarket(raw).resolver).toEqual({
      kind,
      target,
      targetAmount: 250_000_000_000n,
      unit,
      description: raw.resolver.description,
    });
  });

  it("maps gov resolvers with the proposal id as the target", () => {
    const gov = structuredClone(rawMarket);
    gov.resolver = {
      kind: "gov_passes",
      target: "47",
      targetAmount: "0",
      unit: "gov",
      description: "Resolves YES when GovDAO proposal 47 passes.",
    };
    expect(mapMarket(gov).resolver).toEqual({
      kind: "gov_passes",
      target: "47",
      targetAmount: 0n,
      unit: "gov",
      description: "Resolves YES when GovDAO proposal 47 passes.",
    });

    const denied = structuredClone(rawMarket);
    denied.resolver = {
      kind: "gov_denied",
      target: "12",
      targetAmount: "0",
      unit: "gov",
      description: "Resolves YES when GovDAO proposal 12 is denied.",
    };
    const deniedMarket = mapMarket(denied);
    expect(deniedMarket.resolver.kind).toBe("gov_denied");
    expect(deniedMarket.resolver.target).toBe("12");
    expect(deniedMarket.resolver.targetAmount).toBe(0n);
  });

  it("maps a valset resolver with the count as the threshold", () => {
    const valset = structuredClone(rawMarket);
    valset.resolver = {
      kind: "valset_count",
      target: "",
      targetAmount: "50",
      unit: "validators",
      description: "Resolves YES when the validator count reaches 50.",
    };
    expect(mapMarket(valset).resolver).toEqual({
      kind: "valset_count",
      target: "",
      targetAmount: 50n,
      unit: "validators",
      description: "Resolves YES when the validator count reaches 50.",
    });
  });

  it("maps an external report market with its external object", () => {
    const external = structuredClone(rawMarket) as typeof rawMarket & { external?: unknown };
    external.resolver = {
      kind: "external_report",
      target: "gno.land/r/demo/resolver_game",
      targetAmount: "0",
      unit: "realm",
      description: "Resolves YES when the realm getter reports yes.",
    };
    external.external = { resolver: "gno.land/r/demo/resolver_game", reported: "pending" };
    const mapped = mapMarket(external);
    expect(mapped.resolver).toEqual({
      kind: "external_report",
      target: "gno.land/r/demo/resolver_game",
      targetAmount: 0n,
      unit: "realm",
      description: "Resolves YES when the realm getter reports yes.",
    });
    expect(mapped.external).toEqual({
      resolver: "gno.land/r/demo/resolver_game",
      reported: "pending",
    });
    expect(externalReportStatus(mapped.external!)).toBe("Awaiting report");
  });

  it.each([
    undefined,
    "nope",
    {},
    { resolver: "" },
    { resolver: "gno.land/r/demo/resolver_game", reported: "maybe" },
    { resolver: "gno.land/r/demo/resolver_game" },
  ])("keeps markets usable when the external object is %j", (value) => {
    const raw = structuredClone(rawMarket) as typeof rawMarket & { external?: unknown };
    raw.resolver = {
      kind: "external_report",
      target: "gno.land/r/demo/resolver_game",
      targetAmount: "0",
      unit: "realm",
      description: raw.resolver.description,
    };
    if (value !== undefined) {
      raw.external = value;
    }
    expect(mapMarket(raw).external).toBeUndefined();
  });

  it("labels external report statuses", () => {
    expect(externalReportStatus({ resolver: "gno.land/r/demo/resolver_game", reported: "yes" })).toBe("Reported yes");
    expect(externalReportStatus({ resolver: "gno.land/r/demo/resolver_game", reported: "no" })).toBe("Reported no");
    expect(externalReportStatus({ resolver: "gno.land/r/demo/resolver_game", reported: "pending" })).toBe("Awaiting report");
  });

  it.each(malformedResolvers)("rejects malformed resolver data %j", (override) => {
    const raw = structuredClone(rawMarket);
    raw.resolver = { ...raw.resolver, ...override } as typeof raw.resolver;
    expect(() => mapMarket(raw)).toThrow(ViewMappingError);
  });

  it("handles empty collections and absent optional values", () => {
    expect(mapMarkets({ markets: [] })).toEqual([]);
    expect(mapOptionalMarket(null)).toBeNull();
    expect(mapOptionalPosition(null)).toBeNull();
    expect(mapActivities({ activity: [] })).toEqual([]);
    expect(mapLeaderboard({ entries: [] })).toEqual([]);
  });

  it("maps activity, position, stats and leaderboard shapes", () => {
    const activity = mapActivities({
      activity: [
        {
          id: "5",
          marketId: "3",
          bettor: "g1agent",
          side: "no",
          stakeUgnot: "1000000",
          height: "1450010",
        },
      ],
    });
    expect(activity[0]).toMatchObject({ side: "no", stakeUgnot: 1_000_000n, height: 1_450_010n });

    const position = mapOptionalPosition({
      marketId: "3",
      account: "g1holder",
      yesStakeUgnot: "1000000",
      noStakeUgnot: "0",
      claimed: false,
    });
    expect(position?.claimed).toBe(false);

    expect(
      mapProtocolStats({
        totalVolumeUgnot: "1500000",
        openMarkets: 2,
        resolvedMarkets: 1,
        totalBets: 7,
      }),
    ).toEqual({
      totalVolumeUgnot: 1_500_000n,
      openMarkets: 2,
      resolvedMarkets: 1,
      totalBets: 7,
    });

    const entries = mapLeaderboard({
      entries: [{ rank: 1, address: "g1winner", netUgnot: "2500000" }],
    });
    expect(entries[0].netUgnot).toBe(2_500_000n);
  });

  it("maps negative realized net results", () => {
    const entries = mapLeaderboard({
      entries: [{ rank: 1, address: "g1loser", netUgnot: "-2500000" }],
    });
    expect(entries[0].netUgnot).toBe(-2_500_000n);
  });

  it("rejects malformed or unsafe view data", () => {
    expect(() => mapMarkets({ markets: [{ ...rawMarket, yesPoolUgnot: 12 }] })).toThrow();
    expect(() => mapMarkets({ markets: [{ ...rawMarket, status: "paused" }] })).toThrow();
    expect(() =>
      mapMarkets({
        markets: [{ ...rawMarket, resolver: { ...rawMarket.resolver, kind: "counter" } }],
      }),
    ).toThrow();
    expect(() => mapProtocolStats({ totalVolumeUgnot: "1.5" })).toThrow();
  });
});

describe("market state helpers", () => {
  const market: Market = mapMarkets({ markets: [rawMarket] })[0];
  const position: Position = {
    marketId: 3n,
    account: "g1holder",
    yesStakeUgnot: 1_000_000n,
    noStakeUgnot: 0n,
    claimed: false,
  };

  it("uses exact agent address equality", () => {
    expect(isAgentBet("g1agent", "g1agent")).toBe(true);
    expect(isAgentBet("g1agent ", "g1agent")).toBe(false);
    expect(isAgentBet("g1agent", "")).toBe(false);
  });

  it("derives open and settlement eligibility from block height", () => {
    expect(canSettle(market, 100n)).toBe(false);
    expect(canSettle(market, 123456n)).toBe(true);
    expect(marketStatusWord(market, 100n)).toBe("Open");
    expect(marketStatusWord(market, 123456n)).toBe("Settling");
  });

  it("gives the board one state model: open, settling, then the realm's resolved", () => {
    expect(marketPhase(market, 100n)).toBe("open");
    expect(marketPhase(market, 123456n)).toBe("settling");
    // The realm's own status is the only source for resolved.
    expect(marketPhase({ ...market, status: "resolved", outcome: "yes" }, 100n)).toBe(
      "resolved",
    );
    expect(marketPhase({ ...market, status: "resolved", outcome: "yes" }, 123456n)).toBe(
      "resolved",
    );
    // An unknown height never invents a settling state.
    expect(marketPhase(market, 0n)).toBe("open");
    expect(canSettle(market, 0n)).toBe(false);
  });

  it("names a settled market by its outcome rather than its timing", () => {
    const yes: Market = { ...market, status: "resolved", outcome: "yes" };
    const no: Market = { ...market, status: "resolved", outcome: "no" };
    const invalid: Market = { ...market, status: "resolved", outcome: "invalid" };
    expect(marketStatusWord(yes, 100n)).toBe("Resolved YES");
    expect(marketStatusWord(no, 100n)).toBe("Resolved NO");
    expect(marketStatusWord(invalid, 100n)).toBe("Invalid");
  });

  it("computes claim amounts for winners and refunds", () => {
    const resolvedYes: Market = { ...market, status: "resolved", outcome: "yes" };
    expect(claimableAmount(resolvedYes, position)).toBe(1_500_000n);
    expect(claimableAmount(resolvedYes, { ...position, claimed: true })).toBe(0n);

    const invalid: Market = {
      ...market,
      status: "resolved",
      outcome: "invalid",
    };
    expect(claimableAmount(invalid, { ...position, noStakeUgnot: 200_000n })).toBe(1_200_000n);
  });

  it("keeps odds and pool totals consistent", () => {
    const [yesBps, noBps] = calculateOdds(market.yesPoolUgnot, market.noPoolUgnot);
    expect([yesBps, noBps]).toEqual([6667, 3333]);
    expect(yesBps + noBps).toBe(10000);
  });
});

describe("market categories", () => {
  const rawForKind = (kind: string) => {
    const raw = structuredClone(rawMarket);
    if (kind === "gov_passes" || kind === "gov_denied") {
      raw.resolver = {
        kind,
        target: "47",
        targetAmount: "0",
        unit: "gov",
        description: raw.resolver.description,
      };
    } else if (kind === "valset_count") {
      raw.resolver = {
        kind,
        target: "",
        targetAmount: "50",
        unit: "validators",
        description: raw.resolver.description,
      };
    } else if (kind === "supply") {
      raw.resolver = {
        kind,
        target: "",
        targetAmount: raw.resolver.targetAmount,
        unit: "ugnot",
        description: raw.resolver.description,
      };
    } else if (kind === "wrapped_supply") {
      raw.resolver = {
        kind,
        target: "",
        targetAmount: raw.resolver.targetAmount,
        unit: "wugnot",
        description: raw.resolver.description,
      };
    } else if (kind === "wrapped_balance") {
      raw.resolver = {
        kind,
        target: raw.resolver.target,
        targetAmount: raw.resolver.targetAmount,
        unit: "wugnot",
        description: raw.resolver.description,
      };
    } else if (kind === "price_above") {
      raw.resolver = {
        kind,
        target: "BTC",
        targetAmount: "10000000",
        unit: "scaled",
        description: raw.resolver.description,
      };
    } else if (kind === "match_win") {
      raw.resolver = {
        kind,
        target: "epl-arsenal-chelsea:home",
        targetAmount: "0",
        unit: "outcome",
        description: raw.resolver.description,
      };
    } else if (kind === "external_report") {
      raw.resolver = {
        kind,
        target: "gno.land/r/demo/resolver_game",
        targetAmount: "0",
        unit: "realm",
        description: raw.resolver.description,
      };
    }
    return raw;
  };

  it.each([
    ["price_above", "Crypto"],
    ["match_win", "Sports"],
    ["gov_passes", "Governance"],
    ["gov_denied", "Governance"],
    ["valset_count", "Validators"],
    ["balance", "Wallets"],
    ["wrapped_balance", "Wallets"],
    ["supply", "Supply"],
    ["wrapped_supply", "Supply"],
    ["external_report", "Realm"],
  ] as const)("maps a %s market to the %s category", (kind, category) => {
    expect(marketCategory(mapMarket(rawForKind(kind)))).toBe(category);
  });

  it("lists the categories in display order", () => {
    expect(MARKET_CATEGORIES).toEqual([
      "Crypto",
      "Sports",
      "Governance",
      "Validators",
      "Wallets",
      "Supply",
      "Realm",
    ]);
  });
});

describe("consumer timing words", () => {
  // Onyx block math under test: 16 blocks fill a minute at the measured 3.7 s cadence.
  it("turns block distances into duration words", () => {
    expect(formatBlockDistance(16n)).toBe("1 min");
    expect(formatBlockDistance(60n)).toBe("4 min");
    expect(formatBlockDistance(288n)).toBe("18 min");
    expect(formatBlockDistance(7200n)).toBe("8 h");
    expect(formatBlockDistance(34560n)).toBe("2 d");
    expect(formatBlockDistance(69120n)).toBe("3 d");
  });

  it("states when an open market closes without a block number", () => {
    expect(closeStatus(8200n, 1000n)).toBe("Closes in 8 h");
    expect(closeStatus(1120n, 1000n)).toBe("Closes in 8 min");
    expect(closeStatus(1024n, 1000n)).toBe("Closes soon");
    expect(closeStatus(1000n, 1000n)).toBe("Closed just now");
    expect(closeStatus(1000n, 1288n)).toBe("Closed 18 min ago");
  });

  it("labels past bets with relative time", () => {
    expect(timeAgo(900n, 901n)).toBe("just now");
    expect(timeAgo(900n, 1500n)).toBe("38 min ago");
    expect(timeAgo(900n, 0n)).toBe("just now");
  });

  it("keeps the outcome in the badge and the timing in the line", () => {
    const open = { status: "open", outcome: "unresolved", closeHeight: 1000n } as const;
    const won = { status: "resolved", outcome: "yes", closeHeight: 1000n } as const;
    const invalidated = { status: "resolved", outcome: "invalid", closeHeight: 1000n } as const;
    expect(marketStatusLine(open, 0n)).toBe("");
    expect(marketStatusLine(open, 880n)).toBe("Closes in 8 min.");
    expect(marketStatusLine(won, 1288n)).toBe("Closed 18 min ago.");
    expect(marketStatusLine(invalidated, 1288n)).toBe("Closed 18 min ago.");
  });
});

describe("bettor standings", () => {
  const activity = (overrides: Partial<Activity>): Activity => ({
    id: 1n,
    marketId: 1n,
    bettor: "g1bettor",
    side: "yes",
    stakeUgnot: 1n,
    height: 1n,
    ...overrides,
  });

  it("ranks bettors by total stake and keeps each bettor's latest side", () => {
    expect(
      bettorStandings([
        activity({ bettor: "g1a", side: "yes", stakeUgnot: 2n, height: 5n, id: 1n }),
        activity({ bettor: "g1b", side: "no", stakeUgnot: 3n, height: 5n, id: 2n }),
        activity({ bettor: "g1a", side: "no", stakeUgnot: 4n, height: 6n, id: 3n }),
      ]),
    ).toEqual([
      { rank: 1, address: "g1a", side: "no", stakeUgnot: 6n },
      { rank: 2, address: "g1b", side: "no", stakeUgnot: 3n },
    ]);
  });

  it("breaks stake ties by address order", () => {
    const entries = bettorStandings([
      activity({ bettor: "g1z", side: "yes", stakeUgnot: 3n, height: 9n }),
      activity({ bettor: "g1a", side: "no", stakeUgnot: 3n, height: 9n }),
    ]);
    expect(entries.map((entry) => entry.address)).toEqual(["g1a", "g1z"]);
    expect(entries.map((entry) => entry.rank)).toEqual([1, 2]);
  });

  it("returns no standings without bets", () => {
    expect(bettorStandings([])).toEqual([]);
  });
});

const fixtureKey = "epl-liv-lee-2026-12-12";

function legMarket(
  outcome: "home" | "draw" | "away",
  question: string,
  id = "36",
): Market {
  return mapMarket({
    ...rawMarket,
    id,
    question,
    resolver: {
      kind: "match_win",
      target: `${fixtureKey}:${outcome}`,
      targetAmount: "0",
      unit: "outcome",
      description: `Resolves YES when the recorded result of ${fixtureKey} is ${outcome}.`,
    },
  });
}

describe("fixture naming", () => {
  it("takes both clubs from the away leg question when no fixture list answers", () => {
    const namesFor = fixtureNamesLookup(null, [
      legMarket("away", "Will Leeds United FC beat Liverpool FC on 12 Dec 2026?"),
    ]);

    expect(fixtureView(fixtureKey, namesFor?.(fixtureKey) ?? null)).toMatchObject({
      home: "Liverpool",
      away: "Leeds United",
    });
  });

  it("takes both clubs from the home leg question", () => {
    const namesFor = fixtureNamesLookup(null, [
      legMarket("home", "Will Liverpool FC beat Leeds United FC on 12 Dec 2026?"),
    ]);

    expect(fixtureView(fixtureKey, namesFor?.(fixtureKey) ?? null)).toMatchObject({
      home: "Liverpool",
      away: "Leeds United",
    });
  });

  it("takes both clubs from the draw question in key order", () => {
    const namesFor = fixtureNamesLookup(null, [
      legMarket("draw", "Will Liverpool FC and Leeds United FC draw on 12 Dec 2026?"),
    ]);

    expect(fixtureView(fixtureKey, namesFor?.(fixtureKey) ?? null)).toMatchObject({
      home: "Liverpool",
      away: "Leeds United",
    });
  });

  it("keeps a fixture list's own club names over the question", () => {
    const namesFor = fixtureNamesLookup(
      [{ matchId: fixtureKey, home: "Liverpool FC", away: "Leeds United FC" }],
      [legMarket("home", "Will Everton beat Sunderland on 12 Dec 2026?")],
    );

    expect(namesFor?.(fixtureKey)).toMatchObject({ home: "Liverpool", away: "Leeds United" });
  });

  it("reads a kickoff time from the fixture list beside question names", () => {
    const namesFor = fixtureNamesLookup(
      [{ matchId: fixtureKey, kickoff: "2026-12-12T13:00:00Z" }],
      [legMarket("home", "Will Liverpool FC beat Leeds United FC on 12 Dec 2026?")],
    );
    const view = fixtureView(fixtureKey, namesFor?.(fixtureKey) ?? null);

    expect(view.home).toBe("Liverpool");
    expect(view.when).toMatch(/12 Dec, 13:00/);
  });

  it("leaves the key in charge for a question outside the fixture templates", () => {
    const namesFor = fixtureNamesLookup(null, [
      legMarket("home", "Will the home side win on 12 Dec 2026?"),
    ]);

    expect(namesFor).toBeNull();
    expect(fixtureView(fixtureKey, null)).toMatchObject({ home: "LIV", away: "LEE" });
  });

  it("labels every option with the club its own leg names", () => {
    const home = legMarket("home", "Will Liverpool FC beat Leeds United FC on 12 Dec 2026?", "36");
    const draw = legMarket("draw", "Will Liverpool FC and Leeds United FC draw on 12 Dec 2026?", "37");
    const away = legMarket("away", "Will Leeds United FC beat Liverpool FC on 12 Dec 2026?", "38");
    const namesFor = fixtureNamesLookup(null, [home, draw, away]);

    expect(matchFixture([home, draw, away], draw, namesFor)?.options.map((option) => option.label)).toEqual([
      "Liverpool",
      "Draw",
      "Leeds United",
    ]);
  });
});

const counterPath = "gno.land/r/g15m4r7j2udel0ayxnvg77e5gesqjvqs4rna8plc/resolver_counter";

function realmMarket(question: string, target = "gno.land/r/demo/resolver_game"): Market {
  const raw = structuredClone(rawMarket) as typeof rawMarket & { external?: unknown };
  raw.question = question;
  raw.resolver = {
    kind: "external_report",
    target,
    targetAmount: "0",
    unit: "realm",
    description: "Resolves YES when the realm getter reports yes.",
  };
  raw.external = { resolver: target, reported: "pending" };
  return mapMarket(raw);
}

describe("realm wording", () => {
  it("writes a realm path tail as a name a person would type", () => {
    expect(realmWords("resolver_counter")).toBe("Resolver Counter");
    expect(realmWords("feed")).toBe("Feed");
    expect(realmWords("price-feed_v2")).toBe("Price Feed V2");
  });

  it("keeps a path identifier out of a realm market question", () => {
    const market = realmMarket("Will resolver_counter report yes by Sat 5 Dec, 18:00 UTC?", counterPath);

    expect(marketQuestion(market)).toBe(
      "Will Resolver Counter report yes by Sat 5 Dec, 18:00 UTC?",
    );
  });

  it("leaves a question that does not carry the identifier as the chain stored it", () => {
    const question = "Will the counter realm report yes by Fri 4 Dec, 12:00 UTC?";

    expect(marketQuestion(realmMarket(question))).toBe(question);
  });

  it("shows every other question verbatim", () => {
    expect(marketQuestion(mapMarket(rawMarket))).toBe(rawMarket.question);
  });
});

function feedMarket(
  question: string,
  resolver: { kind: string; target: string; targetAmount: string; unit: string },
): Market {
  const raw = structuredClone(rawMarket) as typeof rawMarket & {
    resolver: Record<string, unknown>;
  };
  raw.question = question;
  raw.resolver = { ...resolver, description: "" };
  return mapMarket(raw);
}

const priceMarket = (question: string) =>
  feedMarket(question, {
    kind: "price_above",
    target: "BTC",
    targetAmount: "3500000",
    unit: "scaled",
  });

const matchMarket = (target: string, question: string) =>
  feedMarket(question, {
    kind: "match_win",
    target,
    targetAmount: "0",
    unit: "outcome",
  });

const arsCheNamesFor = () => ({ home: "Arsenal", away: "Chelsea" });

describe("feed wording", () => {
  it("trades scaled units for a dollar amount a bettor would type", () => {
    const market = priceMarket(
      "Will the feed price of BTC be at least 3500000 scaled units at settlement?",
    );

    expect(marketQuestion(market)).toBe("Will BTC be above $35,000 at close?");
  });

  it("trades a dollar figure written without a separator for one a bettor reads", () => {
    const market = priceMarket(
      "Will the BTC feed price be at least 35000 dollars at settlement?",
    );

    expect(marketQuestion(market)).toBe("Will BTC be above $35,000 at close?");
  });

  it("leaves a price question that already reads as a person wrote it", () => {
    const question = "Will BTC be above $40,000 at Sat 6 Dec, 13:00 UTC?";

    expect(marketQuestion(priceMarket(question))).toBe(question);
  });

  it("names the clubs a fixture list knows instead of the raw fixture id", () => {
    const market = matchMarket(
      "epl-ars-che-2026-12-06:home",
      "Will the feed show epl-ars-che-2026-12-06:home as the match outcome at settlement?",
    );

    expect(marketQuestion(market, arsCheNamesFor)).toBe(
      "Will Arsenal beat Chelsea on 6 Dec 2026?",
    );
  });

  it("puts the away club first when the target asks for an away win", () => {
    const market = matchMarket(
      "epl-ars-che-2026-12-06:away",
      "Will the feed show epl-ars-che-2026-12-06:away as the match outcome at settlement?",
    );

    expect(marketQuestion(market, arsCheNamesFor)).toBe(
      "Will Chelsea beat Arsenal on 6 Dec 2026?",
    );
  });

  it("falls back to the id's own club tokens when no fixture list answers", () => {
    const market = matchMarket(
      "epl-ars-che-2026-12-06:draw",
      "Will the feed show epl-ars-che-2026-12-06:draw as the match outcome at settlement?",
    );

    expect(marketQuestion(market, null)).toBe("Will ARS and CHE draw on 6 Dec 2026?");
  });

  it("leaves a match question that carries no fixture id", () => {
    const question = "Will Arsenal beat Chelsea on 6 Dec 2026?";

    expect(marketQuestion(matchMarket("epl-ars-che-2026-12-06:home", question))).toBe(
      question,
    );
  });
});

const chainAddress = "g1jg8mtutu9khhfwc4nxmuhcpftf0pajdhfvsqf5";

function chainFactMarket(question: string, targetAmount = "1000000000000"): Market {
  return feedMarket(question, {
    kind: "balance",
    target: chainAddress,
    targetAmount,
    unit: "ugnot",
  });
}

describe("chain-fact wording", () => {
  it("writes a wallet threshold in GNOT instead of base units", () => {
    const market = chainFactMarket(
      "Will the deployer hold at least 1000000000000 base units of GNOT at settlement?",
    );

    expect(marketQuestion(market)).toBe(
      "Will g1jg8mtut…fvsqf5 hold at least 1,000,000 GNOT at close?",
    );
  });

  it("groups a threshold too large to read as raw digits", () => {
    const market = chainFactMarket(
      "Will the deployer hold at least 9223372036854775807 base units of GNOT at settlement?",
      "9223372036854775807",
    );

    expect(marketQuestion(market)).toBe(
      "Will g1jg8mtut…fvsqf5 hold at least 9,223,372,036,854.775807 GNOT at close?",
    );
  });

  it("counts wrapped GNOT as tokens, not as a micro figure", () => {
    const market = feedMarket(
      "Will the watched wallet hold 5 base units of wugnot at settlement?",
      { kind: "wrapped_balance", target: chainAddress, targetAmount: "5", unit: "wugnot" },
    );

    expect(marketQuestion(market)).toBe(
      "Will g1jg8mtut…fvsqf5 hold at least 5 wrapped GNOT at close?",
    );
  });

  it("writes a supply threshold as the coin it measures", () => {
    const market = feedMarket("Will total supply reach 1000000000000000 base units at settlement?", {
      kind: "supply",
      target: "",
      targetAmount: "1000000000000000",
      unit: "ugnot",
    });

    expect(marketQuestion(market)).toBe(
      "Will total GNOT supply be at least 1,000,000,000 GNOT at close?",
    );
  });

  it("writes a wrapped supply threshold in wrapped GNOT", () => {
    const market = feedMarket("Will the watched wrapped supply reach 2500000 units at settlement?", {
      kind: "wrapped_supply",
      target: "",
      targetAmount: "2500000",
      unit: "wugnot",
    });

    expect(marketQuestion(market)).toBe(
      "Will total wrapped GNOT supply be at least 2,500,000 wrapped GNOT at close?",
    );
  });

  it("counts validators without the settlement vocabulary", () => {
    const market = feedMarket("Will the valset hold at least 140 validators at settlement?", {
      kind: "valset_count",
      target: "",
      targetAmount: "140",
      unit: "validators",
    });

    expect(marketQuestion(market)).toBe(
      "Will the chain have at least 140 active validators at close?",
    );
  });

  it("splits a one-validator threshold into the singular", () => {
    const market = feedMarket("Will the valset hold at least 1 validator at settlement?", {
      kind: "valset_count",
      target: "",
      targetAmount: "1",
      unit: "validators",
    });

    expect(marketQuestion(market)).toBe("Will the chain have at least 1 active validator at close?");
  });

  it("says which way a governance proposal has to go", () => {
    const passed = feedMarket("Will the watched proposal pass at settlement?", {
      kind: "gov_passes",
      target: "7",
      targetAmount: "0",
      unit: "gov",
    });
    const denied = feedMarket("Will the watched proposal fail at settlement?", {
      kind: "gov_denied",
      target: "7",
      targetAmount: "0",
      unit: "gov",
    });

    expect(marketQuestion(passed)).toBe("Will GovDAO proposal 7 be accepted by close?");
    expect(marketQuestion(denied)).toBe("Will GovDAO proposal 7 be denied by close?");
  });

  it("names the realm that reports instead of a watched counter", () => {
    const market = realmMarket(
      "Will the watched counter reach the trigger threshold before settlement?",
      counterPath,
    );

    expect(marketQuestion(market)).toBe("Will Resolver Counter report yes by close?");
  });

  it("replaces a wallet name only the setup scripts use", () => {
    const market = feedMarket("Will testuser02 hold at least 1 GNOT at settlement?", {
      kind: "balance",
      target: "g167pgfdgfrtk8ywkqgerr9dt7srv6wxwrrmnwru",
      targetAmount: "1",
      unit: "ugnot",
    });

    expect(marketQuestion(market)).toBe(
      "Will g167pgfdg…rmnwru hold at least 0.000001 GNOT at close?",
    );
  });

  it("trades a threshold spelled as a word for the figure a bettor compares", () => {
    const market = feedMarket("Will the treasury hold at least one GNOT at settlement?", {
      kind: "balance",
      target: chainAddress,
      targetAmount: "1",
      unit: "ugnot",
    });

    expect(marketQuestion(market)).toBe(
      "Will g1jg8mtut…fvsqf5 hold at least 0.000001 GNOT at close?",
    );
  });

  it("writes the direction a supply market actually checks", () => {
    const market = feedMarket("Will total wrapped GNOT supply stay above 1 unit at settlement?", {
      kind: "wrapped_supply",
      target: "",
      targetAmount: "1",
      unit: "wugnot",
    });

    expect(marketQuestion(market)).toBe(
      "Will total wrapped GNOT supply be at least 1 wrapped GNOT at close?",
    );
  });

  it("keeps a chain-fact question a person already wrote", () => {    const question = "Will the treasury wallet hold at least 1,000,000 GNOT on 12 Dec 2026?";

    expect(marketQuestion(chainFactMarket(question))).toBe(question);
  });

  it("rebuilds from the resolver, so no machine word survives", () => {
    const market = chainFactMarket(
      "Will the deployer hold at least 9223372036854775807 base units of GNOT at settlement?",
      "9223372036854775807",
    );

    expect(marketQuestion(market)).not.toMatch(/deployer|base units|\d{10,}/i);
  });
});

describe("clubDisplay", () => {
  it("drops the governing suffix a fixture list carries and a fan never says", () => {
    expect(clubDisplay("Tottenham Hotspur FC")).toBe("Tottenham Hotspur");
    expect(clubDisplay("Sunderland AFC")).toBe("Sunderland");
    expect(clubDisplay("Villarreal CF")).toBe("Villarreal");
    expect(clubDisplay("Club Brugge KV")).toBe("Club Brugge");
    expect(clubDisplay("FC Bayern München")).toBe("Bayern München");
    expect(clubDisplay("SK Slavia Praha")).toBe("Slavia Praha");
    expect(clubDisplay("SSC Napoli")).toBe("Napoli");
  });

  it("keeps the words that are the club itself", () => {
    expect(clubDisplay("Manchester City FC")).toBe("Manchester City");
    expect(clubDisplay("Brighton & Hove Albion FC")).toBe("Brighton & Hove Albion");
    expect(clubDisplay("RB Leipzig")).toBe("RB Leipzig");
    expect(clubDisplay("AEK")).toBe("AEK");
    expect(clubDisplay("Arsenal")).toBe("Arsenal");
    expect(clubDisplay("Premier League")).toBe("Premier League");
  });

  it("tidies the suffixes a stored question already carries", () => {
    const market = matchMarket(
      "epl-liv-lee-2026-12-12:draw",
      "Will Liverpool FC and Leeds United FC draw on 12 Dec 2026?",
    );

    expect(marketQuestion(market, null)).toBe("Will Liverpool and Leeds United draw on 12 Dec 2026?");
  });
});

describe("board order", () => {
  function boardMarket(
    id: string,
    status: "open" | "resolved",
    closeHeight: string,
  ): Market {
    return mapMarket({
      ...rawMarket,
      id,
      status,
      outcome: status === "resolved" ? "yes" : "unresolved",
      closeHeight,
    });
  }

  it("puts the market closing soonest on top", () => {
    const ordered = orderBoardMarkets([
      boardMarket("3", "open", "300"),
      boardMarket("1", "open", "100"),
      boardMarket("2", "open", "200"),
    ]);

    expect(ordered.map((entry) => entry.id)).toEqual([1n, 2n, 3n]);
  });

  it("keeps settled markets under every market still taking bets", () => {
    const ordered = orderBoardMarkets([
      boardMarket("1", "resolved", "50"),
      boardMarket("2", "open", "900"),
      boardMarket("3", "resolved", "80"),
      boardMarket("4", "open", "400"),
    ]);

    expect(ordered.map((entry) => entry.id)).toEqual([4n, 2n, 3n, 1n]);
  });

  it("breaks ties by id so a poll never reshuffles equal rows", () => {
    const ordered = orderBoardMarkets([
      boardMarket("2", "open", "100"),
      boardMarket("7", "open", "100"),
      boardMarket("5", "open", "100"),
    ]);

    expect(ordered.map((entry) => entry.id)).toEqual([7n, 5n, 2n]);
  });

  it("returns a new list and leaves the chain order untouched", () => {
    const input = [boardMarket("2", "open", "200"), boardMarket("1", "open", "100")];
    const ordered = orderBoardMarkets(input);

    expect(ordered.map((entry) => entry.id)).toEqual([1n, 2n]);
    expect(input.map((entry) => entry.id)).toEqual([2n, 1n]);
  });
});
