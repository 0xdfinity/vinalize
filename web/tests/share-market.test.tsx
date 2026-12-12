import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { parseChallenge, ShareMarket } from "@/components/markets/share-market";
import { TradeTicket } from "@/components/markets/trade-ticket";
import { makeMarket, makeWallet } from "./fixtures";

const ADDRESS = "g1jg8mtutu9khhfwc4nxmuhcpftf0pajdhfvsqf5";

beforeEach(() => {
  Object.defineProperty(window.navigator, "share", {
    value: undefined,
    configurable: true,
  });
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
});

describe("challenge links", () => {
  it("reads a real address and a side", () => {
    expect(parseChallenge(`?challenge=${ADDRESS}&side=no`)).toEqual({
      challenger: ADDRESS,
      side: "no",
    });
  });

  it("ignores a malformed address", () => {
    expect(parseChallenge("?challenge=g1notanaddress&side=yes")).toBeNull();
    expect(parseChallenge("?challenge=0xabc&side=yes")).toBeNull();
  });

  it("ignores a link with no side", () => {
    expect(parseChallenge(`?challenge=${ADDRESS}`)).toBeNull();
  });

  it("ignores a side the market cannot take", () => {
    expect(parseChallenge(`?challenge=${ADDRESS}&side=maybe`)).toBeNull();
  });
});

describe("share control", () => {
  const url = "https://vinalize.vercel.app/market/12";
  const question = "Will GNOT supply pass 1B?";

  it("falls back to the X intent with the prewritten post", () => {
    const open = vi.spyOn(window, "open").mockImplementation(() => null);
    render(<ShareMarket url={url} question={question} sideHint="YES" />);

    fireEvent.click(screen.getByRole("button", { name: "Share" }));

    const message = `I'm on YES: "${question}" Take the other side.`;
    expect(open).toHaveBeenCalledWith(
      `https://x.com/intent/post?text=${encodeURIComponent(message)}&url=${encodeURIComponent(url)}`,
      "_blank",
      "noopener,noreferrer",
    );
  });

  it("uses the native sheet when the browser has one", async () => {
    const share = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(window.navigator, "share", {
      value: share,
      configurable: true,
    });
    const open = vi.spyOn(window, "open").mockImplementation(() => null);
    render(<ShareMarket url={url} question={question} sideHint="NO" />);

    fireEvent.click(screen.getByRole("button", { name: "Share" }));

    await waitFor(() =>
      expect(share).toHaveBeenCalledWith({
        title: "Vinalize",
        text: `I'm on NO: "${question}" Take the other side.`,
        url,
      }),
    );
    expect(open).not.toHaveBeenCalled();
  });

  it("copies the link, reports it, and returns to the idle label", async () => {
    vi.useFakeTimers();
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(window.navigator, "clipboard", {
      value: { writeText },
      configurable: true,
    });
    render(<ShareMarket url="/market/12" question={question} />);

    fireEvent.click(screen.getByRole("button", { name: "Copy link" }));
    await act(async () => {
      await Promise.resolve();
    });

    expect(writeText).toHaveBeenCalledWith(`${window.location.origin}/market/12`);
    expect(screen.getByRole("button", { name: "Copied" })).toBeInTheDocument();
    expect(screen.getByRole("status")).toHaveTextContent("Link copied");

    act(() => {
      vi.advanceTimersByTime(2000);
    });
    expect(screen.getByRole("button", { name: "Copy link" })).toBeInTheDocument();
  });

  it("stays idle when the clipboard refuses", async () => {
    const writeText = vi.fn().mockRejectedValue(new Error("denied"));
    Object.defineProperty(window.navigator, "clipboard", {
      value: { writeText },
      configurable: true,
    });
    render(<ShareMarket url="/market/12" question={question} />);

    fireEvent.click(screen.getByRole("button", { name: "Copy link" }));
    await waitFor(() => expect(writeText).toHaveBeenCalled());

    expect(screen.getByRole("button", { name: "Copy link" })).toBeInTheDocument();
  });
});

describe("challenge prefill", () => {
  function handlers() {
    return {
      onBet: vi.fn(async () => undefined),
      onSettle: vi.fn(async () => undefined),
      onClaim: vi.fn(async () => undefined),
    };
  }

  it("starts the slip on the challenged side once and then leaves it alone", () => {
    const calls = handlers();
    const { rerender } = render(
      <TradeTicket
        market={makeMarket()}
        position={null}
        wallet={makeWallet()}
        currentHeight={500n}
        prefill={{ side: "no", amount: "2" }}
        {...calls}
      />,
    );

    expect(screen.getByRole("button", { name: "NO" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    expect(screen.getByLabelText("Amount")).toHaveValue("2");

    fireEvent.click(screen.getByRole("button", { name: "YES" }));
    fireEvent.change(screen.getByLabelText("Amount"), { target: { value: "5" } });

    rerender(
      <TradeTicket
        market={makeMarket()}
        position={null}
        wallet={makeWallet()}
        currentHeight={500n}
        prefill={{ side: "no", amount: "1" }}
        {...calls}
      />,
    );

    expect(screen.getByRole("button", { name: "YES" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    expect(screen.getByLabelText("Amount")).toHaveValue("5");
  });
});
