export type PriceSample = { height: bigint; value: number };
export type PricePollResult = PriceSample | null;

const DEFAULT_CAP = 500;
const MIN_CAP = 1;

export type PriceHistory = {
  samples(): PriceSample[];
  latest(): PriceSample | null;
  record(sample: PricePollResult): PriceSample[];
  refresh(): Promise<PriceSample[]>;
};

function isSample(sample: PricePollResult): sample is PriceSample {
  return (
    sample !== null &&
    typeof sample.height === "bigint" &&
    sample.height >= 0n &&
    typeof sample.value === "number" &&
    Number.isFinite(sample.value)
  );
}

export function createPriceHistory(
  poll: () => Promise<PricePollResult>,
  options?: { cap?: number },
): PriceHistory {
  const cap =
    options?.cap !== undefined && Number.isSafeInteger(options.cap) && options.cap >= MIN_CAP
      ? options.cap
      : DEFAULT_CAP;
  let series: PriceSample[] = [];

  function record(sample: PricePollResult): PriceSample[] {
    if (!isSample(sample)) {
      return [...series];
    }
    const merged = series
      .filter((item) => item.height !== sample.height)
      .concat(sample)
      .sort((left, right) => (left.height < right.height ? -1 : left.height > right.height ? 1 : 0));
    series = merged.slice(Math.max(0, merged.length - cap));
    return [...series];
  }

  async function refresh(): Promise<PriceSample[]> {
    try {
      return record(await poll());
    } catch {
      return [...series];
    }
  }

  return {
    samples: () => [...series],
    latest: () => (series.length > 0 ? series[series.length - 1] : null),
    record,
    refresh,
  };
}
