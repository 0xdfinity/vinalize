/**
 * Fixture records in the shape the competitions publish, for the tests that read
 * them. Dates sit in 2027 so the live clock never turns a future fixture into a
 * past one while a suite runs.
 */

/** A Friday lunchtime kick off, read on the same morning. */
export const NOW = Date.parse("2027-01-15T09:00:00.000Z");

export type EventSpec = {
  slug?: string;
  home?: string;
  away?: string;
  homeCode?: string;
  awayCode?: string;
  /** Kickoff as published. Null leaves the field out of the record. */
  kickoff?: string | null;
  /** The start the record was written for, published separately. */
  originalStart?: string | null;
  /** Whether the record names its clubs, and whether those names can be trusted. */
  clubs?: "codes" | "swapped" | "absent";
  /** The three outcome options, as titles. */
  optionTitles?: string[];
  /** Headline. Null leaves the field out of the record. */
  title?: string | null;
  closed?: boolean;
};

/** One fixture record, as a competition page would carry it. */
export function makeEvent(spec: EventSpec = {}): Record<string, unknown> {
  const slug = spec.slug ?? "epl-che-liv-2027-01-15";
  const home = spec.home ?? "Chelsea FC";
  const away = spec.away ?? "Liverpool FC";
  const homeCode = spec.homeCode ?? "che";
  const awayCode = spec.awayCode ?? "liv";
  const titles = spec.optionTitles ?? [home, `Draw (${home} vs. ${away})`, away];
  const event: Record<string, unknown> = {
    slug,
    active: true,
    closed: spec.closed ?? false,
    archived: false,
    eventDate: slug.slice(-10),
    markets: titles.map((title, index) => ({
      groupItemTitle: title,
      sportsMarketType: "moneyline",
      slug: `${slug}-${/^draw/i.test(title) ? "draw" : index === 0 ? homeCode : awayCode}`,
      outcomes: '["Yes", "No"]',
      closed: false,
    })),
  };
  if (spec.title !== null) event.title = spec.title ?? `${home} vs. ${away}`;
  if (spec.kickoff !== null) event.startTime = spec.kickoff ?? "2027-01-15T12:30:00Z";
  if (spec.originalStart) event.eventMetadata = { originalStart: spec.originalStart };
  if (spec.clubs !== "absent") {
    event.teams = [
      {
        id: 100014,
        name: home,
        league: slug.startsWith("epl") ? "epl" : "ucl",
        abbreviation: spec.clubs === "swapped" ? awayCode : homeCode,
        ordering: "home",
      },
      {
        id: 100017,
        name: away,
        league: slug.startsWith("epl") ? "epl" : "ucl",
        abbreviation: spec.clubs === "swapped" ? homeCode : awayCode,
        ordering: "away",
      },
    ];
  }
  return event;
}

export function jsonResponse(payload: unknown, status = 200): unknown {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => payload,
  };
}

const EURO_CLUBS: Record<string, string> = {
  rma: "Real Madrid CF",
  mnc: "Manchester City FC",
  ars: "Arsenal FC",
  gal: "Galatasaray SK",
  lin2: "LASK Linz",
  fen: "Fenerbahçe SK",
};

/**
 * A European fixture whose published clubs are the ones its own identifier names,
 * so a test can follow which club ended up on which side.
 */
export function euroFixture(
  home = "rma",
  away = "mnc",
  date = "2027-01-16",
): Record<string, unknown> {
  return makeEvent({
    slug: `ucl-${home}-${away}-${date}`,
    homeCode: home,
    awayCode: away,
    home: EURO_CLUBS[home] ?? `${home.toUpperCase()} FC`,
    away: EURO_CLUBS[away] ?? `${away.toUpperCase()} FC`,
    kickoff: `${date}T20:00:00Z`,
  });
}
