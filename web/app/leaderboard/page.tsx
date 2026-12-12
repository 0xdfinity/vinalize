"use client";

import Link from "next/link";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { LeaderboardList } from "@/components/leaderboard/leaderboard-list";
import { useAdena } from "@/hooks/use-adena";
import { useLeaderboard } from "@/hooks/use-markets";
import { AGENT_DEFINITION, isAgentAddress } from "@/lib/agents";
import { config } from "@/lib/config";

export default function LeaderboardPage() {
  const leaderboardQuery = useLeaderboard(50);
  const wallet = useAdena();
  const entries = leaderboardQuery.data ?? [];
  const hasAgent = entries.some((entry) => isAgentAddress(entry.address));

  return (
    <section aria-labelledby="leaderboard-heading">
      <h1 id="leaderboard-heading" className="text-2xl font-semibold leading-8 tracking-tight text-ink">
        Leaderboard
      </h1>
      <p className="mt-1 text-sm text-muted">Who has won and lost on bets that already paid out.</p>
      {hasAgent ? (
        <p className="mt-2 max-w-2xl text-xs leading-5 text-muted">
          {AGENT_DEFINITION}{" "}
          <Link
            href="/agent"
            className="whitespace-nowrap text-agent underline-offset-4 hover:underline focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-agent"
          >
            See agent bets
          </Link>
        </p>
      ) : null}

      {config.isConfigured && leaderboardQuery.isPending ? (
        <ul role="list" className="mt-6 space-y-2 sm:mt-8 sm:space-y-0">
          {[0, 1, 2, 3, 4, 5].map((index) => (
            <li
              key={index}
              data-testid="leaderboard-skeleton"
              className="flex items-center gap-3 rounded border border-line bg-surface/40 py-3 pl-3 pr-3 sm:rounded-none sm:border-0 sm:border-b sm:border-line sm:bg-transparent sm:py-4"
            >
              <Skeleton className="h-7 w-7 rounded-full" />
              <Skeleton className="h-7 w-7 rounded-full" />
              <Skeleton className="h-4 w-28" />
              <Skeleton className="ml-auto h-4 w-20" />
            </li>
          ))}
        </ul>
      ) : null}

      {!config.isConfigured || leaderboardQuery.isError ? (
        <div className="mt-8 flex flex-wrap items-center justify-between gap-4 border-y border-line py-8">
          <div>
            <p className="text-sm text-ink">Can&apos;t reach the network</p>
            <p className="mt-1 text-sm text-muted">Try again in a moment.</p>
          </div>
          {config.isConfigured ? (
            <Button onClick={() => void leaderboardQuery.refetch()}>Try again</Button>
          ) : null}
        </div>
      ) : null}

      {config.isConfigured && leaderboardQuery.isSuccess && entries.length === 0 ? (
        <div className="mt-8 border-y border-line py-8">
          <p className="text-sm text-ink">Nobody has been paid out yet.</p>
          <p className="mt-1 text-sm text-muted">Results appear here once a settled market pays out.</p>
          <Link
            href="/"
            className="mt-6 inline-flex min-h-11 items-center rounded border border-line px-4 text-sm text-ink transition-colors duration-fast hover:border-muted"
          >
            Browse markets
          </Link>
        </div>
      ) : null}

      {entries.length > 0 ? (
        <LeaderboardList entries={entries} currentAddress={wallet.address} />
      ) : null}
    </section>
  );
}
