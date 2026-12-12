import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import {
  FIXTURES_ERROR_MESSAGE,
  MATCH_OUTCOMES,
  fixturesFromEvents,
  listFixtures,
  matchIdForSlug,
  resetFixtureCache,
  type CompetitionId,
  type MatchFixture,
} from "@/lib/fixtures";
import { NOW, euroFixture, jsonResponse, makeEvent } from "./fixtures-event";

type Page = unknown[] | { status: number } | Error;

/** Routes each read to the page this test prepared for that competition. */
function stubPages(pages: Record<string, Page>) {
  const tags: string[] = [];
  const handler = vi.fn(async (input: unknown) => {
    const url = new URL(String(input));
    const tag = url.searchParams.get("tag_slug") ?? "";
    tags.push(tag);
    const page = pages[tag];
    if (page instanceof Error) throw page;
    if (Array.isArray(page)) return jsonResponse(page);
    return jsonResponse([], typeof page === "object" && page ? page.status : 200);
  });
  vi.stubGlobal("fetch", handler as unknown as typeof fetch);
  return { tags, handler };
}

/**
 * The reader that records results lives in the relayer package, outside this
 * project, and imports its own modules with `.ts` endings. A static import here
 * would type check that package under the web settings and fail on those endings,
 * so the module comes in through the runtime instead.
 */
type RelayerRules = {
  OUTCOMES: readonly string[];
  parseFixtureSlug: (
    slug: string,
    prefix: string,
  ) => { home: string; away: string; date: string } | null;
  buildMatchId: (prefix: string, home: string, away: string, date: string) => string | null;
};

function relayerModule(name: string): Promise<unknown> {
  return import(pathToFileURL(resolve(process.cwd(), `../relayer/src/${name}.ts`)).href);
}

async function relayerRules(): Promise<RelayerRules> {
  return (await relayerModule("match-id")) as RelayerRules;
}

function readerIdFor(rules: RelayerRules, slug: string, prefix: string): string | null {
  const parsed = rules.parseFixtureSlug(slug, prefix);
  return parsed ? rules.buildMatchId(prefix, parsed.home, parsed.away, parsed.date) : null;
}

function ids(fixtures: MatchFixture[]): string[] {
  return fixtures.map((fixture) => fixture.matchId);
}

beforeEach(() => {
  resetFixtureCache();
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("matchIdForSlug", () => {
  it("keeps a fixture identifier and refuses the derived records beside it", () => {
    expect(matchIdForSlug("epl-liv-sun-2027-01-15", "epl")).toBe("epl-liv-sun-2027-01-15");
    expect(matchIdForSlug("epl-liv-sun-2027-01-15-player-props", "epl")).toBeNull();
    expect(matchIdForSlug("epl-liv-sun-2027-01-15-total-corners", "epl")).toBeNull();
  });

  it("does not let one competition borrow another fixture", () => {
    expect(matchIdForSlug("ucl-ars-rma-2027-01-15", "epl")).toBeNull();
    expect(matchIdForSlug("epl-ars-rma-2027-01-15", "ucl")).toBeNull();
    expect(matchIdForSlug("ucl-ars-rma-2027-01-15", "ucl")).toBe("ucl-ars-rma-2027-01-15");
  });

  it("refuses identifiers that would not rebuild", () => {
    expect(matchIdForSlug("epl-liv-sun-2027-01-32", "epl")).toBeNull();
    expect(matchIdForSlug("epl-liv-sun-2027-02-30", "epl")).toBeNull();
    expect(matchIdForSlug("epl-liv-sun-2027-1-15", "epl")).toBeNull();
    expect(matchIdForSlug("epl-liverpoolfc-sun-2027-01-15", "epl")).toBeNull();
    expect(matchIdForSlug("epl--sun-2027-01-15", "epl")).toBeNull();
    expect(matchIdForSlug("liv-sun-2027-01-15", "epl")).toBeNull();
    expect(matchIdForSlug("", "epl")).toBeNull();
  });
});

describe("parity with the result reader", () => {
  const cases: [string, CompetitionId][] = [
    ["epl-liv-sun-2026-12-02", "epl"],
    ["epl-che-liv-2027-01-15", "epl"],
    ["epl-not-bri-2027-01-15", "epl"],
    ["ucl-aek1-gal-2027-01-15", "ucl"],
    ["ucl-lin2-fen-2027-01-16", "ucl"],
    ["ucl-vil-sf-2027-01-15", "ucl"],
    ["EPL-LIV-SUN-2026-12-02", "epl"],
    [" epl-liv-sun-2026-12-02", "epl"],
    ["epl-liv-sun-2026-12-02 ", "epl"],
    ["epl-liv-sun-2026-12-02-player-props", "epl"],
    ["epl-liv-sun-2026-13-02", "epl"],
    ["epl-liv-sun-2026-02-30", "epl"],
    ["epl-liv-sun-2026-12-2", "epl"],
    ["epl-liverpool-longer-than-ten-sun-2026-12-02", "epl"],
    ["epl-/-sun-2026-12-02", "epl"],
    ["epl-liv-sun", "epl"],
    ["liv-sun-2026-12-02", "epl"],
    ["epl-epl-liv-sun-2026-12-02", "epl"],
    ["ucl-lin2-fen-2027-01-16", "epl"],
    ["epl-che-liv-2027-01-15", "ucl"],
  ];

  it("agrees with relayer/src/match-id.ts on every identifier", async () => {
    const rules = await relayerRules();
    expect(rules).toHaveProperty("buildMatchId");
    for (const [slug, competition] of cases) {
      expect(matchIdForSlug(slug, competition), slug).toBe(readerIdFor(rules, slug, competition));
    }
  });

  it("offers the same legs the reader submits", async () => {
    const rules = await relayerRules();
    expect([...MATCH_OUTCOMES]).toEqual([...rules.OUTCOMES]);
  });
});

describe("fixturesFromEvents", () => {
  it("returns only fixtures whose kickoff is still ahead", () => {
    const fixtures = fixturesFromEvents(
      [
        makeEvent({ slug: "epl-che-liv-2027-01-15", kickoff: "2027-01-15T12:30:00Z" }),
        makeEvent({ slug: "epl-ars-che-2027-01-16", kickoff: "2027-01-16T16:30:00Z" }),
        makeEvent({ slug: "epl-bou-hul-2027-01-15", kickoff: "2027-01-15T08:00:00Z" }),
        makeEvent({ slug: "epl-mun-cov-2027-01-14", kickoff: "2027-01-14T20:00:00Z" }),
        makeEvent({ slug: "epl-new-sun-2027-01-15", kickoff: new Date(NOW).toISOString() }),
      ],
      "epl",
      NOW,
    );

    expect(ids(fixtures)).toEqual(["epl-che-liv-2027-01-15", "epl-ars-che-2027-01-16"]);
  });

  it("sorts by kickoff so the next match leads the list", () => {
    const fixtures = fixturesFromEvents(
      [
        makeEvent({ slug: "epl-tot-ars-2027-01-17", kickoff: "2027-01-17T15:00:00Z" }),
        makeEvent({ slug: "epl-eve-ful-2027-01-16", kickoff: "2027-01-16T14:00:00Z" }),
        makeEvent({ slug: "epl-bre-mac-2027-01-15", kickoff: "2027-01-15T20:00:00Z" }),
      ],
      "epl",
      NOW,
    );

    expect(ids(fixtures)).toEqual([
      "epl-bre-mac-2027-01-15",
      "epl-eve-ful-2027-01-16",
      "epl-tot-ars-2027-01-17",
    ]);
  });

  it("keeps the two competitions apart on a shared page", () => {
    const page = [makeEvent({ slug: "epl-che-liv-2027-01-15" }), euroFixture()];

    expect(ids(fixturesFromEvents(page, "epl", NOW))).toEqual(["epl-che-liv-2027-01-15"]);
    expect(ids(fixturesFromEvents(page, "ucl", NOW))).toEqual(["ucl-rma-mnc-2027-01-16"]);
    expect(fixturesFromEvents(page, "epl", NOW)[0]?.competition).toBe("epl");
    expect(fixturesFromEvents(page, "ucl", NOW)[0]?.competition).toBe("ucl");
  });

  it("reads club names from the record rather than out of the identifier", () => {
    const [fixture] = fixturesFromEvents(
      [
        makeEvent({
          slug: "epl-not-bri-2027-01-15",
          homeCode: "not",
          awayCode: "bri",
          home: "Nottingham Forest FC",
          away: "Brighton & Hove Albion FC",
        }),
      ],
      "epl",
      NOW,
    );

    expect(fixture).toEqual({
      matchId: "epl-not-bri-2027-01-15",
      competition: "epl",
      home: "Nottingham Forest FC",
      away: "Brighton & Hove Albion FC",
      kickoff: "2027-01-15T12:30:00.000Z",
    });
  });

  it("keeps a name with diacritics as published and the identifier plain", () => {
    const [fixture] = fixturesFromEvents(
      [
        makeEvent({
          slug: "ucl-lin2-fen-2027-01-16",
          homeCode: "lin2",
          awayCode: "fen",
          home: "LASK Linz",
          away: "Fenerbahçe SK",
          kickoff: "2027-01-16T20:00:00Z",
        }),
      ],
      "ucl",
      NOW,
    );

    expect(fixture?.away).toBe("Fenerbahçe SK");
    expect(fixture?.matchId).toBe("ucl-lin2-fen-2027-01-16");
  });

  it("falls back to the option labels when a record lists no clubs", () => {
    const [fixture] = fixturesFromEvents([makeEvent({ clubs: "absent" })], "epl", NOW);

    expect(fixture?.home).toBe("Chelsea FC");
    expect(fixture?.away).toBe("Liverpool FC");
  });

  it("ignores clubs whose published code does not match the identifier", () => {
    const [fixture] = fixturesFromEvents([makeEvent({ clubs: "swapped" })], "epl", NOW);

    expect(fixture?.home).toBe("Chelsea FC");
    expect(fixture?.away).toBe("Liverpool FC");
  });

  it("falls back to the headline when an option states no pair", () => {
    const [fixture] = fixturesFromEvents(
      [makeEvent({ clubs: "absent", optionTitles: ["Chelsea FC", "Draw", "Liverpool FC"] })],
      "epl",
      NOW,
    );

    expect(fixture?.home).toBe("Chelsea FC");
    expect(fixture?.away).toBe("Liverpool FC");
  });

  it("falls back to the two club codes when a record names nobody", () => {
    const [fixture] = fixturesFromEvents(
      [makeEvent({ clubs: "absent", optionTitles: ["", "Draw", ""], title: null })],
      "epl",
      NOW,
    );

    expect(fixture?.home).toBe("CHE");
    expect(fixture?.away).toBe("LIV");
  });

  it("uses the published start, then the match date, when a kickoff is missing", () => {
    const [written] = fixturesFromEvents(
      [makeEvent({ kickoff: null, originalStart: "2027-01-15T12:30:00.000Z" })],
      "epl",
      NOW,
    );
    const [dated] = fixturesFromEvents(
      [makeEvent({ slug: "epl-che-liv-2027-01-20", kickoff: null })],
      "epl",
      NOW,
    );

    expect(written?.kickoff).toBe("2027-01-15T12:30:00.000Z");
    expect(dated?.kickoff).toBe("2027-01-20T00:00:00.000Z");
  });

  it("drops a fixture whose result could not be told apart", () => {
    const fixtures = fixturesFromEvents(
      [
        makeEvent({ optionTitles: ["Chelsea FC", "Liverpool FC"] }),
        makeEvent({
          slug: "epl-ars-che-2027-01-16",
          optionTitles: ["Arsenal FC", "Draw", "Chelsea FC", "Extra"],
        }),
        makeEvent({
          slug: "epl-bou-hul-2027-01-16",
          optionTitles: ["AFC Bournemouth", "Draw", "Hull City AFC", "Draw again"],
        }),
        makeEvent({ slug: "epl-lee-ips-2027-01-17", closed: true }),
        makeEvent({
          slug: "epl-mun-cov-2027-01-17",
          optionTitles: ["Manchester United FC", "Level", "Coventry City FC"],
        }),
        { ...makeEvent({ slug: "epl-tot-ars-2027-01-18" }), markets: undefined },
        { ...makeEvent({ slug: "epl-ful-bre-2027-01-18" }), archived: true },
      ],
      "epl",
      NOW,
    );

    expect(fixtures).toEqual([]);
  });

  it("survives a malformed page instead of throwing", () => {
    const page = [
      null,
      7,
      "epl-che-liv-2027-01-15",
      [],
      {},
      { slug: null, markets: null },
      { slug: 42, markets: [{ sportsMarketType: "moneyline" }] },
      { slug: "epl-che-liv-2027-01-15", markets: "not a list" },
      { slug: "epl-che-liv-2027-01-15", markets: [null, 3, "x"] },
      { slug: "epl-che-liv-2027-01-15", markets: [{ groupItemTitle: null }] },
      { slug: "not-a-fixture", markets: [] },
      makeEvent({ slug: "epl-che-liv-2027-01-15" }),
    ];

    expect(fixturesFromEvents(page, "epl", NOW)).toEqual([
      {
        matchId: "epl-che-liv-2027-01-15",
        competition: "epl",
        home: "Chelsea FC",
        away: "Liverpool FC",
        kickoff: "2027-01-15T12:30:00.000Z",
      },
    ]);
    expect(fixturesFromEvents("not a page", "epl", NOW)).toEqual([]);
    expect(fixturesFromEvents(undefined, "ucl", NOW)).toEqual([]);
  });

  it("never lists the same fixture twice", () => {
    const twice = [makeEvent(), { ...makeEvent(), id: "999" }];

    expect(fixturesFromEvents(twice, "epl", NOW)).toHaveLength(1);
  });
});

describe("listFixtures", () => {
  it("merges both competitions and keeps each identifier in its own space", async () => {
    stubPages({
      "premier-league": [
        makeEvent({ slug: "epl-che-liv-2027-01-16", kickoff: "2027-01-16T16:30:00Z" }),
      ],
      ucl: [euroFixture("ars", "gal", "2027-01-15"), euroFixture("rma", "mnc", "2027-01-18")],
    });

    const fixtures = await listFixtures({ now: NOW });

    expect(ids(fixtures)).toEqual([
      "ucl-ars-gal-2027-01-15",
      "epl-che-liv-2027-01-16",
      "ucl-rma-mnc-2027-01-18",
    ]);
    expect(fixtures.every((fixture) => fixture.matchId.startsWith(`${fixture.competition}-`))).toBe(
      true,
    );
  });

  it("holds a fixture back the moment its kickoff goes by", async () => {
    stubPages({ "premier-league": [makeEvent()], ucl: [] });

    expect(await listFixtures({ competition: "epl", now: NOW })).toHaveLength(1);
    expect(await listFixtures({ competition: "epl", now: NOW + 4 * 3_600_000 })).toEqual([]);
  });

  it("asks for one competition when the form is filtered", async () => {
    const { tags } = stubPages({
      "premier-league": [makeEvent()],
      ucl: [euroFixture()],
    });

    const fixtures = await listFixtures({ competition: "ucl", now: NOW });

    expect(ids(fixtures)).toEqual(["ucl-rma-mnc-2027-01-16"]);
    expect(tags).toEqual(["ucl"]);
  });

  it("caps the list at the requested number, soonest first", async () => {
    stubPages({
      "premier-league": [
        makeEvent({ slug: "epl-che-liv-2027-01-15" }),
        makeEvent({ slug: "epl-ars-che-2027-01-16", kickoff: "2027-01-16T16:30:00Z" }),
        makeEvent({ slug: "epl-tot-ars-2027-01-17", kickoff: "2027-01-17T15:00:00Z" }),
      ],
      ucl: [],
    });

    expect(ids(await listFixtures({ competition: "epl", limit: 2, now: NOW }))).toEqual([
      "epl-che-liv-2027-01-15",
      "epl-ars-che-2027-01-16",
    ]);
  });

  it("reads the source once for repeat opens of the form", async () => {
    const { handler } = stubPages({ "premier-league": [makeEvent()], ucl: [] });

    await listFixtures({ now: NOW });
    await listFixtures({ now: NOW });
    await listFixtures({ competition: "epl", now: NOW });

    expect(handler).toHaveBeenCalledTimes(2);
  });

  it("tries again after a dropped connection", async () => {
    let attempts = 0;
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => {
        attempts += 1;
        if (attempts === 1) throw new TypeError("fetch failed");
        return jsonResponse([makeEvent()]);
      }) as unknown as typeof fetch,
    );

    const fixtures = await listFixtures({ competition: "epl", now: NOW });

    expect(attempts).toBe(2);
    expect(ids(fixtures)).toEqual(["epl-che-liv-2027-01-15"]);
  });

  it("gives up after a bounded number of tries", async () => {
    const { handler } = stubPages({ "premier-league": new TypeError("fetch failed"), ucl: [] });

    await expect(listFixtures({ competition: "epl", now: NOW })).rejects.toThrow(
      FIXTURES_ERROR_MESSAGE,
    );
    expect(handler).toHaveBeenCalledTimes(2);
  });

  it("refuses to guess when the source answers with something else", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => jsonResponse({ error: "gzip_required" })) as unknown as typeof fetch,
    );

    const error = await listFixtures({ now: NOW }).then(
      () => null,
      (cause: unknown) => cause as Error,
    );

    expect(error).toBeInstanceOf(Error);
    expect(error?.message).toBe(FIXTURES_ERROR_MESSAGE);
    expect(error?.message).not.toMatch(/https?:|gzip|status/);
  });

  it("reports an upstream outage in plain words", async () => {
    stubPages({ "premier-league": { status: 503 }, ucl: { status: 500 } });

    const error = await listFixtures({ now: NOW }).then(
      () => null,
      (cause: unknown) => cause as Error,
    );

    expect(error?.message).toBe(FIXTURES_ERROR_MESSAGE);
  });

  it("still shows the competition that answered", async () => {
    stubPages({ "premier-league": [makeEvent()], ucl: new TypeError("fetch failed") });

    expect(ids(await listFixtures({ now: NOW }))).toEqual(["epl-che-liv-2027-01-15"]);
  });

  it("keeps the fixtures it last read while the source is unreachable", async () => {
    const realNow = Date.now();
    vi.spyOn(Date, "now").mockReturnValue(realNow);
    stubPages({ "premier-league": [makeEvent()], ucl: [] });
    const read = ids(await listFixtures({ competition: "epl", now: NOW }));
    expect(read).toEqual(["epl-che-liv-2027-01-15"]);

    vi.spyOn(Date, "now").mockReturnValue(realNow + 6 * 60_000);
    stubPages({
      "premier-league": new TypeError("fetch failed"),
      ucl: new TypeError("fetch failed"),
    });
    expect(ids(await listFixtures({ competition: "epl", now: NOW }))).toEqual(read);
    vi.restoreAllMocks();
  });

  it("refuses a page older than the window it can still speak for", async () => {
    const realNow = Date.now();
    stubPages({ "premier-league": [makeEvent()], ucl: [] });
    await listFixtures({ competition: "epl", now: NOW });

    vi.spyOn(Date, "now").mockReturnValue(realNow + 31 * 60_000);
    stubPages({
      "premier-league": new TypeError("fetch failed"),
      ucl: new TypeError("fetch failed"),
    });
    await expect(listFixtures({ competition: "epl", now: NOW })).rejects.toThrow(
      FIXTURES_ERROR_MESSAGE,
    );
    vi.restoreAllMocks();
  });

  it("does not hold on to a failed read", async () => {
    let attempts = 0;
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => {
        attempts += 1;
        return attempts > 2 ? jsonResponse([makeEvent()]) : jsonResponse([], 500);
      }) as unknown as typeof fetch,
    );

    await expect(listFixtures({ competition: "epl", now: NOW })).rejects.toThrow(
      FIXTURES_ERROR_MESSAGE,
    );
    expect(ids(await listFixtures({ competition: "epl", now: NOW }))).toEqual([
      "epl-che-liv-2027-01-15",
    ]);
  });

  it("keys every offered fixture the way the reader would, for all three legs", async () => {
    const rules = await relayerRules();
    const shape = (await relayerModule("feed-shape")) as {
      acceptsResultSubmission: (matchId: string, outcome: string) => boolean;
    };
    stubPages({
      "premier-league": [makeEvent({ slug: "epl-che-liv-2027-01-15" })],
      ucl: [
        makeEvent({
          slug: "ucl-lin2-fen-2027-01-16",
          homeCode: "lin2",
          awayCode: "fen",
          kickoff: "2027-01-16T20:00:00Z",
        }),
      ],
    });

    const fixtures = await listFixtures({ now: NOW });
    expect(fixtures).toHaveLength(2);

    for (const fixture of fixtures) {
      expect(readerIdFor(rules, fixture.matchId, fixture.competition)).toBe(fixture.matchId);
      expect(Date.parse(fixture.kickoff)).toBeGreaterThan(NOW);
      for (const outcome of MATCH_OUTCOMES) {
        expect(
          shape.acceptsResultSubmission(fixture.matchId, outcome),
          `${fixture.matchId} ${outcome}`,
        ).toBe(true);
      }
    }
  });
});
