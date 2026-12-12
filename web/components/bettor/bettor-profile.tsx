"use client";

import Link from "next/link";
import { Check, Plus } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Skeleton } from "@/components/ui/skeleton";
import { AGENT_DEFINITION, agentName } from "@/lib/agents";
import { cn } from "@/lib/cn";
import { toggleFollow, useFollows } from "@/lib/follows";
import { formatAmountWithUnit, formatBlock, formatCount, truncateAddress } from "@/lib/format";
import type { Activity } from "@/lib/market";

export type BettorProfileProps = {
  address: string;
  activities: Activity[];
  netUgnot: bigint | null;
  status: "loading" | "ready" | "invalid" | "error";
  questions?: Map<string, string>;
  onRetry?: () => void;
};

export function BettorProfile({
  address,
  activities,
  netUgnot,
  status,
  questions,
  onRetry,
}: BettorProfileProps) {
  const following = useFollows().includes(address);
  const agentLabel = agentName(address);

  if (status === "invalid") {
    return (
      <div className="border-y border-line py-10">
        <h1 className="text-2xl font-semibold leading-8 tracking-tight text-ink">
          Bettor not found
        </h1>
        <p className="mt-2 text-sm text-muted">That is not a wallet address.</p>
        <Link
          href="/"
          className="mt-6 inline-flex min-h-11 items-center rounded bg-ink px-4 text-sm font-medium text-page"
        >
          Browse markets
        </Link>
      </div>
    );
  }

  return (
    <div className="space-y-8">
      <section aria-labelledby="bettor-heading" className="border-b border-line pb-6">
        <h1
          id="bettor-heading"
          className="font-mono text-xl leading-7 tracking-tight text-ink sm:text-2xl sm:leading-8"
        >
          {truncateAddress(address)}
        </h1>
        <p className="mt-2 text-sm text-muted" aria-live="polite">
          {status === "loading"
            ? "Loading bets"
            : status === "error"
              ? "Can't read bets right now"
              : `${formatCount(activities.length)} ${activities.length === 1 ? "bet" : "bets"} on record`}
        </p>
        {status === "ready" && agentLabel !== null ? (
          <div data-testid="bettor-agent-badge" className="mt-3 flex flex-wrap items-center gap-2">
            <Badge variant="agent">{agentLabel}</Badge>
            <span className="text-xs leading-5 text-muted">{AGENT_DEFINITION}</span>
            <Link
              href="/agent"
              className="whitespace-nowrap text-xs text-agent underline-offset-4 hover:underline focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-agent"
            >
              How agents bet
            </Link>
          </div>
        ) : null}
        <div className="mt-4 flex flex-wrap items-center gap-3">
          <button
            type="button"
            aria-pressed={following}
            onClick={() => toggleFollow(address)}
            className={cn(
              "inline-flex min-h-11 items-center gap-1.5 rounded border px-4 text-sm transition-colors duration-fast",
              following
                ? "border-yes text-yes hover:bg-surface"
                : "border-line text-ink hover:border-muted",
            )}
          >
            {following ? (
              <Check size={14} aria-hidden="true" />
            ) : (
              <Plus size={14} aria-hidden="true" />
            )}
            {following ? "Following" : "Follow"}
          </button>
          {netUgnot !== null ? (
            <span className="text-sm text-muted">
              Realized net{" "}
              <span
                className={cn(
                  "font-mono tabular-nums",
                  netUgnot >= 0n ? "text-yes" : "text-no",
                )}
              >
                {formatAmountWithUnit(netUgnot)}
              </span>
            </span>
          ) : null}
        </div>
        <p
          data-testid="bettor-full-address"
          className="mt-4 break-all font-mono text-xs leading-5 text-muted"
        >
          {address}
        </p>
      </section>

      <section aria-labelledby="bettor-bets-heading">
        <h2 id="bettor-bets-heading" className="text-base font-medium text-ink">
          Recent bets
        </h2>

        {status === "loading" ? (
          <div className="mt-4 space-y-3">
            {[0, 1, 2].map((index) => (
              <Skeleton key={index} className="h-12 w-full" />
            ))}
          </div>
        ) : null}

        {status === "error" ? (
          <div className="mt-4 flex flex-wrap items-center justify-between gap-4 border-y border-line py-6">
            <div>
              <p className="text-sm text-ink">Can&apos;t reach the network</p>
              <p className="mt-1 text-sm text-muted">Try again in a moment.</p>
            </div>
            {onRetry ? (
              <button
                type="button"
                onClick={onRetry}
                className="inline-flex min-h-11 items-center rounded border border-line px-4 text-sm text-ink transition-colors duration-fast hover:border-muted"
              >
                Try again
              </button>
            ) : null}
          </div>
        ) : null}

        {status === "ready" && activities.length === 0 ? (
          <div className="mt-4 flex flex-wrap items-center justify-between gap-4 border-y border-line py-6">
            <div>
              <p className="text-sm text-ink">No bets recorded yet.</p>
              <p className="mt-1 text-sm text-muted">
                Bets appear here once this wallet trades.
              </p>
            </div>
            <Link
              href="/"
              className="inline-flex min-h-11 items-center rounded border border-line px-4 text-sm text-ink transition-colors duration-fast hover:border-muted"
            >
              Browse markets
            </Link>
          </div>
        ) : null}

        {status === "ready" && activities.length > 0 ? (
          <ul className="mt-4">
            {activities.map((entry) => (
              <li
                key={`${entry.marketId}-${entry.id}`}
                data-testid="bettor-bet-row"
                className="flex flex-wrap items-center justify-between gap-3 border-b border-line py-3"
              >
                <div className="flex min-w-0 flex-1 flex-wrap items-center gap-3">
                  <Badge variant={entry.side === "yes" ? "yes" : "no"}>
                    {entry.side === "yes" ? "YES" : "NO"}
                  </Badge>
                  <Link
                    href={`/market/${entry.marketId.toString()}?side=${entry.side}`}
                    className="inline-flex min-h-11 items-center text-sm text-ink underline-offset-4 hover:underline"
                  >
                    <span className="line-clamp-2">
                      {questions?.get(entry.marketId.toString()) ??
                        `Market ${entry.marketId.toString()}`}
                    </span>
                  </Link>
                </div>
                <div className="flex items-center gap-4 font-mono text-xs tabular-nums text-ink">
                  <span>{formatAmountWithUnit(entry.stakeUgnot)}</span>
                  <span className="text-muted">{formatBlock(entry.height)}</span>
                </div>
              </li>
            ))}
          </ul>
        ) : null}
      </section>
    </div>
  );
}
