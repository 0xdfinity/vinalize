import { ADDRESS_FORMAT } from "@/lib/config";
import { groupThousands } from "@/lib/match-id";
import { MAX_INT64 } from "@/lib/math";

export type ResolverKind =
  | "balance"
  | "wrapped_balance"
  | "supply"
  | "wrapped_supply"
  | "gov_passes"
  | "gov_denied"
  | "valset_count"
  | "price_above"
  | "match_win"
  | "external_report";
export type ResolverUnit = "ugnot" | "wugnot" | "gov" | "validators" | "scaled" | "outcome" | "realm";

/** Realm package paths live under gno.land/r/ and are lowercase. */
export const REALM_PATH_FORMAT = /^gno\.land\/r\/[a-z0-9_-]+(?:\/[a-z0-9_-]+)+$/;

export function isRealmPath(value: string): boolean {
  return REALM_PATH_FORMAT.test(value.trim());
}

export const RESOLVER_OPTIONS: readonly {
  value: ResolverKind;
  label: string;
  unit: ResolverUnit;
  needsTarget: boolean;
  defaultAmount: string;
}[] = [
  {
    value: "balance",
    label: "GNOT balance",
    unit: "ugnot",
    needsTarget: true,
    defaultAmount: "1000000",
  },
  {
    value: "wrapped_balance",
    label: "Wrapped GNOT balance (wugnot)",
    unit: "wugnot",
    needsTarget: true,
    defaultAmount: "1",
  },
  {
    value: "supply",
    label: "GNOT total supply",
    unit: "ugnot",
    needsTarget: false,
    defaultAmount: "1000000",
  },
  {
    value: "wrapped_supply",
    label: "Wrapped GNOT total supply (wugnot)",
    unit: "wugnot",
    needsTarget: false,
    defaultAmount: "1",
  },
  {
    value: "gov_passes",
    label: "GovDAO proposal passes",
    unit: "gov",
    needsTarget: false,
    defaultAmount: "1",
  },
  {
    value: "gov_denied",
    label: "GovDAO proposal denied",
    unit: "gov",
    needsTarget: false,
    defaultAmount: "1",
  },
  {
    value: "valset_count",
    label: "Validator count",
    unit: "validators",
    needsTarget: false,
    defaultAmount: "50",
  },
  {
    value: "price_above",
    label: "Crypto price above",
    unit: "scaled",
    needsTarget: true,
    defaultAmount: "10000000",
  },
  {
    value: "match_win",
    label: "Match result",
    unit: "outcome",
    needsTarget: true,
    defaultAmount: "0",
  },
  {
    value: "external_report",
    label: "Any realm",
    unit: "realm",
    needsTarget: true,
    defaultAmount: "0",
  },
];

export const RESOLVER_KINDS: readonly ResolverKind[] = RESOLVER_OPTIONS.map(
  (option) => option.value,
);
export const RESOLVER_UNITS: readonly ResolverUnit[] = [
  ...new Set(RESOLVER_OPTIONS.map((option) => option.unit)),
];

export const GOV_PROPOSAL_ID_MAX = 999_999;
export const VALSET_COUNT_MAX = 1_000;
/**
 * The house feed quotes prices in cents, so dollar inputs are stored at this
 * scale. Verified 2026-12-05 against the live feed realm: GetPrice("BTC")
 * answered (4459250 int64, 2 uint8).
 */
export const FEED_PRICE_DECIMALS = 2;

/** Feed price units (whole cents) rendered as a dollar amount. */
export function formatFeedPrice(units: bigint): string {
  const scale = 10n ** BigInt(FEED_PRICE_DECIMALS);
  const whole = units / scale;
  const fraction = units % scale;
  if (fraction === 0n) {
    return `$${groupThousands(whole)}`;
  }
  return `$${groupThousands(whole)}.${fraction.toString().padStart(FEED_PRICE_DECIMALS, "0")}`;
}

/**
 * Symbols the live feed publishes. Keep in step with RELAYER_SYMBOLS in
 * relayer/src/config.ts; a market on anything else can never settle.
 */
export const FEED_SYMBOLS = ["BTC", "ETH", "SOL", "XRP", "DOGE", "BNB"] as const;

const GOV_PROPOSAL_ID_FORMAT = /^[1-9][0-9]{0,5}$/;
const PRICE_SYMBOL_FORMAT = /^[A-Z0-9]{1,16}$/;
const FEED_MATCH_ID_FORMAT = /^[a-z0-9-]{4,64}$/;
const FEED_OUTCOME_FORMAT = /^[a-z-]{1,32}$/;
const MATCH_TARGET_FORMAT = /^([a-z0-9-]{4,64}):([a-z-]{1,32})$/;
const USD_QUOTE_FORMAT = /^\d+(?:\.\d{1,2})?$/;

export function resolverOption(kind: ResolverKind) {
  const option = RESOLVER_OPTIONS.find((candidate) => candidate.value === kind);
  if (!option) {
    throw new Error("Unsupported resolver");
  }
  return option;
}

export function resolverUnit(kind: ResolverKind): ResolverUnit {
  return resolverOption(kind).unit;
}

export function resolverNeedsTarget(kind: ResolverKind): boolean {
  return resolverOption(kind).needsTarget;
}

export function isGovResolverKind(kind: ResolverKind): boolean {
  return kind === "gov_passes" || kind === "gov_denied";
}

export function isGovProposalId(value: string): boolean {
  return GOV_PROPOSAL_ID_FORMAT.test(value);
}

export function isValsetCount(amount: bigint): boolean {
  return amount >= 1n && amount <= BigInt(VALSET_COUNT_MAX);
}

export function isFeedMatchId(value: string): boolean {
  return FEED_MATCH_ID_FORMAT.test(value.trim());
}

export function isFeedOutcome(value: string): boolean {
  return FEED_OUTCOME_FORMAT.test(value.trim());
}

export function splitMatchTarget(target: string): { matchId: string; outcome: string } | null {
  const parts = MATCH_TARGET_FORMAT.exec(target);
  if (!parts) return null;
  return { matchId: parts[1], outcome: parts[2] };
}

export function usdToFeedUnits(quote: string): bigint | null {
  const value = quote.trim();
  if (!USD_QUOTE_FORMAT.test(value)) return null;
  const [whole, fraction = ""] = value.split(".");
  const scale = 10n ** BigInt(FEED_PRICE_DECIMALS);
  const units = BigInt(whole) * scale + BigInt(fraction.padEnd(FEED_PRICE_DECIMALS, "0"));
  return units > 0n ? units : null;
}

export type ResolverTargetMode =
  | "address"
  | "proposal"
  | "symbol"
  | "match"
  | "realm"
  | "none";
export type ResolverAmountMode = "ugnot" | "wugnot" | "validators" | "usd" | "none";

export function resolverTargetMode(kind: ResolverKind): ResolverTargetMode {
  if (kind === "balance" || kind === "wrapped_balance") {
    return "address";
  }
  if (isGovResolverKind(kind)) {
    return "proposal";
  }
  if (kind === "price_above") {
    return "symbol";
  }
  if (kind === "match_win") {
    return "match";
  }
  if (kind === "external_report") {
    return "realm";
  }
  return "none";
}

export function resolverAmountMode(kind: ResolverKind): ResolverAmountMode {
  switch (kind) {
    case "balance":
    case "supply":
      return "ugnot";
    case "wrapped_balance":
    case "wrapped_supply":
      return "wugnot";
    case "valset_count":
      return "validators";
    case "price_above":
      return "usd";
    default:
      return "none";
  }
}

const UNIT_LABEL: Record<ResolverUnit, string> = {
  ugnot: "GNOT base units",
  wugnot: "wugnot",
  gov: "GovDAO proposal",
  validators: "validators",
  scaled: "feed price",
  outcome: "feed result",
  realm: "realm getter",
};

export function resolverUnitLabel(kind: ResolverKind): string {
  return UNIT_LABEL[resolverUnit(kind)];
}

export function resolverDefaultAmount(kind: ResolverKind): string {
  return resolverOption(kind).defaultAmount;
}

const UNIT_HINT: Record<ResolverUnit, string> = {
  ugnot: "Enter whole base units. 1000000 equals 1 GNOT.",
  wugnot: "Enter whole wugnot (base units). 1 wugnot = 0.000001 GNOT.",
  gov: "Proposal number on GovDAO",
  validators: "Count of validators required",
  scaled: "Enter the price in dollars. It is stored in cents.",
  outcome: "Pick the result the feed must report.",
  realm: "Pick a getter from the realm",
};

export function resolverHint(kind: ResolverKind): string {
  return UNIT_HINT[resolverUnit(kind)];
}

export function resolverInputLabel(kind: ResolverKind): string {
  if (isGovResolverKind(kind)) {
    return "Proposal ID";
  }
  if (kind === "valset_count") {
    return "Validator threshold";
  }
  if (kind === "price_above") {
    return "Price above (USD)";
  }
  if (kind === "match_win") {
    return "Expected outcome";
  }
  if (kind === "external_report") {
    return "Expected value";
  }
  return `Threshold (${resolverUnitLabel(kind)})`;
}

export function isResolverTargetValid(kind: ResolverKind, target: string): boolean {
  switch (kind) {
    case "balance":
    case "wrapped_balance":
      return ADDRESS_FORMAT.test(target);
    case "gov_passes":
    case "gov_denied":
      return GOV_PROPOSAL_ID_FORMAT.test(target);
    case "price_above":
      return PRICE_SYMBOL_FORMAT.test(target);
    case "match_win":
      return splitMatchTarget(target) !== null;
    case "external_report":
      return isRealmPath(target);
    default:
      return target === "";
  }
}

export function isResolverThresholdValid(kind: ResolverKind, amount: bigint): boolean {
  if (isGovResolverKind(kind) || kind === "external_report" || kind === "match_win") {
    return amount === 0n;
  }
  if (kind === "valset_count") {
    return isValsetCount(amount);
  }
  return amount >= 1n && amount <= MAX_INT64;
}
