"use client";

import Link from "next/link";
import { formatAmountWithUnit } from "@/lib/format";
import { withSlipAmount, type FixtureView, type MatchOption } from "@/lib/market";

/**
 * A fixture reads as one match with three options. The realm only ever settles a
 * yes or no question, so each option is its own market and this links to it
 * instead of blending pools into a number nothing pays out.
 */

const ROW_BASE = "block rounded border px-4 py-3";

function OptionBody({ option }: { option: MatchOption }) {
  return (
    <>
      <span className="block text-sm font-medium leading-5 text-ink">{option.label}</span>
      <span className="mt-1 block font-mono text-base tabular-nums text-ink">
        {option.odds ?? "No bets"}
      </span>
      <span className="mt-1 block text-xs text-muted">
        {option.odds === null
          ? "Refunded if it wins"
          : `${formatAmountWithUnit(option.poolUgnot)} staked`}
      </span>
      {option.status === "Open" ? null : (
        <span className="mt-1 block text-xs text-muted">{option.status}</span>
      )}
    </>
  );
}

export function MatchOptionList({
  options,
  amount = "",
  title = "Pick a result",
  titleAs = "h2",
  className = "mt-6",
}: {
  options: MatchOption[];
  /** The stake already typed in the slip, carried into every option link. */
  amount?: string;
  title?: string;
  /** A card nests under the page headings, so it asks for the shallower one. */
  titleAs?: "h2" | "h3";
  className?: string;
}) {
  if (options.length === 0) {
    return null;
  }
  const headingId = `match-options-${options
    .map((option) => option.market.id.toString())
    .join("-")}`;
  const notes = [
    options.some((option) => option.odds === null)
      ? "An option nobody backed is refunded if it wins."
      : null,
    "A match whose result is never recorded refunds every bet.",
  ].filter((note): note is string => note !== null);

  return (
    <section aria-labelledby={headingId} className={className}>
      {titleAs === "h3" ? (
        <h3 id={headingId} className="text-sm font-medium text-ink">
          {title}
        </h3>
      ) : (
        <h2 id={headingId} className="text-base font-medium text-ink">
          {title}
        </h2>
      )}
      <ul className="mt-3 grid gap-3 sm:grid-cols-3">
        {options.map((option) => (
          <li key={option.key}>
            {option.selected ? (
              <div
                data-testid="match-option"
                data-selected="true"
                aria-current="true"
                className={`${ROW_BASE} border-ink bg-surface`}
              >
                <OptionBody option={option} />
              </div>
            ) : (
              <Link
                data-testid="match-option"
                href={withSlipAmount(option.href, amount)}
                className={`${ROW_BASE} border-line hover:border-muted hover:bg-surface`}
              >
                <OptionBody option={option} />
              </Link>
            )}
          </li>
        ))}
      </ul>
      <p className="mt-3 text-xs leading-5 text-muted">{notes.join(" ")}</p>
    </section>
  );
}

export function MatchFixtureTitle({
  view,
  as = "p",
  className = "",
}: {
  view: FixtureView;
  as?: "p" | "h1" | "h3";
  className?: string;
}) {
  const meta = [view.competition, view.when].filter(Boolean).join(" · ");
  const title = `${view.home} vs ${view.away}`;
  return (
    <div className={className}>
      {as === "h1" ? (
        <h1 className="text-2xl font-semibold leading-8 tracking-tight text-ink">{title}</h1>
      ) : as === "h3" ? (
        <h3 className="text-base font-medium leading-6 text-ink">{title}</h3>
      ) : (
        <p className="text-base font-medium leading-6 text-ink">{title}</p>
      )}
      {meta ? <p className="mt-1 text-xs text-muted">{meta}</p> : null}
    </div>
  );
}
