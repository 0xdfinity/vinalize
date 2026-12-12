"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useParams, useSearchParams } from "next/navigation";
import { useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { ExternalLink } from "lucide-react";
import { RelatedPosts } from "@/components/blog/RelatedPosts";
import { ActivityFeed } from "@/components/markets/activity-feed";
import { BettorTag } from "@/components/markets/bettor-tag";
import { MarketLeaderboard } from "@/components/markets/market-leaderboard";
import { MatchFixtureTitle, MatchOptionList } from "@/components/markets/match-fixture";
import { PoolSplitBar } from "@/components/markets/pool-split-bar";
import { ResolutionCondition } from "@/components/markets/resolution-condition";
import {
  opposingSide,
  parseChallenge,
  ShareMarket,
} from "@/components/markets/share-market";
import { TradeTicket } from "@/components/markets/trade-ticket";
import { PriceSparkline } from "@/components/charts/price-sparkline";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { useAdena } from "@/hooks/use-adena";
import { useFixtures } from "@/hooks/use-fixtures";
import {
  useActivity,
  useChainHeight,
  useLeaderboard,
  useMarket,
  useMarkets,
  usePosition,
} from "@/hooks/use-markets";
import { config, explorerTransactionUrl, gnowebRealmUrl } from "@/lib/config";
import { copySideFromSearch } from "@/lib/deep-link";
import { transactionErrorMessage } from "@/lib/errors";
import {
  formatAmountWithUnit,
  marketStatusLine,
  truncateAddress,
} from "@/lib/format";
import { buildPoolSeries } from "@/lib/chart-data";
import type { PriceSample } from "@/lib/price-history";
import { calculateOdds, ugnotToDecimal } from "@/lib/math";
import {
  bettorStandings,
  canSettle,
  externalReportStatus,
  fixtureNamesLookup,
  marketQuestion,
  marketStatusWord,
  matchFixture,
  matchOptionStatus,
  marketSideLabels,
  slipAmountFromSearch,
  type Side,
} from "@/lib/market";

export default function MarketDetailPage() {
  const params = useParams<{ id: string }>();
  const id = typeof params.id === "string" ? params.id : "";
  const wallet = useAdena();
  const queryClient = useQueryClient();
  const search = useSearchParams();
  const searchKey = search?.toString() ?? "";
  const [initialSide, setInitialSide] = useState<Side>(
    () => copySideFromSearch(searchKey) ?? "yes",
  );
  // A sibling option link carries the stake the slip holds, so the hop keeps it.
  const [slipAmount, setSlipAmount] = useState<string>(() => slipAmountFromSearch(searchKey));

  // A challenge link names a bettor and the side they took; the friend is
  // invited to the other side, and a link missing either half is ignored.
  const challenge = useMemo(() => parseChallenge(searchKey), [searchKey]);
  const challengePrefill = useMemo(
    () => (challenge ? { side: opposingSide(challenge.side) } : undefined),
    [challenge],
  );

  // A share from this page is a challenge when the sharer is connected: the
  // friend lands on the market with the sharer's side already named.
  const shareUrl = useMemo(() => {
    const params = new URLSearchParams();
    if (wallet.address) {
      params.set("challenge", wallet.address);
    }
    params.set("side", initialSide);
    return `/market/${id}?${params.toString()}`;
  }, [id, initialSide, wallet.address]);

  const marketQuery = useMarket(id);
  const marketsQuery = useMarkets();
  const fixturesQuery = useFixtures();
  const activityQuery = useActivity(id);
  const positionQuery = usePosition(id, wallet.address);
  const leaderboardQuery = useLeaderboard(100);
  const heightQuery = useChainHeight();
  const namesFor = useMemo(
    () => fixtureNamesLookup(fixturesQuery.data, marketsQuery.data ?? []),
    [fixturesQuery.data, marketsQuery.data],
  );

  useEffect(() => {
    const live = typeof window === "undefined" ? searchKey : window.location.search;
    setInitialSide(copySideFromSearch(live) ?? "yes");
    setSlipAmount(slipAmountFromSearch(live));
  }, [searchKey, id]);

  async function afterWrite(message: string, hash: string) {
    await queryClient.invalidateQueries();
    toast.success(message, {
      description: "Transaction submitted.",
      action: {
        label: "View transaction",
        onClick: () => {
          window.open(explorerTransactionUrl(hash), "_blank", "noopener,noreferrer");
        },
      },
    });
  }

  async function placeBet(side: Side, sendUgnot: bigint) {
    try {
      const result = await wallet.call(
        { func: "Bet", args: [id, side === "yes" ? "true" : "false"], sendUgnot },
        "bet",
      );
      await afterWrite("Bet submitted", result.hash);
    } catch (error) {
      toast.error(transactionErrorMessage(error, "bet"));
      throw error;
    }
  }

  async function settle() {
    try {
      const result = await wallet.call({ func: "Settle", args: [id] }, "settle");
      await afterWrite("Settlement submitted", result.hash);
    } catch (error) {
      toast.error(transactionErrorMessage(error, "settle"));
      throw error;
    }
  }

  async function claim() {
    try {
      const result = await wallet.call({ func: "Claim", args: [id] }, "claim");
      await afterWrite("Claim submitted", result.hash);
    } catch (error) {
      toast.error(transactionErrorMessage(error, "claim"));
      throw error;
    }
  }

  // A non-numeric id has no query to run, so it lands on not found instead of a
  // pending read that never settles.
  const idIsReadable = /^[0-9]+$/.test(id);

  if (config.isConfigured && idIsReadable && marketQuery.isPending) {
    return (
      <div>
        <Skeleton className="h-8 w-2/3" />
        <Skeleton className="mt-4 h-4 w-1/3" />
        <div className="mt-8 grid gap-8 lg:grid-cols-12">
          <div className="lg:col-span-8">
            <Skeleton className="h-2 w-full" />
            <Skeleton className="mt-8 h-32 w-full" />
          </div>
          <div className="lg:col-span-4">
            <Skeleton className="h-64 w-full" />
          </div>
        </div>
      </div>
    );
  }

  if (!config.isConfigured || (marketQuery.isError && !marketQuery.data)) {
    return (
      <div className="flex flex-wrap items-center justify-between gap-4 border-y border-line py-12">
        <div>
          <h1 className="text-xl font-medium text-ink">Can&apos;t reach the network</h1>
          <p className="mt-1 text-sm text-muted">Try again in a moment.</p>
        </div>
        {config.isConfigured ? (
          <Button onClick={() => void marketQuery.refetch()}>Try again</Button>
        ) : null}
      </div>
    );
  }

  const market = marketQuery.data;
  if (!market) {
    return (
      <div className="border-y border-line py-12">
        <h1 className="text-xl font-medium text-ink">Market not found</h1>
        <p className="mt-1 text-sm text-muted">We can&apos;t find a market with that number.</p>
        <Link href="/" className="mt-4 inline-flex text-sm text-yes hover:underline">
          Back to markets
        </Link>
      </div>
    );
  }

  const position = positionQuery.data ?? null;
  const currentHeight = heightQuery.data ?? 0n;
  const netByAddress = new Map(
    (leaderboardQuery.data ?? []).map((entry) => [entry.address, entry.netUgnot]),
  );
  const standings = bettorStandings(activityQuery.data ?? []);
  const poolPoints = buildPoolSeries(activityQuery.data ?? []);
  const oddsSamples: PriceSample[] = poolPoints.map((point) => {
    const [pointYesBps] = calculateOdds(point.yesUgnot, point.noUgnot);
    return { height: point.height, value: pointYesBps / 100 };
  });
  const mirrorable = market.status === "open" && currentHeight < market.closeHeight;
  const onMirror = mirrorable
    ? (side: Side, stakeUgnot: bigint) => {
        setInitialSide(side);
        setSlipAmount(ugnotToDecimal(stakeUgnot));
      }
    : undefined;
  const statusLine = marketStatusLine(market, currentHeight);
  // A two-point series only draws a flat segment, so the trend shows from three distinct odds.
  const sparklineVisible = new Set(oddsSamples.map((sample) => sample.value)).size >= 3;

  const settling = canSettle(market, currentHeight);
  // The badge names the state; this adds the consequence a first-time reader
  // cannot infer from it, and nothing when the badge already says it all.
  const stateNote =
    market.status === "resolved"
      ? market.outcome === "invalid"
        ? "Every stake is refunded in full."
        : null
      : settling
        ? "Anyone can settle it now."
        : null;
  const positionStatus: "loading" | "ready" | "error" =
    wallet.status !== "connected"
      ? "ready"
      : positionQuery.isPending
        ? "loading"
        : positionQuery.isError
          ? "error"
          : "ready";

  // This market is one option of a fixture whenever the legs it points at exist.
  const fixture = matchFixture(marketsQuery.data ?? [], market, namesFor);
  const fixtureNames = fixture ? (namesFor?.(fixture.view.key) ?? null) : null;
  const selectedOption = fixture?.options.find((option) => option.selected) ?? null;
  const sideLabels = marketSideLabels(market, fixtureNames);
  const question = marketQuestion(market, namesFor);
  const ticketContext =
    fixture && selectedOption
      ? `${fixture.view.home} vs ${fixture.view.away} · ${selectedOption.label}`
      : undefined;

  return (
    <div>
      <header>
        <div className="flex flex-wrap items-start justify-between gap-4">
          {fixture ? (
            <MatchFixtureTitle view={fixture.view} as="h1" className="max-w-3xl" />
          ) : (
            <h1 className="max-w-3xl text-2xl font-semibold leading-8 tracking-tight text-ink">
              {question}
            </h1>
          )}
          <Badge
            className="h-7 px-2.5 text-sm"
            variant={
              market.outcome === "yes" ? "yes" : market.outcome === "no" ? "no" : "neutral"
            }
          >
            {fixture ? matchOptionStatus(market) : marketStatusWord(market, currentHeight)}
          </Badge>
        </div>

        {statusLine || stateNote ? (
          <p className="mt-3 flex flex-wrap items-baseline gap-x-2 text-sm">
            {statusLine ? <span className="text-ink">{statusLine}</span> : null}
            {stateNote ? <span className="text-muted">{stateNote}</span> : null}
          </p>
        ) : null}
        {challenge ? (
          <div className="mt-4 flex flex-wrap items-baseline gap-x-2 gap-y-1 border-y border-line py-3 text-sm">
            <span className="text-ink">
              {truncateAddress(challenge.challenger)} challenged you on{" "}
              {sideLabels[challenge.side]}.
            </span>
            <span className="text-muted">
              The slip starts on {sideLabels[opposingSide(challenge.side)]}.
            </span>
          </div>
        ) : null}
        <div className="mt-2 flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
          <div className="flex flex-wrap items-center gap-x-2 font-mono text-xs tabular-nums text-muted">
            <span>Market #{market.id.toString()}</span>
            <span>Created by</span>
            <BettorTag
              address={market.creator}
              netUgnot={netByAddress.get(market.creator) ?? null}
            />
          </div>
          <ShareMarket
            url={shareUrl}
            question={question}
            sideHint={sideLabels[initialSide]}
          />
        </div>

        {marketQuery.isError ? (
          <div className="mt-4 flex flex-wrap items-center justify-between gap-3 border-y border-line py-3">
            <p className="text-sm text-ink">
              The last read failed. Showing the last known state.
            </p>
            <Button
              variant="secondary"
              size="sm"
              className="min-h-11"
              onClick={() => void marketQuery.refetch()}
            >
              Try again
            </Button>
          </div>
        ) : null}

        {heightQuery.isError ? (
          <div className="mt-4 flex flex-wrap items-center justify-between gap-3 border-y border-line py-3">
            <p className="text-sm text-muted">
              Chain height unavailable, so close time and settlement state may be stale.
            </p>
            <Button
              variant="secondary"
              size="sm"
              className="min-h-11"
              onClick={() => void heightQuery.refetch()}
            >
              Try again
            </Button>
          </div>
        ) : null}
      </header>

      <div className="mt-8 grid gap-8 lg:grid-cols-12">
        <div className="order-2 min-w-0 lg:order-1 lg:col-span-8">
          <MatchOptionList options={fixture?.options ?? []} amount={slipAmount} />

          {sparklineVisible ? (
            <PriceSparkline
              samples={oddsSamples}
              caption={`${sideLabels.yes} odds, % of pool`}
              className="mt-3"
            />
          ) : null}

          <ResolutionCondition market={market} namesFor={namesFor} />

          {market.external ? (
            <section
              aria-labelledby="external-report-heading"
              className="mt-8 border-y border-line py-5"
            >
              <h2 id="external-report-heading" className="text-base font-medium text-ink">
                Report status
              </h2>
              <p className="mt-1 text-sm text-ink">{externalReportStatus(market.external)}</p>
              <p className="mt-2 text-xs text-muted">
                <a
                  href={gnowebRealmUrl(market.external.resolver)}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex min-h-11 items-center gap-1 text-yes hover:underline"
                >
                  View the source of this report
                  <ExternalLink size={12} aria-hidden="true" />
                </a>
              </p>
            </section>
          ) : null}

          <section aria-labelledby="pools-heading" className="mt-8">
            <h2 id="pools-heading" className="text-base font-medium text-ink">
              Pool split
            </h2>
            {market.totalPoolUgnot > 0n ? (
              <>
                <PoolSplitBar
                  detailed
                  yesPoolUgnot={market.yesPoolUgnot}
                  noPoolUgnot={market.noPoolUgnot}
                  sideLabels={sideLabels}
                  className="mt-4"
                />
                <p className="mt-2 flex flex-wrap items-baseline gap-x-6 font-mono text-xs tabular-nums">
                  <span className="text-yes">
                    {sideLabels.yes} {formatAmountWithUnit(market.yesPoolUgnot)}
                  </span>
                  <span className="text-no">
                    {sideLabels.no} {formatAmountWithUnit(market.noPoolUgnot)}
                  </span>
                </p>
                <p className="mt-1 text-xs text-muted">
                  Total pool {formatAmountWithUnit(market.totalPoolUgnot)}
                </p>
              </>
            ) : (
              <p className="mt-3 text-sm text-muted">
                No bets yet. The first bet sets the odds.
              </p>
            )}
          </section>

          <section aria-labelledby="position-heading" className="mt-8">
            <h2 id="position-heading" className="text-base font-medium text-ink">
              Your position
            </h2>
            {wallet.status !== "connected" ? (
              <p className="mt-3 text-sm text-muted">
                Connect Adena to see a position for this address.
              </p>
            ) : positionStatus === "error" ? (
              <div className="mt-3 flex flex-wrap items-center justify-between gap-4">
                <p className="text-sm text-muted">Can&apos;t read your position right now.</p>
                <Button
                  variant="secondary"
                  size="sm"
                  className="min-h-11"
                  onClick={() => void positionQuery.refetch()}
                >
                  Try again
                </Button>
              </div>
            ) : positionStatus === "loading" ? (
              <div className="mt-4 grid gap-4 sm:grid-cols-2" aria-busy="true">
                <Skeleton className="h-16 w-full" />
                <Skeleton className="h-16 w-full" />
              </div>
            ) : position ? (
              <div className="mt-4 grid gap-4 sm:grid-cols-2">
                <Card className="border border-line p-4">
                  <p className="text-xs text-muted">{sideLabels.yes} stake</p>
                  <p className="mt-1 break-words font-mono text-sm tabular-nums text-yes">
                    {formatAmountWithUnit(position.yesStakeUgnot)}
                  </p>
                </Card>
                <Card className="border border-line p-4">
                  <p className="text-xs text-muted">{sideLabels.no} stake</p>
                  <p className="mt-1 break-words font-mono text-sm tabular-nums text-no">
                    {formatAmountWithUnit(position.noStakeUgnot)}
                  </p>
                </Card>
              </div>
            ) : (
              <p className="mt-3 text-sm text-muted">No position for this address.</p>
            )}
          </section>

          <ActivityFeed
            activities={activityQuery.data ?? []}
            agentAddress={config.agentAddress}
            status={
              activityQuery.isPending ? "loading" : activityQuery.isError ? "error" : "ready"
            }
            currentHeight={currentHeight}
            onRetry={() => void activityQuery.refetch()}
            onMirror={onMirror}
            netByAddress={netByAddress}
          />

          <MarketLeaderboard
            entries={standings}
            netByAddress={netByAddress}
            onMirror={onMirror}
          />
        </div>

        <aside className="order-1 min-w-0 lg:order-2 lg:col-span-4">
          <div className="lg:sticky lg:top-6">
            <TradeTicket
              market={market}
              position={position}
              wallet={wallet}
              currentHeight={currentHeight}
              initialSide={initialSide}
              initialAmount={slipAmount}
              prefill={challengePrefill}
              onAmountChange={setSlipAmount}
              fixtureNames={fixtureNames}
              contextLine={ticketContext}
              positionStatus={positionStatus}
              onRetryPosition={() => void positionQuery.refetch()}
              onBet={placeBet}
              onSettle={settle}
              onClaim={claim}
            />
          </div>
        </aside>
      </div>

      <section
        aria-labelledby="related-writing-heading"
        className="mt-10 border-t border-line pt-6"
      >
        <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
          <h2 id="related-writing-heading" className="text-base font-medium text-ink">
            Related writing
          </h2>
          <Link
            href={`/blog/write?marketID=${market.id.toString()}`}
            className="inline-flex min-h-11 items-center text-sm text-yes hover:underline"
          >
            Write about this market
          </Link>
        </div>
        <RelatedPosts marketId={market.id.toString()} />
      </section>
    </div>
  );
}
