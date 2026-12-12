import type { Activity } from "@/lib/market";

export type PoolPoint = {
  height: bigint;
  yesUgnot: bigint;
  noUgnot: bigint;
  totalUgnot: bigint;
};

export function buildPoolSeries(activities: Activity[]): PoolPoint[] {
  const ordered = activities
    .map((activity, index) => ({ activity, index }))
    .sort((left, right) => {
      if (left.activity.height !== right.activity.height) {
        return left.activity.height < right.activity.height ? -1 : 1;
      }
      return left.index - right.index;
    });
  if (ordered.length === 0) {
    return [];
  }
  let yes = 0n;
  let no = 0n;
  const points: PoolPoint[] = [
    { height: ordered[0].activity.height, yesUgnot: 0n, noUgnot: 0n, totalUgnot: 0n },
  ];
  for (const { activity } of ordered) {
    if (activity.side === "yes") {
      yes += activity.stakeUgnot;
    } else {
      no += activity.stakeUgnot;
    }
    points.push({
      height: activity.height,
      yesUgnot: yes,
      noUgnot: no,
      totalUgnot: yes + no,
    });
  }
  return points;
}
