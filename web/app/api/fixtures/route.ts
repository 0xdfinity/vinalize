import {
  FIXTURES_ERROR_MESSAGE,
  listFixtures,
  type CompetitionId,
  type MatchFixture,
} from "@/lib/fixtures";

const MAX_LIMIT = 100;

function json(body: unknown, status: number): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      "content-type": "application/json",
      "cache-control": "no-store",
    },
  });
}

/** Upcoming fixtures a match market can be created on. */
export async function GET(request: Request) {
  const params = new URL(request.url).searchParams;
  const competitionParam = params.get("competition");
  const competition: CompetitionId | null =
    competitionParam === "epl" || competitionParam === "ucl" ? competitionParam : null;
  if (competitionParam !== null && competition === null) {
    return json({ error: "Unknown competition." }, 400);
  }

  const limitParam = params.get("limit");
  const limit = limitParam === null ? undefined : Number(limitParam);
  if (limit !== undefined && (!Number.isInteger(limit) || limit < 1 || limit > MAX_LIMIT)) {
    return json({ error: "That many fixtures is more than the form shows." }, 400);
  }

  try {
    const fixtures: MatchFixture[] = await listFixtures({
      competition: competition ?? undefined,
      limit,
      signal: request.signal,
    });
    return json({ fixtures }, 200);
  } catch {
    return json({ error: FIXTURES_ERROR_MESSAGE }, 503);
  }
}
