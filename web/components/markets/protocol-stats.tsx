import { Skeleton } from "@/components/ui/skeleton";
import { cn } from "@/lib/cn";
import type { AgentStats } from "@/lib/agents";
import type { ProtocolStats } from "@/lib/market";
import { protocolBandCells, type StatCell, type WalletCount } from "@/lib/stats";

export type ProtocolStatsBandProps = {
  stats?: ProtocolStats;
  /**
   * The wallet union from `useWalletCount`. Its status decides between a
   * skeleton, an unavailable mark and the count, which carries a "+" when a
   * read hit its window.
   */
  walletCount?: WalletCount;
  agentStats?: AgentStats;
};

const TONE_CLASS: Record<StatCell["tone"], string> = {
  default: "text-ink",
  muted: "text-muted",
  agent: "text-agent",
};

/** A skeleton keeps the width of the value that will replace it. */
const SKELETON_WIDTH: Record<StatCell["key"], string> = {
  wallets: "w-8",
  markets: "w-8",
  settled: "w-8",
  staked: "w-20",
  bets: "w-8",
  agent: "w-8",
};

function Cell({ cell }: { cell: StatCell }) {
  return (
    <div
      role="group"
      aria-label={cell.label}
      title={cell.note}
      className="min-w-0 lg:border-l lg:border-line lg:pl-5 lg:first:border-l-0 lg:first:pl-0"
    >
      <dt className="text-xs leading-5 text-muted">{cell.label}</dt>
      <dd
        className={cn(
          "mt-1 flex min-w-0 items-center gap-1.5 font-mono text-xl leading-7 tabular-nums",
          TONE_CLASS[cell.tone],
        )}
      >
        {cell.live ? (
          <span
            data-testid="agent-live-dot"
            aria-hidden="true"
            className="size-1.5 shrink-0 rounded-full bg-agent"
          />
        ) : null}
        {cell.value === null ? (
          <Skeleton className={cn("h-5", SKELETON_WIDTH[cell.key])} />
        ) : (
          <span className="truncate">{cell.value}</span>
        )}
      </dd>
    </div>
  );
}

/**
 * The protocol's own numbers, ruled under the hero: six figures read from the
 * realm, each one a count or a sum the chain reported. Anything still in
 * flight holds its geometry as a skeleton, so the band never invents a zero.
 */
export function ProtocolStatsBand({
  stats,
  walletCount,
  agentStats,
}: ProtocolStatsBandProps) {
  const cells = protocolBandCells({ stats, walletCount, agentStats });

  return (
    <dl
      aria-label="Protocol totals"
      data-testid="protocol-stats"
      className="mt-6 grid grid-cols-2 gap-x-6 gap-y-5 border-y border-line py-4 sm:grid-cols-3 lg:grid-cols-6 lg:gap-x-0"
    >
      {cells.map((cell) => (
        <Cell key={cell.key} cell={cell} />
      ))}
    </dl>
  );
}
