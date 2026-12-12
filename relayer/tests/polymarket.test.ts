import { afterEach, describe, expect, it, vi } from "vitest";
import {
  fetchEventPage,
  fixtureResultFromEvent,
  GAMMA_EVENTS_URL,
  outcomeFromMoneyline,
  outcomeFromScore,
  PolymarketResultSource,
  resultsFromEvents,
} from "../src/polymarket.ts";
import { COMPETITION_IDS, type Competition } from "../src/config.ts";
import type { DataPoint } from "../src/types.ts";

function competition(id: string): Competition {
  const found = COMPETITION_IDS[id];
  if (found === undefined) throw new Error(`unknown competition ${id}`);
  return found;
}

const EPL = competition("epl");
const UCL = competition("ucl");
const NOW = Date.parse("2026-12-03T12:00:00Z");

function moneyline(home: string, away: string, winner: "home" | "draw" | "away", closed = true) {
  const yes = (side: "home" | "draw" | "away") => (winner === side ? '["1", "0"]' : '["0", "1"]');
  const open = (side: "home" | "draw" | "away") => (winner === side ? '["0.6", "0.4"]' : '["0.3", "0.7"]');
  const prices = (side: "home" | "draw" | "away") => (closed ? yes(side) : open(side));
  return [
    {
      question: `Will ${home} win on 2026-12-02?`,
      groupItemTitle: home,
      sportsMarketType: "moneyline",
      outcomes: '["Yes", "No"]',
      outcomePrices: prices("home"),
      closed,
      umaResolutionStatus: closed ? "resolved" : undefined,
    },
    {
      question: `Will ${home} vs. ${away} end in a draw?`,
      groupItemTitle: `Draw (${home} vs. ${away})`,
      sportsMarketType: "moneyline",
      outcomes: '["Yes", "No"]',
      outcomePrices: prices("draw"),
      closed,
      umaResolutionStatus: closed ? "resolved" : undefined,
    },
    {
      question: `Will ${away} win on 2026-12-02?`,
      groupItemTitle: away,
      sportsMarketType: "moneyline",
      outcomes: '["Yes", "No"]',
      outcomePrices: prices("away"),
      closed,
      umaResolutionStatus: closed ? "resolved" : undefined,
    },
  ];
}

// Trimmed from the live GET /events?tag_slug=premier-league&closed=true reply.
function eplEvent(overrides: Record<string, unknown> = {}) {
  return {
    id: "1485789",
    slug: "epl-liv-sun-2026-12-02",
    ticker: "epl-liv-sun-2026-12-02",
    title: "Liverpool FC vs. Sunderland AFC",
    seriesSlug: "premier-league-2025",
    score: "2-1",
    period: "VFT",
    live: false,
    ended: true,
    closed: true,
    closedTime: "2026-12-03T05:59:30Z",
    finishedTimestamp: "2026-12-02T21:28:51.527651Z",
    eventDate: "2026-12-02",
    resolutionSource: "https://www.premierleague.com/",
    markets: moneyline("Liverpool FC", "Sunderland AFC", "home"),
    ...overrides,
  };
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("outcomeFromScore", () => {
  it("reads a final score line into the outcome vocabulary", () => {
    expect(outcomeFromScore("2-1")).toBe("home");
    expect(outcomeFromScore("1-1")).toBe("draw");
    expect(outcomeFromScore("0-3")).toBe("away");
    expect(outcomeFromScore("0-0")).toBe("draw");
    expect(outcomeFromScore("2 - 1")).toBeNull();
    expect(outcomeFromScore("")).toBeNull();
    expect(outcomeFromScore(undefined)).toBeNull();
    expect(outcomeFromScore("abd-abd")).toBeNull();
  });
});

describe("outcomeFromMoneyline", () => {
  it("takes the resolved side out of the three moneyline markets", () => {
    expect(outcomeFromMoneyline(eplEvent())).toBe("home");
    expect(outcomeFromMoneyline(eplEvent({ markets: moneyline("Liverpool FC", "Sunderland AFC", "draw") }))).toBe("draw");
    expect(outcomeFromMoneyline(eplEvent({ markets: moneyline("Liverpool FC", "Sunderland AFC", "away") }))).toBe("away");
  });

  it("refuses an unresolved event whose prices are still trading", () => {
    expect(outcomeFromMoneyline(eplEvent({ closed: false, markets: moneyline("Liverpool FC", "Sunderland AFC", "home", false) }))).toBeNull();
  });

  it("refuses ambiguous, missing or non moneyline market sets", () => {
    expect(outcomeFromMoneyline(eplEvent({ markets: [] }))).toBeNull();
    expect(outcomeFromMoneyline(eplEvent({ markets: moneyline("A", "B", "home").slice(0, 2) }))).toBeNull();
    expect(
      outcomeFromMoneyline(eplEvent({
        markets: moneyline("A", "B", "home").map(m => ({ ...m, outcomePrices: '["1", "0"]' })),
      })),
    ).toBeNull();
    expect(
      outcomeFromMoneyline(eplEvent({
        markets: moneyline("A", "B", "home").map(m => ({ ...m, sportsMarketType: "total" })),
      })),
    ).toBeNull();
  });

  it("survives garbage payloads without throwing", () => {
    for (const junk of [null, undefined, 7, "x", [], { markets: "nope" }, { markets: [{ outcomePrices: "not json" }] }]) {
      expect(outcomeFromMoneyline(junk)).toBeNull();
    }
  });
});

describe("fixtureResultFromEvent", () => {
  it("builds the documented match id out of the fixture slug", () => {
    expect(fixtureResultFromEvent(eplEvent(), EPL)).toEqual({
      matchId: "epl-liv-sun-2026-12-02",
      outcome: "home",
    });
  });

  it("ignores derived sub events and other competitions", () => {
    expect(fixtureResultFromEvent(eplEvent({ slug: "epl-liv-sun-2026-12-02-player-props" }), EPL)).toBeNull();
    expect(fixtureResultFromEvent(eplEvent({ slug: "epl-liv-sun-2026-12-02-total-corners" }), EPL)).toBeNull();
    expect(fixtureResultFromEvent(eplEvent({ slug: "ucl-shd-fen-2026-11-25" }), EPL)).toBeNull();
    expect(fixtureResultFromEvent(eplEvent({ slug: "" }), EPL)).toBeNull();
  });

  it("skips a fixture that is not closed yet", () => {
    expect(
      fixtureResultFromEvent(
        eplEvent({ closed: false, ended: false, score: undefined, markets: moneyline("Liverpool FC", "Sunderland AFC", "home", false) }),
        EPL,
      ),
    ).toBeNull();
  });

  it("skips when the published score contradicts the resolved moneyline", () => {
    expect(fixtureResultFromEvent(eplEvent({ score: "0-1" }), EPL)).toBeNull();
    expect(fixtureResultFromEvent(eplEvent({ score: "1-1" }), EPL)).toBeNull();
  });

  it("skips results that finished outside the submission window", () => {
    expect(fixtureResultFromEvent(eplEvent({ finishedTimestamp: "2026-09-01T20:00:00Z" }), EPL, {
      now: NOW,
      windowHours: 72,
    })).toBeNull();
    expect(fixtureResultFromEvent(eplEvent({ finishedTimestamp: undefined, closedTime: "2026-12-03T05:59:30Z" }), EPL, {
      now: NOW,
      windowHours: 72,
    })).not.toBeNull();
    expect(fixtureResultFromEvent(eplEvent({ finishedTimestamp: undefined, closedTime: undefined }), EPL, {
      now: NOW,
      windowHours: 72,
    })).toBeNull();
  });

  it("accepts an in window result and a garbage event", () => {
    expect(fixtureResultFromEvent(eplEvent(), EPL, { now: NOW, windowHours: 72 })).not.toBeNull();
    for (const junk of [null, undefined, 7, "x", [], {}]) {
      expect(fixtureResultFromEvent(junk, EPL)).toBeNull();
    }
  });
});

describe("resultsFromEvents", () => {
  it("keeps only main fixtures of the requested competitions, once each", () => {
    const events = [
      eplEvent(),
      eplEvent({ slug: "epl-bre-ars-2026-12-02", score: "1-1", markets: moneyline("Brentford FC", "Arsenal FC", "draw") }),
      eplEvent({ slug: "epl-liv-sun-2026-12-02-player-props" }),
      {
        ...eplEvent({ slug: "ucl-shd-fen-2026-11-25", score: "0-1", markets: moneyline("FK Shakhtar Donetsk", "Fenerbahçe SK", "away") }),
      },
    ];
    const points = resultsFromEvents([events, events], [EPL, UCL]);
    expect(points).toEqual([
      { key: "epl-liv-sun-2026-12-02", kind: "result", value: "home" },
      { key: "epl-bre-ars-2026-12-02", kind: "result", value: "draw" },
      { key: "ucl-shd-fen-2026-11-25", kind: "result", value: "away" },
    ] satisfies DataPoint[]);
  });

  it("returns nothing for a non array payload", () => {
    expect(resultsFromEvents([{ error: "nope" }], [EPL])).toEqual([]);
  });
});

describe("fetchEventPage", () => {
  it("builds the closed descending fixture query for one competition", async () => {
    const fetchMock = vi.fn(async (_input: unknown) => new Response("[]", { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);
    await fetchEventPage(GAMMA_EVENTS_URL, EPL, { limit: 40 });
    const url = new URL(String(fetchMock.mock.calls[0]?.[0]));
    expect(url.origin + url.pathname).toBe(GAMMA_EVENTS_URL);
    expect([...url.searchParams.keys()].sort()).toEqual(["ascending", "closed", "limit", "order", "tag_slug"]);
    expect(url.searchParams.get("tag_slug")).toBe("premier-league");
    expect(url.searchParams.get("closed")).toBe("true");
    expect(url.searchParams.get("order")).toBe("closedTime");
    expect(url.searchParams.get("ascending")).toBe("false");
    expect(url.searchParams.get("limit")).toBe("40");
  });

  it("rejects an HTTP error with a concise message", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response("rate limited", { status: 429 })));
    await expect(fetchEventPage(GAMMA_EVENTS_URL, EPL, { limit: 10 })).rejects.toThrow(/HTTP 429/);
  });

  it("rejects a payload that is not an event array", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response('{"error":"bad"}', { status: 200 })));
    await expect(fetchEventPage(GAMMA_EVENTS_URL, EPL, { limit: 10 })).rejects.toThrow(/unexpected shape/);
  });
});

describe("PolymarketResultSource", () => {
  it("maps one page per competition into result data points", async () => {
    const fetchMock = vi.fn(async (input: unknown) => {
      const url = new URL(String(input));
      const tag = url.searchParams.get("tag_slug");
      const events = tag === "ucl"
        ? [eplEvent({ slug: "ucl-bru-liv-2026-11-25", score: "0-3", markets: moneyline("Club Brugge KV", "Liverpool FC", "away") })]
        : [eplEvent()];
      return new Response(JSON.stringify(events), { status: 200 });
    });
    vi.stubGlobal("fetch", fetchMock);
    const source = new PolymarketResultSource();
    const points = await source.fetchResults([EPL, UCL], { limit: 100, windowHours: 72, now: NOW });
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(points).toEqual([
      { key: "epl-liv-sun-2026-12-02", kind: "result", value: "home" },
      { key: "ucl-bru-liv-2026-11-25", kind: "result", value: "away" },
    ]);
  });

  it("skips a competition whose request fails instead of losing the others", async () => {
    const fetchMock = vi.fn(async (input: unknown) => {
      const tag = new URL(String(input)).searchParams.get("tag_slug");
      if (tag === "premier-league") return new Response("boom", { status: 500 });
      return new Response(JSON.stringify([eplEvent({ slug: "ucl-bru-liv-2026-11-25", score: "0-3", markets: moneyline("Club Brugge KV", "Liverpool FC", "away") })]), { status: 200 });
    });
    vi.stubGlobal("fetch", fetchMock);
    const source = new PolymarketResultSource();
    const points = await source.fetchResults([EPL, UCL], { limit: 100, windowHours: 72, now: NOW });
    expect(points).toEqual([{ key: "ucl-bru-liv-2026-11-25", kind: "result", value: "away" }]);
  });

  it("returns nothing when no competition is configured", async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    const source = new PolymarketResultSource();
    await expect(source.fetchResults([], { limit: 100, windowHours: 72, now: NOW })).resolves.toEqual([]);
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
