import { Repeat2 } from "lucide-react";
import Link from "next/link";
import { BettorTag } from "@/components/markets/bettor-tag";
import { Badge } from "@/components/ui/badge";
import { Skeleton } from "@/components/ui/skeleton";
import { Button } from "@/components/ui/button";
import { agentName, registryFor } from "@/lib/agents";
import { config } from "@/lib/config";
import { formatAmountWithUnit, timeAgo } from "@/lib/format";
import type { Activity, Side } from "@/lib/market";

function mirrorLabel(side: Side): string {
  return `Mirror ${side === "yes" ? "YES" : "NO"} bet`;
}

/** Marks a registered agent wallet and explains itself the first time it appears. */
function AgentBadge({
  name,
  first,
}: {
  name: string;
  first: boolean;
}) {
  return (
    <>
      <Badge variant="agent">{name}</Badge>
      {first ? (
        <span className="text-xs text-muted">
          A wallet running the agent, not a person.{" "}
          <Link
            href="/agent"
            className="whitespace-nowrap text-agent underline-offset-4 hover:underline focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-agent"
          >
            What is an agent?
          </Link>
        </span>
      ) : null}
    </>
  );
}

/**
 * Only a published agent wallet earns a badge. The prop defaults to the configured
 * agent so a caller cannot widen the registry by accident, and an explicit empty
 * value switches labeling off for that list.
 */
export function ActivityFeed({
  activities,
  agentAddress = config.agentAddress,
  status = "ready",
  currentHeight = 0n,
  onRetry,
  onMirror,
  netByAddress,
}: {
  activities: Activity[];
  agentAddress?: string;
  status?: "loading" | "ready" | "error";
  currentHeight?: bigint;
  onRetry?: () => void;
  onMirror?: (side: Side, stakeUgnot: bigint) => void;
  netByAddress?: Map<string, bigint>;
}) {
  const registry = registryFor([agentAddress]);
  const firstAgentIndex = activities.findIndex((activity) =>
    agentName(activity.bettor, registry),
  );

  return (
    <section aria-labelledby="activity-heading" className="mt-10">
      <h2 id="activity-heading" className="text-base font-medium text-ink">
        Live activity
      </h2>

      {status === "loading" ? (
        <div className="mt-4">
          {[0, 1, 2].map((index) => (
            <div key={index} className="flex items-center justify-between border-b border-line py-3">
              <Skeleton className="h-4 w-1/3" />
              <Skeleton className="h-4 w-20" />
            </div>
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
            <Button variant="secondary" size="sm" onClick={onRetry}>
              Try again
            </Button>
          ) : null}
        </div>
      ) : null}

      {status === "ready" && activities.length === 0 ? (
        <div className="mt-4 flex flex-wrap items-center justify-between gap-4 border-y border-line py-6">
          <div>
            <p className="text-sm text-ink">No bets recorded yet.</p>
            <p className="mt-1 text-sm text-muted">Bets appear here after confirmation.</p>
          </div>
          {onRetry ? (
            <Button variant="secondary" size="sm" onClick={onRetry}>
              Refresh activity
            </Button>
          ) : null}
        </div>
      ) : null}

      {status === "ready" && activities.length > 0 ? (
        <ul className="mt-4">
          {activities.map((activity, index) => {
            const name = agentName(activity.bettor, registry);
            return (
            <li
              key={activity.id.toString()}
              data-testid="activity-row"
              className="flex flex-wrap items-center justify-between gap-3 border-b border-line py-3"
            >
              <div className="flex flex-wrap items-center gap-2">
                <Badge variant={activity.side === "yes" ? "yes" : "no"}>
                  {activity.side === "yes" ? "YES" : "NO"}
                </Badge>
                <BettorTag
                  address={activity.bettor}
                  netUgnot={netByAddress?.get(activity.bettor) ?? null}
                />
                {name !== null ? (
                  <AgentBadge name={name} first={index === firstAgentIndex} />
                ) : null}
                {onMirror ? (
                  <button
                    type="button"
                    aria-label={mirrorLabel(activity.side)}
                    onClick={() => onMirror(activity.side, activity.stakeUgnot)}
                    className="inline-flex min-h-9 items-center gap-1 rounded px-2 text-xs text-muted transition-colors duration-fast hover:bg-surface hover:text-ink"
                  >
                    <Repeat2 size={12} aria-hidden="true" />
                    Mirror
                  </button>
                ) : null}
              </div>
              <div className="flex items-center gap-4 font-mono text-xs tabular-nums text-ink">
                <span>{formatAmountWithUnit(activity.stakeUgnot)}</span>
                {currentHeight > 0n ? (
                  <span className="text-muted">{timeAgo(activity.height, currentHeight)}</span>
                ) : null}
              </div>
            </li>
            );
          })}
        </ul>
      ) : null}
    </section>
  );
}
