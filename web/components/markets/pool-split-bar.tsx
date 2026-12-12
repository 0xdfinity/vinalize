import { formatBasisPoints } from "@/lib/format";
import { calculateOdds } from "@/lib/math";

export function PoolSplitBar({
  yesPoolUgnot,
  noPoolUgnot,
  detailed = false,
  className,
  sideLabels = { yes: "YES", no: "NO" },
}: {
  yesPoolUgnot: bigint;
  noPoolUgnot: bigint;
  detailed?: boolean;
  className?: string;
  /** Replaces YES and NO on a fixture leg, where the sides have team names. */
  sideLabels?: { yes: string; no: string };
}) {
  const total = yesPoolUgnot + noPoolUgnot;
  if (total <= 0n) {
    return null;
  }
  const [yesBps, noBps] = calculateOdds(yesPoolUgnot, noPoolUgnot);
  return (
    <div className={className}>
      <div
        role="img"
        aria-label={`Pool split: ${formatBasisPoints(yesBps)} ${sideLabels.yes} and ${formatBasisPoints(noBps)} ${sideLabels.no}`}
        className={`flex w-full overflow-hidden rounded-sm ${detailed ? "h-3" : "h-1.5"}`}
      >
        <div className="bg-yes" style={{ width: `${yesBps / 100}%` }} />
        <div className="bg-no" style={{ width: `${noBps / 100}%` }} />
      </div>
      {detailed ? (
        <div className="mt-3 flex flex-wrap items-center gap-x-8 gap-y-2 font-mono text-xs tabular-nums">
          <span className="text-yes">
            {sideLabels.yes} {formatBasisPoints(yesBps)}
          </span>
          <span className="text-no">
            {sideLabels.no} {formatBasisPoints(noBps)}
          </span>
        </div>
      ) : null}
    </div>
  );
}
