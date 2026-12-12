/**
 * The one place that understands a Vinalize match id.
 *
 * A match id names one fixture and is the key the feed stores its result under,
 * so the web has to read the same shape the relayer writes:
 *
 *   `<competition>-<home>-<away>-<yyyy>-<mm>-<dd>`, for example
 *   `epl-ars-che-2026-12-06`.
 *
 * Club tokens are slugified, so a multi-word club keeps its hyphens
 * (`newcastle-u`). The date is fixed width at the tail and the competition is a
 * single leading token, which leaves the middle split as home first, away rest.
 */

export type MatchIdParts = {
  competition: string;
  home: string;
  away: string;
  /** `2026-12-06` exactly as the id carries it. */
  date: string;
};

const MATCH_ID =
  /^([a-z][a-z0-9]{0,9})-([a-z0-9](?:[a-z0-9-]*[a-z0-9])?)-(\d{4})-(\d{2})-(\d{2})$/;

function isRealDate(year: number, month: number, day: number): boolean {
  if (month < 1 || month > 12 || day < 1 || day > 31) return false;
  const parsed = new Date(Date.UTC(year, month - 1, day));
  return (
    parsed.getUTCFullYear() === year &&
    parsed.getUTCMonth() === month - 1 &&
    parsed.getUTCDate() === day
  );
}

/**
 * Splits a match id into its parts, or null when the string is not one. Derived
 * sub-event ids (`...-player-props`) fail the date anchor and return null.
 */
export function splitMatchId(matchId: string): MatchIdParts | null {
  const parts = MATCH_ID.exec(matchId.trim().toLowerCase());
  if (!parts) return null;
  const middle = parts[2].split("-");
  if (middle.length < 2 || middle.some((token) => token.length === 0)) return null;
  if (!isRealDate(Number(parts[3]), Number(parts[4]), Number(parts[5]))) return null;
  return {
    competition: parts[1],
    home: middle[0],
    away: middle.slice(1).join("-"),
    date: `${parts[3]}-${parts[4]}-${parts[5]}`,
  };
}

/**
 * A club token as a person would write it. Three letters stay an abbreviation
 * (`liv` is LIV, not Liv); anything longer is title cased per word.
 */
export function clubName(token: string): string {
  if (/^[a-z]{1,3}$/.test(token)) return token.toUpperCase();
  return token
    .split("-")
    .map((word) => (word.length > 0 ? word[0].toUpperCase() + word.slice(1) : word))
    .join(" ");
}

/** The governing-body letters a fixture list attaches to a club and a fan never says. */
const CLUB_BODY_TOKENS = new Set([
  "FC",
  "AFC",
  "CFC",
  "CF",
  "FK",
  "SK",
  "SC",
  "SSC",
  "KV",
  "AC",
  "AS",
  "NK",
  "KF",
]);

/**
 * A club name, or a question that quotes club names, without the governing-body
 * letters. A bettor reads "Tottenham Hotspur beat Arsenal", not "Tottenham Hotspur FC".
 * A name made only of those letters keeps them rather than going empty.
 */
export function clubDisplay(value: string): string {
  const kept = value
    .split(" ")
    .filter((word) => !CLUB_BODY_TOKENS.has(word.replace(/^[^A-Za-z]*|[^A-Za-z]*$/g, "")));
  return kept.length > 0 ? kept.join(" ") : value;
}

/** The display names of the two clubs in a match id. */
export function parseMatchId(matchId: string): { home: string; away: string } | null {
  const parts = splitMatchId(matchId);
  if (!parts) return null;
  return { home: clubName(parts.home), away: clubName(parts.away) };
}

/** An integer rendered with thousands separators, the only way amounts appear in copy. */
export function groupThousands(value: bigint): string {
  return value.toString().replace(/\B(?=(\d{3})+(?!\d))/g, ",");
}
