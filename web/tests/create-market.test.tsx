import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { useState } from "react";
import { describe, expect, it, vi, type Mock } from "vitest";
import {
  CreateMarketDialog,
  type CreateMarketInput,
  type FixtureOption,
} from "@/components/markets/create-market-dialog";
import { feedWrapper, makeWallet } from "./fixtures";
import { BLOCK_SECONDS } from "@/lib/format";
import { formatCloseTime } from "@/lib/questions";

/**
 * The feed realm answers one line per return value. BTC and ETH carry their live
 * 2026-12-05 quotes, and DOGE answers with the flag that says nothing was observed.
 */
const feed = vi.hoisted(() => ({
  readFeedPrice: vi.fn(async (symbol: string) => {
    if (symbol === "DOGE") {
      return "(0 int64)\n(0 uint8)\n(0 int64)\n(false bool)";
    }
    return [
      `(${symbol === "ETH" ? "139085" : "4415850"} int64)`,
      "(2 uint8)",
      "(1634065 int64)",
      "(true bool)",
    ].join("\n");
  }),
}));

vi.mock("@/lib/gno", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/gno")>()),
  readFeedPrice: feed.readFeedPrice,
}));

type CreateFn = Mock<(input: CreateMarketInput) => Promise<{ hash: string }>>;
type CreateManyFn = Mock<(inputs: CreateMarketInput[]) => Promise<{ hash: string }>>;

const RECEIPT = { hash: "ABCDEF1234567890" };

/**
 * Kickoff two hours out. The dialog only stamps a close time for a match that
 * has not started, so a fixed date would stop meaning something once it passes.
 */
const KICKOFF_MS = Date.now() + 2 * 60 * 60_000;

const FIXTURES: FixtureOption[] = [
  {
    matchId: "epl-ars-che-2026-12-06",
    home: "Arsenal",
    away: "Chelsea",
    competition: "epl",
    kickoffMs: KICKOFF_MS,
  },
  {
    matchId: "ucl-rma-bay-2026-12-09",
    home: "Real Madrid",
    away: "Bayern",
    competition: "ucl",
  },
];

function setup(
  overrides: {
    fixtures?: FixtureOption[];
    onCreateMany?: CreateManyFn;
    wallet?: Parameters<typeof makeWallet>[0];
  } = {},
) {
  const onCreate: CreateFn = vi.fn(async () => RECEIPT);
  const onCreateMany: CreateManyFn = overrides.onCreateMany ?? vi.fn(async () => RECEIPT);
  const onOpenChange = vi.fn();
  const Providers = feedWrapper({ BTC: "4415850", ETH: "139085" });
  render(
    <Providers>
      <CreateMarketDialog
        open
        onOpenChange={onOpenChange}
        wallet={makeWallet(overrides.wallet)}
        currentHeight={100n}
        onCreate={onCreate}
        onCreateMany={onCreateMany}
        fixtures={overrides.fixtures ?? FIXTURES}
        fixturesStatus="ready"
      />
    </Providers>,
  );
  return { onCreate, onCreateMany, onOpenChange };
}

function pickTopic(label: string) {
  fireEvent.click(screen.getByRole("button", { name: new RegExp(label, "i") }));
}

/** The fixture code box stays closed until a creator asks for it. */
function useFixtureCode() {
  fireEvent.click(
    screen.getByRole("button", { name: "Not on the list? Enter the fixture code" }),
  );
}

function useCloseBlock(height: string) {
  fireEvent.change(screen.getByLabelText("Close block"), { target: { value: height } });
}

function setCloseTime(value: string) {
  fireEvent.change(screen.getByLabelText("Or pick an exact time"), { target: { value } });
}

function submit() {
  fireEvent.click(screen.getByRole("button", { name: "Create market" }));
}

/** The same wall-clock reading a datetime-local field would show. */
function localValue(ms: number): string {
  const at = new Date(ms);
  const pad = (value: number) => String(value).padStart(2, "0");
  return `${at.getFullYear()}-${pad(at.getMonth() + 1)}-${pad(at.getDate())}T${pad(
    at.getHours(),
  )}:${pad(at.getMinutes())}`;
}

describe("create market dialog, crypto price", () => {
  it("names the Vinalize feed and not its internal units", async () => {
    setup();
    setCloseTime("2026-12-06T13:00");
    await waitFor(() =>
      expect(screen.getByTestId("market-question").textContent).toContain(
        "Will the Vinalize BTC feed price be at least $44,158.50 at",
      ),
    );
    expect(
      screen.getByText(/YES if the Vinalize BTC feed price is at least \$44,158\.50 when the market settles/),
    ).toBeInTheDocument();
    expect(screen.getByTestId("market-question").textContent).not.toMatch(/cents|scaled/i);
  });

  it("fills the level from the quote the feed realm holds", async () => {
    setup();
    await waitFor(() => expect(screen.getByLabelText("Price to beat")).toHaveValue("44158.5"));
    expect(screen.getByText("BTC is $44,158.50 now")).toBeInTheDocument();
  });

  it("switches the level when another coin is picked", async () => {
    setup();
    await waitFor(() => expect(screen.getByLabelText("Price to beat")).toHaveValue("44158.5"));
    fireEvent.click(screen.getByRole("button", { name: "ETH" }));
    await waitFor(() => expect(screen.getByLabelText("Price to beat")).toHaveValue("1390.85"));
    expect(screen.getByTestId("market-question").textContent).toContain(
      "Will the Vinalize ETH feed price be at least $1,390.85 at",
    );
  });

  it("says so when the feed holds no quote", async () => {
    setup();
    await waitFor(() => expect(screen.getByLabelText("Price to beat")).toHaveValue("44158.5"));
    fireEvent.click(screen.getByRole("button", { name: "DOGE" }));
    await waitFor(() =>
      expect(screen.getByText("No live DOGE price yet, set your own level")).toBeInTheDocument(),
    );
    expect(screen.getByLabelText("Price to beat")).toHaveValue("");
  });

  it("creates a price market with the level in cents", async () => {
    const { onCreate } = setup();
    fireEvent.change(screen.getByLabelText("Price to beat"), { target: { value: "40000.50" } });
    useCloseBlock("500");
    submit();
    await waitFor(() => expect(onCreate).toHaveBeenCalledOnce());
    expect(onCreate.mock.calls[0][0]).toMatchObject({
      closeHeight: "500",
      resolverKind: "price_above",
      target: "BTC",
      threshold: 4_000_050n,
    });
    expect(onCreate.mock.calls[0][0].question).toMatch(
      /^Will the Vinalize BTC feed price be at least \$40,000\.50 at /,
    );
  });

  it("refuses a price that is not a dollar figure", () => {
    const { onCreate } = setup();
    fireEvent.change(screen.getByLabelText("Price to beat"), { target: { value: "40,000" } });
    useCloseBlock("500");
    submit();
    expect(screen.getByText("Enter a price in dollars, like 40000 or 40000.50.")).toBeInTheDocument();
    expect(onCreate).not.toHaveBeenCalled();
  });
});

describe("create market dialog, football match", () => {
  it("offers three results and creates them as one batch", async () => {
    const { onCreateMany, onCreate } = setup();
    pickTopic("Football match");
    fireEvent.click(screen.getByRole("button", { name: /Arsenal vs Chelsea Premier League/ }));
    expect(screen.getByText("Who will win?")).toBeInTheDocument();
    expect(
      screen.getByText("A market for each, so a bettor picks one result."),
    ).toBeInTheDocument();
    useCloseBlock("500");
    submit();

    await waitFor(() => expect(onCreateMany).toHaveBeenCalledOnce());
    expect(onCreate).not.toHaveBeenCalled();
    const inputs = onCreateMany.mock.calls[0][0];
    expect(inputs).toHaveLength(3);
    expect(inputs.map((input) => input.target)).toEqual([
      "epl-ars-che-2026-12-06:home",
      "epl-ars-che-2026-12-06:draw",
      "epl-ars-che-2026-12-06:away",
    ]);
    expect(inputs.map((input) => input.resolverKind)).toEqual([
      "match_win",
      "match_win",
      "match_win",
    ]);
    expect(inputs[0].question).toContain("Arsenal beat Chelsea");
    expect(inputs[1].question).toContain("Arsenal and Chelsea draw");
    expect(inputs[2].question).toContain("Chelsea beat Arsenal");
    expect(inputs.every((input) => !/feed|outcome/i.test(input.question))).toBe(true);
  });

  it("hides the fixture code while a fixture list is open", () => {
    setup();
    pickTopic("Football match");
    expect(
      screen.getByRole("button", { name: /Arsenal vs Chelsea Premier League/ }),
    ).toBeInTheDocument();
    expect(screen.queryByLabelText("Fixture code")).not.toBeInTheDocument();
  });

  it("reads the club names back from a code a creator enters", () => {
    setup();
    pickTopic("Football match");
    useFixtureCode();
    fireEvent.change(screen.getByLabelText("Fixture code"), {
      target: { value: "epl-ars-che-2026-12-06" },
    });
    expect(screen.getByText(/Arsenal vs Chelsea, Premier League/)).toBeInTheDocument();
  });

  it("falls back to the code's own abbreviations for an unknown fixture", () => {
    setup();
    pickTopic("Football match");
    useFixtureCode();
    fireEvent.change(screen.getByLabelText("Fixture code"), {
      target: { value: "epl-avl-mci-2026-12-07" },
    });
    expect(screen.getByText(/AVL vs MCI, Premier League/)).toBeInTheDocument();
  });

  it("closes a picked fixture before kickoff", () => {
    setup();
    pickTopic("Football match");
    fireEvent.click(
      screen.getByRole("button", { name: /Arsenal vs Chelsea Premier League/ }),
    );
    expect(screen.getByLabelText("Or pick an exact time")).toHaveValue(
      localValue(KICKOFF_MS - 60_000),
    );
  });

  it("opens on the typed code when no fixture list is available", () => {
    setup({ fixtures: [] });
    pickTopic("Football match");
    expect(screen.queryByText("Who is playing")).not.toBeInTheDocument();
    expect(screen.getByLabelText("Fixture code")).toBeInTheDocument();
  });

  it("rejects a code no result would ever be filed under", () => {
    const { onCreateMany } = setup();
    pickTopic("Football match");
    useFixtureCode();
    fireEvent.change(screen.getByLabelText("Fixture code"), { target: { value: "arsenal" } });
    useCloseBlock("500");
    submit();
    expect(screen.getByText(/Pick a fixture, or enter its code like/)).toBeInTheDocument();
    expect(onCreateMany).not.toHaveBeenCalled();
  });
});

describe("create market dialog, on-chain fact", () => {
  it("asks about your own wallet and converts GNOT to base units", async () => {
    const { onCreate } = setup();
    pickTopic("On-chain fact");
    expect(screen.getByTestId("market-question").textContent).toContain(
      "Will your wallet (g1holder) hold at least 250 GNOT",
    );
    useCloseBlock("500");
    submit();
    await waitFor(() => expect(onCreate).toHaveBeenCalledOnce());
    expect(onCreate.mock.calls[0][0]).toMatchObject({
      resolverKind: "balance",
      target: "g1holder",
      threshold: 250_000_000n,
      closeHeight: "500",
    });
  });

  it("asks for a wallet before settling your own balance", () => {
    const { onCreate } = setup({ wallet: { address: null } });
    pickTopic("On-chain fact");
    useCloseBlock("500");
    submit();

    expect(
      screen.getByText("Connect the wallet whose balance settles this."),
    ).toBeInTheDocument();
    expect(onCreate).not.toHaveBeenCalled();
  });

  it("validates another wallet before it will create", () => {
    const { onCreate } = setup();
    pickTopic("On-chain fact");
    fireEvent.click(screen.getByRole("button", { name: "Another wallet holds GNOT" }));
    fireEvent.change(screen.getByLabelText("Which wallet"), { target: { value: "g1nope" } });
    useCloseBlock("500");
    submit();
    expect(screen.getByText("Enter the wallet address to settle against.")).toBeInTheDocument();
    expect(onCreate).not.toHaveBeenCalled();
  });

  it("settles a validator count without a threshold conversion", async () => {
    const { onCreate } = setup();
    pickTopic("On-chain fact");
    fireEvent.click(screen.getByRole("button", { name: "Network validators" }));
    expect(screen.getByLabelText(/Validator count/)).toHaveValue("60");
    fireEvent.change(screen.getByLabelText(/Validator count/), { target: { value: "50" } });
    useCloseBlock("500");
    submit();
    await waitFor(() => expect(onCreate).toHaveBeenCalledOnce());
    expect(onCreate.mock.calls[0][0]).toMatchObject({
      resolverKind: "valset_count",
      target: "",
      threshold: 50n,
    });
    expect(onCreate.mock.calls[0][0].question).toContain("at least 50 members");
  });

  it("reads the amount field back when the fact changes", () => {
    setup();
    pickTopic("On-chain fact");
    expect(screen.getByLabelText(/Amount held/)).toHaveValue("250");
    fireEvent.click(screen.getByText("Advanced on-chain metrics"));
    fireEvent.click(screen.getByRole("button", { name: "Total wrapped GNOT supply" }));
    expect(screen.getByLabelText(/Wugnot supply/)).toHaveValue("1000");
    expect(screen.getByTestId("market-question").textContent).toContain("wugnot");
  });

  it("builds a governance question from the proposal number", async () => {
    const { onCreate } = setup();
    pickTopic("On-chain fact");
    fireEvent.click(screen.getByRole("button", { name: "A GovDAO vote" }));
    fireEvent.change(screen.getByLabelText("Proposal number"), { target: { value: "47" } });
    fireEvent.change(screen.getByLabelText("You win if it"), {
      target: { value: "gov_denied" },
    });
    useCloseBlock("500");
    submit();
    await waitFor(() => expect(onCreate).toHaveBeenCalledOnce());
    expect(onCreate.mock.calls[0][0]).toMatchObject({
      resolverKind: "gov_denied",
      target: "47",
      threshold: 0n,
    });
    expect(onCreate.mock.calls[0][0].question).toContain("proposal #47 show denied");
  });

  it("rejects a proposal id outside the range", () => {
    const { onCreate } = setup();
    pickTopic("On-chain fact");
    fireEvent.click(screen.getByRole("button", { name: "A GovDAO vote" }));
    fireEvent.change(screen.getByLabelText("Proposal number"), { target: { value: "0" } });
    useCloseBlock("500");
    submit();
    expect(screen.getByText(/Enter a GovDAO proposal number from 1 to/)).toBeInTheDocument();
    expect(onCreate).not.toHaveBeenCalled();
  });
});

describe("create market dialog, close time and wording", () => {
  it("defaults to an hour out and offers presets", () => {
    setup();
    expect(screen.getByRole("button", { name: "1 hour" })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "3 days" }));
    expect(screen.getByLabelText("Close block")).toHaveValue("");
  });

  it("refuses a close block that has already passed", () => {
    const { onCreate } = setup();
    useCloseBlock("50");
    submit();
    expect(
      screen.getByText("Enter a block height after the current block."),
    ).toBeInTheDocument();
    expect(onCreate).not.toHaveBeenCalled();
  });

  it("estimates the block from the picked time when no height is typed", async () => {
    const { onCreate } = setup();
    setCloseTime("2099-01-01T00:00");
    submit();
    await waitFor(() => expect(onCreate).toHaveBeenCalledOnce());
    const height = BigInt(onCreate.mock.calls[0][0].closeHeight);
    expect(height > 100n).toBe(true);
  });

  it("writes the deadline the close block it broadcasts will enforce", async () => {
    const now = 1_780_000_000_000;
    vi.spyOn(Date, "now").mockReturnValue(now);
    const { onCreate } = setup();
    setCloseTime("2026-12-07T12:00");
    useCloseBlock("1000");
    const expected = `Will the Vinalize BTC feed price be at least $44,158.50 at settlement on or after ${formatCloseTime(
      now + (1000 - 100) * BLOCK_SECONDS * 1000,
    )}? No price on record refunds.`;
    await waitFor(() => expect(screen.getByTestId("market-question").textContent).toBe(expected));
    submit();
    await waitFor(() => expect(onCreate).toHaveBeenCalledOnce());
    expect(onCreate.mock.calls[0][0].question).toBe(expected);
    vi.restoreAllMocks();
  });

  it("composes a question from a close block alone", async () => {
    const now = 1_780_000_000_000;
    vi.spyOn(Date, "now").mockReturnValue(now);
    const { onCreate } = setup();
    setCloseTime("");
    useCloseBlock("1000");
    const expected = `Will the Vinalize BTC feed price be at least $44,158.50 at settlement on or after ${formatCloseTime(
      now + (1000 - 100) * BLOCK_SECONDS * 1000,
    )}? No price on record refunds.`;
    await waitFor(() => expect(screen.getByTestId("market-question").textContent).toBe(expected));
    submit();
    await waitFor(() => expect(onCreate).toHaveBeenCalledOnce());
    expect(onCreate.mock.calls[0][0].closeHeight).toBe("1000");
    vi.restoreAllMocks();
  });

  it("lets a creator rewrite the composed question", async () => {
    const { onCreate } = setup();
    fireEvent.click(screen.getByRole("button", { name: "Change the wording" }));
    fireEvent.change(screen.getByLabelText("Your market reads"), {
      target: { value: "Will BTC close the week above $45,000?" },
    });
    // A warning, not a refusal: the creator keeps the wording they chose.
    expect(screen.getByText(/resolves YES at "at least" the threshold/)).toBeInTheDocument();
    useCloseBlock("500");
    submit();
    await waitFor(() => expect(onCreate).toHaveBeenCalledOnce());
    expect(onCreate.mock.calls[0][0].question).toBe("Will BTC close the week above $45,000?");
  });

  it("refuses a rewording whose number disagrees with the stored unit", () => {
    const { onCreate } = setup();
    pickTopic("On-chain fact");
    fireEvent.click(screen.getByRole("button", { name: "Change the wording" }));
    fireEvent.change(screen.getByLabelText("Your market reads"), {
      target: {
        value:
          "Will the wallet hold at least 250000000 GNOT at settlement on or after Mon 7 Dec 2026, 12:00 UTC?",
      },
    });
    useCloseBlock("500");
    submit();
    expect(
      screen.getAllByText(/The text says 250000000 GNOT but the chain compares 250 GNOT/).length,
    ).toBeGreaterThan(0);
    expect(onCreate).not.toHaveBeenCalled();
  });

  it("refuses a rewording whose time has no UTC", () => {
    const { onCreate } = setup();
    fireEvent.click(screen.getByRole("button", { name: "Change the wording" }));
    fireEvent.change(screen.getByLabelText("Your market reads"), {
      target: {
        value: "Will BTC be at least $44,158.50 at settlement on or after Mon 7 Dec 2026, 12:00?",
      },
    });
    useCloseBlock("500");
    submit();
    expect(screen.getAllByText(/The time has no zone. Add UTC/).length).toBeGreaterThan(0);
    expect(onCreate).not.toHaveBeenCalled();
  });

  it("keeps a question inside the length the board can display", () => {
    const { onCreate } = setup();
    fireEvent.click(screen.getByRole("button", { name: "Change the wording" }));
    fireEvent.change(screen.getByLabelText("Your market reads"), { target: { value: "Yes?" } });
    useCloseBlock("500");
    submit();
    expect(
      screen.getByText("Keep the question between 8 and 160 characters."),
    ).toBeInTheDocument();
    expect(onCreate).not.toHaveBeenCalled();
  });
});

describe("create market dialog, wallet states", () => {
  it("asks for a connection before anything is submitted", () => {
    const onCreate = vi.fn();
    const Providers = feedWrapper({ BTC: "4415850" });
    render(
      <Providers>
        <CreateMarketDialog
          open
          onOpenChange={vi.fn()}
          wallet={makeWallet({ status: "disconnected", address: null })}
          currentHeight={100n}
          onCreate={onCreate}
        />
      </Providers>,
    );
    expect(screen.getByRole("button", { name: "Connect Adena" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Create market" })).not.toBeInTheDocument();
  });

  it.each(["Wrong network", "Insufficient balance"])(
    "shows the wallet message %s beside the actions",
    (message) => {
      const Providers = feedWrapper({ BTC: "4415850" });
      render(
        <Providers>
          <CreateMarketDialog
            open
            onOpenChange={vi.fn()}
            wallet={makeWallet({ status: "error", message })}
            onCreate={vi.fn()}
          />
        </Providers>,
      );
      expect(screen.getByText(message)).toBeInTheDocument();
    },
  );

  it("closes the dialog and resets after a create", async () => {
    const { onCreate, onOpenChange } = setup();
    useCloseBlock("500");
    submit();
    await waitFor(() => expect(onOpenChange).toHaveBeenCalledWith(false));
    expect(onCreate).toHaveBeenCalledOnce();
    act(() => undefined);
  });

  it("opens the wallet prompt once when create is pressed twice", async () => {
    let release: () => void = () => {};
    const pending = new Promise<void>((resolve) => {
      release = resolve;
    });
    const onCreate = vi.fn(async () => {
      await pending;
      return RECEIPT;
    });
    const Providers = feedWrapper({ BTC: "4415850" });
    render(
      <Providers>
        <CreateMarketDialog
          open
          onOpenChange={vi.fn()}
          wallet={makeWallet()}
          currentHeight={100n}
          onCreate={onCreate}
        />
      </Providers>,
    );
    useCloseBlock("500");
    const button = screen.getByRole("button", { name: "Create market" });
    fireEvent.click(button);
    fireEvent.click(button);
    expect(onCreate).toHaveBeenCalledOnce();
    await act(async () => {
      release();
      await pending;
    });
  });

  it("clears a typed wallet after a market was created", async () => {
    const { onOpenChange } = setup();
    pickTopic("On-chain fact");
    fireEvent.click(screen.getByRole("button", { name: "Another wallet holds GNOT" }));
    fireEvent.change(screen.getByLabelText("Which wallet"), {
      target: { value: "g1jg8mtutu9khhfwc4nxmuhcpftf0pajdhfvsqf5" },
    });
    useCloseBlock("500");
    submit();
    await waitFor(() => expect(onOpenChange).toHaveBeenCalledWith(false));

    pickTopic("On-chain fact");
    fireEvent.click(screen.getByRole("button", { name: "Another wallet holds GNOT" }));
    expect(screen.getByLabelText("Which wallet")).toHaveValue("");
  });

  it("stays open and clears the busy state when the wallet rejects", async () => {
    const onCreate = vi.fn(async () => {
      throw new Error("user rejected the request");
    });
    const onOpenChange = vi.fn();
    const Providers = feedWrapper({ BTC: "4415850" });
    render(
      <Providers>
        <CreateMarketDialog
          open
          onOpenChange={onOpenChange}
          wallet={makeWallet()}
          currentHeight={100n}
          onCreate={onCreate}
        />
      </Providers>,
    );
    useCloseBlock("500");
    submit();

    await waitFor(() => expect(screen.getByRole("button", { name: "Create market" })).toBeEnabled());
    expect(onCreate).toHaveBeenCalledOnce();
    expect(onOpenChange).not.toHaveBeenCalledWith(false);
  });

  it("asks for the exact block when the chain height is not known", () => {
    const Providers = feedWrapper({ BTC: "4415850" });
    render(
      <Providers>
        <CreateMarketDialog open onOpenChange={vi.fn()} wallet={makeWallet()} onCreate={vi.fn()} />
      </Providers>,
    );
    submit();
    expect(
      screen.getByText("Set the exact block: the chain height is not available yet."),
    ).toBeInTheDocument();
  });
});

describe("create market dialog, keyboard focus", () => {
  function Harness() {
    const [open, setOpen] = useState(false);
    return (
      <>
        <button type="button" onClick={() => setOpen(true)}>
          Open create
        </button>
        <CreateMarketDialog
          open={open}
          onOpenChange={setOpen}
          wallet={makeWallet()}
          currentHeight={100n}
          onCreate={vi.fn(async () => RECEIPT)}
        />
      </>
    );
  }

  it("takes focus into the dialog and hands it back to the trigger on close", () => {
    const Providers = feedWrapper({ BTC: "4415850" });
    render(
      <Providers>
        <Harness />
      </Providers>,
    );

    const trigger = screen.getByRole("button", { name: "Open create" });
    trigger.focus();
    fireEvent.click(trigger);

    const dialog = screen.getByRole("dialog");
    expect(dialog.contains(document.activeElement)).toBe(true);

    fireEvent.keyDown(document, { key: "Escape" });
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(trigger).toHaveFocus();
  });
});
