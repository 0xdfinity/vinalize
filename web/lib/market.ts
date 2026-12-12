import { formatUgnot, truncateAddress } from "@/lib/format";
import { clubDisplay, clubName, groupThousands, splitMatchId } from "@/lib/match-id";
import { calculatePayout, parseGnotAmount } from "@/lib/math";
import { COMPETITION_LABELS, formatDay, realmTail, realmWords } from "@/lib/questions";
import {
  formatFeedPrice,
  isResolverTargetValid,
  isResolverThresholdValid,
  RESOLVER_KINDS,
  RESOLVER_UNITS,
  resolverUnit,
  splitMatchTarget,
  type ResolverKind,
  type ResolverUnit,
} from "@/lib/resolvers";

export type MarketStatus = "open" | "resolved";
export type Outcome = "unresolved" | "yes" | "no" | "invalid";
export type Side = "yes" | "no";

export type Resolver = {
  kind: ResolverKind;
  target: string;
  targetAmount: bigint;
  unit: ResolverUnit;
  description: string;
};

export type ExternalReport = {
  resolver: string;
  reported: "yes" | "no" | "pending";
};

export type Market = {
  id: bigint;
  question: string;
  creator: string;
  closeHeight: bigint;
  yesPoolUgnot: bigint;
  noPoolUgnot: bigint;
  totalPoolUgnot: bigint;
  status: MarketStatus;
  outcome: Outcome;
  resolver: Resolver;
  external?: ExternalReport;
  activityCount: number;
};

export type Activity = {
  id: bigint;
  marketId: bigint;
  bettor: string;
  side: Side;
  stakeUgnot: bigint;
  height: bigint;
};

export type Position = {
  marketId: bigint;
  account: string;
  yesStakeUgnot: bigint;
  noStakeUgnot: bigint;
  claimed: boolean;
};

export type LeaderboardEntry = {
  rank: number;
  address: string;
  netUgnot: bigint;
};

/** One followed bettor and the most recent bet the chain shows for them. */
export type FollowingEntry = {
  address: string;
  activity: Activity | null;
};

export type ProtocolStats = {
  totalVolumeUgnot: bigint;
  openMarkets: number;
  resolvedMarkets: number;
  totalBets: number;
};

const STATUSES: readonly MarketStatus[] = ["open", "resolved"];
const OUTCOMES: readonly Outcome[] = ["unresolved", "yes", "no", "invalid"];
const SIDES: readonly Side[] = ["yes", "no"];

export class ViewMappingError extends Error {
  constructor() {
    super("Can't reach the network");
    this.name = "ViewMappingError";
  }
}

function record(value: unknown): Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    throw new ViewMappingError();
  }
  return value as Record<string, unknown>;
}

function text(value: unknown): string {
  if (typeof value !== "string") {
    throw new ViewMappingError();
  }
  return value;
}

function decimalText(value: unknown): bigint {
  if (typeof value !== "string" || !/^[0-9]+$/.test(value)) {
    throw new ViewMappingError();
  }
  return BigInt(value);
}

function signedDecimalText(value: unknown): bigint {
  if (typeof value !== "string" || !/^-?[0-9]+$/.test(value)) {
    throw new ViewMappingError();
  }
  return BigInt(value);
}

function count(value: unknown): number {
  if (typeof value === "number" && Number.isSafeInteger(value) && value >= 0) {
    return value;
  }
  if (typeof value === "string" && /^[0-9]+$/.test(value)) {
    const parsed = Number(value);
    if (Number.isSafeInteger(parsed)) {
      return parsed;
    }
  }
  throw new ViewMappingError();
}

function oneOf<T extends string>(value: unknown, allowed: readonly T[]): T {
  if (typeof value === "string" && (allowed as readonly string[]).includes(value)) {
    return value as T;
  }
  throw new ViewMappingError();
}

/**
 * Reads the additive external report object defensively. Anything missing or
 * malformed simply yields no external field instead of breaking the market.
 */
function externalOf(value: unknown): ExternalReport | undefined {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    return undefined;
  }
  const raw = value as Record<string, unknown>;
  const resolver = typeof raw.resolver === "string" ? raw.resolver.trim() : "";
  const reported = raw.reported;
  if (!resolver || (reported !== "yes" && reported !== "no" && reported !== "pending")) {
    return undefined;
  }
  return { resolver, reported };
}

/**
 * External report markets carry a realm getter unit that only the backend
 * names. The local "realm" unit is used regardless of how it arrives; other
 * kinds stay strict.
 */
function unitFor(kind: ResolverKind, value: unknown): ResolverUnit {
  if (kind !== "external_report") {
    return oneOf(value, RESOLVER_UNITS);
  }
  return "realm";
}

export function mapMarket(value: unknown): Market {
  const raw = record(value);
  const resolverRaw = record(raw.resolver);
  const kind = oneOf(resolverRaw.kind, RESOLVER_KINDS);
  const target = text(resolverRaw.target);
  const targetAmount = decimalText(resolverRaw.targetAmount);
  const unit = unitFor(kind, resolverRaw.unit);
  const description = text(resolverRaw.description);
  if (unit !== resolverUnit(kind)) {
    throw new ViewMappingError();
  }
  if (!isResolverTargetValid(kind, target) || !isResolverThresholdValid(kind, targetAmount)) {
    throw new ViewMappingError();
  }

  const market: Market = {
    id: decimalText(raw.id),
    question: text(raw.question),
    creator: text(raw.creator),
    closeHeight: decimalText(raw.closeHeight),
    yesPoolUgnot: decimalText(raw.yesPoolUgnot),
    noPoolUgnot: decimalText(raw.noPoolUgnot),
    totalPoolUgnot: decimalText(raw.totalPoolUgnot),
    status: oneOf(raw.status, STATUSES),
    outcome: oneOf(raw.outcome, OUTCOMES),
    resolver: { kind, target, targetAmount, unit, description },
    activityCount: count(raw.activityCount),
  };
  const external = externalOf(raw.external);
  if (external) {
    market.external = external;
  }
  return market;
}

export function mapMarkets(value: unknown): Market[] {
  const raw = record(value);
  if (!Array.isArray(raw.markets)) {
    throw new ViewMappingError();
  }
  return raw.markets.map(mapMarket);
}

export function mapOptionalMarket(value: unknown): Market | null {
  return value === null ? null : mapMarket(value);
}

export function mapActivities(value: unknown): Activity[] {
  const raw = record(value);
  if (!Array.isArray(raw.activity)) {
    throw new ViewMappingError();
  }
  return raw.activity.map((item) => {
    const entry = record(item);
    return {
      id: decimalText(entry.id),
      marketId: decimalText(entry.marketId),
      bettor: text(entry.bettor),
      side: oneOf(entry.side, SIDES),
      stakeUgnot: decimalText(entry.stakeUgnot),
      height: decimalText(entry.height),
    };
  });
}

export function mapOptionalPosition(value: unknown): Position | null {
  if (value === null) {
    return null;
  }
  const raw = record(value);
  if (typeof raw.claimed !== "boolean") {
    throw new ViewMappingError();
  }
  return {
    marketId: decimalText(raw.marketId),
    account: text(raw.account),
    yesStakeUgnot: decimalText(raw.yesStakeUgnot),
    noStakeUgnot: decimalText(raw.noStakeUgnot),
    claimed: raw.claimed,
  };
}

export function mapLeaderboard(value: unknown): LeaderboardEntry[] {
  const raw = record(value);
  if (!Array.isArray(raw.entries)) {
    throw new ViewMappingError();
  }
  return raw.entries.map((item) => {
    const entry = record(item);
    return {
      rank: count(entry.rank),
      address: text(entry.address),
      netUgnot: signedDecimalText(entry.netUgnot),
    };
  });
}

export function mapProtocolStats(value: unknown): ProtocolStats {
  const raw = record(value);
  return {
    totalVolumeUgnot: decimalText(raw.totalVolumeUgnot),
    openMarkets: count(raw.openMarkets),
    resolvedMarkets: count(raw.resolvedMarkets),
    totalBets: count(raw.totalBets),
  };
}

export function isAgentBet(bettor: string, agentAddress: string): boolean {
  return agentAddress.length > 0 && bettor === agentAddress;
}

export type BettorStanding = {
  rank: number;
  address: string;
  side: Side;
  stakeUgnot: bigint;
};

/** Ranks this market's bettors by total stake. The side is the bettor's latest bet. */
export function bettorStandings(activities: Activity[]): BettorStanding[] {
  const tracked = new Map<string, { stakeUgnot: bigint; latest: Activity }>();
  for (const activity of activities) {
    const current = tracked.get(activity.bettor);
    if (current) {
      const newer =
        activity.height > current.latest.height ||
        (activity.height === current.latest.height && activity.id > current.latest.id);
      tracked.set(activity.bettor, {
        stakeUgnot: current.stakeUgnot + activity.stakeUgnot,
        latest: newer ? activity : current.latest,
      });
    } else {
      tracked.set(activity.bettor, { stakeUgnot: activity.stakeUgnot, latest: activity });
    }
  }
  const ordered = [...tracked.entries()].sort((a, b) => {
    if (a[1].stakeUgnot !== b[1].stakeUgnot) {
      return a[1].stakeUgnot > b[1].stakeUgnot ? -1 : 1;
    }
    return a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0;
  });
  return ordered.map(([address, info], index) => ({
    rank: index + 1,
    address,
    side: info.latest.side,
    stakeUgnot: info.stakeUgnot,
  }));
}

export const MARKET_CATEGORIES = [
  "Crypto",
  "Sports",
  "Governance",
  "Validators",
  "Wallets",
  "Supply",
  "Realm",
] as const;
export type MarketCategory = (typeof MARKET_CATEGORIES)[number];

const CATEGORY_BY_KIND: Record<ResolverKind, MarketCategory> = {
  price_above: "Crypto",
  match_win: "Sports",
  gov_passes: "Governance",
  gov_denied: "Governance",
  valset_count: "Validators",
  balance: "Wallets",
  wrapped_balance: "Wallets",
  supply: "Supply",
  wrapped_supply: "Supply",
  external_report: "Realm",
};

export function marketCategory(market: Market): MarketCategory {
  return CATEGORY_BY_KIND[market.resolver.kind];
}

/** Short status words for an external report market. */
export function externalReportStatus(external: ExternalReport): string {
  if (external.reported === "yes") {
    return "Reported yes";
  }
  if (external.reported === "no") {
    return "Reported no";
  }
  return "Awaiting report";
}

/**
 * The headline a bettor reads. A realm market is named after the realm, and a
 * feed market whose stored text speaks the chain's own language is rebuilt from
 * the resolver fields. Anything a person already phrased stays as the chain
 * stored it.
 */
export function marketQuestion(
  market: Market,
  namesFor: FixtureNamesLookup | null = null,
): string {
  if (market.resolver.kind === "price_above") {
    return MACHINE_WORDS.test(market.question)
      ? `Will ${market.resolver.target} be above ${formatFeedPrice(
          market.resolver.targetAmount,
        )} at close?`
      : market.question;
  }
  if (market.resolver.kind === "match_win") {
    return matchQuestion(market, namesFor) ?? clubDisplay(market.question);
  }
  if (MACHINE_WORDS.test(market.question)) {
    return chainFactQuestion(market);
  }
  if (market.resolver.kind !== "external_report") {
    return market.question;
  }
  const tail = realmTail(market.resolver.target);
  if (!market.question.includes(tail)) {
    return market.question;
  }
  return market.question.split(tail).join(realmWords(tail));
}

/**
 * A chain-fact market rebuilt from the resolver fields alone. The stored text on
 * these was authored by the deployment scripts, so the fields are what a bettor
 * gets to read: the wallet, the amount in coins, the direction.
 */
function chainFactQuestion(market: Market): string {
  const { kind, target, targetAmount } = market.resolver;
  switch (kind) {
    case "balance":
      return `Will ${truncateAddress(target)} hold at least ${formatUgnot(
        targetAmount,
      )} GNOT at close?`;
    case "wrapped_balance":
      return `Will ${truncateAddress(target)} hold at least ${groupThousands(
        targetAmount,
      )} wrapped GNOT at close?`;
    case "supply":
      return `Will total GNOT supply be at least ${formatUgnot(targetAmount)} GNOT at close?`;
    case "wrapped_supply":
      return `Will total wrapped GNOT supply be at least ${groupThousands(
        targetAmount,
      )} wrapped GNOT at close?`;
    case "gov_passes":
      return `Will GovDAO proposal ${target} be accepted by close?`;
    case "gov_denied":
      return `Will GovDAO proposal ${target} be denied by close?`;
    case "valset_count":
      return `Will the chain have at least ${groupThousands(targetAmount)} active validator${
        targetAmount === 1n ? "" : "s"
      } at close?`;
    case "external_report":
      return `Will ${realmWords(realmTail(target))} report yes by close?`;
    default:
      return market.question;
  }
}

/**
 * Words no bettor writes about their own bet. They belong to the setup scripts
 * and the settlement machinery, and a question carrying one was authored for the
 * resolver rather than phrased by a person.
 */
const MACHINE_WORDS =
  /scaled units|base units|\bfeed\b|\bwatched\b|\bvalset\b|trigger threshold|\bdeployer\b|[a-z]*ugnot\b|testuser|at least one|stay above/i;

function matchQuestion(market: Market, namesFor: FixtureNamesLookup | null): string | null {
  const target = splitMatchTarget(market.resolver.target);
  const fixture = target ? splitMatchId(target.matchId) : null;
  if (!target || !fixture || !market.question.includes(target.matchId)) {
    return null;
  }
  const named = namesFor?.(target.matchId);
  const home = named?.home?.trim() || clubName(fixture.home);
  const away = named?.away?.trim() || clubName(fixture.away);
  const when = formatDay(Date.parse(`${fixture.date}T00:00:00Z`));
  if (target.outcome === "draw") {
    return `Will ${home} and ${away} draw on ${when}?`;
  }
  if (target.outcome === "away") {
    return `Will ${away} beat ${home} on ${when}?`;
  }
  if (target.outcome === "home") {
    return `Will ${home} beat ${away} on ${when}?`;
  }
  return null;
}

/**
 * The one live state model the board, the card and the filters share. A market
 * takes bets while the chain height is under its close height, waits to settle
 * once that height has passed even though the realm still reports it open, and
 * is resolved only when the realm says so. An unknown height never invents a
 * settling state.
 */
export type MarketPhase = "open" | "settling" | "resolved";

export function marketPhase(market: Market, currentHeight: bigint): MarketPhase {
  if (market.status !== "open") {
    return "resolved";
  }
  return currentHeight > 0n && currentHeight >= market.closeHeight ? "settling" : "open";
}

export function canSettle(market: Market, currentHeight: bigint): boolean {
  return marketPhase(market, currentHeight) === "settling";
}

/** The state of a market in the one to three words a reader needs. */
export function marketStatusWord(market: Market, currentHeight: bigint): string {
  const phase = marketPhase(market, currentHeight);
  if (phase === "resolved") {
    if (market.outcome === "yes") return "Resolved YES";
    if (market.outcome === "no") return "Resolved NO";
    return "Invalid";
  }
  return phase === "settling" ? "Settling" : "Open";
}

export function canFinalizeLoss(market: Market, position: Position | null): boolean {
  if (!position || position.claimed || market.status !== "resolved" || market.outcome === "invalid") {
    return false;
  }
  return position.yesStakeUgnot + position.noStakeUgnot > 0n && claimableAmount(market, position) === 0n;
}

export function claimableAmount(market: Market, position: Position | null): bigint {
  if (!position || position.claimed || market.status !== "resolved") {
    return 0n;
  }
  if (market.outcome === "invalid") {
    return position.yesStakeUgnot + position.noStakeUgnot;
  }
  const winningStake =
    market.outcome === "yes" ? position.yesStakeUgnot : position.noStakeUgnot;
  if (winningStake === 0n) {
    return 0n;
  }
  const winningPool =
    market.outcome === "yes" ? market.yesPoolUgnot : market.noPoolUgnot;
  if (winningPool === 0n) {
    return 0n;
  }
  return calculatePayout(winningStake, winningPool, market.totalPoolUgnot);
}

/**
 * A fixture is one match with three options. The realm only ever holds binary
 * markets, so each option is its own match result market whose YES side is that
 * option: "<fixture>:home", "<fixture>:draw", "<fixture>:away". This section
 * reads those legs back as one fixture without pretending the chain has a
 * three way market.
 */
export const MATCH_OPTIONS = ["home", "draw", "away"] as const;
export type MatchOptionKey = (typeof MATCH_OPTIONS)[number];

const FIXTURE_DATE_SUFFIX = /-(\d{4})-(\d{2})-(\d{2})$/;

/** What a fixture list knows about one fixture. Every field is optional. */
export type FixtureNames = {
  home?: string;
  away?: string;
  competition?: string;
  /** Kickoff as wall clock milliseconds, only from a real fixture list. */
  kickoffMs?: number;
};

/** Resolves the display names for a fixture. Return null to fall back to the key. */
export type FixtureNamesLookup = (fixtureKey: string) => FixtureNames | null;

export type FixtureView = {
  key: string;
  home: string;
  away: string;
  competition: string | null;
  /** The fixture day, or the kickoff time when a fixture list supplies one. */
  when: string | null;
};

export type MatchOption = {
  key: MatchOptionKey;
  /** The club name, or "Draw". Never the words "home outcome". */
  label: string;
  market: Market;
  /** Betting this option means YES on its leg. */
  href: string;
  selected: boolean;
  /** GNOT already staked on this option, which is its leg's YES pool. */
  poolUgnot: bigint;
  /** What 1 GNOT returns at today's pools, or null when nobody has backed it. */
  odds: string | null;
  status: string;
};

export type MarketCardGroup = {
  /** Stable React key: one card per fixture, one per ordinary market. */
  key: string;
  /** The leg the card stands for. Chosen so the card does not flicker between renders. */
  market: Market;
  /** The legs this fixture has, in option order. Empty for a market that is not an option. */
  legs: Market[];
};

const FIXTURE_DAY = new Intl.DateTimeFormat("en-GB", {
  weekday: "short",
  day: "numeric",
  month: "short",
  timeZone: "UTC",
});

const FIXTURE_KICKOFF = new Intl.DateTimeFormat("en-GB", {
  weekday: "short",
  day: "numeric",
  month: "short",
  hour: "2-digit",
  minute: "2-digit",
  timeZoneName: "short",
  timeZone: "UTC",
});

function optionKeyOf(outcome: string): MatchOptionKey | null {
  return (MATCH_OPTIONS as readonly string[]).includes(outcome)
    ? (outcome as MatchOptionKey)
    : null;
}

/** A date tail only reads as a match day when that day exists on a calendar. */
function realDay(year: number, month: number, day: number): boolean {
  if (month < 1 || month > 12 || day < 1 || day > 31) {
    return false;
  }
  const date = new Date(Date.UTC(year, month - 1, day));
  return (
    date.getUTCFullYear() === year &&
    date.getUTCMonth() === month - 1 &&
    date.getUTCDate() === day
  );
}

/**
 * The fixture part of a market's condition, or null when the market is not a
 * match result market. Legs outside the three options still have a key so they
 * stay reachable, they just do not join an option list.
 */
export function fixtureKeyOf(market: Market): string | null {
  if (market.resolver.kind !== "match_win") {
    return null;
  }
  return splitMatchTarget(market.resolver.target)?.matchId ?? null;
}

/** The fixture a market belongs to and the option its YES side stands for. */
export function fixtureLeg(market: Market): { key: string; option: MatchOptionKey } | null {
  const key = fixtureKeyOf(market);
  if (key === null) {
    return null;
  }
  const outcome = splitMatchTarget(market.resolver.target)?.outcome ?? "";
  const option = optionKeyOf(outcome);
  return option === null ? null : { key, option };
}

/** A key token reads as a club only when it is letters; digits and dates never do. */
function readableClub(token: string | null | undefined): string | null {
  return token && /^[a-z][a-z-]{0,19}$/.test(token) ? clubName(token) : null;
}

/** A competition reaches a bettor by its name, never by the relayer's short prefix. */
function competitionLabel(value: string | null): string | null {
  if (!value) return null;
  return COMPETITION_LABELS[value.toLowerCase()] ?? value;
}

/**
 * The fixture a key names: clubs, competition and the day it is played.
 *
 * A key follows the shape the relayer writes, `<competition>-<home>-<away>-<date>`,
 * and club tokens are slugified, so a multi word club keeps its hyphens. Names from
 * a fixture list win. A key outside that grammar still names both sides often
 * enough to be worth reading, so its middle tokens come before plain option words.
 * A raw key is never shown, and a date that is no calendar day is not shown either.
 */
export function fixtureView(key: string, names: FixtureNames | null = null): FixtureView {
  const parts = splitMatchId(key);
  const dateParts = FIXTURE_DATE_SUFFIX.exec(key);
  const tokens = key
    .replace(FIXTURE_DATE_SUFFIX, "")
    .split("-")
    .filter((token) => token.length > 0);
  // Outside the relayer grammar the middle tokens still name both sides often
  // enough to be worth reading, so they come before plain option words.
  const pair = tokens.length >= 3 ? [tokens[1], tokens[tokens.length - 1]] : null;

  const home =
    names?.home?.trim() || (parts ? clubName(parts.home) : readableClub(pair?.[0])) || "Home";
  const away =
    names?.away?.trim() || (parts ? clubName(parts.away) : readableClub(pair?.[1])) || "Away";
  const competition = competitionLabel(
    names?.competition?.trim() ||
      (parts ? clubName(parts.competition) : readableClub(tokens[0])) ||
      null,
  );

  let when: string | null = null;
  if (names?.kickoffMs !== undefined && Number.isFinite(names.kickoffMs)) {
    when = FIXTURE_KICKOFF.format(new Date(names.kickoffMs));
  } else if (parts) {
    when = FIXTURE_DAY.format(new Date(`${parts.date}T00:00:00Z`));
  } else if (dateParts) {
    const year = Number(dateParts[1]);
    const month = Number(dateParts[2]);
    const day = Number(dateParts[3]);
    when = realDay(year, month, day)
      ? FIXTURE_DAY.format(new Date(Date.UTC(year, month - 1, day)))
      : null;
  }

  return { key, home, away, competition, when };
}

/** The word a fan reads for one option of a fixture. */
export function matchOptionLabel(option: MatchOptionKey, view: FixtureView): string {
  if (option === "draw") {
    return "Draw";
  }
  return option === "home" ? view.home : view.away;
}

/** The two sides of a leg, in the words a fan uses instead of YES and NO. */
export function legSideLabels(
  option: MatchOptionKey,
  view: FixtureView,
): { yes: string; no: string } {
  if (option === "draw") {
    return { yes: "Draw", no: `${view.home} or ${view.away} win` };
  }
  const winner = matchOptionLabel(option, view);
  const other = option === "home" ? view.away : view.home;
  return { yes: `${winner} win`, no: `${other} win or draw` };
}

/**
 * The words for a market's two sides. A fixture leg names them because "YES on
 * the draw market" is not how a bettor thinks; every other market keeps YES and NO.
 */
export function marketSideLabels(
  market: Market,
  names: FixtureNames | null = null,
): { yes: string; no: string } {
  const leg = fixtureLeg(market);
  if (leg === null) {
    return { yes: "YES", no: "NO" };
  }
  return legSideLabels(leg.option, fixtureView(leg.key, names));
}

/**
 * Decimal odds for a side at today's pools. The realm pays a winning bet
 * stake times total pool divided by the winning pool, so this is that division
 * at two decimals, floored so the screen never promises more than the chain
 * sends. A side with no pool has no price: that result refunds every bet.
 */
export function sideOdds(sidePoolUgnot: bigint, totalPoolUgnot: bigint): string | null {
  if (sidePoolUgnot <= 0n || totalPoolUgnot <= 0n) {
    return null;
  }
  const hundredths = (totalPoolUgnot * 100n) / sidePoolUgnot;
  const whole = hundredths / 100n;
  const fraction = hundredths % 100n;
  return `${whole.toString()}.${fraction.toString().padStart(2, "0")}`;
}

/** Status words for one option, read from its own leg. */
export function matchOptionStatus(market: Market): string {
  if (market.status === "open") {
    return "Open";
  }
  if (market.outcome === "yes") {
    return "Won";
  }
  if (market.outcome === "invalid") {
    return "Refunded";
  }
  return "Not the result";
}

function optionOf(
  option: MatchOptionKey,
  market: Market,
  view: FixtureView,
  selected: boolean,
): MatchOption {
  const total = market.yesPoolUgnot + market.noPoolUgnot;
  return {
    key: option,
    label: matchOptionLabel(option, view),
    market,
    href: `/market/${market.id.toString()}?side=yes`,
    selected,
    poolUgnot: market.yesPoolUgnot,
    odds: sideOdds(market.yesPoolUgnot, total),
    status: matchOptionStatus(market),
  };
}

/**
 * The options a fixture offers, built only from the legs the chain actually
 * returns. A leg that does not exist is absent from the list, and the market in
 * hand always wins over the list snapshot so a fresh read is never overwritten.
 * Returns nothing for a market that is not an option.
 */
export function matchOptions(
  markets: readonly Market[],
  market: Market,
  namesFor: FixtureNamesLookup | null = null,
): MatchOption[] {
  const leg = fixtureLeg(market);
  if (leg === null) {
    return [];
  }
  const byOption = new Map<MatchOptionKey, Market>();
  for (const candidate of markets) {
    const candidateLeg = fixtureLeg(candidate);
    if (candidateLeg !== null && candidateLeg.key === leg.key) {
      byOption.set(candidateLeg.option, candidate);
    }
  }
  byOption.set(leg.option, market);

  const view = fixtureView(leg.key, namesFor?.(leg.key) ?? null);
  return MATCH_OPTIONS.filter((option) => byOption.has(option)).map((option) =>
    optionOf(option, byOption.get(option) as Market, view, option === leg.option),
  );
}

/** The fixture a market belongs to, as a header plus the options the chain has. */
export function matchFixture(
  markets: readonly Market[],
  market: Market,
  namesFor: FixtureNamesLookup | null = null,
): { view: FixtureView; options: MatchOption[] } | null {
  const leg = fixtureLeg(market);
  if (leg === null) {
    return null;
  }
  return {
    view: fixtureView(leg.key, namesFor?.(leg.key) ?? null),
    options: matchOptions(markets, market, namesFor),
  };
}

function poolOf(market: Market): bigint {
  return market.yesPoolUgnot + market.noPoolUgnot;
}

/**
 * The order a board reads in once it holds more than a screen: markets still
 * taking bets first, the one closing soonest on top, then settled markets
 * newest first. The id breaks ties so a poll never reshuffles equal rows.
 */
export function orderBoardMarkets(markets: readonly Market[]): Market[] {
  return [...markets].sort((left, right) => {
    const leftOpen = left.status === "open" ? 0 : 1;
    const rightOpen = right.status === "open" ? 0 : 1;
    if (leftOpen !== rightOpen) {
      return leftOpen - rightOpen;
    }
    if (leftOpen === 0 && left.closeHeight !== right.closeHeight) {
      return left.closeHeight < right.closeHeight ? -1 : 1;
    }
    if (left.id === right.id) {
      return 0;
    }
    return left.id > right.id ? -1 : 1;
  });
}

/**
 * One card per fixture instead of one per leg. Markets that are not fixture
 * options pass through unchanged, in the order they arrived, so a list of
 * ordinary markets renders exactly as it did before.
 */
export function marketCardGroups(markets: readonly Market[]): MarketCardGroup[] {
  const slots = new Map<string, number>();
  const collected = new Map<string, Market[]>();
  const groups: MarketCardGroup[] = [];

  for (const market of markets) {
    const leg = fixtureLeg(market);
    if (leg === null) {
      groups.push({ key: market.id.toString(), market, legs: [] });
      continue;
    }
    const legs = collected.get(leg.key);
    if (legs) {
      legs.push(market);
      continue;
    }
    // Reserve the card's position at the fixture's first leg so list order holds.
    slots.set(leg.key, groups.length);
    collected.set(leg.key, [market]);
    groups.push({ key: `fixture:${leg.key}`, market, legs: [market] });
  }

  for (const [key, legs] of collected) {
    const ordered = MATCH_OPTIONS.map((option) =>
      legs.find((market) => fixtureLeg(market)?.option === option),
    ).filter((market): market is Market => market !== undefined);
    const anchor = ordered.reduce((best, candidate) =>
      poolOf(candidate) > poolOf(best) ? candidate : best,
    );
    groups[slots.get(key) as number] = { key: `fixture:${key}`, market: anchor, legs: ordered };
  }

  return groups;
}

/** Re-adds the stake in the slip to an option link so the next ticket starts filled. */
export function withSlipAmount(href: string, amount: string): string {
  const value = amount.trim();
  if (value.length === 0 || !parseGnotAmount(value).ok) {
    return href;
  }
  return `${href}&amount=${encodeURIComponent(value)}`;
}

/** The stake a link asks the slip to start with. Anything unusable is dropped. */
export function slipAmountFromSearch(search: string): string {
  const raw = new URLSearchParams(search).get("amount");
  if (raw === null) {
    return "";
  }
  const value = raw.trim();
  return parseGnotAmount(value).ok ? value : "";
}

/** One row of a fixture list, read structurally so no display code depends on its shape. */
export type FixtureNameRecord = {
  matchId: string;
  home?: string;
  away?: string;
  competition?: string;
  /** Kickoff as an ISO timestamp or epoch milliseconds. */
  kickoff?: string | number;
};

function namesOf(fixture: FixtureNameRecord): FixtureNames {
  const names: FixtureNames = {};
  const home = fixture.home?.trim();
  const away = fixture.away?.trim();
  const competition = fixture.competition?.trim();
  if (home) names.home = clubDisplay(home);
  if (away) names.away = clubDisplay(away);
  if (competition) names.competition = competition;
  const kickoffMs =
    typeof fixture.kickoff === "number"
      ? fixture.kickoff
      : typeof fixture.kickoff === "string"
        ? Date.parse(fixture.kickoff)
        : Number.NaN;
  if (Number.isFinite(kickoffMs)) names.kickoffMs = kickoffMs;
  return names;
}

/**
 * The two ways a fixture question names its clubs, as lib/questions.ts writes
 * them. The winner comes first in a beat question, so the leg decides which side
 * of the fixture each club is on; a draw question already lists home first.
 */
const BEAT_QUESTION = /^will\s+(.+?)\s+beat\s+(.+?)\s+on\s+.+$/i;
const DRAW_QUESTION = /^will\s+(.+?)\s+and\s+(.+?)\s+draw\s+on\s+.+$/i;

function namesFromQuestion(question: string, option: MatchOptionKey): FixtureNames {
  const words = question.trim().replace(/\?+$/, "");
  const beat = BEAT_QUESTION.exec(words);
  if (beat) {
    const winner = clubDisplay(beat[1].trim());
    const loser = clubDisplay(beat[2].trim());
    if (!winner || !loser) return {};
    return option === "away" ? { home: loser, away: winner } : { home: winner, away: loser };
  }
  const draw = DRAW_QUESTION.exec(words);
  if (!draw) return {};
  const home = clubDisplay(draw[1].trim());
  const away = clubDisplay(draw[2].trim());
  return home && away ? { home, away } : {};
}

/** Keeps whichever value each field has, with the newer source first. */
function fillNames(base: FixtureNames | undefined, over: FixtureNames): FixtureNames {
  return {
    home: over.home ?? base?.home,
    away: over.away ?? base?.away,
    competition: over.competition ?? base?.competition,
    kickoffMs: over.kickoffMs ?? base?.kickoffMs,
  };
}

/**
 * Turns a fixture list into the lookup the match views read. The questions on
 * chain name both clubs, so they fill in whatever the list has not answered:
 * a fixture keeps its full club names when the list is down or slow, and a list
 * row still wins for the fields it carries. A row with no id is skipped rather
 * than guessed at, and nothing at all comes back when no fixture is known.
 */
export function fixtureNamesLookup(
  fixtures: readonly FixtureNameRecord[] | null | undefined,
  markets: readonly Market[] = [],
): FixtureNamesLookup | null {
  const byKey = new Map<string, FixtureNames>();
  for (const market of markets) {
    const leg = fixtureLeg(market);
    if (leg === null) continue;
    const names = namesFromQuestion(market.question, leg.option);
    if (Object.keys(names).length > 0) {
      byKey.set(leg.key, fillNames(byKey.get(leg.key), names));
    }
  }
  for (const fixture of fixtures ?? []) {
    const key = fixture.matchId?.trim().toLowerCase();
    if (!key) continue;
    const names = namesOf(fixture);
    if (Object.keys(names).length > 0) {
      byKey.set(key, fillNames(byKey.get(key), names));
    }
  }
  if (byKey.size === 0) {
    return null;
  }
  return (fixtureKey: string) => byKey.get(fixtureKey) ?? null;
}
