import { Repeat2 } from "lucide-react";
import { BettorTag } from "@/components/markets/bettor-tag";
import { Badge } from "@/components/ui/badge";
import { formatAmountWithUnit } from "@/lib/format";
import type { BettorStanding, Side } from "@/lib/market";

function mirrorLabel(side: Side): string {
  return `Mirror ${side === "yes" ? "YES" : "NO"} bet`;
}

export function MarketLeaderboard({
  entries,
  netByAddress,
  onMirror,
}: {
  entries: BettorStanding[];
  netByAddress?: Map<string, bigint>;
  onMirror?: (side: Side, stakeUgnot: bigint) => void;
}) {
  if (entries.length === 0) {
    return null;
  }

  return (
    <section aria-labelledby="market-leaderboard-heading" className="mt-10">
      <h2 id="market-leaderboard-heading" className="text-base font-medium text-ink">
        Market leaderboard
      </h2>
      <ul className="mt-4">
        {entries.map((entry) => (
          <li
            key={entry.address}
            data-testid="market-leaderboard-row"
            className="flex flex-wrap items-center justify-between gap-3 border-b border-line py-3"
          >
            <div className="flex flex-wrap items-center gap-2">
              <span className="w-6 font-mono text-xs tabular-nums text-muted">{entry.rank}</span>
              <BettorTag address={entry.address} netUgnot={netByAddress?.get(entry.address) ?? null} />
              <Badge variant={entry.side === "yes" ? "yes" : "no"}>
                {entry.side === "yes" ? "YES" : "NO"}
              </Badge>
            </div>
            <div className="flex items-center gap-4 font-mono text-xs tabular-nums text-ink">
              <span>{formatAmountWithUnit(entry.stakeUgnot)}</span>
              {onMirror ? (
                <button
                  type="button"
                  aria-label={mirrorLabel(entry.side)}
                  onClick={() => onMirror(entry.side, entry.stakeUgnot)}
                  className="inline-flex min-h-9 items-center gap-1 rounded px-2 text-xs text-muted transition-colors duration-fast hover:bg-surface hover:text-ink"
                >
                  <Repeat2 size={12} aria-hidden="true" />
                  Mirror
                </button>
              ) : null}
            </div>
          </li>
        ))}
      </ul>
    </section>
  );
}
