import Link from "next/link";
import { closeStatus } from "@/lib/format";
import type { HabitList } from "@/lib/habits";
import { marketQuestion, type FixtureNamesLookup } from "@/lib/market";

export type SettleReadyStripProps = {
  /** The shortlist derived by `settleReady` in lib/habits. */
  list: HabitList;
  currentHeight: bigint;
  namesFor?: FixtureNamesLookup | null;
  /**
   * Applies the board's open filter. The strips sit above the board, so this
   * never links to a view that does not exist.
   */
  onSeeAll?: () => void;
};

/**
 * Markets whose close height has passed and that nobody has settled yet,
 * oldest first. Settling pays the winners, so this strip is the one part of
 * the board that is waiting on a visitor. Hidden entirely when empty.
 */
export function SettleReadyStrip({
  list,
  currentHeight,
  namesFor = null,
  onSeeAll,
}: SettleReadyStripProps) {
  const { items, total } = list;
  if (items.length === 0) {
    return null;
  }

  return (
    <section
      aria-labelledby="settle-ready-heading"
      data-testid="settle-ready"
      className="border-y border-line py-2"
    >
      <div className="flex min-h-11 flex-wrap items-center justify-between gap-x-4">
        <h2
          id="settle-ready-heading"
          className="flex items-baseline gap-2 text-xs font-medium text-ink"
        >
          Ready to settle
          <span className="font-mono tabular-nums text-muted">{total}</span>
        </h2>
        {onSeeAll ? (
          <button
            type="button"
            onClick={onSeeAll}
            className="min-h-11 px-1 text-xs text-muted underline-offset-4 hover:text-ink hover:underline focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-agent"
          >
            See all settling markets
          </button>
        ) : null}
      </div>
      <ul role="list" className="border-t border-line">
        {items.map((market) => (
          <li key={market.id.toString()} className="border-t border-line first:border-t-0">
            <Link
              href={`/market/${market.id}`}
              className="block min-h-11 py-2 text-sm hover:underline"
            >
              {/* One truncating line: the timing leads, then the question. */}
              <span className="block min-w-0 truncate">
                <span className="font-mono text-xs tabular-nums text-muted">
                  {closeStatus(market.closeHeight, currentHeight)}
                </span>
                {" · "}
                {marketQuestion(market, namesFor)}
              </span>
            </Link>
          </li>
        ))}
      </ul>
    </section>
  );
}
