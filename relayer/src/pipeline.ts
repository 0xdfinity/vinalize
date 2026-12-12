import { acceptsPriceSubmission, acceptsResultSubmission } from "./feed-shape.ts";
import type { DataPoint, SubmissionDecision } from "./types.ts";

// Tracks submitted key and round pairs so one poll round can never submit the
// same key twice, even when several source lists feed the same round.
export class Deduplicator {
  private readonly seen = new Set<string>();

  // Returns true when the pair was already recorded, false on first sight.
  isDuplicate(key: string, round: number): boolean {
    const id = JSON.stringify([key, round]);
    if (this.seen.has(id)) return true;
    this.seen.add(id);
    return false;
  }
}

// r/feed SubmitResult stores one result per match id permanently and panics on
// a repeat, so a finished fixture must be planned at most once for the whole
// process, unlike a price which is re-observed every round.
export class ResultLedger {
  private readonly seen = new Set<string>();

  // Returns true when this match id was already planned, false on first sight.
  alreadyReported(matchId: string): boolean {
    if (this.seen.has(matchId)) return true;
    this.seen.add(matchId);
    return false;
  }

  // Releases a fixture whose submission never reached the chain, so a later round
  // can carry its result instead of losing the match for the whole window.
  forget(matchId: string): void {
    this.seen.delete(matchId);
  }

  size(): number {
    return this.seen.size;
  }
}

// r/feed stores one result per match id permanently and panics on a repeat. That
// panic is the chain confirming the record is already there, so it ends the
// fixture's life in this process rather than failing a round.
const ALREADY_STORED = /result already stored/i;

export function isAlreadyStoredFailure(message: string): boolean {
  return ALREADY_STORED.test(message);
}

// Median over scaled integer strings: odd count takes the middle element,
// even count takes integer division of the middle two. BigInt keeps sums of
// near cap values exact; all inputs are non negative so BigInt division is
// floor division.
export function medianOf(values: readonly string[]): string {
  if (values.length === 0) throw new Error("median of empty value list");
  const sorted = values
    .map(value => BigInt(value))
    .sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
  const middle = Math.floor(sorted.length / 2);
  const upper = sorted[middle];
  if (upper === undefined) throw new Error("median index out of range");
  if (sorted.length % 2 === 1) return upper.toString();
  const lower = sorted[middle - 1];
  if (lower === undefined) throw new Error("median index out of range");
  return ((lower + upper) / 2n).toString();
}

export interface StalenessAssessment {
  stale: boolean;
  ageBlocks: number | null;
}

// Heights come from gnokey submit receipts (the HEIGHT line). An unknown
// height never blocks a submission. stale is true only when the newest
// observation is strictly older than maxAgeBlocks.
export function assessStaleness(
  newestHeight: number | null,
  currentHeight: number | null,
  maxAgeBlocks: number,
): StalenessAssessment {
  if (newestHeight === null || currentHeight === null) return { stale: false, ageBlocks: null };
  const ageBlocks = currentHeight - newestHeight;
  return { stale: ageBlocks > maxAgeBlocks, ageBlocks };
}

export class StalenessGuard {
  constructor(private readonly maxAgeBlocks: number) {}

  check(newestHeight: number | null, currentHeight: number | null): StalenessAssessment {
    return assessStaleness(newestHeight, currentHeight, this.maxAgeBlocks);
  }
}

// Groups points by key, medians every group, then applies the key and round
// dedup so later source lists cannot resubmit a key inside the same round.
// A decision that the feed realm would reject is dropped here rather than
// signed: a panicking call still costs the gas.
export function combinePoints(
  points: readonly DataPoint[],
  round: number,
  dedup: Deduplicator,
  results: ResultLedger,
): SubmissionDecision[] {
  const groups = new Map<string, DataPoint[]>();
  for (const point of points) {
    const group = groups.get(point.key);
    if (group === undefined) groups.set(point.key, [point]);
    else group.push(point);
  }
  const decisions: SubmissionDecision[] = [];
  for (const [key, group] of groups) {
    if (dedup.isDuplicate(key, round)) continue;
    const first = group[0];
    if (first === undefined) continue;
    // Outcomes are pass through strings with no numeric order, so the first
    // observation wins; prices combine through the median.
    const kind = first.kind;
    const decimals = first.decimals ?? 0;
    const scaled = kind === "price"
      ? medianOf(group.map(point => point.value))
      : first.value;
    if (kind === "price") {
      if (!acceptsPriceSubmission(key, scaled, decimals)) continue;
    } else {
      if (!acceptsResultSubmission(key, scaled)) continue;
      if (results.alreadyReported(key)) continue;
    }
    decisions.push({ key, kind, scaled, decimals });
  }
  return decisions;
}
