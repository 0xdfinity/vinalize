import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  CreateMarketDialog,
  type CreateMarketInput,
  type FixtureOption,
} from "@/components/markets/create-market-dialog";
import { RESOLVER_KINDS, type ResolverKind } from "@/lib/resolvers";
import { CREATABLE_KINDS } from "@/lib/questions";
import { feedWrapper, makeWallet } from "./fixtures";

vi.mock("@/lib/realm-explorer", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/realm-explorer")>()),
  fetchRealmSource: vi.fn(async (rpcUrl: string, path: string) => ({
    path,
    files: [{ name: "game.gno", source: "package game" }],
    source: "package game",
    functions: [{ name: "GetStatus", params: [], returnType: "string" }],
  })),
  packageExists: vi.fn(async () => true),
}));

vi.mock("@/lib/gno", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/gno")>()),
  readFeedPrice: async () => "(4415850 int64)\n(2 uint8)\n(1634065 int64)\n(true bool)",
}));

const FIXTURES: FixtureOption[] = [
  {
    matchId: "epl-ars-che-2026-12-06",
    home: "Arsenal",
    away: "Chelsea",
    competition: "epl",
    kickoffMs: Date.now() + 2 * 60 * 60_000,
  },
];

// The wrapper is a component, so it is written out once and reused.
const Providers = feedWrapper({ BTC: "4415850" });

function renderDialog() {
  const onCreate = vi.fn(async (input: CreateMarketInput) => ({
    hash: "AA",
    question: input.question,
  }));
  const onCreateMany = vi.fn(async (inputs: CreateMarketInput[]) => ({
    hash: "AA",
    count: inputs.length,
  }));
  render(
    <Providers>
      <CreateMarketDialog
        open
        onOpenChange={vi.fn()}
        wallet={makeWallet()}
        currentHeight={100n}
        onCreate={onCreate}
        onCreateMany={onCreateMany}
        fixtures={FIXTURES}
        fixturesStatus="ready"
        realmPath="gno.land/r/tester/vinalize"
      />
    </Providers>,
  );
  return { onCreate, onCreateMany };
}

function pickTopic(label: string) {
  fireEvent.click(screen.getByRole("button", { name: new RegExp(label, "i") }));
}

function submitAfterClose(height = "500") {
  fireEvent.change(screen.getByLabelText("Close block"), { target: { value: height } });
  fireEvent.click(screen.getByRole("button", { name: "Create market" }));
}

/** The technical on-chain metrics sit behind a disclosure, as they should. */
function openAdvanced() {
  fireEvent.click(screen.getByText("Advanced on-chain metrics"));
}

type KindCase = {
  kind: ResolverKind;
  drive: () => void | Promise<void>;
  /** The arguments this kind must put on chain, so a wrong unit is caught. */
  check: (input: CreateMarketInput) => void;
};

async function loadRealmGetter() {
  pickTopic("Any realm");
  fireEvent.change(screen.getByLabelText("Realm path"), {
    target: { value: "gno.land/r/demo/game" },
  });
  await act(async () => {
    fireEvent.click(screen.getByRole("button", { name: "Load realm" }));
  });
  await waitFor(() =>
    expect(screen.getByRole("button", { name: /GetStatus\(\)/ })).toBeInTheDocument(),
  );
  fireEvent.click(screen.getByRole("button", { name: /GetStatus\(\)/ }));
  fireEvent.change(screen.getByLabelText("Expected value"), { target: { value: "open" } });
  await waitFor(() => expect(screen.getByText("Found on chain")).toBeInTheDocument());
}

const KINDS: KindCase[] = [
  {
    kind: "price_above",
    drive: () => {
      fireEvent.change(screen.getByLabelText("Price to beat"), { target: { value: "40000" } });
    },
    check: (input) => {
      expect(input.target).toBe("BTC");
      expect(input.threshold).toBe(4_000_000n);
    },
  },
  {
    kind: "match_win",
    drive: () => {
      pickTopic("Football match");
      fireEvent.click(
        screen.getByRole("button", { name: /Arsenal vs Chelsea Premier League/ }),
      );
    },
    check: (input) => {
      expect(input.target).toBe("epl-ars-che-2026-12-06:home");
      expect(input.threshold).toBe(0n);
    },
  },
  {
    kind: "balance",
    drive: () => pickTopic("On-chain fact"),
    check: (input) => {
      expect(input.target).toBe("g1holder");
      expect(input.threshold).toBe(250_000_000n);
    },
  },
  {
    kind: "wrapped_balance",
    drive: () => {
      pickTopic("On-chain fact");
      openAdvanced();
      fireEvent.click(screen.getByRole("button", { name: "Your wrapped GNOT balance" }));
    },
    check: (input) => {
      expect(input.target).toBe("g1holder");
      expect(input.threshold).toBe(100n);
    },
  },
  {
    kind: "wrapped_supply",
    drive: () => {
      pickTopic("On-chain fact");
      openAdvanced();
      fireEvent.click(screen.getByRole("button", { name: "Total wrapped GNOT supply" }));
    },
    check: (input) => {
      expect(input.target).toBe("");
      expect(input.threshold).toBe(1000n);
    },
  },
  {
    kind: "valset_count",
    drive: () => {
      pickTopic("On-chain fact");
      fireEvent.click(screen.getByRole("button", { name: "Network validators" }));
    },
    check: (input) => {
      expect(input.target).toBe("");
      expect(input.threshold).toBe(60n);
    },
  },
  {
    kind: "gov_passes",
    drive: () => {
      pickTopic("On-chain fact");
      fireEvent.click(screen.getByRole("button", { name: "A GovDAO vote" }));
    },
    check: (input) => {
      expect(input.target).toBe("1");
      expect(input.threshold).toBe(0n);
    },
  },
  {
    kind: "gov_denied",
    drive: () => {
      pickTopic("On-chain fact");
      fireEvent.click(screen.getByRole("button", { name: "A GovDAO vote" }));
      fireEvent.change(screen.getByLabelText("You win if it"), {
        target: { value: "gov_denied" },
      });
    },
    check: (input) => {
      expect(input.target).toBe("1");
      expect(input.threshold).toBe(0n);
    },
  },
  {
    kind: "external_report",
    drive: loadRealmGetter,
    check: (input) => {
      expect(input.target).toBe("gno.land/r/tester/resolver_demo_game");
      expect(input.threshold).toBe(0n);
    },
  },
];

describe("every resolver kind is reachable from the create dialog", () => {
  beforeEach(() => {
    localStorage.clear();
  });

  it.each(KINDS)("creates a $kind market through the form", async ({ kind, drive, check }) => {
    const { onCreate, onCreateMany } = renderDialog();
    await drive();
    submitAfterClose();

    await waitFor(() =>
      expect(onCreate.mock.calls.length + onCreateMany.mock.calls.length).toBe(1),
    );
    const input =
      onCreate.mock.calls[0]?.[0] ?? onCreateMany.mock.calls[0]?.[0][0];
    expect(input.resolverKind).toBe(kind);
    expect(input.closeHeight).toBe("500");
    check(input);
  });

  it("covers every kind the create flow offers", () => {
    expect(new Set(KINDS.map((entry) => entry.kind))).toEqual(new Set(CREATABLE_KINDS));
  });

  it("leaves native GNOT supply out of the create flow", () => {
    // Old markets still carry the kind, but supply is effectively constant, so
    // a new supply market would always be YES.
    expect(RESOLVER_KINDS).toContain("supply");
    expect(CREATABLE_KINDS).not.toContain("supply");
  });
});

describe("create dialog, amounts and limits per kind", () => {
  beforeEach(() => {
    localStorage.clear();
  });

  it("does not crash while an amount is half typed", () => {
    renderDialog();
    fireEvent.change(screen.getByLabelText("Price to beat"), { target: { value: "abc" } });
    expect(screen.getByLabelText("Price to beat")).toHaveValue("abc");

    pickTopic("On-chain fact");
    openAdvanced();
    fireEvent.click(screen.getByRole("button", { name: "Your wrapped GNOT balance" }));
    fireEvent.change(screen.getByLabelText(/Wugnot held/), { target: { value: "abc" } });

    fireEvent.click(screen.getByRole("button", { name: "Total wrapped GNOT supply" }));
    fireEvent.change(screen.getByLabelText(/Wugnot supply/), { target: { value: "abc" } });
  });

  it("stores a wrapped supply level in wugnot and states its GNOT worth", async () => {
    const { onCreate } = renderDialog();
    pickTopic("On-chain fact");
    openAdvanced();
    fireEvent.click(screen.getByRole("button", { name: "Total wrapped GNOT supply" }));
    fireEvent.change(screen.getByLabelText(/Wugnot supply/), { target: { value: "1000000" } });
    submitAfterClose();

    await waitFor(() => expect(onCreate).toHaveBeenCalledOnce());
    const input = onCreate.mock.calls[0][0];
    expect(input).toMatchObject({
      resolverKind: "wrapped_supply",
      target: "",
      threshold: 1_000_000n,
    });
    expect(input.question).toContain("1,000,000 wugnot (1 GNOT)");
  });

  it("refuses a wrapped level the int64 threshold cannot hold", () => {
    const { onCreate } = renderDialog();
    pickTopic("On-chain fact");
    openAdvanced();
    fireEvent.click(screen.getByRole("button", { name: "Total wrapped GNOT supply" }));
    fireEvent.change(screen.getByLabelText(/Wugnot supply/), {
      target: { value: "9223372036854775808" },
    });
    submitAfterClose();

    expect(screen.getByText("Enter a smaller number.")).toBeInTheDocument();
    expect(onCreate).not.toHaveBeenCalled();
  });

  it("refuses a fixture code longer than the realm target accepts", () => {
    const { onCreateMany } = renderDialog();
    pickTopic("Football match");
    fireEvent.click(
      screen.getByRole("button", { name: "Not on the list? Enter the fixture code" }),
    );
    fireEvent.change(screen.getByLabelText("Fixture code"), {
      target: { value: `epl-${"a".repeat(60)}-che-2026-12-06` },
    });
    submitAfterClose();

    expect(screen.getByText(/Pick a fixture, or enter its code like/)).toBeInTheDocument();
    expect(onCreateMany).not.toHaveBeenCalled();
  });

  it("refuses a close block past what int64 can carry", () => {
    const { onCreate } = renderDialog();
    submitAfterClose("9223372036854775808");

    expect(screen.getByText("Enter a smaller block height.")).toBeInTheDocument();
    expect(onCreate).not.toHaveBeenCalled();
  });
});
