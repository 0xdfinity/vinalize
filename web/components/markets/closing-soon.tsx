import Link from "next/link";
import { closeStatus } from "@/lib/format";
import type { HabitList } from "@/lib/habits";
import { marketQuestion, type FixtureNamesLookup } from "@/lib/market";

export type ClosingSoonStripProps = {
  /** The shortlist derived by `closingSoon` in lib/habits. */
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
 * The next hour of the board, ruled into one quiet strip: markets that close
 * within the window, soonest first. Hidden entirely when nothing qualifies,
 * and the timing is the chain's own block distance, never a fabricated
 * countdown.
 */
export function ClosingSoonStrip({
  list,
  currentHeight,
  namesFor = null,
  onSeeAll,
}: ClosingSoonStripProps) {
  const { items, total } = list;
  if (items.length === 0) {
    return null;
  }

  return (
    <section
      aria-labelledby="closing-soon-heading"
      data-testid="closing-soon"
      className="border-y border-line py-2"
    >
      <div className="flex min-h-11 flex-wrap items-center justify-between gap-x-4">
        <h2
          id="closing-soon-heading"
          className="flex items-baseline gap-2 text-xs font-medium text-ink"
        >
          Closing soon
          <span className="font-mono tabular-nums text-muted">{total}</span>
        </h2>
        {onSeeAll ? (
          <button
            type="button"
            onClick={onSeeAll}
            className="min-h-11 px-1 text-xs text-muted underline-offset-4 hover:text-ink hover:underline focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-agent"
          >
            See all open markets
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
