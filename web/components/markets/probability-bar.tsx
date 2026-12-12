/**
 * The split is one number, so the NO label is drawn from the YES label. Rounding
 * each pool on its own can publish a pair that adds to 101.
 */
export function ProbabilityBar({
  yesBps,
  compact = false,
}: {
  yesBps: number;
  compact?: boolean;
}) {
  const yes = Math.round(yesBps / 100);
  const yesLabel = `${yes}%`;
  const noLabel = `${100 - yes}%`;
  return (
    <div className={compact ? "mt-3" : "mt-5"}>
      <div
        role="img"
        aria-label={`${yesLabel} YES and ${noLabel} NO`}
        className="flex h-2 w-full overflow-hidden rounded-sm bg-no/25"
      >
        <div className="bg-yes" style={{ width: `${yes}%` }} />
      </div>
      <div className="mt-2 flex items-center justify-between font-mono text-xs tabular-nums">
        <span className="text-yes">YES {yesLabel}</span>
        <span className="text-no">NO {noLabel}</span>
      </div>
    </div>
  );
}
