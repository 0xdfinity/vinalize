import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, describe, expect, it, vi } from "vitest";
import { RealmSearch } from "@/components/markets/realm-search";

const REALMS = [
  "gno.land/r/demo/game",
  "gno.land/r/demo/game2",
  "gno.land/r/demo/game3",
];

function qpathsResponse(paths: string[]): unknown {
  return {
    jsonrpc: "2.0",
    id: 1,
    result: {
      response: {
        ResponseBase: { Error: null, Data: btoa(paths.join("\n")), Log: "", Info: "" },
      },
    },
  };
}

function stubRpc(payload: unknown) {
  const fetchMock = vi.fn<typeof fetch>(
    async () => ({ ok: true, json: async () => payload }) as Response,
  );
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

function renderSearch() {
  const onSelect = vi.fn();
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false, gcTime: 0 } },
  });
  render(
    <QueryClientProvider client={client}>
      <RealmSearch onSelect={onSelect} rpcUrl="https://rpc.example" />
    </QueryClientProvider>,
  );
  return { onSelect };
}

describe("realm search", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("counts the realms once the field is used", async () => {
    stubRpc(qpathsResponse(REALMS));
    const user = userEvent.setup();
    renderSearch();

    expect(screen.getByText("Search every public realm on Onyx")).toBeInTheDocument();
    await user.click(screen.getByRole("combobox"));

    expect(await screen.findByText("3 realms on Onyx")).toBeInTheDocument();
  });

  it("shows a loading line while the catalog is on its way", async () => {
    const gate: { release: () => void } = { release: () => {} };
    const pending = new Promise<void>((resolve) => {
      gate.release = resolve;
    });
    vi.stubGlobal(
      "fetch",
      vi.fn<typeof fetch>(async () => {
        await pending;
        return { ok: true, json: async () => qpathsResponse(REALMS) } as Response;
      }),
    );
    const user = userEvent.setup();
    renderSearch();

    await user.click(screen.getByRole("combobox"));
    expect(screen.getByText("Loading realms from Onyx")).toBeInTheDocument();

    gate.release();
    expect(await screen.findByText("3 realms on Onyx")).toBeInTheDocument();
  });

  it("lists at most eight matches", async () => {
    const many = Array.from({ length: 12 }, (_, index) => `gno.land/r/demo/alpha${index}`);
    stubRpc(qpathsResponse(many));
    const user = userEvent.setup();
    renderSearch();

    const input = screen.getByRole("combobox");
    await user.click(input);
    await screen.findByText("12 realms on Onyx");
    await user.type(input, "alpha");

    expect(screen.getAllByRole("option")).toHaveLength(8);
  });

  it("moves with the arrow keys and picks with Enter", async () => {
    stubRpc(qpathsResponse(REALMS));
    const user = userEvent.setup();
    const { onSelect } = renderSearch();

    const input = screen.getByRole("combobox");
    await user.click(input);
    await screen.findByText("3 realms on Onyx");
    await user.type(input, "game");
    await user.keyboard("{ArrowDown}{Enter}");

    expect(onSelect).toHaveBeenCalledWith("gno.land/r/demo/game2");
  });

  it("wraps upward from the first result", async () => {
    stubRpc(qpathsResponse(REALMS));
    const user = userEvent.setup();
    const { onSelect } = renderSearch();

    const input = screen.getByRole("combobox");
    await user.click(input);
    await screen.findByText("3 realms on Onyx");
    await user.type(input, "game");
    await user.keyboard("{ArrowUp}{Enter}");

    expect(onSelect).toHaveBeenCalledWith("gno.land/r/demo/game3");
  });

  it("closes the list on Escape without picking or clearing", async () => {
    stubRpc(qpathsResponse(REALMS));
    const user = userEvent.setup();
    const { onSelect } = renderSearch();

    const input = screen.getByRole("combobox");
    await user.click(input);
    await screen.findByText("3 realms on Onyx");
    await user.type(input, "game");
    expect(screen.getAllByRole("option")).toHaveLength(3);

    await user.keyboard("{Escape}");

    expect(screen.queryAllByRole("option")).toHaveLength(0);
    expect(input).toHaveValue("game");
    expect(onSelect).not.toHaveBeenCalled();
  });

  it("says when nothing matches and still allows a manual path", async () => {
    stubRpc(qpathsResponse(REALMS));
    const user = userEvent.setup();
    renderSearch();

    const input = screen.getByRole("combobox");
    await user.click(input);
    await screen.findByText("3 realms on Onyx");
    await user.type(input, "zzz");

    expect(await screen.findByText(/No realm matches/)).toBeInTheDocument();
    expect(screen.queryAllByRole("option")).toHaveLength(0);
    expect(input).toBeEnabled();
  });

  it("shows an honest error and keeps the field usable", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn<typeof fetch>(async () => {
        throw new Error("offline");
      }),
    );
    const user = userEvent.setup();
    renderSearch();

    const input = screen.getByRole("combobox");
    await user.click(input);

    expect(
      await screen.findByText(/Can't load the realm list/),
    ).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Try again" })).toBeInTheDocument();

    await user.type(input, "gno.land/r/demo/game");
    expect(input).toHaveValue("gno.land/r/demo/game");
  });
});
