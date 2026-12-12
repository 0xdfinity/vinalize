import { describe, expect, it } from "vitest";
import {
  buildMatchId,
  isOutcome,
  marketTargetFor,
  OUTCOMES,
  parseFixtureSlug,
  slugToken,
} from "../src/match-id.ts";
import { acceptsResultSubmission, isValidMatchId } from "../src/feed-shape.ts";

describe("slugToken", () => {
  it("lowercases, strips diacritics and collapses non alphanumerics into hyphens", () => {
    expect(slugToken("Liverpool FC")).toBe("liverpool-fc");
    expect(slugToken("Fenerbahçe SK")).toBe("fenerbahce-sk");
    expect(slugToken("FK Bodø/Glimt")).toBe("fk-bodo-glimt");
    expect(slugToken("Brighton & Hove Albion FC")).toBe("brighton-hove-albion-fc");
    expect(slugToken("BV Borussia 09 Dortmund")).toBe("bv-borussia-09-dortmund");
    expect(slugToken("  Paris Saint-Germain FC  ")).toBe("paris-saint-germain-fc");
    expect(slugToken("Athletic Club de Bilbao")).toBe("athletic-club-de-bilbao");
  });

  it("never leaves a leading or trailing hyphen and returns empty for junk", () => {
    expect(slugToken("---Liverpool---")).toBe("liverpool");
    expect(slugToken("!!!")).toBe("");
    expect(slugToken("")).toBe("");
    expect(slugToken("49ers")).toBe("49ers");
  });

  it("produces tokens that survive the realm match id charset", () => {
    for (const name of ["Liverpool FC", "Fenerbahçe SK", "FK Bodø/Glimt", "Racing Club de Lens"]) {
      const token = slugToken(name);
      expect(/^[a-z0-9]+(-[a-z0-9]+)*$/.test(token)).toBe(true);
      expect(isValidMatchId(`epl-${token}-x-2026-12-02`.slice(0, 64))).toBe(true);
    }
  });
});

describe("buildMatchId", () => {
  it("joins prefix, both team tokens and the fixture date with hyphens", () => {
    expect(buildMatchId("epl", "liv", "sun", "2026-12-02")).toBe("epl-liv-sun-2026-12-02");
    expect(buildMatchId("ucl", "ars", "rma", "2026-12-09")).toBe("ucl-ars-rma-2026-12-09");
  });

  it("slugifies free form team names before joining", () => {
    expect(buildMatchId("epl", "Liverpool FC", "Sunderland AFC", "2026-12-02")).toBe("epl-liverpool-fc-sunderland-afc-2026-12-02");
    expect(buildMatchId("ucl", "FK Bodø/Glimt", "Fenerbahçe SK", "2026-12-09")).toBe("ucl-fk-bodo-glimt-fenerbahce-sk-2026-12-09");
  });

  it("rejects anything the realm would refuse instead of emitting a doomed id", () => {
    expect(buildMatchId("epl", "", "sun", "2026-12-02")).toBeNull();
    expect(buildMatchId("epl", "liv", "", "2026-12-02")).toBeNull();
    expect(buildMatchId("", "liv", "sun", "2026-12-02")).toBeNull();
    expect(buildMatchId("EPL", "liv", "sun", "2026-12-02")).toBeNull();
    expect(buildMatchId("ep l", "liv", "sun", "2026-12-02")).toBeNull();
    expect(buildMatchId("epl", "liv", "sun", "2026-13-02")).toBeNull();
    expect(buildMatchId("epl", "liv", "sun", "20261202")).toBeNull();
    expect(buildMatchId("epl", "liv", "sun", "")).toBeNull();
    // A name that pushes the id past 64 characters is dropped, not truncated,
    // because a truncated id could collide with another fixture.
    expect(buildMatchId("epl", "x".repeat(40), "y".repeat(40), "2026-12-02")).toBeNull();
  });

  it("is deterministic and separates home from away", () => {
    expect(buildMatchId("epl", "liv", "sun", "2026-12-02")).toBe(buildMatchId("epl", "liv", "sun", "2026-12-02"));
    expect(buildMatchId("epl", "sun", "liv", "2026-12-02")).toBe("epl-sun-liv-2026-12-02");
    expect(buildMatchId("epl", "liv", "sun", "2027-01-01")).toBe("epl-liv-sun-2027-01-01");
    expect(buildMatchId("ucl", "liv", "sun", "2026-12-02")).toBe("ucl-liv-sun-2026-12-02");
  });
});

describe("parseFixtureSlug", () => {
  it("reads the competition short codes and date out of a source slug", () => {
    expect(parseFixtureSlug("epl-liv-sun-2026-12-02", "epl")).toEqual({
      home: "liv",
      away: "sun",
      date: "2026-12-02",
    });
    expect(parseFixtureSlug("ucl-ars-rma-2026-12-09", "ucl")).toEqual({
      home: "ars",
      away: "rma",
      date: "2026-12-09",
    });
    expect(parseFixtureSlug("ucl-lin2-fen-2026-12-09", "ucl")).toEqual({
      home: "lin2",
      away: "fen",
      date: "2026-12-09",
    });
  });

  it("rejects derived sub event slugs and foreign competitions", () => {
    expect(parseFixtureSlug("epl-liv-sun-2026-12-02-player-props", "epl")).toBeNull();
    expect(parseFixtureSlug("epl-liv-sun-2026-12-02-total-corners", "epl")).toBeNull();
    expect(parseFixtureSlug("ucl-shd-fen-2026-11-25", "epl")).toBeNull();
    expect(parseFixtureSlug("nba-lal-bos-2026-12-02", "epl")).toBeNull();
    expect(parseFixtureSlug("epl-liv-sun-2026-13-45", "epl")).toBeNull();
    expect(parseFixtureSlug("", "epl")).toBeNull();
  });
});

describe("outcome vocabulary", () => {
  it("is exactly home, draw and away in lower case letters", () => {
    expect([...OUTCOMES].sort()).toEqual(["away", "draw", "home"]);
    for (const outcome of OUTCOMES) expect(isOutcome(outcome)).toBe(true);
    expect(isOutcome("HOME")).toBe(false);
    expect(isOutcome("win")).toBe(false);
    expect(isOutcome("visitor")).toBe(false);
  });
});

describe("marketTargetFor", () => {
  it("renders the match_win resolver target the realm accepts", () => {
    const matchId = "epl-liv-sun-2026-12-02";
    expect(marketTargetFor(matchId, "home")).toBe("epl-liv-sun-2026-12-02:home");
    expect(marketTargetFor(matchId, "draw")).toBe("epl-liv-sun-2026-12-02:draw");
    // r/vinalize/create.gno validatedMatchTarget: id part 4-64 with digits,
    // outcome part 1-32 without digits, one separator.
    expect(marketTargetFor("epl-2026-12-01-ars-che", "home")).toBe("epl-2026-12-01-ars-che:home");
    expect(marketTargetFor("abc", "home")).toBeNull();
    expect(marketTargetFor(matchId, "HOME")).toBeNull();
    expect(marketTargetFor(matchId, "home:away")).toBeNull();
  });

  it("keeps every built id and outcome submittable", () => {
    const matchId = buildMatchId("ucl", "PSV", "Club Atlético de Madrid", "2026-12-09");
    expect(matchId).not.toBeNull();
    expect(isValidMatchId(matchId ?? "")).toBe(true);
    for (const outcome of OUTCOMES) {
      expect(acceptsResultSubmission(matchId ?? "", outcome)).toBe(true);
    }
  });
});
