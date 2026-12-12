"use client";

import { useRouter } from "next/navigation";
import { BettorTag } from "@/components/markets/bettor-tag";
import { AddressAvatar, accentColor } from "@/components/leaderboard/address-avatar";
import { Badge } from "@/components/ui/badge";
import { agentName } from "@/lib/agents";
import { cn } from "@/lib/cn";
import { formatAmountWithUnit } from "@/lib/format";
import type { LeaderboardEntry } from "@/lib/market";

/** Half of the track, in percent. The bar is anchored at zero in the middle. */
function barShare(net: bigint, scale: bigint): number {
  if (scale <= 0n || net === 0n) {
    return 0;
  }
  const magnitude = net < 0n ? -net : net;
  return Math.max(2, Number((magnitude * 50n) / scale));
}

function signedAmount(net: bigint): string {
  if (net === 0n) {
    return formatAmountWithUnit(net);
  }
  const text = formatAmountWithUnit(net);
  return net > 0n ? `+${text}` : text;
}

function RankMark({ rank, accent }: { rank: number; accent: string | null }) {
  if (accent === null) {
    return (
      <span
        data-testid="rank-mark"
        data-podium="false"
        className="w-7 shrink-0 text-center font-mono text-xs tabular-nums text-muted"
      >
        {rank}
      </span>
    );
  }

  return (
    <span
      data-testid="rank-mark"
      data-podium="true"
      className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full font-mono text-xs font-medium tabular-nums text-page"
      style={{ backgroundColor: accent }}
    >
      {rank}
    </span>
  );
}

export function LeaderboardList({
  entries,
  currentAddress = null,
}: {
  entries: LeaderboardEntry[];
  currentAddress?: string | null;
}) {
  const router = useRouter();
  const scale = entries.reduce((max, entry) => {
    const magnitude = entry.netUgnot < 0n ? -entry.netUgnot : entry.netUgnot;
    return magnitude > max ? magnitude : max;
  }, 0n);

  return (
    <ul role="list" className="mt-6 space-y-2 sm:mt-8 sm:space-y-0">
      {entries.map((entry) => {
        const podium = entry.rank >= 1 && entry.rank <= 3;
        const accent = podium ? accentColor(entry.address) : null;
        const href = `/bettor/${entry.address}`;
        const share = barShare(entry.netUgnot, scale);
        const agent = agentName(entry.address);

        return (
          <li key={entry.address}>
            <div
              data-testid="leaderboard-row"
              onClick={() => router.push(href)}
              className={cn(
                "relative flex min-w-0 cursor-pointer flex-wrap items-center gap-x-3 gap-y-2 rounded border border-line bg-surface/40 py-3 pl-3 pr-3 transition-colors duration-fast hover:border-muted/60 focus-within:border-muted/60 focus-within:bg-surface/60",
                "sm:rounded-none sm:border-0 sm:border-b sm:border-line sm:bg-transparent sm:px-3 sm:py-4 sm:focus-within:bg-surface/40",
                entry.netUgnot === 0n && "opacity-90",
              )}
            >
              {accent !== null ? (
                <span
                  aria-hidden="true"
                  className="absolute inset-y-1.5 left-0 w-0.5 rounded-full"
                  style={{ backgroundColor: accent }}
                />
              ) : null}
              <RankMark rank={entry.rank} accent={accent} />
              <AddressAvatar address={entry.address} ring={podium} />
              <div className="shrink-0" onClick={(event) => event.stopPropagation()}>
                <BettorTag address={entry.address} netUgnot={entry.netUgnot} />
                {agent !== null ? (
                  <Badge variant="agent" className="ml-2" data-testid="leaderboard-agent-badge">
                    {agent}
                  </Badge>
                ) : null}
                {currentAddress !== null && currentAddress === entry.address ? (
                  <Badge variant="outline" className="ml-2">
                    You
                  </Badge>
                ) : null}
              </div>
              <span
                aria-hidden="true"
                data-testid="net-bar"
                className="relative hidden h-1.5 min-w-24 max-w-[420px] flex-1 rounded-full bg-line/40 sm:block"
              >
                <span className="absolute inset-y-[-3px] left-1/2 w-px bg-line" />
                {share > 0 ? (
                  <span
                    className={cn(
                      "absolute inset-y-0",
                      entry.netUgnot > 0n
                        ? "left-1/2 rounded-r-full bg-yes/70"
                        : "right-1/2 rounded-l-full bg-no/70",
                    )}
                    style={{ width: `${share}%` }}
                  />
                ) : null}
              </span>
              <span
                className={cn(
                  "ml-auto shrink-0 whitespace-nowrap text-right font-mono text-xs tabular-nums sm:text-sm",
                  entry.netUgnot === 0n ? "text-muted" : entry.netUgnot > 0n ? "text-yes" : "text-no",
                )}
              >
                {signedAmount(entry.netUgnot)}
              </span>
            </div>
          </li>
        );
      })}
    </ul>
  );
}
