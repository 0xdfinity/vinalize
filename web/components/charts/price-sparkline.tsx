"use client";

import type { PriceSample } from "@/lib/price-history";

const WIDTH = 160;
const HEIGHT = 48;

export function PriceSparkline({
  samples,
  caption,
  className,
}: {
  samples: PriceSample[];
  caption?: string;
  className?: string;
}) {
  if (samples.length === 0) {
    return null;
  }

  const values = samples.map((sample) => sample.value);
  const min = Math.min(...values);
  const max = Math.max(...values);
  const scale = max - min || 1;
  const span = samples.length - 1;
  const xAt = (index: number) =>
    span === 0 ? WIDTH / 2 : (index / span) * WIDTH;
  const yAt = (value: number) =>
    HEIGHT - 4 - ((value - min) / scale) * (HEIGHT - 8);
  const path = samples
    .map(
      (sample, index) =>
        `${index === 0 ? "M" : "L"}${xAt(index).toFixed(2)} ${yAt(sample.value).toFixed(2)}`,
    )
    .join(" ");
  const latest = samples[samples.length - 1];
  const latestText = latest.value.toFixed(2);
  const label = caption
    ? `${caption}: latest value ${latestText}`
    : `Price trend, latest value ${latestText}`;

  return (
    <div className={className}>
      <div className="flex items-center gap-3">
        <svg
          role="img"
          aria-label={label}
          viewBox={`0 0 ${WIDTH} ${HEIGHT}`}
          preserveAspectRatio="none"
          className="h-10 min-w-0 flex-1"
        >
          <path
            d={path}
            className="stroke-ink"
            fill="none"
            strokeWidth={1.25}
            strokeLinecap="round"
            strokeLinejoin="round"
            vectorEffect="non-scaling-stroke"
          />
        </svg>
        <p className="font-mono text-xs tabular-nums text-ink">{latestText}</p>
      </div>
      {caption ? <p className="mt-1 text-xs text-muted">{caption}</p> : null}
    </div>
  );
}
