import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { resetFixtureCache } from "@/lib/fixtures";
import { euroFixture, jsonResponse, makeEvent } from "./fixtures-event";

beforeEach(() => {
  resetFixtureCache();
});

afterEach(() => {
  vi.unstubAllGlobals();
});

/** Serves one prepared page per competition, in place of the real source. */
function stubPages(pages: Record<string, unknown[] | { status: number } | Error>) {
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: unknown) => {
      const tag = new URL(String(input)).searchParams.get("tag_slug") ?? "";
      const page = pages[tag];
      if (page instanceof Error) throw page;
      if (Array.isArray(page)) return jsonResponse(page);
      const status = typeof page === "object" && page ? page.status : 200;
      return jsonResponse([], status);
    }) as unknown as typeof fetch,
  );
}

function get(search = "") {
  return new Request(`https://vinalize.example/api/fixtures${search}`);
}

describe("fixtures route", () => {
  it("answers with the fixtures a match market can be built on", async () => {
    stubPages({
      "premier-league": [makeEvent({ slug: "epl-che-liv-2027-01-15" })],
      ucl: [euroFixture()],
    });

    const { GET } = await import("@/app/api/fixtures/route");
    const response = await GET(get());
    const body = await response.json();

    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toContain("application/json");
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(body).toEqual({
      fixtures: [
        {
          matchId: "epl-che-liv-2027-01-15",
          competition: "epl",
          home: "Chelsea FC",
          away: "Liverpool FC",
          kickoff: "2027-01-15T12:30:00.000Z",
        },
        {
          matchId: "ucl-rma-mnc-2027-01-16",
          competition: "ucl",
          home: "Real Madrid CF",
          away: "Manchester City FC",
          kickoff: "2027-01-16T20:00:00.000Z",
        },
      ],
    });
  });

  it("filters by competition and caps the count", async () => {
    stubPages({
      "premier-league": [
        makeEvent({ slug: "epl-che-liv-2027-01-15" }),
        makeEvent({ slug: "epl-ars-che-2027-01-16", kickoff: "2027-01-16T16:30:00Z" }),
      ],
      ucl: [euroFixture()],
    });

    const { GET } = await import("@/app/api/fixtures/route");
    const response = await GET(get("?competition=epl&limit=1"));

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      fixtures: [
        {
          matchId: "epl-che-liv-2027-01-15",
          competition: "epl",
          home: "Chelsea FC",
          away: "Liverpool FC",
          kickoff: "2027-01-15T12:30:00.000Z",
        },
      ],
    });
  });

  it("says no fixture is scheduled rather than hiding it as a failure", async () => {
    stubPages({
      "premier-league": [
        makeEvent({ slug: "epl-che-liv-2020-01-01", kickoff: "2020-01-01T12:00:00Z" }),
      ],
      ucl: [],
    });

    const { GET } = await import("@/app/api/fixtures/route");
    const response = await GET(get("?competition=epl"));

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ fixtures: [] });
  });

  it("never hands the browser a match that has already kicked off", async () => {
    stubPages({
      "premier-league": [
        makeEvent({ slug: "epl-ars-che-2020-01-14", kickoff: "2020-01-14T16:30:00Z" }),
        makeEvent({
          slug: "epl-tot-ars-2027-01-17",
          homeCode: "tot",
          awayCode: "ars",
          home: "Tottenham Hotspur FC",
          away: "Arsenal FC",
          kickoff: "2027-01-17T15:00:00Z",
        }),
      ],
      ucl: [],
    });

    const { GET } = await import("@/app/api/fixtures/route");
    const body = await (await GET(get())).json();

    expect(body.fixtures.map((fixture: { matchId: string }) => fixture.matchId)).toEqual([
      "epl-tot-ars-2027-01-17",
    ]);
  });

  it("answers an outage with one plain sentence and no internals", async () => {
    stubPages({ "premier-league": new TypeError("fetch failed"), ucl: { status: 500 } });

    const { GET } = await import("@/app/api/fixtures/route");
    const response = await GET(get());
    const text = await response.text();

    expect(response.status).toBe(503);
    expect(JSON.parse(text)).toEqual({ error: "Fixtures unavailable right now." });
    expect(text).not.toMatch(/TypeError|stack|at \w+ \(|https?:\/\/|gamma|polymarket/i);
    expect(text).not.toMatch(/--/);
  });

  it("turns away a request for a competition it does not list", async () => {
    stubPages({ "premier-league": [], ucl: [] });

    const { GET } = await import("@/app/api/fixtures/route");
    const unknown = await GET(get("?competition=liga"));
    const tooMany = await GET(get("?limit=900"));
    const notANumber = await GET(get("?limit=soon"));

    expect(unknown.status).toBe(400);
    expect(tooMany.status).toBe(400);
    expect(notANumber.status).toBe(400);
    expect(await unknown.json()).toEqual({ error: "Unknown competition." });
    expect(JSON.stringify(await tooMany.json())).not.toMatch(/--/);
  });
});
