/**
 * The fixtures a sports market may be built on.
 *
 * One rule drives this file: a fixture is offered only when the result for it can
 * actually be recorded. A market on a match nobody reports never settles, so the
 * bettor loses the fun and only gets the stake back. The reader that records
 * results takes one fixture per competition page, keys it by the identifier the
 * source publishes for that fixture, and resolves exactly three outcome options,
 * one of which is the level result. Those are the same checks applied here,
 * against the same source records, so an identifier this module returns is one
 * that reader will later write.
 *
 * Nothing is invented. The identifier is rebuilt from the source's own club
 * tokens and match date, following the scheme in relayer/src/match-id.ts, and a
 * record whose parts do not rebuild its own identifier is dropped rather than
 * repaired. Club display names come from the source record too, so a bettor reads
 * "Chelsea FC" rather than a code.
 *
 * Server only module. The fixtures route is its only caller, so the upstream
 * address stays out of browser code.
 */

/** The competitions with a result reader behind them. */
export type CompetitionId = "epl" | "ucl";

/** The three legs a fixture result can take. */
export type MatchOutcome = "home" | "draw" | "away";

export const MATCH_OUTCOMES: readonly MatchOutcome[] = ["home", "draw", "away"];

export type MatchFixture = {
  /** What the recorded result is keyed on, for example `epl-che-liv-2026-12-05`. */
  matchId: string;
  competition: CompetitionId;
  /** Club display name, home side first. */
  home: string;
  away: string;
  /** Kickoff as an ISO 8601 UTC timestamp. */
  kickoff: string;
};

export type FixtureQuery = {
  /** One competition only. Every listed competition is read when omitted. */
  competition?: CompetitionId;
  /** Most fixtures to return, soonest kickoff first. */
  limit?: number;
  /** Clock override in epoch milliseconds, for a reproducible board. */
  now?: number;
  /** Cancels the upstream reads. */
  signal?: AbortSignal;
};

/** The only failure text a caller may show. */
export const FIXTURES_ERROR_MESSAGE = "Fixtures unavailable right now.";

/**
 * Matches the upstream page size, because a fixture left out of this window
 * loses its club names on the board and reads as three-letter codes.
 */
const FALLBACK_LIMIT = 100;
/**
 * How long a competition page is reused. A page costs several megabytes, so the
 * board is kept rather than re-read on every open. Staleness here only delays a
 * newly scheduled fixture appearing: a kickoff that has gone by is dropped on
 * every read, cached page or not.
 */
const CACHE_TTL_MS = 5 * 60_000;
/**
 * How long a page that could not be refreshed may still be shown. The sports form
 * is worse off with an empty list than with fixtures a few minutes old, and worse
 * off with yesterday's fixtures than with none, so the window is short.
 */
const STALE_WINDOW_MS = 30 * 60_000;
/** One page runs to about twenty megabytes, so a read gets room to land. */
const FETCH_TIMEOUT_MS = 12_000;
/** The first read of this host fails often enough to be worth one retry. */
const FETCH_ATTEMPTS = 2;
const RETRY_BACKOFF_MS = 200;
/** The source serves at most this many records in one page. */
const PAGE_SIZE = 100;

/**
 * Keyless, and read from the server only. Overridable through a name that is not
 * a NEXT_PUBLIC value so the address stays out of the client bundle.
 */
const SOURCE_EVENTS_URL =
  process.env.FIXTURES_EVENTS_URL?.trim() || "https://gamma-api.polymarket.com/events";

type FixtureSource = {
  id: CompetitionId;
  name: string;
  /** The competition selector the source pages on. */
  tagSlug: string;
  /** Leading token of every identifier this competition's results are keyed on. */
  prefix: string;
};

const FIXTURE_SOURCES: readonly FixtureSource[] = [
  { id: "epl", name: "English Premier League", tagSlug: "premier-league", prefix: "epl" },
  { id: "ucl", name: "UEFA Champions League", tagSlug: "ucl", prefix: "ucl" },
];

/** The competitions a bettor can pick, in the order the form lists them. */
export const FIXTURE_COMPETITIONS: readonly { id: CompetitionId; name: string }[] =
  FIXTURE_SOURCES.map((source) => ({ id: source.id, name: source.name }));

const PREFIX_PATTERN = /^[a-z][a-z0-9]{0,9}$/;
const MATCH_ID_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const DATE_PATTERN = /^(\d{4})-(\d{2})-(\d{2})$/;
const CLUB_TOKEN_PATTERN = /^[a-z0-9]{1,10}$/;
const MATCH_ID_MIN_LENGTH = 4;
const MATCH_ID_MAX_LENGTH = 64;
const DRAW_LABEL = /^draw\b/i;
const DRAW_PAIR = /^draw\s*\((.*)\)$/i;
const VERSUS = /\s+vs\.?\s+/i;
const TRAILING_DATE = /-(\d{4}-\d{2}-\d{2})$/;

function isRealDate(date: string): boolean {
  const parts = DATE_PATTERN.exec(date);
  if (!parts) return false;
  const year = Number(parts[1]);
  const month = Number(parts[2]);
  const day = Number(parts[3]);
  if (month < 1 || month > 12 || day < 1 || day > 31) return false;
  const parsed = new Date(Date.UTC(year, month - 1, day));
  return (
    parsed.getUTCFullYear() === year &&
    parsed.getUTCMonth() === month - 1 &&
    parsed.getUTCDate() === day
  );
}

/** Whether a result can be keyed on this identifier at all. */
function isRecordableId(matchId: string): boolean {
  if (matchId.length < MATCH_ID_MIN_LENGTH || matchId.length > MATCH_ID_MAX_LENGTH) return false;
  return MATCH_ID_PATTERN.test(matchId);
}

/**
 * Splits a published fixture identifier into the two club tokens and the match
 * date, the same way the result reader does. Anchored, so a derived record that
 * shares the match date, such as one ending in `player-props`, is not a fixture.
 */
function readIdentifier(
  identifier: string,
  prefix: string,
): { homeToken: string; awayToken: string; date: string } | null {
  if (!PREFIX_PATTERN.test(prefix)) return null;
  const pattern = new RegExp(`^${prefix}(-[a-z0-9]{1,10}){2}-\\d{4}-\\d{2}-\\d{2}$`);
  if (!pattern.test(identifier)) return null;
  const date = TRAILING_DATE.exec(identifier)?.[1] ?? "";
  const middle = identifier.slice(prefix.length + 1, identifier.length - date.length - 1);
  const tokens = middle.split("-");
  const homeToken = tokens[0] ?? "";
  const awayToken = tokens[1] ?? "";
  if (!CLUB_TOKEN_PATTERN.test(homeToken) || !CLUB_TOKEN_PATTERN.test(awayToken)) return null;
  if (!isRealDate(date)) return null;
  return { homeToken, awayToken, date };
}

/**
 * The identifier a fixture's result is recorded under, with the parts it is built
 * from, or null when the published identifier is not a fixture. This mirrors the
 * reader's own two steps: read the club tokens and the match date back out of the
 * identifier, rebuild it, and keep it only when the rebuild is the identifier. A
 * record that does not survive that is not something a market may point at.
 */
function identifyFixture(
  identifier: string,
  source: FixtureSource,
): { matchId: string; homeToken: string; awayToken: string; date: string } | null {
  const parts = readIdentifier(identifier, source.prefix);
  if (!parts) return null;
  const matchId = `${source.prefix}-${parts.homeToken}-${parts.awayToken}-${parts.date}`;
  if (matchId !== identifier || !isRecordableId(matchId)) return null;
  return { matchId, ...parts };
}

/**
 * The identifier a fixture's result is recorded under, or null when the published
 * identifier is not one a result can be keyed on. Case and spacing are part of the
 * identifier, so a record written any other way than it reads is refused.
 */
export function matchIdForSlug(slug: string, competition: CompetitionId): string | null {
  const source = FIXTURE_SOURCES.find((candidate) => candidate.id === competition);
  if (!source) return null;
  return identifyFixture(slug, source)?.matchId ?? null;
}

function asRecord(value: unknown): Record<string, unknown> | null {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return null;
  return value as Record<string, unknown>;
}

function asString(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

/** The outcome options of a fixture, as the source publishes them. */
function outcomeOptions(event: Record<string, unknown>): Record<string, unknown>[] {
  const markets = event.markets;
  if (!Array.isArray(markets)) return [];
  const options: Record<string, unknown>[] = [];
  for (const market of markets) {
    const option = asRecord(market);
    if (option && option.sportsMarketType === "moneyline") options.push(option);
  }
  return options;
}

/**
 * Kickoff in epoch milliseconds, or null when the record publishes no time a
 * bettor could act on. The published start comes first, then the start the record
 * was written for, then the match date at the beginning of that UTC day. A
 * fixture with no time at all is dropped rather than guessed at, because its
 * market needs a close time after kickoff.
 */
function kickoffMs(event: Record<string, unknown>, matchDate: string): number | null {
  const metadata = asRecord(event.eventMetadata);
  const candidates = [asString(event.startTime), metadata ? asString(metadata.originalStart) : ""];
  for (const candidate of candidates) {
    const ms = candidate.length > 0 ? Date.parse(candidate) : Number.NaN;
    if (!Number.isNaN(ms)) return ms;
  }
  return isRealDate(matchDate) ? Date.parse(`${matchDate}T00:00:00.000Z`) : null;
}

/**
 * Names from the clubs the source attaches to the fixture. A published club code
 * has to agree with the token in the identifier, because a record that paired the
 * wrong club with that token would put a name on the wrong side.
 */
function namesFromClubs(
  event: Record<string, unknown>,
  homeToken: string,
  awayToken: string,
): { home: string; away: string } | null {
  const clubs = event.teams;
  if (!Array.isArray(clubs)) return null;
  let home = "";
  let away = "";
  for (const entry of clubs) {
    const club = asRecord(entry);
    if (!club) continue;
    const code = asString(club.abbreviation).toLowerCase();
    const name = asString(club.name) || asString(club.alias);
    if (name.length === 0) continue;
    const ordering = asString(club.ordering).toLowerCase();
    if (ordering === "home" && code === homeToken) home = name;
    else if (ordering === "away" && code === awayToken) away = name;
  }
  return home.length > 0 && away.length > 0 ? { home, away } : null;
}

/**
 * Names from the option that pays when the sides finish level. The source writes
 * that option as `Draw (Home FC vs. Away FC)`, which states which club is named
 * first. Failing that, the two remaining options carry the names in the order the
 * source publishes them, which is home side first on every fixture read so far.
 */
function namesFromOptions(event: Record<string, unknown>): { home: string; away: string } | null {
  const options = outcomeOptions(event);
  if (options.length !== MATCH_OUTCOMES.length) return null;
  const labels = options.map((option) => asString(option.groupItemTitle));
  const levelLabel = labels.find((label) => DRAW_LABEL.test(label)) ?? "";
  const pair = DRAW_PAIR.exec(levelLabel)?.[1] ?? "";
  if (pair.length > 0) {
    const sides = pair.split(VERSUS);
    const home = sides[0]?.trim() ?? "";
    const away = sides[1]?.trim() ?? "";
    if (sides.length === 2 && home.length > 0 && away.length > 0) return { home, away };
  }
  const sides = labels.filter((label) => !DRAW_LABEL.test(label));
  const home = sides[0] ?? "";
  const away = sides[1] ?? "";
  return sides.length === 2 && home.length > 0 && away.length > 0 ? { home, away } : null;
}

/** Names from the fixture headline, for a record that lists no clubs. */
function namesFromHeadline(event: Record<string, unknown>): { home: string; away: string } | null {
  const sides = asString(event.title).split(VERSUS);
  const home = sides[0]?.trim() ?? "";
  const away = sides[1]?.trim() ?? "";
  return sides.length === 2 && home.length > 0 && away.length > 0 ? { home, away } : null;
}

/**
 * Display names for the two sides, best published value first: the clubs on the
 * record, then the outcome options, then the headline. The last resort is the pair
 * of short codes the identifier is built from, which every record carries and
 * which a bettor still reads as a club abbreviation.
 */
function teamNames(
  event: Record<string, unknown>,
  homeToken: string,
  awayToken: string,
): { home: string; away: string } {
  return (
    namesFromClubs(event, homeToken, awayToken) ??
    namesFromOptions(event) ??
    namesFromHeadline(event) ?? {
      home: homeToken.toUpperCase(),
      away: awayToken.toUpperCase(),
    }
  );
}

/**
 * Whether a result could be recorded for this fixture: the three outcome options
 * are all present and exactly one of them is the level result. A fixture whose
 * options cannot be told apart is left out rather than offered.
 */
function isResolvable(options: Record<string, unknown>[]): boolean {
  if (options.length !== MATCH_OUTCOMES.length) return false;
  return options.filter((option) => DRAW_LABEL.test(asString(option.groupItemTitle))).length === 1;
}

function fixtureFromRecord(
  record: Record<string, unknown>,
  source: FixtureSource,
  now: number,
): MatchFixture | null {
  if (record.closed === true || record.archived === true || record.active === false) return null;
  const identifier = typeof record.slug === "string" ? record.slug : "";
  const fixture = identifyFixture(identifier, source);
  if (!fixture) return null;
  const kickoff = kickoffMs(record, fixture.date);
  if (kickoff === null || kickoff <= now) return null;
  if (!isResolvable(outcomeOptions(record))) return null;
  const names = teamNames(record, fixture.homeToken, fixture.awayToken);
  return {
    matchId: fixture.matchId,
    competition: source.id,
    home: names.home,
    away: names.away,
    kickoff: new Date(kickoff).toISOString(),
  };
}

/**
 * Turns one page of source records into fixtures, soonest kickoff first. Records
 * of any other shape are skipped, so a response that has changed in part yields a
 * shorter list rather than a broken one. A fixture whose kickoff has already gone
 * by is never returned.
 */
export function fixturesFromEvents(
  events: unknown,
  competition: CompetitionId,
  now: number = Date.now(),
): MatchFixture[] {
  const source = FIXTURE_SOURCES.find((candidate) => candidate.id === competition);
  if (!source || !Array.isArray(events)) return [];
  const fixtures: MatchFixture[] = [];
  const seen = new Set<string>();
  for (const event of events) {
    const record = asRecord(event);
    if (!record) continue;
    const fixture = fixtureFromRecord(record, source, now);
    if (!fixture || seen.has(fixture.matchId)) continue;
    seen.add(fixture.matchId);
    fixtures.push(fixture);
  }
  return sortFixtures(fixtures);
}

function sortFixtures(fixtures: MatchFixture[]): MatchFixture[] {
  return fixtures.sort(
    (a, b) => Date.parse(a.kickoff) - Date.parse(b.kickoff) || a.matchId.localeCompare(b.matchId),
  );
}

type CacheEntry = {
  /** When this entry was built, which bounds how often the source is read. */
  readAt: number;
  /** When the page inside it was actually read, which bounds how long it may serve. */
  pageAt: number;
  pending: Promise<MatchFixture[]>;
};

const cache = new Map<CompetitionId, CacheEntry>();
/** The last page each competition answered with, kept past its own freshness. */
const lastGood = new Map<CompetitionId, { at: number; fixtures: MatchFixture[] }>();

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}

/** Drops the cached pages so the next read goes back to the source. */
export function resetFixtureCache(): void {
  cache.clear();
  lastGood.clear();
}

function buildPageUrl(source: FixtureSource): string {
  const url = new URL(SOURCE_EVENTS_URL);
  url.searchParams.set("tag_slug", source.tagSlug);
  url.searchParams.set("closed", "false");
  url.searchParams.set("order", "startTime");
  url.searchParams.set("ascending", "true");
  url.searchParams.set("limit", String(PAGE_SIZE));
  return url.toString();
}

async function requestEventsPage(source: FixtureSource, signal?: AbortSignal): Promise<unknown> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
  const onCancel = () => controller.abort();
  signal?.addEventListener("abort", onCancel);
  try {
    const response = await fetch(buildPageUrl(source), {
      signal: controller.signal,
      cache: "no-store",
      headers: { accept: "application/json" },
    });
    if (!response.ok) throw new Error(`${source.id} page returned status ${response.status}`);
    return await response.json();
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener("abort", onCancel);
  }
}

/**
 * One page per competition, soonest kickoff first. This host sees short
 * connection failures, so a page is attempted a bounded number of times with a
 * pause between attempts. A page that never arrives is an error rather than an
 * empty list, because a caller has to tell "nothing is scheduled" apart from
 * "the look up failed".
 */
async function fetchEventsPage(source: FixtureSource, signal?: AbortSignal): Promise<unknown> {
  let lastError: unknown = null;
  for (let attempt = 0; attempt < FETCH_ATTEMPTS; attempt += 1) {
    if (attempt > 0) await delay(RETRY_BACKOFF_MS * attempt);
    try {
      const payload = await requestEventsPage(source, signal);
      if (!Array.isArray(payload)) throw new Error(`${source.id} page had an unexpected shape`);
      return payload;
    } catch (error) {
      lastError = error;
    }
  }
  throw lastError instanceof Error ? lastError : new Error(FIXTURES_ERROR_MESSAGE);
}

/**
 * The fixtures for one competition, held briefly so that opening the form twice,
 * or two visitors at once, reads the source once. A read that fails falls back to
 * the last page that answered, and a failure with nothing behind it is not kept, so
 * the next caller tries again instead of inheriting it.
 */
function loadFixtures(source: FixtureSource, signal?: AbortSignal): Promise<MatchFixture[]> {
  const now = Date.now();
  const cached = cache.get(source.id);
  if (cached && now - cached.readAt < CACHE_TTL_MS && now - cached.pageAt < STALE_WINDOW_MS) {
    return cached.pending;
  }
  const pending = fetchEventsPage(source, signal)
    .then((payload) => {
      const fixtures = fixturesFromEvents(payload, source.id);
      lastGood.set(source.id, { at: Date.now(), fixtures });
      return fixtures;
    })
    .catch((error: unknown) => {
      const kept = lastGood.get(source.id);
      if (!kept || Date.now() - kept.at > STALE_WINDOW_MS) throw error;
      cache.set(source.id, { readAt: Date.now(), pageAt: kept.at, pending });
      return kept.fixtures;
    });
  cache.set(source.id, { readAt: Date.now(), pageAt: Date.now(), pending });
  pending.catch(() => {
    if (cache.get(source.id)?.pending === pending) cache.delete(source.id);
  });
  return pending;
}

/**
 * Upcoming fixtures a market can settle on, soonest first.
 *
 * Throws an error carrying `FIXTURES_ERROR_MESSAGE` when no competition could be
 * read, and returns the competitions that were read when only one failed, so a
 * single outage does not empty the form. An empty list means what it says: no
 * fixture is scheduled to start.
 */
export async function listFixtures(query: FixtureQuery = {}): Promise<MatchFixture[]> {
  const sources = query.competition
    ? FIXTURE_SOURCES.filter((source) => source.id === query.competition)
    : FIXTURE_SOURCES;
  const now = query.now ?? Date.now();
  const requested = query.limit;
  const limit =
    typeof requested === "number" && Number.isInteger(requested) && requested > 0
      ? requested
      : FALLBACK_LIMIT;

  const pages = await Promise.all(
    sources.map(async (source) => {
      try {
        return await loadFixtures(source, query.signal);
      } catch {
        return null;
      }
    }),
  );
  const readable = pages.filter((page): page is MatchFixture[] => page !== null);
  if (readable.length === 0) throw new Error(FIXTURES_ERROR_MESSAGE);

  const upcoming = readable
    .flat()
    .filter((fixture) => Date.parse(fixture.kickoff) > now);
  return sortFixtures(upcoming).slice(0, limit);
}
