"use client";

import Link from "next/link";
import { Badge } from "@/components/ui/badge";
import { Skeleton } from "@/components/ui/skeleton";
import { useAdena } from "@/hooks/use-adena";
import { formatAmountWithUnit, truncateAddress } from "@/lib/format";
import type { FollowingEntry } from "@/lib/market";

/**
 * The one personal entry in the rail: a connected wallet can open the markets
 * it made and bet on. Kept to a single ruled row so the rail stays a sidebar.
 */
function HistoryEntry() {
  return (
    <nav aria-label="Your markets" className="mt-10">
      <Link
        href="/portfolio"
        className="flex min-h-11 items-center justify-between gap-4 border-b border-line py-3 text-sm text-ink transition-colors duration-fast hover:text-agent"
      >
        <span>Your markets</span>
        <span className="text-xs text-muted">Created and bet on</span>
      </Link>
    </nav>
  );
}

export function FollowingRail({
  entries,
  status,
}: {
  entries: FollowingEntry[];
  status: "loading" | "ready" | "error";
}) {
  const wallet = useAdena();
  const history = wallet.address ? <HistoryEntry /> : null;

  if (status === "loading") {
    return (
      <>
        {history}
        <section aria-labelledby="following-heading" className="mt-10">
          <h2 id="following-heading" className="text-base font-medium text-ink">
            Following
          </h2>
          <div className="mt-4">
            {[0, 1, 2].map((index) => (
              <div
                key={index}
                data-testid="following-skeleton"
                className="flex items-center justify-between border-b border-line py-3"
              >
                <Skeleton className="h-4 w-28" />
                <Skeleton className="h-4 w-24" />
              </div>
            ))}
          </div>
        </section>
      </>
    );
  }

  if (status === "error") {
    return (
      <>
        {history}
        <section aria-labelledby="following-heading" className="mt-10">
          <h2 id="following-heading" className="text-base font-medium text-ink">
            Following
          </h2>
          <p className="mt-3 border-b border-line py-3 text-sm text-muted">
            Can&apos;t read their latest bets right now. The page retries on its own.
          </p>
        </section>
      </>
    );
  }

  if (entries.length === 0) {
    return <>{history}</>;
  }

  return (
    <>
      {history}
      <section aria-labelledby="following-heading" className="mt-10">
        <div className="flex items-baseline justify-between gap-4">
          <h2 id="following-heading" className="text-base font-medium text-ink">
            Following
          </h2>
          <Link href="/leaderboard" className="text-xs text-muted transition-colors duration-fast hover:text-ink">
            Find more bettors
          </Link>
        </div>
        <ul className="mt-4">
          {entries.map(({ address, activity }) => (
            <li
              key={address}
              data-testid="following-row"
              className="flex flex-wrap items-center justify-between gap-3 border-b border-line py-3"
            >
              <div className="flex flex-wrap items-center gap-2">
                {activity ? (
                  <Badge variant={activity.side === "yes" ? "yes" : "no"}>
                    {activity.side === "yes" ? "YES" : "NO"}
                  </Badge>
                ) : null}
                <Link
                  href={`/bettor/${address}`}
                  className="font-mono text-xs tabular-nums text-muted transition-colors duration-fast hover:text-ink"
                >
                  {truncateAddress(address)}
                </Link>
                {activity ? (
                  <span className="text-xs text-muted">on market {activity.marketId.toString()}</span>
                ) : (
                  <span className="text-xs text-muted">No bets yet</span>
                )}
              </div>
              {activity ? (
                <div className="flex items-center gap-4">
                  <span className="font-mono text-xs tabular-nums text-ink">
                    {formatAmountWithUnit(activity.stakeUgnot)}
                  </span>
                  <Link
                    href={`/market/${activity.marketId.toString()}?side=${activity.side}`}
                    className="min-h-9 inline-flex items-center rounded border border-line px-3 text-xs text-ink transition-colors duration-fast hover:border-muted"
                  >
                    {`Copy ${activity.side === "yes" ? "YES" : "NO"} on market ${activity.marketId.toString()}`}
                  </Link>
                </div>
              ) : null}
            </li>
          ))}
        </ul>
      </section>
    </>
  );
}
