export interface RelayerConfig {
  symbols: string[];
  competitions: Competition[];
  matchLimit: number;
  windowHours: number;
  broadcast: boolean;
  keyName: string;
  passwordFile: string | null;
  gasWanted: string;
  gasFee: string;
  pollSeconds: number;
  once: boolean;
  gnokeyCmd: string[];
}

// A competition maps one Vinalize id to the source side selectors. `prefix` is
// the leading token of every match id this relayer submits for the
// competition, see src/match-id.ts for the full scheme.
export interface Competition {
  id: string;
  name: string;
  tagSlug: string;
  prefix: string;
}

export const DEFAULT_SYMBOLS = ["BTC", "ETH", "SOL", "XRP", "DOGE", "BNB"];

// v1 covers exactly these two competitions. Adding a third means adding an
// entry here and a match id prefix that keeps fixtures of different
// competitions disjoint.
export const COMPETITION_IDS: Record<string, Competition> = {
  epl: { id: "epl", name: "English Premier League", tagSlug: "premier-league", prefix: "epl" },
  ucl: { id: "ucl", name: "UEFA Champions League", tagSlug: "ucl", prefix: "ucl" },
};

const DEFAULT_COMPETITIONS = ["epl", "ucl"];
const DEFAULT_KEY_NAME = "vinalize-relayer";
// Live SubmitPrice calls on Onyx consumed between 4098548 and 5998708 gas, so a
// ceiling near the observation would fail a submission on the estimate alone.
export const DEFAULT_GAS_WANTED = "8000000";
// Fee per submission, paid by the relayer key. Six prices plus the fixture
// window is a few hundred thousand ugnot a day at this ceiling.
export const DEFAULT_GAS_FEE = "30000ugnot";
const DEFAULT_POLL_SECONDS = 30;
// Gamma caps a page at 100 events, observed on the live endpoint.
const MAX_MATCH_LIMIT = 100;
const DEFAULT_MATCH_LIMIT = 100;
// Only results that finished inside this window are submitted. The feed realm
// stores one result per match id forever, so replaying an old fixture after a
// restart would burn a transaction on a "result already stored" panic.
const DEFAULT_WINDOW_HOURS = 72;

export function parseSymbols(raw: string | undefined): string[] {
  if (raw === undefined) return [...DEFAULT_SYMBOLS];
  return raw
    .split(",")
    .map(symbol => symbol.trim())
    .filter(symbol => symbol.length > 0);
}

export function parseCompetitions(raw: string | undefined): Competition[] {
  const ids = raw === undefined ? DEFAULT_COMPETITIONS : splitList(raw);
  const seen = new Set<string>();
  const competitions: Competition[] = [];
  for (const id of ids) {
    const competition = COMPETITION_IDS[id.toLowerCase()];
    if (competition === undefined || seen.has(competition.id)) continue;
    seen.add(competition.id);
    competitions.push(competition);
  }
  return competitions;
}

export function parseMatchLimit(raw: string | undefined): number {
  const parsed = Number(raw);
  if (!Number.isInteger(parsed) || parsed <= 0) return DEFAULT_MATCH_LIMIT;
  return Math.min(parsed, MAX_MATCH_LIMIT);
}

export function parseWindowHours(raw: string | undefined): number {
  const parsed = Number(raw);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : DEFAULT_WINDOW_HOURS;
}

export function parsePollSeconds(raw: string | undefined): number {
  const parsed = Number(raw);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : DEFAULT_POLL_SECONDS;
}

// The keybase and the gnokey binary can live on another host than the process
// that reaches the price and fixture APIs. Naming the wrapper here, for example
// `wsl.exe -e /usr/local/bin/gnokey`, keeps signing in the keybase that
// already holds the relayer key.
export function parseGnokeyCmd(raw: string | undefined): string[] {
  const tokens = splitList(raw ?? "").flatMap(entry => entry.split(/\s+/)).filter(token => token.length > 0);
  return tokens.length > 0 ? tokens : ["gnokey"];
}

function splitList(raw: string): string[] {
  return raw
    .split(",")
    .map(entry => entry.trim())
    .filter(entry => entry.length > 0);
}

export function loadConfig(env: Record<string, string | undefined>): RelayerConfig {
  return {
    symbols: parseSymbols(env["RELAYER_SYMBOLS"]),
    competitions: parseCompetitions(env["RELAYER_COMPETITIONS"]),
    matchLimit: parseMatchLimit(env["RELAYER_MATCH_LIMIT"]),
    windowHours: parseWindowHours(env["RELAYER_RESULT_WINDOW_HOURS"]),
    broadcast: env["RELAYER_BROADCAST"] === "yes",
    keyName: env["RELAYER_KEY_NAME"]?.trim() || DEFAULT_KEY_NAME,
    passwordFile: env["RELAYER_PASSWORD_FILE"]?.trim() || null,
    gasWanted: env["RELAYER_GAS_WANTED"]?.trim() || DEFAULT_GAS_WANTED,
    gasFee: env["RELAYER_GAS_FEE"]?.trim() || DEFAULT_GAS_FEE,
    pollSeconds: parsePollSeconds(env["RELAYER_POLL_SECONDS"]),
    once: env["RELAYER_ONCE"] === "yes",
    gnokeyCmd: parseGnokeyCmd(env["RELAYER_GNOKEY_CMD"]),
  };
}
