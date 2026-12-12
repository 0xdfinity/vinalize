/**
 * The words a bettor sees, generated from the same structured fields the chain
 * stores. Nothing here mentions how a fact reaches the realm; a question states
 * the thing being settled and the refund case, in that order.
 */
import { formatUgnot, formatWugnot, formatWugnotInGnot } from "@/lib/format";
import { clubDisplay, groupThousands, parseMatchId, splitMatchId } from "@/lib/match-id";

export type CloseTime = {
  /** Wall clock milliseconds, from the close block estimate. */
  ms: number;
};

const DATE_ONLY = new Intl.DateTimeFormat("en-GB", {
  day: "numeric",
  month: "short",
  year: "numeric",
  timeZone: "UTC",
});

const DATE_TIME = new Intl.DateTimeFormat("en-GB", {
  weekday: "short",
  day: "numeric",
  month: "short",
  year: "numeric",
  hour: "2-digit",
  minute: "2-digit",
  timeZone: "UTC",
  timeZoneName: "short",
});

/**
 * `Sat 6 Dec 2026, 13:00 UTC`. The question is written to the chain once and
 * read everywhere, so its deadline is stated with the year and in the one zone
 * every node agrees on.
 */
export function formatCloseTime(ms: number): string {
  return formattableDate(ms, DATE_TIME) ?? "an unknown time";
}

/** `6 Dec 2026`, the day form a fixture question and its rule both use. */
export function formatDay(ms: number): string {
  return formattableDate(ms, DATE_ONLY) ?? "an unknown date";
}

/**
 * A date the formatter can actually print. A huge block height reads back as a
 * millisecond value past the Date range, and `Intl` throws on an invalid date,
 * so the range is checked here rather than at every call site.
 */
function formattableDate(ms: number, formatter: Intl.DateTimeFormat): string | null {
  if (!Number.isFinite(ms)) return null;
  const at = new Date(ms);
  if (Number.isNaN(at.getTime())) return null;
  return formatter.format(at);
}

/**
 * Short address form for a question that names a wallet. The full address is
 * always kept: a shortened one hides the subject from every reader who is not
 * the creator, and the chain settles against the full string.
 */
function walletWords(address: string, ownWallet: boolean): string {
  const named = address.trim();
  if (!named) return ownWallet ? "your wallet" : "a wallet";
  return ownWallet ? `your wallet (${named})` : named;
}

export type MarketDraft =
  | {
      kind: "price_above";
      symbol: string;
      /** Dollars as typed, e.g. `40000` or `40000.50`. */
      priceUsd: string;
      closeMs: number;
    }
  | {
      kind: "match_win";
      matchId: string;
      closeMs: number;
      leg: "home" | "draw" | "away";
      /** When the fixture is played, so the question names the match day. */
      kickoffMs?: number;
      /** Club names off the fixture feed. The id's own tokens are abbreviations,
       *  so a fixture the feed knows about always speaks for the question. */
      names?: { home: string; away: string };
    }
  | {
      kind: "balance" | "wrapped_balance";
      target: string;
      ownWallet: boolean;
      amount: string;
      closeMs: number;
    }
  | { kind: "supply" | "wrapped_supply"; amount: string; closeMs: number }
  | { kind: "gov_passes" | "gov_denied"; proposalId: string; closeMs: number }
  | { kind: "valset_count"; amount: string; closeMs: number }
  | { kind: "external_report"; realmPath: string; predicate: string; closeMs: number };

/** A dollar figure with two decimals removed when they are zero. */
function dollars(quote: string): string {
  const [whole = "", fraction = ""] = quote.replace(/,/g, "").split(".");
  if (!/^[0-9]+$/.test(whole)) return "an amount";
  const padded = fraction.padEnd(2, "0").slice(0, 2);
  if (!/^[0-9]{2}$/.test(padded)) return "an amount";
  const value = groupThousands(BigInt(whole));
  return padded === "00" ? `$${value}` : `$${value}.${padded}`;
}

/**
 * A whole-number amount in words, or a neutral phrase while it is still being
 * typed. Every amount field is free text, so a half-typed value must never
 * reach `BigInt` and take the dialog down with it.
 */
function tokenWords(amount: string): string {
  const value = amount.trim();
  return /^[0-9]+$/.test(value) ? groupThousands(BigInt(value)) : "an amount";
}

/**
 * Supply drafts carry base units, the unit the chain stores, so a GNOT figure
 * is read through the same formatter the market page uses.
 */
function baseUnitWords(amount: string): string {
  const value = amount.trim();
  return /^[0-9]+$/.test(value) ? formatUgnot(BigInt(value)) : "an amount";
}

/** Wugnot is the integer the chain stores; never call it a whole GNOT. */
function wugnotWords(amount: string): string {
  const value = amount.trim();
  return /^[0-9]+$/.test(value) ? formatWugnot(BigInt(value)) : "an amount";
}

/** The same wugnot figure in GNOT, so the unit cannot be read as 1e6 too big. */
function wugnotGnotWords(amount: string): string | null {
  const value = amount.trim();
  return /^[0-9]+$/.test(value) ? formatWugnotInGnot(BigInt(value)) : null;
}

/** `100 wugnot (0.0001 GNOT)`, or just the base unit while it is half typed. */
export function wrappedAmountWords(amount: string): string {
  const worth = wugnotGnotWords(amount);
  return worth ? `${wugnotWords(amount)} (${worth})` : wugnotWords(amount);
}

/** Fixture lists carry the governing letters a bettor never says, so the draft drops them. */
function tidyTeams(teams: { home: string; away: string } | null) {
  return teams ? { home: clubDisplay(teams.home), away: clubDisplay(teams.away) } : null;
}

function competitionWords(matchId: string): string {
  const parts = splitMatchId(matchId);
  if (!parts) return "";
  return COMPETITION_LABELS[parts.competition] ?? parts.competition.toUpperCase();
}

/** The headline a bettor reads on a card and in the confirm step. */
export function draftQuestion(draft: MarketDraft): string {
  switch (draft.kind) {
    case "price_above":
      return `Will the Vinalize ${draft.symbol} feed price be at least ${dollars(draft.priceUsd)} at settlement on or after ${formatCloseTime(draft.closeMs)}? No price on record refunds.`;
    case "match_win": {
      const teams = tidyTeams(draft.names ?? parseMatchId(draft.matchId));
      const when = formatDay(draft.kickoffMs ?? draft.closeMs);
      const competition = competitionWords(draft.matchId);
      const inMatch = competition ? `in their ${competition} match` : "in their match";
      if (!teams) {
        if (draft.leg === "draw") return `Will the match on ${when} end in a draw? No result refunds.`;
        const side = draft.leg === "home" ? "home" : "away";
        return `Will the ${side} side win ${inMatch} on ${when}? A draw is NO; no result refunds.`;
      }
      if (draft.leg === "draw") {
        return `Will ${teams.home} and ${teams.away} draw ${inMatch} on ${when}? No result refunds.`;
      }
      const winner = draft.leg === "home" ? teams.home : teams.away;
      const loser = draft.leg === "home" ? teams.away : teams.home;
      return `Will ${winner} beat ${loser} ${inMatch} on ${when}? A draw is NO; no result refunds.`;
    }
    case "balance":
      return `Will ${walletWords(draft.target, draft.ownWallet)} hold at least ${draft.amount.trim() || "an amount"} GNOT in bank balance at settlement on or after ${formatCloseTime(draft.closeMs)}?`;
    case "wrapped_balance":
      return `Will ${walletWords(draft.target, draft.ownWallet)} hold at least ${wrappedAmountWords(draft.amount)} at settlement on or after ${formatCloseTime(draft.closeMs)}?`;
    case "supply":
      return `Will total GNOT supply be at least ${baseUnitWords(draft.amount)} GNOT at settlement on or after ${formatCloseTime(draft.closeMs)}?`;
    case "wrapped_supply":
      return `Will total wrapped GNOT supply be at least ${wrappedAmountWords(draft.amount)} at settlement on or after ${formatCloseTime(draft.closeMs)}?`;
    case "gov_passes":
      return `Will GovDAO proposal #${draft.proposalId.trim() || "?"} show accepted at settlement on or after ${formatCloseTime(draft.closeMs)}? Open or missing refunds.`;
    case "gov_denied":
      return `Will GovDAO proposal #${draft.proposalId.trim() || "?"} show denied at settlement on or after ${formatCloseTime(draft.closeMs)}? Open or missing refunds.`;
    case "valset_count":
      return `Will the active validator set have at least ${tokenWords(draft.amount)} members at settlement on or after ${formatCloseTime(draft.closeMs)}?`;
    case "external_report":
      return `Will ${realmTail(draft.realmPath)} report ${draft.predicate.trim() || "yes"} at settlement on or after ${formatCloseTime(draft.closeMs)}? A realm that never reports refunds.`;
  }
}

export function realmTail(path: string): string {
  const segments = path.split("/").filter(Boolean);
  return segments[segments.length - 1] ?? path;
}

/**
 * A realm's own word, shown the way a person writes a name. The chain stores the
 * path, so every surface that quotes the stored text runs it through here.
 */
export function realmWords(tail: string): string {
  return tail
    .split(/[_\s-]+/)
    .filter(Boolean)
    .map((word) => `${word.charAt(0).toUpperCase()}${word.slice(1)}`)
    .join(" ");
}

/**
 * The settlement sentence. It always names the refund case, because a bettor
 * deciding between two sides needs to know when nobody wins.
 */
export function draftRule(draft: MarketDraft): string {
  switch (draft.kind) {
    case "price_above":
      return `YES if the Vinalize ${draft.symbol} feed price is at least ${dollars(draft.priceUsd)} when the market settles. A coin with no price on record refunds every bet.`;
    case "match_win": {
      const teams = tidyTeams(draft.names ?? parseMatchId(draft.matchId));
      const result = !teams
        ? "the recorded result matches this option"
        : draft.leg === "draw"
          ? `${teams.home} and ${teams.away} finish level`
          : draft.leg === "home"
            ? `${teams.home} beat ${teams.away}`
            : `${teams.away} beat ${teams.home}`;
      return `YES if ${result}. A match whose result is never recorded refunds every bet.`;
    }
    case "balance":
      return `YES if ${walletWords(draft.target, draft.ownWallet)} holds at least ${draft.amount.trim() || "an amount"} GNOT in bank balance when the market settles.`;
    case "wrapped_balance":
      return `YES if ${walletWords(draft.target, draft.ownWallet)} holds at least ${wrappedAmountWords(draft.amount)} when the market settles.`;
    case "supply":
      return `YES if total GNOT supply is at least ${baseUnitWords(draft.amount)} GNOT when the market settles.`;
    case "wrapped_supply":
      return `YES if total wrapped GNOT supply is at least ${wrappedAmountWords(draft.amount)} when the market settles.`;
    case "gov_passes":
      return `YES when GovDAO shows proposal #${draft.proposalId.trim() || "?"} as accepted.`;
    case "gov_denied":
      return `YES when GovDAO shows proposal #${draft.proposalId.trim() || "?"} as denied.`;
    case "valset_count":
      return `YES if the active validator set has at least ${tokenWords(draft.amount)} members when the market settles.`;
    case "external_report":
      return `YES when ${realmTail(draft.realmPath)} reports ${draft.predicate.trim() || "yes"}. A realm that never reports refunds every bet.`;
  }
}

/**
 * A warning about a question, not a verdict. The text is stored alone on chain,
 * so every ambiguity here is one a reader would have to settle by guessing.
 * The dialog decides which codes it can prove wrong and refuse; the rest are
 * shown quietly.
 */
export type QuestionLintCode =
  | "unit_mismatch"
  | "above_not_at_least"
  | "date_missing_year"
  | "date_missing_utc"
  | "close_after_event"
  | "truncated_address"
  | "vague_subject";

export type QuestionLint = { code: QuestionLintCode; message: string };

/** Kinds that settle on `value >= threshold`, so "above" would be a lie. */
const AT_LEAST_KINDS: ReadonlySet<MarketDraft["kind"]> = new Set([
  "price_above",
  "balance",
  "wrapped_balance",
  "supply",
  "wrapped_supply",
  "valset_count",
]);

type UnitClaim = { value: number; unit: "gnot" | "wugnot"; text: string };

function numeric(amount: string): number | null {
  const value = amount.trim();
  return /^[0-9]+(?:\.[0-9]+)?$/.test(value) ? Number(value) : null;
}

/** Every `number unit` pair a reader could take as a threshold. */
function unitClaims(text: string): UnitClaim[] {
  const claims: UnitClaim[] = [];
  const pattern = /([0-9][0-9,]*(?:\.[0-9]+)?)\s*(wugnot|wrapped\s+GNOT|GNOT)\b/gi;
  for (const match of text.matchAll(pattern)) {
    const value = Number(match[1].replace(/,/g, ""));
    if (!Number.isFinite(value)) continue;
    claims.push({
      value,
      unit: match[2].toLowerCase().startsWith("wugnot") ? "wugnot" : "gnot",
      text: `${match[1]} ${match[2]}`,
    });
  }
  return claims;
}

/** What the stored threshold is worth in each unit the text might name. */
function expectedUnits(draft: MarketDraft): { gnot: number | null; wugnot: number | null } {
  switch (draft.kind) {
    case "balance":
      return { gnot: numeric(draft.amount), wugnot: null };
    case "wrapped_balance":
    case "wrapped_supply": {
      const wugnot = numeric(draft.amount);
      return { gnot: wugnot === null ? null : wugnot / 1_000_000, wugnot };
    }
    case "supply": {
      const baseUnits = numeric(draft.amount);
      return { gnot: baseUnits === null ? null : baseUnits / 1_000_000, wugnot: null };
    }
    default:
      return { gnot: null, wugnot: null };
  }
}

function sameValue(left: number, right: number): boolean {
  return Math.abs(left - right) <= Math.max(1e-9, Math.abs(right) * 1e-9);
}

export function lintQuestion(text: string, draft: MarketDraft): QuestionLint[] {
  const value = text.trim();
  if (!value) return [];
  const warnings: QuestionLint[] = [];
  const add = (code: QuestionLintCode, message: string) => {
    if (!warnings.some((warning) => warning.code === code)) warnings.push({ code, message });
  };

  // The number in the text must agree with the integer the realm stores, in the
  // same unit. A wrapped figure may be written as wugnot or as its GNOT worth.
  const expected = expectedUnits(draft);
  for (const claim of unitClaims(value)) {
    if (claim.unit === "gnot") {
      if (expected.gnot === null) {
        if (expected.wugnot !== null) {
          add(
            "unit_mismatch",
            `This market stores wugnot: ${claim.text} is not the GNOT figure the chain compares.`,
          );
        }
        continue;
      }
      if (!sameValue(claim.value, expected.gnot)) {
        add(
          "unit_mismatch",
          `The text says ${claim.text} but the chain compares ${formatUgnot(BigInt(Math.round(expected.gnot * 1_000_000)))} GNOT.`,
        );
      }
    } else {
      if (expected.wugnot === null) {
        add(
          "unit_mismatch",
          `The text says ${claim.text} but this market counts GNOT, not wugnot.`,
        );
        continue;
      }
      if (!sameValue(claim.value, expected.wugnot)) {
        add(
          "unit_mismatch",
          `The text says ${claim.text} but the chain compares ${formatWugnot(BigInt(Math.round(expected.wugnot)))}.`,
        );
      }
    }
  }

  if (AT_LEAST_KINDS.has(draft.kind) && /\b(above|over|exceeds?|exceeded)\b/i.test(value)) {
    add(
      "above_not_at_least",
      `The realm resolves YES at "at least" the threshold. "Above" would make exactly the threshold lose.`,
    );
  }

  const MONTH = "jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec";
  const hasDateWords =
    new RegExp(`\\b\\d{1,2}\\s+(?:${MONTH})\\b`, "i").test(value) ||
    new RegExp(`\\b(?:${MONTH})[a-z]*\\s+\\d{1,2}\\b`, "i").test(value) ||
    /\b\d{4}-\d{2}-\d{2}\b/.test(value) ||
    /\b\d{1,2}:\d{2}\b/.test(value);
  const hasClock = /\b\d{1,2}:\d{2}\b/.test(value);
  if (hasDateWords && !/\b(?:19|20)\d{2}\b/.test(value)) {
    add("date_missing_year", "The date has no year. Add it so the deadline cannot repeat next year.");
  }
  if (hasClock && !/\bUTC\b/.test(value)) {
    add("date_missing_utc", "The time has no zone. Add UTC, the clock the chain uses.");
  }

  if (draft.kind === "match_win" && draft.kickoffMs !== undefined && draft.closeMs > draft.kickoffMs) {
    add(
      "close_after_event",
      "The market closes after kickoff, so bets can still be placed once the result is known.",
    );
  }

  if (
    (draft.kind === "balance" || draft.kind === "wrapped_balance") &&
    /(?:…|\.\.\.)/.test(value)
  ) {
    add(
      "truncated_address",
      "The address is shortened. A reader cannot check the subject; show the full address.",
    );
  }

  if (/\bpass(?:es|ed)?\b/i.test(value)) {
    add("vague_subject", `"pass" is not a GovDAO status. Say "accepted" or "denied".`);
  }
  if (draft.kind === "external_report" && /\breports?\s+yes\b/i.test(value)) {
    const predicate = draft.predicate.trim().toLowerCase();
    if (predicate === "" || predicate === "yes" || predicate === "no") {
      add(
        "vague_subject",
        `"report yes" does not name what is measured. Name what the realm must return.`,
      );
    }
  }
  if (/\btokens?\b/i.test(value)) {
    add("vague_subject", `"tokens" is not a chain unit. Say "wugnot" or "GNOT".`);
  }

  return warnings;
}

/** The three options a fixture offers, in the order a sportsbook lists them. */
export const MATCH_LEGS = [
  { leg: "home", label: "Home win" },
  { leg: "draw", label: "Draw" },
  { leg: "away", label: "Away win" },
] as const;

export type MatchLeg = (typeof MATCH_LEGS)[number]["leg"];

export function legLabel(leg: MatchLeg): string {
  return MATCH_LEGS.find((option) => option.leg === leg)?.label ?? "Draw";
}

/** What a creator picks first. Four doors, each one a kind of question. */
export type CreateTopic = "price" | "match" | "fact" | "realm";

export const TOPIC_OPTIONS: readonly { value: CreateTopic; label: string; note: string }[] = [
  { value: "price", label: "Crypto price", note: "Above or below a level, at a time you set" },
  { value: "match", label: "Football match", note: "Home win, draw, or away win" },
  { value: "fact", label: "On-chain fact", note: "Balances, validators, a DAO vote" },
  { value: "realm", label: "Any realm", note: "A yes from any realm you choose" },
];

/** The plain-language list behind the on-chain fact kinds. */
export type FactOption =
  | "my_balance"
  | "other_balance"
  | "my_wrapped"
  | "wrapped_supply"
  | "validators"
  | "gov";

/** Wrapped metrics are exact but technical, so they sit behind a disclosure. */
export type FactGroup = "default" | "advanced";

export const FACT_OPTIONS: readonly {
  value: FactOption;
  label: string;
  amountLabel: string;
  defaultAmount: string;
  unit: string;
  group: FactGroup;
}[] = [
  {
    value: "my_balance",
    label: "Your wallet holds GNOT",
    amountLabel: "Amount held",
    defaultAmount: "250",
    unit: "GNOT",
    group: "default",
  },
  {
    value: "other_balance",
    label: "Another wallet holds GNOT",
    amountLabel: "Amount held",
    defaultAmount: "250",
    unit: "GNOT",
    group: "default",
  },
  {
    value: "validators",
    label: "Network validators",
    amountLabel: "Validator count",
    defaultAmount: "60",
    unit: "validators",
    group: "default",
  },
  {
    value: "gov",
    label: "A GovDAO vote",
    amountLabel: "",
    defaultAmount: "",
    unit: "",
    group: "default",
  },
  {
    value: "my_wrapped",
    label: "Your wrapped GNOT balance",
    amountLabel: "Wugnot held",
    defaultAmount: "100",
    unit: "wugnot",
    group: "advanced",
  },
  {
    value: "wrapped_supply",
    label: "Total wrapped GNOT supply",
    amountLabel: "Wugnot supply",
    defaultAmount: "1000",
    unit: "wugnot",
    group: "advanced",
  },
];

/**
 * The kinds the create flow can produce. Native supply is deliberately absent:
 * GNOT supply is effectively constant, so a supply market is always YES.
 */
export const CREATABLE_KINDS: readonly MarketDraft["kind"][] = [
  "price_above",
  "match_win",
  "balance",
  "wrapped_balance",
  "wrapped_supply",
  "valset_count",
  "gov_passes",
  "gov_denied",
  "external_report",
];

/** A GovDAO market needs both directions, and they read as two questions. */
export const GOV_DIRECTIONS = [
  { value: "gov_passes", label: "Accepted" },
  { value: "gov_denied", label: "Denied" },
] as const;

/** Quick close choices, in minutes from now. */
export const CLOSE_PRESETS: readonly { label: string; minutes: number }[] = [
  { label: "1 hour", minutes: 60 },
  { label: "6 hours", minutes: 360 },
  { label: "1 day", minutes: 1440 },
  { label: "3 days", minutes: 4320 },
];

/** The two competitions the relayer files results for. Keys are match-id prefixes. */
export const COMPETITION_LABELS: Record<string, string> = {
  epl: "Premier League",
  ucl: "Champions League",
};

/** A `datetime-local` value `minutes` from now, in the browser's own clock. */
export function dateTimeLocalValue(minutes: number): string {
  const at = new Date(Date.now() + minutes * 60_000);
  const pad = (value: number) => String(value).padStart(2, "0");
  return `${at.getFullYear()}-${pad(at.getMonth() + 1)}-${pad(at.getDate())}T${pad(
    at.getHours(),
  )}:${pad(at.getMinutes())}`;
}
