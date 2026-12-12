"use client";

import { useMemo } from "react";
import Link from "next/link";
import { Badge } from "@/components/ui/badge";
import { Button, buttonStyles } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import type { WalletStatus } from "@/hooks/use-adena";
import { formatAmountWithUnit, formatCount, truncateAddress } from "@/lib/format";
import { callRecord, type CallRecord } from "@/lib/habits";
import { marketQuestion, type Market, type Position } from "@/lib/market";
import {
  buildPortfolio,
  portfolioStatusLabel,
  type PortfolioEntry,
  type PortfolioStatus,
  type PortfolioSummary,
} from "@/lib/portfolio";

export type PortfolioViewProps = {
  address: string | null;
  walletStatus: WalletStatus;
  walletMessage?: string | null;
  connect: () => Promise<unknown>;
  markets: readonly Market[];
  positions: ReadonlyMap<string, Position | null>;
  /** Position reads that failed. The page still shows everything that answered. */
  failedReads?: number;
  status: "idle" | "loading" | "ready" | "error";
  currentHeight: bigint;
  onRetry?: () => void;
};

function statusVariant(status: PortfolioStatus): "neutral" | "outline" | "yes" | "no" {
  switch (status) {
    case "resolved-yes":
      return "yes";
    case "resolved-no":
      return "no";
    case "open":
      return "outline";
    default:
      return "neutral";
  }
}

function EntryRow({ entry }: { entry: PortfolioEntry }) {
  const id = entry.market.id.toString();
  return (
    <li data-testid="portfolio-row" className="border-b border-line py-4 first:pt-1">
      <div className="flex flex-wrap items-start justify-between gap-x-8 gap-y-2">
        <div className="min-w-0 flex-1 basis-64">
          <Link
            href={`/market/${id}`}
            className="block text-sm font-medium leading-6 text-ink hover:underline"
          >
            {marketQuestion(entry.market)}
          </Link>
          <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted">
            <Badge variant={statusVariant(entry.status)} className="h-5 px-1.5 text-[11px]">
              {portfolioStatusLabel(entry.status)}
            </Badge>
            <span className="font-mono tabular-nums">Market #{id}</span>
          </div>
        </div>

        <div className="flex shrink-0 flex-col items-start gap-1 sm:items-end">
          {entry.yesStakeUgnot > 0n || entry.noStakeUgnot > 0n ? (
            <p className="flex flex-wrap items-baseline gap-x-3 font-mono text-xs tabular-nums">
              {entry.yesStakeUgnot > 0n ? (
                <span className="text-yes">YES {formatAmountWithUnit(entry.yesStakeUgnot)}</span>
              ) : null}
              {entry.noStakeUgnot > 0n ? (
                <span className="text-no">NO {formatAmountWithUnit(entry.noStakeUgnot)}</span>
              ) : null}
            </p>
          ) : null}
          {entry.claimableUgnot > 0n ? (
            <Link
              href={`/market/${id}`}
              className="text-xs text-yes underline-offset-4 hover:underline"
            >
              Claim {formatAmountWithUnit(entry.claimableUgnot)}
            </Link>
          ) : entry.claimed ? (
            <span className="text-xs text-muted">Claimed</span>
          ) : null}
        </div>
      </div>
    </li>
  );
}

function EntrySection({
  title,
  entries,
  empty,
}: {
  title: string;
  entries: PortfolioEntry[];
  empty: string;
}) {
  return (
    <section className="mt-10">
      <div className="flex items-baseline justify-between gap-4">
        <h2 className="text-base font-medium text-ink">{title}</h2>
        <span className="font-mono text-xs tabular-nums text-muted">
          {formatCount(entries.length)}
        </span>
      </div>
      {entries.length > 0 ? (
        <ul role="list" className="mt-3">
          {entries.map((entry) => (
            <EntryRow key={entry.market.id.toString()} entry={entry} />
          ))}
        </ul>
      ) : (
        <p className="mt-3 border-b border-line pb-4 text-sm text-muted">{empty}</p>
      )}
    </section>
  );
}

function SummaryBand({ summary, calls }: { summary: PortfolioSummary; calls: CallRecord }) {
  const accuracy =
    calls.accuracy === null ? null : `${Math.round(calls.accuracy * 100)}%`;
  return (
    <dl className="mt-6 flex flex-wrap gap-x-10 gap-y-4 border-y border-line py-4">
      <div>
        <dt className="text-xs text-muted">Open positions</dt>
        <dd className="mt-1 font-mono text-xl tabular-nums text-ink">
          {formatCount(summary.open)}
        </dd>
      </div>
      <div>
        <dt className="text-xs text-muted">Resolved</dt>
        <dd className="mt-1 font-mono text-xl tabular-nums text-ink">
          {formatCount(summary.resolved)}
        </dd>
      </div>
      <div>
        <dt className="text-xs text-muted">To claim</dt>
        <dd
          data-testid="portfolio-claimable"
          className={
            summary.claimableUgnot > 0n
              ? "mt-1 font-mono text-xl tabular-nums text-yes"
              : "mt-1 text-xl text-muted"
          }
        >
          {summary.claimableUgnot > 0n ? (
            formatAmountWithUnit(summary.claimableUgnot)
          ) : (
            <span className="font-sans text-sm leading-7">Nothing to claim</span>
          )}
        </dd>
      </div>
      <div>
        <dt className="text-xs text-muted">Call accuracy</dt>
        <dd
          data-testid="portfolio-accuracy"
          className={
            accuracy === null
              ? "mt-1 text-xl text-muted"
              : "mt-1 font-mono text-xl tabular-nums text-ink"
          }
        >
          {accuracy === null ? (
            <span className="font-sans text-sm leading-7">No calls settled yet</span>
          ) : (
            accuracy
          )}
        </dd>
        {calls.resolved > 0 ? (
          <p className="mt-1 text-xs text-muted">
            {calls.correct} of {calls.resolved} calls correct
            {calls.invalid > 0 ? `, ${calls.invalid} refunded` : ""}
          </p>
        ) : null}
      </div>
      <div>
        <dt className="text-xs text-muted">Current streak</dt>
        <dd
          data-testid="portfolio-streak"
          className={
            calls.streak > 0
              ? "mt-1 font-mono text-xl tabular-nums text-ink"
              : "mt-1 font-mono text-xl tabular-nums text-muted"
          }
        >
          {calls.streak}
        </dd>
        <p className="mt-1 text-xs text-muted">
          {calls.streak === 0
            ? "no active streak"
            : calls.streak === 1
              ? "correct call in a row"
              : "correct calls in a row"}
        </p>
      </div>
    </dl>
  );
}

function LoadingRows() {
  return (
    <div className="mt-8" aria-busy="true">
      {[0, 1, 2].map((index) => (
        <div key={index} className="border-b border-line py-4">
          <Skeleton className="h-4 w-2/3" />
          <Skeleton className="mt-3 h-3 w-24" />
        </div>
      ))}
    </div>
  );
}

function FailureBlock({ onRetry }: { onRetry?: () => void }) {
  return (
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
  );
}

function EmptyHistory() {
  return (
    <div className="mt-8 border-y border-line py-8">
      <p className="text-sm text-muted">Markets you create or bet on will show up here.</p>
      <Link href="/" className={`mt-6 ${buttonStyles({ variant: "secondary" })}`}>
        Create market
      </Link>
    </div>
  );
}

function WalletPrompt({
  walletStatus,
  walletMessage,
  connect,
}: {
  walletStatus: WalletStatus;
  walletMessage?: string | null;
  connect: () => Promise<unknown>;
}) {
  if (walletStatus === "unavailable") {
    return (
      <div className="mt-8 flex flex-wrap items-center justify-between gap-4 border-y border-line py-8">
        <p className="text-sm text-muted">Adena isn&apos;t installed in this browser.</p>
        <a
          href="https://adena.app"
          target="_blank"
          rel="noopener noreferrer"
          className={buttonStyles({ variant: "secondary" })}
        >
          Install Adena
        </a>
      </div>
    );
  }

  const connecting = walletStatus === "connecting";
  const checking = walletStatus === "checking";
  return (
    <div className="mt-8 flex flex-wrap items-center justify-between gap-4 border-y border-line py-8">
      <p className="text-sm text-muted">
        {walletStatus === "error" && walletMessage
          ? walletMessage
          : "Connect Adena to see the markets you made and bet on."}
      </p>
      <Button
        onClick={() => void connect()}
        disabled={connecting || checking}
        aria-busy={connecting || checking}
      >
        {checking
          ? "Checking wallet"
          : connecting
            ? "Connecting"
            : walletMessage === "Wrong network"
              ? "Switch to Onyx"
              : "Connect Adena"}
      </Button>
    </div>
  );
}

function PartialReadNote({
  failedReads,
  onRetry,
}: {
  failedReads: number;
  onRetry?: () => void;
}) {
  if (failedReads <= 0) {
    return null;
  }
  return (
    <div className="mt-6 flex flex-wrap items-center justify-between gap-3 border-y border-line py-3">
      <p className="text-xs text-muted">
        {failedReads} position {failedReads === 1 ? "read" : "reads"} failed. The rest of your
        history is shown.
      </p>
      {onRetry ? (
        <Button variant="ghost" size="sm" className="min-h-11" onClick={onRetry}>
          Try again
        </Button>
      ) : null}
    </div>
  );
}

export function PortfolioView({
  address,
  walletStatus,
  walletMessage,
  connect,
  markets,
  positions,
  failedReads = 0,
  status,
  currentHeight,
  onRetry,
}: PortfolioViewProps) {
  const connected = walletStatus === "connected" && address !== null;

  const portfolio = useMemo(
    () =>
      buildPortfolio({
        address: connected ? address : null,
        markets,
        positions,
        currentHeight,
      }),
    [connected, address, markets, positions, currentHeight],
  );

  // The wallet's own record: only settled markets where it held a position,
  // with refunds counted apart from accuracy.
  const calls = useMemo(() => callRecord({ markets, positions }), [markets, positions]);

  const hasEntries = portfolio.created.length > 0 || portfolio.betted.length > 0;
  const showLoading = connected && (status === "loading" || status === "idle");
  const showFailure = connected && status === "error";
  const showHistory = connected && status === "ready";

  return (
    <section aria-labelledby="portfolio-heading">
      <div>
        <h1
          id="portfolio-heading"
          className="text-2xl font-semibold leading-8 tracking-tight text-ink"
        >
          Your markets
        </h1>
        {connected ? (
          <p className="mt-1 font-mono text-xs tabular-nums text-muted">
            {truncateAddress(address)}
          </p>
        ) : null}
      </div>

      {connected ? null : (
        <WalletPrompt
          walletStatus={walletStatus}
          walletMessage={walletMessage}
          connect={connect}
        />
      )}

      {showLoading ? <LoadingRows /> : null}

      {showFailure ? <FailureBlock onRetry={onRetry} /> : null}

      {showHistory && !hasEntries ? <EmptyHistory /> : null}

      {showHistory && hasEntries ? (
        <>
          <SummaryBand summary={portfolio.summary} calls={calls} />
          {portfolio.created.length > 0 ? (
            <EntrySection
              title="Markets you made"
              entries={portfolio.created}
              empty="No markets created by this wallet."
            />
          ) : null}
          {portfolio.betted.length > 0 ? (
            <EntrySection
              title="Markets you bet on"
              entries={portfolio.betted}
              empty="No bets from this wallet."
            />
          ) : null}
        </>
      ) : null}

      {showHistory || showFailure ? (
        <PartialReadNote failedReads={failedReads} onRetry={onRetry} />
      ) : null}
    </section>
  );
}
