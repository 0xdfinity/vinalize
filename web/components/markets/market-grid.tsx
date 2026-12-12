"use client";

import { useState } from "react";
import Link from "next/link";
import { MarketCard } from "@/components/markets/market-card";
import { ClosingSoonStrip } from "@/components/markets/closing-soon";
import { SettleReadyStrip } from "@/components/markets/settle-ready";
import { ProtocolStatsBand } from "@/components/markets/protocol-stats";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { Tabs, type TabItem } from "@/components/ui/tabs";
import { AGENT_DEFINITION, AGENT_STAT_LABEL, type AgentStats } from "@/lib/agents";
import { formatCount } from "@/lib/format";
import { closingSoon, settleReady } from "@/lib/habits";
import { STARTER_BETS, starterRule, type StarterBet } from "@/lib/starter-bets";
import {
  marketCardGroups,
  marketCategory,
  marketPhase,
  MARKET_CATEGORIES,
  orderBoardMarkets,
  type FixtureNamesLookup,
  type Market,
  type MarketCategory,
  type ProtocolStats,
} from "@/lib/market";
import type { WalletCount } from "@/lib/stats";

type StateFilter = "all" | "open" | "settling" | "resolved" | "agent";
type CategoryFilter = "all" | MarketCategory;

const STATE_FILTERS = [
  { value: "all", label: "All" },
  { value: "open", label: "Open" },
  { value: "settling", label: "Settling" },
  { value: "resolved", label: "Resolved" },
  { value: "agent", label: "Agent active" },
] as const satisfies ReadonlyArray<TabItem<StateFilter>>;

const CATEGORY_FILTERS: ReadonlyArray<TabItem<CategoryFilter>> = [
  { value: "all", label: "All" },
  ...MARKET_CATEGORIES.map((category) => ({ value: category, label: category })),
];

export type MarketGridProps = {
  markets: Market[];
  stats?: ProtocolStats;
  /** The wallet union from the stats hook, with its capped flag. */
  walletCount?: WalletCount;
  agentMarketIds?: string[];
  /** Agent roll-up from `lib/agents`. Undefined while the board is still loading. */
  agentStats?: AgentStats;
  status: "loading" | "ready" | "error";
  currentHeight?: bigint;
  /** Club names for fixture cards, once a fixture list is wired up. */
  namesFor?: FixtureNamesLookup | null;
  onRetry?: () => void;
  onCreate?: () => void;
  onPickStarter?: (starter: StarterBet) => void;
};

function Metric({
  label,
  note,
  testId,
  children,
}: {
  label: string;
  note?: string;
  testId?: string;
  children: React.ReactNode;
}) {
  return (
    <div data-testid={testId} className="border-r border-line pr-6 last:border-r-0">
      <dt className="text-xs text-muted">{label}</dt>
      <dd className="mt-1 font-mono text-xl tabular-nums text-ink">{children}</dd>
      {note ? <p className="mt-1 text-xs text-muted">{note}</p> : null}
    </div>
  );
}

/**
 * The number only means something once an agent wallet is published, so an
 * unpublished board says so instead of showing a zero that reads as an agent
 * that never bet. Against the board's own bet count the figure answers the
 * question a visitor actually has: how much of this is a machine.
 */
function AgentMetric({
  agentStats,
  totalBets,
}: {
  agentStats?: AgentStats;
  totalBets?: number;
}) {
  if (!agentStats) {
    return (
      <Metric label={AGENT_STAT_LABEL} testId="agent-stat">
        <Skeleton className="w-10" />
      </Metric>
    );
  }
  if (agentStats.state === "unregistered") {
    return (
      <Metric label={AGENT_STAT_LABEL} testId="agent-stat" note="No agent published">
        <span className="text-muted">None</span>
      </Metric>
    );
  }
  const share =
    totalBets === undefined || agentStats.betCount > totalBets
      ? null
      : `${formatCount(agentStats.betCount)} of ${formatCount(totalBets)} bets`;
  return (
    <Metric
      label={AGENT_STAT_LABEL}
      testId="agent-stat"
      note={share ?? `${agentStats.name} on ${formatCount(agentStats.marketCount)} markets`}
    >
      <span className={agentStats.betCount > 0 ? "text-agent" : "text-muted"}>
        {formatCount(agentStats.betCount)}
      </span>
    </Metric>
  );
}

export function MarketGrid({
  markets,
  stats,
  walletCount,
  agentMarketIds = [],
  agentStats,
  status,
  currentHeight = 0n,
  namesFor = null,
  onRetry,
  onCreate,
  onPickStarter,
}: MarketGridProps) {
  const [stateFilter, setStateFilter] = useState<StateFilter>("open");
  const [category, setCategory] = useState<CategoryFilter>("all");
  const agentIds = new Set(agentMarketIds);

  // One order for every view: soonest to close first, then the settled board.
  const ordered = orderBoardMarkets(markets);
  const phaseOf = (market: Market) => marketPhase(market, currentHeight);
  const stateVisible = ordered.filter((market) => {
    if (stateFilter === "all") return true;
    if (stateFilter === "agent") return agentIds.has(market.id.toString());
    return phaseOf(market) === stateFilter;
  });

  // The counts on the state tabs are the same numbers the cards are filed
  // under, so a market counted as Open is never one whose card says Settling.
  const stateCounts = new Map<StateFilter, number>([
    ["all", ordered.length],
    ["open", 0],
    ["settling", 0],
    ["resolved", 0],
    ["agent", 0],
  ]);
  for (const market of ordered) {
    const phase = phaseOf(market);
    stateCounts.set(phase, (stateCounts.get(phase) ?? 0) + 1);
    if (agentIds.has(market.id.toString())) {
      stateCounts.set("agent", (stateCounts.get("agent") ?? 0) + 1);
    }
  }
  const stateItems = STATE_FILTERS.map((item) => ({
    ...item,
    count: stateCounts.get(item.value) ?? 0,
  }));

  const visible = stateVisible.filter(
    (market) => category === "all" || marketCategory(market) === category,
  );

  const categoryCounts = new Map<MarketCategory, number>();
  for (const market of stateVisible) {
    const marketCategoryLabel = marketCategory(market);
    categoryCounts.set(
      marketCategoryLabel,
      (categoryCounts.get(marketCategoryLabel) ?? 0) + 1,
    );
  }
  const categoryItems = CATEGORY_FILTERS.flatMap((item) => {
    const count =
      item.value === "all" ? stateVisible.length : (categoryCounts.get(item.value) ?? 0);
    // A category with nothing in it is not a choice, but the one a visitor is
    // already holding stays put so the row never loses their selection.
    if (count === 0 && item.value !== category) {
      return [];
    }
    return [{ ...item, count }];
  });

  const boardIsEmpty = markets.length === 0;
  const viewIsEmpty = !boardIsEmpty && visible.length === 0;
  const boardIsLive = status === "ready" && !boardIsEmpty;

  // The daily appointment: what closes within the hour, and what is waiting
  // to settle. Both shortlists read the whole board, not the active filter.
  const closing = closingSoon(markets, currentHeight);
  const settling = settleReady(markets, currentHeight);
  const hasAppointment = closing.total > 0 || settling.total > 0;
  const showOpenBoard = () => {
    setStateFilter("open");
    setCategory("all");
  };
  const showSettlingBoard = () => {
    setStateFilter("settling");
    setCategory("all");
  };

  return (
    <section aria-labelledby="markets-heading">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 id="markets-heading" className="text-2xl font-semibold leading-8 tracking-tight text-ink">
            Bet on what happens next
          </h1>
          <p className="mt-1 text-sm text-muted">
            Prediction markets on Gno.land. Call it before the chain decides; winners
            share the pool.
          </p>
        </div>
        {boardIsLive ? (
          <Button onClick={onCreate} disabled={!onCreate}>
            Create market
          </Button>
        ) : null}
      </div>

      {status !== "error" ? (
        <ProtocolStatsBand
          stats={stats}
          walletCount={walletCount}
          agentStats={agentStats}
        />
      ) : null}

      {boardIsLive && hasAppointment ? (
        <div className="mt-6 space-y-4">
          <ClosingSoonStrip
            list={closing}
            currentHeight={currentHeight}
            namesFor={namesFor}
            onSeeAll={showOpenBoard}
          />
          <SettleReadyStrip
            list={settling}
            currentHeight={currentHeight}
            namesFor={namesFor}
            onSeeAll={showSettlingBoard}
          />
        </div>
      ) : null}

      {boardIsLive ? (
        <>
          <div className="mt-6">
            <Tabs
              items={stateItems}
              value={stateFilter}
              onValueChange={setStateFilter}
              ariaLabel="Filter markets by status"
            />
          </div>

          <div className="mt-3">
            <Tabs
              items={categoryItems}
              value={category}
              onValueChange={setCategory}
              ariaLabel="Filter markets by category"
            />
          </div>
        </>
      ) : null}

      {status === "loading" ? (
        <div className="mt-4">
          {[0, 1, 2].map((index) => (
            <div key={index} className="border-b border-line py-6">
              <Skeleton className="h-5 w-2/3" />
              <Skeleton className="mt-4 h-2 w-full" />
              <Skeleton className="mt-4 h-4 w-1/2" />
            </div>
          ))}
        </div>
      ) : null}

      {status === "error" ? (
        <div className="mt-8 flex flex-wrap items-center justify-between gap-4 border-y border-line py-8">
          <div>
            <p className="text-sm text-ink">Can&apos;t reach the network</p>
            <p className="mt-1 text-sm text-muted">Try again in a moment.</p>
          </div>
          {onRetry ? (
            <Button variant="secondary" onClick={onRetry}>
              Try again
            </Button>
          ) : null}
        </div>
      ) : null}

      {status === "ready" && boardIsEmpty ? (
        <div className="mt-8 border-y border-line py-8">
          <p className="text-sm text-ink">No markets yet.</p>
          <h2 id="starter-heading" className="mt-6 text-base font-medium text-ink">
            Start a bet
          </h2>
          <p className="mt-1 text-sm text-muted">
            Pick one and it opens ready to place your stake.
          </p>
          <ul className="mt-4 grid gap-3 sm:grid-cols-3">
            {STARTER_BETS.map((starter) => (
              <li
                key={starter.id}
                className="flex flex-col rounded border border-line p-4"
              >
                <p className="text-sm leading-6 text-ink">{starter.question}</p>
                <p className="mt-2 text-xs text-muted">{starterRule(starter)}</p>
                <Button
                  className="mt-4 self-start"
                  onClick={() => onPickStarter?.(starter)}
                  disabled={!onPickStarter}
                >
                  Start this bet
                </Button>
              </li>
            ))}
          </ul>
          <Button
            variant="ghost"
            className="mt-4 self-start px-0 text-muted"
            onClick={onCreate}
            disabled={!onCreate}
          >
            Write your own question
          </Button>
        </div>
      ) : null}

      {status === "ready" && viewIsEmpty ? (
        <div className="mt-8 flex flex-wrap items-center justify-between gap-4 border-y border-line py-8">
          <div>
            <p className="text-sm text-ink">No markets in this view.</p>
            <p className="mt-1 text-sm text-muted">Choose another filter to see the rest.</p>
          </div>
          <Button
            variant="secondary"
            onClick={() => {
              setStateFilter("all");
              setCategory("all");
            }}
          >
            Show all markets
          </Button>
        </div>
      ) : null}

      {status === "ready" && visible.length > 0 ? (
        <div className="mt-2">
          {marketCardGroups(visible).map((group) => (
            <MarketCard
              key={group.key}
              market={group.market}
              legs={group.legs}
              namesFor={namesFor}
              currentHeight={currentHeight}
              agentActive={[group.market, ...group.legs].some((market) =>
                agentIds.has(market.id.toString()),
              )}
            />
          ))}
        </div>
      ) : null}

      {boardIsLive ? (
        <>
          <dl className="mt-10 flex flex-wrap gap-6 border-y border-line py-5">
            <AgentMetric agentStats={agentStats} totalBets={stats?.totalBets} />
          </dl>
          <p className="mt-2 text-xs leading-5 text-muted">
            {AGENT_DEFINITION}{" "}
            <Link
              href="/agent"
              className="whitespace-nowrap text-agent underline-offset-4 hover:underline focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-agent"
            >
              See agent bets
            </Link>
          </p>
        </>
      ) : null}
    </section>
  );
}
