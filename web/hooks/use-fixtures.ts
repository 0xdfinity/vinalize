"use client";

import { useQuery } from "@tanstack/react-query";
import type { CompetitionId, MatchFixture } from "@/lib/fixtures";

/** Fixtures change on a matchday calendar, so a form opening reuses the last read. */
export const FIXTURES_STALE_TIME_MS = 5 * 60_000;

const FALLBACK_MESSAGE = "Fixtures unavailable right now.";

export const fixtureQueryKeys = {
  fixtures: (competition: CompetitionId | "all") => ["fixtures", competition] as const,
};

function isFixture(value: unknown): value is MatchFixture {
  if (typeof value !== "object" || value === null) return false;
  const fixture = value as Record<string, unknown>;
  return (
    (fixture.competition === "epl" || fixture.competition === "ucl") &&
    typeof fixture.matchId === "string" &&
    typeof fixture.home === "string" &&
    typeof fixture.away === "string" &&
    typeof fixture.kickoff === "string"
  );
}

function messageFrom(payload: unknown): string {
  const error =
    typeof payload === "object" && payload !== null
      ? (payload as Record<string, unknown>).error
      : undefined;
  return typeof error === "string" && error.trim().length > 0 ? error.trim() : FALLBACK_MESSAGE;
}

async function readFixtures(
  competition: CompetitionId | "all",
  signal: AbortSignal,
): Promise<MatchFixture[]> {
  const query = competition === "all" ? "" : `?competition=${competition}`;
  const response = await fetch(`/api/fixtures${query}`, { signal, cache: "no-store" });
  const payload: unknown = await response.json().catch(() => null);
  if (!response.ok) throw new Error(messageFrom(payload));
  const fixtures =
    typeof payload === "object" && payload !== null
      ? (payload as Record<string, unknown>).fixtures
      : undefined;
  if (!Array.isArray(fixtures) || !fixtures.every(isFixture)) {
    throw new Error(FALLBACK_MESSAGE);
  }
  return fixtures;
}

/**
 * Upcoming fixtures for the create form. `data` is undefined while the first read
 * is running, an empty array when nothing is scheduled to start, and `error`
 * carries a sentence a bettor can be shown when the read failed.
 */
export function useFixtures(competition: CompetitionId | "all" = "all") {
  return useQuery<MatchFixture[]>({
    queryKey: fixtureQueryKeys.fixtures(competition),
    queryFn: ({ signal }) => readFixtures(competition, signal),
    staleTime: FIXTURES_STALE_TIME_MS,
    refetchOnWindowFocus: false,
    retry: 1,
  });
}
