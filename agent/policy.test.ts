import { describe, expect, it, vi } from "vitest";
import {
  broadcastIfAllowed,
  selectBet,
  validateCandidate,
  type Candidate,
} from "./policy.js";

const base = (): Candidate => ({
  marketId: 1n,
  closeHeight: 200n,
  currentHeight: 100n,
  actual: 300n,
  target: 250n,
  yesBps: 4500,
  noBps: 5500,
  stakeUgnot: 1_000_000n,
  remainingBudget: 50_000_000n,
  resolverKind: "balance",
});

describe("selectBet", () => {
  it("rejects a closed market at the close height", () => {
    const candidate = { ...base(), currentHeight: 200n };
    expect(selectBet(candidate)).toBeNull();
  });

  it("rejects a market past the close height", () => {
    const candidate = { ...base(), currentHeight: 201n };
    expect(selectBet(candidate)).toBeNull();
  });

  it("rejects a zero stake", () => {
    const candidate = { ...base(), stakeUgnot: 0n };
    expect(selectBet(candidate)).toBeNull();
  });

  it("rejects a negative stake", () => {
    const candidate = { ...base(), stakeUgnot: -1n };
    expect(selectBet(candidate)).toBeNull();
  });

  it("rejects a stake above the remaining budget", () => {
    const candidate = { ...base(), stakeUgnot: 50_000_001n };
    expect(selectBet(candidate)).toBeNull();
  });

  it("selects YES when the on-chain value meets the target and YES is underpriced", () => {
    expect(selectBet(base())).toEqual({
      marketId: 1n,
      side: true,
      amount: 1_000_000n,
    });
  });

  it("selects YES at the exact target threshold", () => {
    const candidate = { ...base(), actual: 250n, yesBps: 4999 };
    expect(selectBet(candidate)).toEqual({
      marketId: 1n,
      side: true,
      amount: 1_000_000n,
    });
  });

  it("selects NO when the on-chain value is below the target and NO is underpriced", () => {
    const candidate = { ...base(), actual: 249n, yesBps: 5500, noBps: 4200 };
    expect(selectBet(candidate)).toEqual({
      marketId: 1n,
      side: false,
      amount: 1_000_000n,
    });
  });

  it("finds no edge when the underpriced side disagrees with the on-chain value", () => {
    expect(selectBet({ ...base(), yesBps: 5500, noBps: 4500 })).toBeNull();
    expect(selectBet({ ...base(), actual: 249n })).toBeNull();
  });

  it("finds no edge at an exact 5000 bps threshold", () => {
    expect(selectBet({ ...base(), yesBps: 5000, noBps: 5000 })).toBeNull();
    expect(selectBet({ ...base(), actual: 249n, yesBps: 5000, noBps: 5000 })).toBeNull();
  });

  it("never returns an amount larger than the configured stake", () => {
    const bet = selectBet(base());
    expect(bet).not.toBeNull();
    expect(bet?.amount).toBe(base().stakeUgnot);
  });

  it("fails closed on malformed candidate data", () => {
    const malformed: unknown[] = [
      null,
      undefined,
      42,
      "candidate",
      [],
      { ...base(), marketId: undefined },
      { ...base(), stakeUgnot: "1000000" },
      { ...base(), yesBps: 4500.5 },
      { ...base(), noBps: Number.NaN },
      { ...base(), noBps: Number.POSITIVE_INFINITY },
      { ...base(), yesBps: 10_001 },
    ];
    for (const candidate of malformed) {
      expect(selectBet(candidate as Candidate)).toBeNull();
    }
  });

  it.each(["wrapped_balance", "supply", "wrapped_supply", "counter"])(
    "ignores %s markets",
    (resolverKind) => {
      // The observing caller must not bet on a condition it has not read.
      // Reaching this call site requires a deliberate cast: the literal
      // `Candidate["resolverKind"]` type rejects every other kind at compile
      // time, so this asserts the runtime guard behind it.
      const candidate = { ...base(), resolverKind } as Candidate;
      expect(selectBet(candidate)).toBeNull();
    },
  );

  it("fails closed when resolverKind is missing", () => {
    const candidate: Partial<Candidate> = { ...base() };
    delete candidate.resolverKind;
    expect(selectBet(candidate as Candidate)).toBeNull();
  });

  it("fails closed when resolverKind is not a string", () => {
    const malformed: unknown[] = [undefined, null, 0, 1, true, "", {}, [], "Balance"];
    for (const resolverKind of malformed) {
      expect(selectBet({ ...base(), resolverKind } as Candidate)).toBeNull();
    }
  });

  it("keeps the balance literal as the only assignable resolver kind", () => {
    // @ts-expect-error only the balance resolver is assignable to Candidate
    const candidate: Candidate = { ...base(), resolverKind: "wrapped_supply" };
    expect(selectBet(candidate)).toBeNull();
  });
});

describe("validateCandidate", () => {
  it("rejects negative values with an explicit error", () => {
    expect(() => validateCandidate({ ...base(), target: -1n })).toThrow(/negative/);
    expect(() => validateCandidate({ ...base(), closeHeight: -1n })).toThrow(/negative/);
  });

  it("rejects non-integer and non-bigint amounts with an explicit error", () => {
    expect(() => validateCandidate({ ...base(), stakeUgnot: 1.5 })).toThrow(/bigint/);
    expect(() => validateCandidate({ ...base(), stakeUgnot: 1000 })).toThrow(/bigint/);
    expect(() => validateCandidate({ ...base(), yesBps: 49.5 })).toThrow(/integer/);
  });

  it("rejects a missing field with an explicit error", () => {
    const { remainingBudget: _removed, ...missing } = base();
    expect(() => validateCandidate(missing)).toThrow(/remainingBudget/);
  });

  it("rejects a candidate with no resolverKind with an explicit error", () => {
    const candidate: Partial<Candidate> = { ...base() };
    delete candidate.resolverKind;
    expect(() => validateCandidate(candidate)).toThrow(/^candidate is missing resolverKind/);
  });

  it.each(["wrapped_balance", "supply", "wrapped_supply", "counter"])(
    "rejects a %s resolver with the exact reason",
    (resolverKind) => {
      expect(() => validateCandidate({ ...base(), resolverKind })).toThrow(
        /^resolverKind must be balance/,
      );
    },
  );

  it("refuses an unobserved resolver before any amount field is examined", () => {
    const candidate = {
      resolverKind: "supply",
      yesBps: 4500,
      noBps: 5500,
    } as unknown as Partial<Candidate>;
    expect(() => validateCandidate(candidate)).toThrow(/^resolverKind must be balance/);
  });

  it("accepts the balance resolver and keeps it in the normalized candidate", () => {
    expect(validateCandidate(base())).toEqual(base());
  });
});

describe("broadcastIfAllowed", () => {
  it("never broadcasts a rejected bet", () => {
    const broadcast = vi.fn();
    const rejected: Candidate[] = [
      { ...base(), currentHeight: 200n },
      { ...base(), stakeUgnot: 0n },
      { ...base(), stakeUgnot: 51_000_000n },
      { ...base(), yesBps: 5500, noBps: 4500 },
      { ...base(), actual: 249n },
      { ...base(), yesBps: 5000, noBps: 5000 },
      { ...base(), stakeUgnot: -1n },
      { ...base(), noBps: Number.NaN },
    ];

    for (const candidate of rejected) {
      expect(broadcastIfAllowed(candidate, broadcast)).toBe(false);
    }
    expect(broadcast).not.toHaveBeenCalled();
  });

  it("broadcasts exactly one capped, allowed bet", () => {
    const broadcast = vi.fn();
    expect(broadcastIfAllowed(base(), broadcast)).toBe(true);
    expect(broadcast).toHaveBeenCalledTimes(1);
    expect(broadcast).toHaveBeenCalledWith({
      marketId: 1n,
      side: true,
      amount: 1_000_000n,
    });
  });

  it("never broadcasts a wrapped or supply market", () => {
    const broadcast = vi.fn();
    for (const resolverKind of ["wrapped_balance", "supply", "wrapped_supply"]) {
      const candidate = { ...base(), resolverKind } as Candidate;
      expect(broadcastIfAllowed(candidate, broadcast)).toBe(false);
    }
    expect(broadcast).not.toHaveBeenCalled();
  });
});
