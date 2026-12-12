import { acceptsResultSubmission } from "./feed-shape.ts";
import { buildMatchId, parseFixtureSlug, type MatchOutcome } from "./match-id.ts";
import type { Competition } from "./config.ts";
import type { DataPoint } from "./types.ts";

// Sports results come from Polymarket's public gamma API. It is the only one
// of the three candidate sources that publishes finished match results without
// an API key: Hyperliquid is a DEX and answers non market data requests with
// HTTP 422, and api.uniswap.org returns {"errorCode":"ACCESS_DENIED"} for
// every unauthenticated path.
//
// Verified against the live endpoint (HTTP 200, keyless) on 2026-12-03. A
// fixture event looks like this, trimmed to the fields used below:
//
//   GET https://gamma-api.polymarket.com/events
//     ?tag_slug=premier-league&closed=true&order=closedTime&ascending=false&limit=100
//   {
//     "slug": "epl-liv-sun-2026-12-02",
//     "title": "Liverpool FC vs. Sunderland AFC",
//     "score": "2-1", "period": "VFT", "live": false, "ended": true,
//     "closed": true, "closedTime": "2026-12-03T05:59:30Z",
//     "finishedTimestamp": "2026-12-02T21:28:51.527651Z",
//     "eventDate": "2026-12-02", "seriesSlug": "premier-league-2025",
//     "markets": [
//       {"sportsMarketType": "moneyline", "groupItemTitle": "Liverpool FC",
//        "outcomes": "[\"Yes\", \"No\"]", "outcomePrices": "[\"1\", \"0\"]",
//        "closed": true, "umaResolutionStatus": "resolved"},
//       {... "groupItemTitle": "Draw (Liverpool FC vs. Sunderland AFC)", "outcomePrices": "[\"0\", \"1\"]"},
//       {... "groupItemTitle": "Sunderland AFC", "outcomePrices": "[\"0\", \"1\"]"}
//     ]
//   }
//
// The Champions League uses tag_slug=ucl and the "ucl-" slug prefix. Only these
// main fixture events are read; the "-player-props" and "-total-corners"
// siblings share the fixture date but are not a result.
export const GAMMA_EVENTS_URL = "https://gamma-api.polymarket.com/events";

// A settled moneyline pays one side at full value; anything looser is either an
// open market or a 50/50 void and gets no submission.
const RESOLVED_WINNER_PRICE = 0.99;
const RESOLVED_LOSER_PRICE = 0.01;
const DRAW_LABEL = /^draw\b/i;
const DRAW_PAIR = /^draw\s*\((.*)\)$/i;

export interface FixtureResult {
  matchId: string;
  outcome: MatchOutcome;
}

export interface ResultWindow {
  now?: number;
  windowHours?: number;
}

export interface EventPageOptions {
  limit: number;
}

function asRecord(value: unknown): Record<string, unknown> | null {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return null;
  return value as Record<string, unknown>;
}

function asString(value: unknown): string {
  return typeof value === "string" ? value : "";
}

// Gamma keeps these two as JSON encoded strings, not arrays.
function parseYesPrice(market: Record<string, unknown>): number | null {
  if (market["closed"] !== true) return null;
  const status = market["umaResolutionStatus"];
  if (status !== undefined && status !== "resolved") return null;
  const raw = market["outcomePrices"];
  if (typeof raw !== "string") return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return null;
  }
  if (!Array.isArray(parsed) || parsed.length !== 2) return null;
  const yes = Number(parsed[0]);
  return Number.isFinite(yes) ? yes : null;
}

// Collapse a club label so "Liverpool FC" matches the moneyline leg of the
// same club written with different spacing or case.
function normalizeLabel(label: string): string {
  return label.trim().toLowerCase().replace(/\s+/g, " ");
}

function drawPairLabels(groupItemTitle: string): { home: string; away: string } | null {
  const inner = DRAW_PAIR.exec(groupItemTitle);
  const label = inner?.[1];
  if (label === undefined) return null;
  const sides = label.split(/\s+vs\.?\s+/i);
  const home = sides[0];
  const away = sides[1];
  if (sides.length !== 2 || home === undefined || away === undefined) return null;
  return { home, away };
}

// The three moneyline legs are the only thing that says who won: the score
// field is a convenience and a market can settle differently, for example a
// knock out tie decided after the score the moneyline was written for.
export function outcomeFromMoneyline(event: unknown): MatchOutcome | null {
  const record = asRecord(event);
  if (record === null || record["closed"] !== true) return null;
  const markets = record["markets"];
  if (!Array.isArray(markets)) return null;
  const lines: Record<string, unknown>[] = [];
  for (const market of markets) {
    const line = asRecord(market);
    if (line !== null && line["sportsMarketType"] === "moneyline") lines.push(line);
  }
  if (lines.length !== 3) return null;
  const prices: number[] = [];
  for (const line of lines) {
    const price = parseYesPrice(line);
    if (price === null) return null;
    prices.push(price);
  }
  const winners = prices
    .map((price, index) => (price >= RESOLVED_WINNER_PRICE ? index : -1))
    .filter(index => index !== -1);
  const winnerIndex = winners[0] ?? -1;
  if (winners.length !== 1) return null;
  const losers = prices.filter((_, index) => index !== winnerIndex);
  if (losers.some(price => price > RESOLVED_LOSER_PRICE)) return null;

  const labels = lines.map(line => asString(line["groupItemTitle"]));
  const drawIndex = labels.findIndex(label => DRAW_LABEL.test(label));
  if (drawIndex === -1) return null;
  if (winnerIndex === drawIndex) return "draw";

  const pair = drawPairLabels(labels[drawIndex] ?? "");
  if (pair !== null) {
    const winner = normalizeLabel(labels[winnerIndex] ?? "");
    if (winner === normalizeLabel(pair.home)) return "home";
    if (winner === normalizeLabel(pair.away)) return "away";
  }
  // Without a readable draw label, fall back to the published leg order,
  // which is home, draw, away on every fixture observed on the live endpoint.
  const homeIndex = [0, 1, 2].find(index => index !== drawIndex) ?? -1;
  return winnerIndex === homeIndex ? "home" : "away";
}

export function outcomeFromScore(score: unknown): MatchOutcome | null {
  const parts = /^(\d{1,2})-(\d{1,2})$/.exec(asString(score));
  const homeRaw = parts?.[1];
  const awayRaw = parts?.[2];
  if (homeRaw === undefined || awayRaw === undefined) return null;
  const home = Number(homeRaw);
  const away = Number(awayRaw);
  if (home > away) return "home";
  if (home < away) return "away";
  return "draw";
}

function timestampOf(value: unknown): number | null {
  if (typeof value !== "string") return null;
  const parsed = Date.parse(value);
  return Number.isNaN(parsed) ? null : parsed;
}

// null means "do not submit this fixture", which covers an event that is not a
// main fixture, is still trading, contradicts its own score line, or finished
// outside the window.
export function fixtureResultFromEvent(
  event: unknown,
  competition: Competition,
  window: ResultWindow = {},
): FixtureResult | null {
  const record = asRecord(event);
  if (record === null || record["closed"] !== true) return null;
  const slug = asString(record["slug"]);
  const fixture = parseFixtureSlug(slug, competition.prefix);
  if (fixture === null) return null;
  const outcome = outcomeFromMoneyline(record);
  if (outcome === null) return null;
  // Two independent readings of the same fixture must agree before the result
  // becomes permanent on chain.
  const scored = outcomeFromScore(record["score"]);
  if (scored !== null && scored !== outcome) return null;
  const matchId = buildMatchId(competition.prefix, fixture.home, fixture.away, fixture.date);
  if (matchId === null || matchId !== slug) return null;
  if (!acceptsResultSubmission(matchId, outcome)) return null;
  if (window.windowHours !== undefined) {
    const finishedAt = timestampOf(record["finishedTimestamp"]) ?? timestampOf(record["closedTime"]);
    if (finishedAt === null) return null;
    const now = window.now ?? Date.now();
    if (now - finishedAt > window.windowHours * 3_600_000) return null;
  }
  return { matchId, outcome };
}

// One page per competition, in competition order, deduplicated by match id.
export function resultsFromEvents(
  pages: readonly unknown[],
  competitions: readonly Competition[],
  window: ResultWindow = {},
): DataPoint[] {
  const points: DataPoint[] = [];
  const seen = new Set<string>();
  competitions.forEach((competition, index) => {
    const page = pages[index];
    if (!Array.isArray(page)) return;
    for (const event of page) {
      const result = fixtureResultFromEvent(event, competition, window);
      if (result === null || seen.has(result.matchId)) continue;
      seen.add(result.matchId);
      points.push({ key: result.matchId, kind: "result", value: result.outcome });
    }
  });
  return points;
}

export async function fetchEventPage(
  baseUrl: string,
  competition: Competition,
  options: EventPageOptions,
): Promise<unknown[]> {
  const url = new URL(baseUrl);
  url.searchParams.set("tag_slug", competition.tagSlug);
  url.searchParams.set("closed", "true");
  url.searchParams.set("order", "closedTime");
  url.searchParams.set("ascending", "false");
  url.searchParams.set("limit", String(options.limit));
  const response = await fetch(url.toString());
  if (!response.ok) {
    throw new Error(`gamma ${competition.id} events request failed with HTTP ${response.status}`);
  }
  const payload: unknown = await response.json();
  if (!Array.isArray(payload)) {
    throw new Error(`gamma ${competition.id} events response has an unexpected shape`);
  }
  return payload;
}

export interface ResultFetchOptions {
  limit: number;
  windowHours: number;
  now?: number;
}

export class PolymarketResultSource {
  constructor(private readonly url: string = GAMMA_EVENTS_URL) {}

  // A competition whose request fails is reported and skipped: one upstream
  // outage must not stop the price round it shares with the other competition.
  async fetchResults(
    competitions: readonly Competition[],
    options: ResultFetchOptions,
  ): Promise<DataPoint[]> {
    if (competitions.length === 0) return [];
    const pages = await Promise.all(
      competitions.map(async competition => {
        try {
          return await fetchEventPage(this.url, competition, { limit: options.limit });
        } catch (error) {
          console.error(error instanceof Error ? error.message : String(error));
          return null;
        }
      }),
    );
    return resultsFromEvents(pages, competitions, { now: options.now, windowHours: options.windowHours });
  }
}
