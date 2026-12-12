import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi, type Mock } from "vitest";
import {
  COUNTER_RESOLVER_PATH,
  CreateMarketDialog,
  type CreateMarketInput,
} from "@/components/markets/create-market-dialog";
import { RealmSourceError } from "@/lib/realm-explorer";
import { feedWrapper, makeWallet } from "./fixtures";

vi.mock("@/lib/realm-explorer", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/realm-explorer")>()),
  fetchRealmSource: vi.fn(),
  packageExists: vi.fn(),
}));

/** The price topic mounts before a realm is picked, so the feed answer is stated. */
vi.mock("@/lib/gno", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/gno")>()),
  readFeedPrice: async () => "(4415850 int64)\n(2 uint8)\n(1634065 int64)\n(true bool)",
}));

import { fetchRealmSource, packageExists } from "@/lib/realm-explorer";

const GETTERS = [
  {
    name: "GetWinner",
    params: [{ name: "gameID", type: "uint64" }],
    returnType: "bool",
  },
  {
    name: "GetStatus",
    params: [],
    returnType: "string",
  },
  {
    name: "GetTag",
    params: [{ name: "tag", type: "string" }],
    returnType: "string",
  },
];

type CreateFn = Mock<(input: CreateMarketInput) => Promise<{ hash: string }>>;

function setup(onCreateOverride?: CreateFn) {
  const onCreate: CreateFn =
    onCreateOverride ?? vi.fn(async () => ({ hash: "ABCDEF1234567890" }));
  const onOpenChange = vi.fn();
  const Providers = feedWrapper();
  render(
    <Providers>
      <CreateMarketDialog
        open
        onOpenChange={onOpenChange}
        wallet={makeWallet()}
        currentHeight={100n}
        onCreate={onCreate}
        realmPath="gno.land/r/tester/vinalize"
      />
    </Providers>,
  );
  return { onCreate, onOpenChange };
}

function pickAnyRealm() {
  fireEvent.click(screen.getByRole("button", { name: /Any realm/ }));
}

async function loadRealm() {
  fireEvent.change(screen.getByLabelText("Realm path"), {
    target: { value: "gno.land/r/demo/game" },
  });
  await act(async () => {
    fireEvent.click(screen.getByRole("button", { name: "Load realm" }));
  });
}

async function chooseGetWinner() {
  pickAnyRealm();
  await loadRealm();
  await waitFor(() =>
    expect(screen.getByRole("button", { name: /GetWinner\(gameID uint64\)/ })).toBeInTheDocument(),
  );
  fireEvent.click(screen.getByRole("button", { name: /GetWinner\(gameID uint64\)/ }));
  fireEvent.change(screen.getByLabelText("gameID (uint64)"), { target: { value: "7" } });
  fireEvent.change(screen.getByLabelText("Expected value"), { target: { value: "true" } });
}

function submit() {
  fireEvent.click(screen.getByRole("button", { name: "Create market" }));
}

beforeEach(() => {
  vi.mocked(fetchRealmSource).mockReset();
  vi.mocked(packageExists).mockReset();
  vi.mocked(packageExists).mockResolvedValue(false);
  vi.mocked(fetchRealmSource).mockImplementation(async (rpcUrl: string, path: string) => {
    if (path === "gno.land/r/demo/game") {
      return {
        path,
        files: [{ name: "game.gno", source: "package game" }],
        source: "package game",
        functions: GETTERS,
      };
    }
    throw new RealmSourceError("Realm not found");
  });
});

describe("create market dialog, any realm", () => {
  it("walks the guided flow and creates an external report market", async () => {
    vi.mocked(packageExists).mockResolvedValue(true);
    const { onCreate } = setup();
    await chooseGetWinner();

    const code = screen.getByLabelText("Generated resolver code");
    expect(code.textContent).toContain("package resolver_demo_game");
    expect(code.textContent).toContain('vinalize "gno.land/r/tester/vinalize"');
    expect(code.textContent).toContain('target "gno.land/r/demo/game"');
    expect(code.textContent).toContain("value := target.GetWinner(7)");
    expect(code.textContent).toContain('vinalize.Report(cross(cur), marketID, "yes")');

    expect(screen.getByText("gno.land/r/tester/resolver_demo_game")).toBeInTheDocument();
    expect(screen.getByLabelText("Deploy command").textContent).toContain(
      "gnokey maketx addpkg --pkgpath gno.land/r/tester/resolver_demo_game",
    );
    expect(screen.getByLabelText("Deploy command").textContent).toContain("--chainid onyx-1");
    await waitFor(() => expect(screen.getByText("Found on chain")).toBeInTheDocument());

    expect(screen.getByTestId("market-question").textContent).toContain("game report yes");

    submit();
    await waitFor(() => expect(onCreate).toHaveBeenCalledOnce());
    const input = onCreate.mock.calls[0][0];
    expect(input).toMatchObject({
      resolverKind: "external_report",
      target: "gno.land/r/tester/resolver_demo_game",
      threshold: 0n,
    });
    expect(input.question).toMatch(/^Will game report yes /);
  });

  it("refuses to create until the chain finds the resolver", async () => {
    const { onCreate } = setup();
    await chooseGetWinner();
    await waitFor(() => expect(screen.getByText("Not published yet")).toBeInTheDocument());
    submit();

    expect(
      screen.getByText("Publish the resolver, then wait for the chain to find it."),
    ).toBeInTheDocument();
    expect(onCreate).not.toHaveBeenCalled();
  });

  it("asks for the chain check again when the expected value changes", async () => {
    vi.mocked(packageExists).mockResolvedValue(true);
    const { onCreate } = setup();
    await chooseGetWinner();
    await waitFor(() => expect(screen.getByText("Found on chain")).toBeInTheDocument());

    vi.mocked(packageExists).mockResolvedValue(false);
    fireEvent.change(screen.getByLabelText("Expected value"), { target: { value: "false" } });

    expect(screen.queryByText("Found on chain")).not.toBeInTheDocument();
    await waitFor(() => expect(screen.getByText("Not published yet")).toBeInTheDocument());
    submit();
    expect(
      screen.getByText("Publish the resolver, then wait for the chain to find it."),
    ).toBeInTheDocument();
    expect(onCreate).not.toHaveBeenCalled();
  });

  it("asks for the chain check again when a getter argument changes", async () => {
    vi.mocked(packageExists).mockResolvedValue(true);
    setup();
    await chooseGetWinner();
    await waitFor(() => expect(screen.getByText("Found on chain")).toBeInTheDocument());

    vi.mocked(packageExists).mockResolvedValue(false);
    fireEvent.change(screen.getByLabelText("gameID (uint64)"), { target: { value: "8" } });

    expect(screen.queryByText("Found on chain")).not.toBeInTheDocument();
    await waitFor(() => expect(screen.getByText("Not published yet")).toBeInTheDocument());
  });

  it("finds the resolver on a later poll without a press", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      let published = false;
      vi.mocked(packageExists).mockImplementation(async () => published);
      setup();
      await chooseGetWinner();
      await waitFor(() => expect(screen.getByText("Not published yet")).toBeInTheDocument());

      published = true;
      await act(async () => {
        await vi.advanceTimersByTimeAsync(6000);
      });
      await waitFor(() => expect(screen.getByText("Found on chain")).toBeInTheDocument());
    } finally {
      vi.useRealTimers();
    }
  });

  it("fills the target from the published counter resolver with no code", async () => {
    const { onCreate } = setup();
    pickAnyRealm();
    fireEvent.click(screen.getByRole("button", { name: "Use resolver" }));

    expect(screen.getByText("Found on chain")).toBeInTheDocument();
    expect(screen.getByText(COUNTER_RESOLVER_PATH)).toBeInTheDocument();
    expect(screen.queryByLabelText("Generated resolver code")).not.toBeInTheDocument();

    submit();
    await waitFor(() => expect(onCreate).toHaveBeenCalledOnce());
    expect(onCreate.mock.calls[0][0]).toMatchObject({
      resolverKind: "external_report",
      target: COUNTER_RESOLVER_PATH,
      threshold: 0n,
    });
  });

  it("quotes a string getter argument in the generated resolver", async () => {
    setup();
    pickAnyRealm();
    await loadRealm();
    await waitFor(() =>
      expect(screen.getByRole("button", { name: /GetTag\(tag string\)/ })).toBeInTheDocument(),
    );
    fireEvent.click(screen.getByRole("button", { name: /GetTag\(tag string\)/ }));
    fireEvent.change(screen.getByLabelText("tag (string)"), {
      target: { value: 'say "hi"' },
    });
    fireEvent.change(screen.getByLabelText("Expected value"), { target: { value: "active" } });

    expect(screen.getByLabelText("Generated resolver code").textContent).toContain(
      'value := target.GetTag("say \\"hi\\"")',
    );
  });

  it("shows the chain failure instead of inventing getters", async () => {
    vi.mocked(fetchRealmSource).mockRejectedValue(new RealmSourceError("Can't reach the network"));
    setup();
    pickAnyRealm();
    await loadRealm();

    await waitFor(() => expect(screen.getByText("Can't reach the network")).toBeInTheDocument());
    expect(screen.queryByRole("button", { name: /GetWinner/ })).not.toBeInTheDocument();
  });

  it("rejects a bad realm path without contacting the chain", async () => {
    setup();
    pickAnyRealm();
    fireEvent.change(screen.getByLabelText("Realm path"), { target: { value: "not-a-path" } });
    fireEvent.click(screen.getByRole("button", { name: "Load realm" }));

    expect(
      screen.getByText("Enter a realm path like gno.land/r/demo/game"),
    ).toBeInTheDocument();
    expect(fetchRealmSource).not.toHaveBeenCalled();
  });

  it("reports a realm without simple getters honestly", async () => {
    vi.mocked(fetchRealmSource).mockResolvedValue({
      path: "gno.land/r/demo/game",
      files: [{ name: "game.gno", source: "package game" }],
      source: "package game",
      functions: [],
    });
    setup();
    pickAnyRealm();
    await loadRealm();

    await waitFor(() =>
      expect(screen.getByText("This realm has no plain value to read yet.")).toBeInTheDocument(),
    );
  });

  it("hides the guided realm steps on another topic and returns to them", async () => {
    setup();
    pickAnyRealm();
    await loadRealm();
    await waitFor(() =>
      expect(screen.getByRole("button", { name: /GetStatus\(\)/ })).toBeInTheDocument(),
    );

    fireEvent.click(screen.getByRole("button", { name: /Football match/ }));
    expect(screen.queryByLabelText("Realm path")).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: /Any realm/ }));
    expect(screen.getByLabelText("Realm path")).toHaveValue("gno.land/r/demo/game");
    expect(screen.getByRole("button", { name: /GetStatus\(\)/ })).toBeInTheDocument();
  });

  it("drops the getter when the path is edited, so nothing settles from a realm no longer named", async () => {
    setup();
    await chooseGetWinner();
    expect(screen.getByLabelText("Generated resolver code")).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText("Realm path"), {
      target: { value: "gno.land/r/demo/other" },
    });

    expect(screen.queryByRole("button", { name: /GetWinner/ })).not.toBeInTheDocument();
    expect(screen.queryByLabelText("Generated resolver code")).not.toBeInTheDocument();
    expect(screen.getByLabelText("Realm path")).toHaveValue("gno.land/r/demo/other");

    submit();
    expect(screen.getByText("Pick a realm, then the value you are betting on.")).toBeInTheDocument();
  });

  it("refuses a getter argument that is not the declared type", async () => {
    const { onCreate } = setup();
    await chooseGetWinner();
    fireEvent.change(screen.getByLabelText("gameID (uint64)"), { target: { value: "abc" } });
    submit();

    expect(screen.getByText("Enter a value for gameID.")).toBeInTheDocument();
    expect(onCreate).not.toHaveBeenCalled();
  });

  it("refuses an expected value the getter's return type cannot hold", async () => {
    const { onCreate } = setup();
    await chooseGetWinner();
    fireEvent.change(screen.getByLabelText("Expected value"), { target: { value: "maybe" } });
    submit();

    expect(screen.getByText("Enter true or false for the expected value.")).toBeInTheDocument();
    expect(onCreate).not.toHaveBeenCalled();
  });

  it("offers contains only for a string getter and renders it", async () => {
    setup();
    pickAnyRealm();
    await loadRealm();
    await waitFor(() =>
      expect(screen.getByRole("button", { name: /GetStatus\(\)/ })).toBeInTheDocument(),
    );
    fireEvent.click(screen.getByRole("button", { name: /GetStatus\(\)/ }));

    const comparison = screen.getByLabelText("Comparison") as HTMLSelectElement;
    expect(Array.from(comparison.options).map((option) => option.value)).toEqual([
      "==",
      "!=",
      "contains",
    ]);
    fireEvent.change(comparison, { target: { value: "contains" } });
    fireEvent.change(screen.getByLabelText("Expected value"), { target: { value: "open" } });

    expect(screen.getByLabelText("Generated resolver code").textContent).toContain(
      'strings.Contains(value, "open")',
    );
  });

  it("keeps the answer from a realm read a later path replaced", async () => {
    const gate = { release: () => {} };
    const pending = new Promise<void>((resolve) => {
      gate.release = resolve;
    });
    vi.mocked(fetchRealmSource).mockImplementationOnce(async (rpcUrl: string, path: string) => {
      await pending;
      return {
        path,
        files: [{ name: "slow.gno", source: "package slow" }],
        source: "package slow",
        functions: [{ name: "GetSlow", params: [], returnType: "bool" }],
      };
    });
    setup();
    pickAnyRealm();
    fireEvent.change(screen.getByLabelText("Realm path"), {
      target: { value: "gno.land/r/demo/slow" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Load realm" }));

    fireEvent.change(screen.getByLabelText("Realm path"), {
      target: { value: "gno.land/r/demo/game" },
    });
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Load realm" }));
    });
    await waitFor(() =>
      expect(screen.getByRole("button", { name: /GetWinner/ })).toBeInTheDocument(),
    );

    await act(async () => {
      gate.release();
      await pending;
    });
    expect(screen.queryByRole("button", { name: /GetSlow/ })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: /GetWinner/ })).toBeInTheDocument();
  });
});
