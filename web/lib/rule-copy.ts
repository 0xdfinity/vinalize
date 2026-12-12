import { formatUgnot } from "@/lib/format";
import { groupThousands, parseMatchId, splitMatchId } from "@/lib/match-id";
import { formatDay } from "@/lib/questions";
import { formatFeedPrice, splitMatchTarget } from "@/lib/resolvers";
import type { Market } from "@/lib/market";

/** Every fixture carries this, because an unreported match pays nobody. */
const MISSING_RESULT = "A match whose result is never recorded refunds every bet.";

function realmName(target: string): string {
  const segments = target.split("/").filter((segment) => segment.length > 0);
  return segments[segments.length - 1] ?? target;
}

/**
 * One plain-English sentence per resolver kind, built only from the structured
 * resolver fields. The on-chain wording stays reachable through its own block.
 *
 * `teams` carries the club names a fixture list knows, so the settlement sentence
 * names the same clubs the question above it does. Without it the id's own tokens
 * speak.
 *
 * `realm` is the display name a page chose for the reporting realm. Left out, the
 * sentence quotes the chain's own word, which is what the deployment evidence says.
 */
export function describeRule(
  market: Market,
  teams: { home: string; away: string } | null = null,
  realm: string | null = null,
): string {
  const { kind, target, targetAmount } = market.resolver;
  switch (kind) {
    case "balance":
      return `Yes if this wallet holds at least ${formatUgnot(targetAmount)} GNOT when the market closes.`;
    case "wrapped_balance":
      return `Yes if this wallet holds at least ${groupThousands(targetAmount)} wrapped GNOT when the market closes.`;
    case "supply":
      return `Yes if total GNOT supply is at least ${formatUgnot(targetAmount)} GNOT when the market closes.`;
    case "wrapped_supply":
      return `Yes if total wrapped GNOT supply is at least ${groupThousands(targetAmount)} wrapped GNOT when the market closes.`;
    case "gov_passes":
      return `Yes when GovDAO proposal ${target} is accepted. A proposal that never reaches a decision refunds every bet.`;
    case "gov_denied":
      return `Yes when GovDAO proposal ${target} is denied. A proposal that never reaches a decision refunds every bet.`;
    case "valset_count":
      return `Yes if the chain has at least ${groupThousands(targetAmount)} active validator${targetAmount === 1n ? "" : "s"} when the market closes.`;
    case "price_above":
      return `Yes if ${target} is at or above ${formatFeedPrice(targetAmount)} when the market closes. A coin with no price on record refunds every bet.`;
    case "match_win": {
      const parsed = splitMatchTarget(target);
      const outcome = parsed?.outcome ?? "";
      const named = teams ?? (parsed ? parseMatchId(parsed.matchId) : null);
      // A fixture id carries the day it is played, which is the condition itself,
      // so the sentence reads the same way the question above it does.
      const date = parsed ? splitMatchId(parsed.matchId)?.date : undefined;
      const when = date ? `on ${formatDay(Date.parse(`${date}T00:00:00Z`))}` : "when the market closes";
      if (outcome === "draw") {
        return named
          ? `Yes if ${named.home} and ${named.away} draw ${when}. ${MISSING_RESULT}`
          : `Yes if the match ends in a draw ${when}. ${MISSING_RESULT}`;
      }
      if (outcome === "home" || outcome === "away") {
        if (!named) {
          return `${outcome === "home" ? "Yes if the home side wins" : "Yes if the away side wins"} ${when}. ${MISSING_RESULT}`;
        }
        const winner = outcome === "home" ? named.home : named.away;
        const loser = outcome === "home" ? named.away : named.home;
        return `Yes if ${winner} beat ${loser} ${when}. ${MISSING_RESULT}`;
      }
      return `Yes when this result is recorded. ${MISSING_RESULT}`;
    }
    case "external_report":
      return `Yes when ${realm ?? realmName(target)} publishes yes for this market. A realm that never reports refunds every bet.`;
  }
}
