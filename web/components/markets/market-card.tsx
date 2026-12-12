import Link from "next/link";
import { Badge } from "@/components/ui/badge";
import { buttonStyles } from "@/components/ui/button";
import { MatchFixtureTitle, MatchOptionList } from "@/components/markets/match-fixture";
import { ProbabilityBar } from "@/components/markets/probability-bar";
import { cn } from "@/lib/cn";
import { closeStatus, formatBlockDistance, formatUgnot } from "@/lib/format";
import { CLOSING_SOON_BLOCKS } from "@/lib/habits";
import { calculateOdds } from "@/lib/math";
import {
  canSettle,
  fixtureKeyOf,
  fixtureView,
  marketCategory,
  marketQuestion,
  marketStatusWord,
  matchOptions,
  type FixtureNamesLookup,
  type Market,
} from "@/lib/market";

/** Every option of a fixture as one card, so three legs never read as three bets. */
function FixtureCard({
  market,
  options,
  agentActive,
  currentHeight,
  namesFor,
}: {
  market: Market;
  options: ReturnType<typeof matchOptions>;
  agentActive: boolean;
  currentHeight: bigint;
  namesFor: FixtureNamesLookup | null;
}) {
  const key = fixtureKeyOf(market) ?? "";
  const view = fixtureView(key, namesFor?.(key) ?? null);
  const staked = options.reduce(
    (total, option) => total + option.market.yesPoolUgnot + option.market.noPoolUgnot,
    0n,
  );
  const bets = options.reduce((total, option) => total + option.market.activityCount, 0);
  const timing = timingHint(
    options.map((option) => option.market),
    currentHeight,
  );

  return (
    <article
      data-testid="market-card"
      data-fixture={view.key}
      className="border-b border-line py-6 first:pt-2"
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <MatchFixtureTitle view={view} />
        <div className="flex flex-wrap items-center gap-2">
          {agentActive ? <Badge variant="agent">Vinalize Agent</Badge> : null}
          <Badge variant="outline">{`${options.length} of 3 options`}</Badge>
          {timing ? <Badge variant="neutral">{timing}</Badge> : null}
        </div>
      </div>

      <MatchOptionList
        options={options.map((option) => ({ ...option, selected: false }))}
        title="Pick a result"
        titleAs="h3"
        className="mt-4"
      />

      <dl className="mt-4 grid grid-cols-2 gap-4 border-t border-line pt-4 text-xs">
        <div>
          <dt className="text-muted">Total staked</dt>
          <dd className="mt-1 font-mono tabular-nums text-ink">{formatUgnot(staked)} GNOT</dd>
        </div>
        <div>
          <dt className="text-muted">Bets placed</dt>
          <dd className="mt-1 font-mono tabular-nums text-ink">{bets}</dd>
        </div>
      </dl>
    </article>
  );
}

/**
 * The one timing chip a card shows, if any: a market waiting to settle
 * outranks one that is merely closing soon, and the soonest close wins among
 * several. Unknown height shows nothing rather than a guessed countdown.
 */
function timingHint(markets: readonly Market[], currentHeight: bigint): string | null {
  if (currentHeight <= 0n) {
    return null;
  }
  let soonest: bigint | null = null;
  for (const market of markets) {
    if (market.status !== "open") {
      continue;
    }
    if (currentHeight >= market.closeHeight) {
      return "Ready to settle";
    }
    const remaining = market.closeHeight - currentHeight;
    if (remaining <= CLOSING_SOON_BLOCKS && (soonest === null || remaining < soonest)) {
      soonest = remaining;
    }
  }
  return soonest === null ? null : `Closes in ${formatBlockDistance(soonest)}`;
}

export function MarketCard({
  market,
  legs = [],
  agentActive = false,
  currentHeight = 0n,
  namesFor = null,
}: {
  market: Market;
  /** The legs of this fixture, from marketCardGroups. Empty for any other market. */
  legs?: Market[];
  agentActive?: boolean;
  currentHeight?: bigint;
  /** Club names from a fixture list, once one is wired up. */
  namesFor?: FixtureNamesLookup | null;
}) {
  const options = matchOptions(legs.length > 0 ? legs : [market], market, namesFor);
  if (options.length > 0) {
    return (
      <FixtureCard
        market={market}
        options={options}
        agentActive={agentActive}
        currentHeight={currentHeight}
        namesFor={namesFor ?? null}
      />
    );
  }

  const [yesBps] = calculateOdds(market.yesPoolUgnot, market.noPoolUgnot);
  const question = marketQuestion(market, namesFor ?? null);
  const settling = canSettle(market, currentHeight);
  // The badge already says Settling and the action says Settle market, so the
  // timing chip would only repeat them; the timing row keeps the close words.
  const timing = settling ? null : timingHint([market], currentHeight);
  const outcomeVariant =
    market.status === "resolved" && market.outcome === "yes"
      ? "yes"
      : market.status === "resolved" && market.outcome === "no"
        ? "no"
        : "neutral";

  return (
    <article data-testid="market-card" className="border-b border-line py-6 first:pt-2">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <Link
          href={`/market/${market.id}`}
          className="max-w-2xl text-base font-medium leading-6 text-ink hover:underline"
        >
          {question}
        </Link>
        <div className="flex flex-wrap items-center gap-2">
          {agentActive ? <Badge variant="agent">Vinalize Agent</Badge> : null}
          <Badge variant={outcomeVariant}>{marketStatusWord(market, currentHeight)}</Badge>
          {timing ? <Badge variant="neutral">{timing}</Badge> : null}
        </div>
      </div>

      <p className="mt-2 text-xs text-muted">{marketCategory(market)}</p>

      {market.totalPoolUgnot > 0n ? (
        <ProbabilityBar yesBps={yesBps} compact />
      ) : (
        <p className="mt-3 text-xs text-muted">No bets yet</p>
      )}

      <dl className="mt-4 grid grid-cols-2 gap-4 border-t border-line pt-4 text-xs">
        <div>
          <dt className="text-muted">Total pool</dt>
          <dd className="mt-1 font-mono tabular-nums text-ink">
            {formatUgnot(market.totalPoolUgnot)} GNOT
          </dd>
        </div>
        {currentHeight > 0n ? (
          <div>
            <dt className="text-muted">Timing</dt>
            <dd className="mt-1 text-ink">
              {closeStatus(market.closeHeight, currentHeight)}
            </dd>
          </div>
        ) : null}
      </dl>

      {market.status === "open" ? (
        settling ? (
          <Link
            href={`/market/${market.id}`}
            className={cn(buttonStyles({ variant: "ghost", size: "sm" }), "mt-5 min-h-11")}
          >
            Settle market
          </Link>
        ) : (
          <div className="mt-5 flex flex-wrap gap-2">
            <Link
              href={`/market/${market.id}?side=yes`}
              aria-label={`YES on ${question}`}
              className={cn(buttonStyles({ variant: "yes", size: "sm" }), "min-h-11")}
            >
              YES
            </Link>
            <Link
              href={`/market/${market.id}?side=no`}
              aria-label={`NO on ${question}`}
              className={cn(buttonStyles({ variant: "no", size: "sm" }), "min-h-11")}
            >
              NO
            </Link>
          </div>
        )
      ) : (
        <Link
          href={`/market/${market.id}`}
          className={cn(buttonStyles({ variant: "secondary", size: "sm" }), "min-h-11")}
        >
          View market
        </Link>
      )}
    </article>
  );
}
