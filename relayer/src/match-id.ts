import { isValidMatchId, isValidOutcome } from "./feed-shape.ts";

// ---------------------------------------------------------------------------
// Vinalize match id scheme (v1)
// ---------------------------------------------------------------------------
// A match id names one finished fixture and is what `SubmitResult` keys the
// feed on, so it has to be reproducible from the source record alone:
//
//   <competition prefix>-<home code>-<away code>-<yyyy>-<mm>-<dd>
//
//   * competition prefix  the configured competition id, "epl" or "ucl".
//                         Keeps the two competitions' id spaces disjoint.
//   * home / away code    slugified team token, see slugToken. The source
//                         already publishes a short code per club
//                         ("liv", "sun", "lin2"), which buildMatchId accepts
//                         verbatim; a full club name is accepted too and gets
//                         slugified.
//   * yyyy-mm-dd          fixture date in UTC as published by the source.
//
// Example, the 2 December 2026 Premier League fixture Liverpool vs Sunderland
// that ended 2-1:
//
//   match id  epl-liv-sun-2026-12-02
//   feed call SubmitResult("epl-liv-sun-2026-12-02", "home")
//   market    CreateMarket(..., "match_win", "epl-liv-sun-2026-12-02:home", 0)
//
// Outcome vocabulary, the only three values this relayer ever submits:
//
//   home  the home side won          draw  the sides finished level
//   away  the away side won
//
// Nothing else is emitted: a postponed, abandoned or unresolved fixture
// produces no submission at all, because the realm stores one result per match
// id permanently and a wrong guess cannot be retracted.
// ---------------------------------------------------------------------------

export const OUTCOMES = ["home", "draw", "away"] as const;
export type MatchOutcome = (typeof OUTCOMES)[number];

const MATCH_ID_PREFIX_PATTERN = /^[a-z][a-z0-9]{0,9}$/;
const DATE_PATTERN = /^(\d{4})-(\d{2})-(\d{2})$/;
const OUTCOME_SET = new Set<string>(OUTCOMES);
// Letters with no NFD decomposition that still appear in club names.
const TRANSLITERATIONS: Record<string, string> = {
  "ø": "o", "æ": "ae", "œ": "oe", "ß": "ss", "ł": "l", "đ": "d",
  "ð": "d", "þ": "th", "ħ": "h", "ı": "i", "ĸ": "k", "ŋ": "n",
};

export function isOutcome(value: string): value is MatchOutcome {
  return OUTCOME_SET.has(value);
}

// Lower case ASCII token for one id part: diacritics are folded so
// "Fenerbahçe SK" and "FK Bodø/Glimt" stay inside the realm's [a-z0-9-]
// charset instead of being dropped as multibyte bytes.
export function slugToken(name: string): string {
  const folded = name
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .split("")
    .map(char => TRANSLITERATIONS[char] ?? char)
    .join("");
  return folded
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

function isRealDate(date: string): boolean {
  const parts = DATE_PATTERN.exec(date);
  if (parts === null) return false;
  const year = Number(parts[1]);
  const month = Number(parts[2]);
  const day = Number(parts[3]);
  if (month < 1 || month > 12 || day < 1 || day > 31) return false;
  // Round trip through Date to reject impossible day and month combinations.
  const parsed = new Date(Date.UTC(year, month - 1, day));
  return (
    parsed.getUTCFullYear() === year &&
    parsed.getUTCMonth() === month - 1 &&
    parsed.getUTCDate() === day
  );
}

// Returns null instead of a malformed or over long id: an id the realm refuses
// would burn a transaction, and silently truncating one could collide with a
// different fixture.
export function buildMatchId(prefix: string, home: string, away: string, date: string): string | null {
  if (!MATCH_ID_PREFIX_PATTERN.test(prefix)) return null;
  if (!isRealDate(date)) return null;
  const homeToken = slugToken(home);
  const awayToken = slugToken(away);
  if (homeToken.length === 0 || awayToken.length === 0) return null;
  const matchId = `${prefix}-${homeToken}-${awayToken}-${date}`;
  return isValidMatchId(matchId) ? matchId : null;
}

// Reads the short club codes and the fixture date back out of a source slug
// such as "epl-liv-sun-2026-12-02". Anchored, so the derived sub events
// ("...-player-props", "...-total-corners") never parse as a fixture.
export function parseFixtureSlug(
  slug: string,
  prefix: string,
): { home: string; away: string; date: string } | null {
  if (!MATCH_ID_PREFIX_PATTERN.test(prefix)) return null;
  const pattern = new RegExp(`^${prefix}-([a-z0-9]{1,10})-([a-z0-9]{1,10})-(\\d{4}-\\d{2}-\\d{2})$`);
  const parts = pattern.exec(slug);
  if (parts === null) return null;
  const home = parts[1];
  const away = parts[2];
  const date = parts[3];
  if (home === undefined || away === undefined || date === undefined) return null;
  if (!isRealDate(date)) return null;
  return { home, away, date };
}

// The resolver target a match_win market must carry for this result to settle
// it, matching r/vinalize/create.gno validatedMatchTarget.
export function marketTargetFor(matchId: string, outcome: string): string | null {
  if (!isValidMatchId(matchId) || !isValidOutcome(outcome)) return null;
  return `${matchId}:${outcome}`;
}
