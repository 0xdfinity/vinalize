import { describe, expect, it } from "vitest";
import {
  draftQuestion,
  draftRule,
  formatCloseTime,
  formatDay,
  lintQuestion,
  type MarketDraft,
} from "@/lib/questions";

/** A sports draft as the fixture list hands it over, governing letters and all. */
function matchDraft(leg: "home" | "draw" | "away"): MarketDraft {
  return {
    kind: "match_win",
    matchId: "epl-liv-lee-2026-12-12",
    closeMs: 1797100000000,
    kickoffMs: 1797094800000,
    leg,
    names: { home: "Liverpool FC", away: "Leeds United FC" },
  } as MarketDraft;
}

describe("draftQuestion for a match", () => {
  it("writes the clubs the way a bettor says them", () => {
    expect(draftQuestion(matchDraft("home"))).toBe(
      "Will Liverpool beat Leeds United in their Premier League match on 12 Dec 2026? A draw is NO; no result refunds.",
    );
    expect(draftQuestion(matchDraft("draw"))).toBe(
      "Will Liverpool and Leeds United draw in their Premier League match on 12 Dec 2026? No result refunds.",
    );
    expect(draftQuestion(matchDraft("away"))).toBe(
      "Will Leeds United beat Liverpool in their Premier League match on 12 Dec 2026? A draw is NO; no result refunds.",
    );
  });

  it("keeps a name that is only governing letters", () => {
    const draft = {
      ...matchDraft("home"),
      names: { home: "FC", away: "Arsenal" },
    } as MarketDraft;

    expect(draftQuestion(draft)).toBe(
      "Will FC beat Arsenal in their Premier League match on 12 Dec 2026? A draw is NO; no result refunds.",
    );
  });
});

describe("draftRule for a match", () => {
  it("states the settlement in the same club names the headline uses", () => {
    expect(draftRule(matchDraft("home"))).toBe(
      "YES if Liverpool beat Leeds United. A match whose result is never recorded refunds every bet.",
    );
    expect(draftRule(matchDraft("draw"))).toContain("Liverpool and Leeds United finish level");
  });
});

describe("draftQuestion while a field is half typed", () => {
  it("never throws on text that is not an amount yet", () => {
    const drafts: MarketDraft[] = [
      { kind: "price_above", symbol: "BTC", priceUsd: "abc", closeMs: 0 },
      { kind: "price_above", symbol: "BTC", priceUsd: "1.2.3", closeMs: 0 },
      { kind: "wrapped_balance", target: "g1x", ownWallet: true, amount: "abc", closeMs: 0 },
      { kind: "supply", amount: "abc", closeMs: 0 },
      { kind: "wrapped_supply", amount: "abc", closeMs: 0 },
    ];
    for (const draft of drafts) {
      expect(() => draftQuestion(draft)).not.toThrow();
      expect(() => draftRule(draft)).not.toThrow();
    }
  });

  it("still reads a complete amount normally", () => {
    expect(
      draftQuestion({ kind: "price_above", symbol: "BTC", priceUsd: "40000.5", closeMs: 0 }),
    ).toContain("$40,000.50");
    expect(
      draftQuestion({ kind: "wrapped_balance", target: "g1x", ownWallet: true, amount: "1200", closeMs: 0 }),
    ).toContain("1,200 wugnot (0.0012 GNOT)");
  });
});

describe("draftQuestion for supply", () => {
  it("reads base units as the GNOT the chain stores them in", () => {
    const draft: MarketDraft = { kind: "supply", amount: "500000000000", closeMs: 0 };
    expect(draftQuestion(draft)).toContain("500,000 GNOT");
    expect(draftRule(draft)).toContain("500,000 GNOT");
  });
});

describe("lintQuestion", () => {
  const price: MarketDraft = { kind: "price_above", symbol: "BTC", priceUsd: "45000", closeMs: 0 };
  const wrapped: MarketDraft = {
    kind: "wrapped_balance",
    target: "g1x",
    ownWallet: true,
    amount: "100",
    closeMs: 0,
  };
  const balance: MarketDraft = {
    kind: "balance",
    target: "g1x",
    ownWallet: true,
    amount: "250",
    closeMs: 0,
  };

  it("passes the question it composes for each kind", () => {
    const drafts: MarketDraft[] = [
      price,
      wrapped,
      balance,
      { kind: "wrapped_supply", amount: "1000", closeMs: 0 },
      { kind: "valset_count", amount: "60", closeMs: 0 },
      { kind: "gov_passes", proposalId: "4", closeMs: 0 },
      { kind: "gov_denied", proposalId: "4", closeMs: 0 },
      {
        kind: "external_report",
        realmPath: "gno.land/r/demo/game",
        predicate: "yes once the counter meets the trigger threshold",
        closeMs: 0,
      },
    ];
    for (const draft of drafts) {
      expect(lintQuestion(draftQuestion(draft), draft)).toEqual([]);
    }
  });

  it("flags a number that disagrees with the stored unit", () => {
    const text =
      "Will the wallet hold at least 100 wrapped GNOT at settlement on or after Fri 11 Dec 2026, 18:00 UTC?";
    expect(lintQuestion(text, wrapped).map((warning) => warning.code)).toContain("unit_mismatch");
    expect(
      lintQuestion(
        "Will the wallet hold at least 250000000 GNOT at settlement on or after Fri 11 Dec 2026, 18:00 UTC?",
        balance,
      ).map((warning) => warning.code),
    ).toContain("unit_mismatch");
  });

  it("flags above where the realm checks at least", () => {
    const text =
      "Will BTC be above $45,000 at settlement on or after Mon 7 Dec 2026, 12:00 UTC?";
    expect(lintQuestion(text, price).map((warning) => warning.code)).toContain(
      "above_not_at_least",
    );
  });

  it("flags a date without a year and a time without UTC", () => {
    expect(
      lintQuestion("Will BTC be at least $45,000 at settlement on or after Mon 7 Dec, 12:00 UTC?", price).map(
        (warning) => warning.code,
      ),
    ).toContain("date_missing_year");
    expect(
      lintQuestion("Will BTC be at least $45,000 at settlement on or after Mon 7 Dec 2026, 12:00?", price).map(
        (warning) => warning.code,
      ),
    ).toContain("date_missing_utc");
  });

  it("flags a close time after kickoff", () => {
    expect(lintQuestion(draftQuestion(matchDraft("home")), matchDraft("home")).map((warning) => warning.code)).toContain(
      "close_after_event",
    );
  });

  it("flags a shortened address", () => {
    const text =
      "Will g1tj0ppl… hold at least 1 GNOT at settlement on or after Thu 10 Dec 2026, 18:00 UTC?";
    expect(
      lintQuestion(text, { ...balance, amount: "1" }).map((warning) => warning.code),
    ).toContain("truncated_address");
  });

  it("flags vague words that name no subject", () => {
    expect(
      lintQuestion("Will GovDAO proposal #4 pass?", {
        kind: "gov_passes",
        proposalId: "4",
        closeMs: 0,
      }).map((warning) => warning.code),
    ).toContain("vague_subject");
    expect(
      lintQuestion("Will resolver_counter report yes at settlement on or after Sat 5 Dec 2026, 18:00 UTC?", {
        kind: "external_report",
        realmPath: "gno.land/r/demo/resolver_counter",
        predicate: "yes",
        closeMs: 0,
      }).map((warning) => warning.code),
    ).toContain("vague_subject");
    expect(
      lintQuestion(
        "Will the wallet hold at least 1,000 tokens at settlement on or after Fri 11 Dec 2026, 18:00 UTC?",
        wrapped,
      ).map((warning) => warning.code),
    ).toContain("vague_subject");
  });
});

describe("formatting a close time outside the Date range", () => {
  it("says unknown instead of throwing", () => {
    const beyondDate = Number.MAX_SAFE_INTEGER * 1000;
    expect(() => new Date(beyondDate).toISOString()).toThrow();
    expect(formatCloseTime(beyondDate)).toBe("an unknown time");
    expect(formatDay(beyondDate)).toBe("an unknown date");
  });
});
