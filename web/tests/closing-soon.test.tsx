import { fireEvent, render, screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { ClosingSoonStrip } from "@/components/markets/closing-soon";
import { SettleReadyStrip } from "@/components/markets/settle-ready";
import { closingSoon, settleReady } from "@/lib/habits";
import { makeMarket } from "./fixtures";

const NOW = 10_000n;
const EMPTY = { items: [], total: 0 };

function board(length: number, startAt: number, direction: 1 | -1 = 1) {
  return Array.from({ length }, (_, index) =>
    makeMarket({
      id: BigInt(index + 1),
      question: `Will market ${index + 1} hold?`,
      closeHeight: NOW + BigInt(direction * (startAt + index * 100)),
    }),
  );
}

describe("closing soon strip", () => {
  it("hides itself when nothing closes inside the window", () => {
    const list = closingSoon(board(2, 5_000), NOW);

    const { container } = render(<ClosingSoonStrip list={list} currentHeight={NOW} />);

    expect(container).toBeEmptyDOMElement();
  });

  it("hides itself while the chain height is unknown", () => {
    const list = closingSoon(board(2, 100), 0n);

    const { container } = render(<ClosingSoonStrip list={list} currentHeight={0n} />);

    expect(container).toBeEmptyDOMElement();
  });

  it("shows the honest count, the top three and the chain's own timing", () => {
    const list = closingSoon(board(5, 100), NOW);

    render(<ClosingSoonStrip list={list} currentHeight={NOW} />);

    const strip = screen.getByTestId("closing-soon");
    expect(within(strip).getByRole("heading", { name: /Closing soon/ })).toBeInTheDocument();
    // The count is the whole shortlist, not just the rows shown.
    expect(strip).toHaveTextContent("5");
    const rows = within(strip).getAllByRole("link");
    expect(rows).toHaveLength(3);
    // Soonest first, with the block distance read as minutes.
    expect(rows[0]).toHaveTextContent("Will market 1 hold?");
    expect(rows[0]).toHaveTextContent("Closes in 7 min");
    expect(rows[0]).toHaveAttribute("href", "/market/1");
  });

  it("is a labelled region and never screams", () => {
    render(
      <ClosingSoonStrip list={closingSoon(board(2, 100), NOW)} currentHeight={NOW} />,
    );

    const strip = screen.getByRole("region", { name: /Closing soon/ });
    expect(strip).not.toHaveTextContent(/hurry|last chance|don't miss/i);
    expect(strip).not.toHaveTextContent("!");
  });

  it("applies the board filter through the see-all action", () => {
    const onSeeAll = vi.fn();
    render(
      <ClosingSoonStrip
        list={closingSoon(board(2, 100), NOW)}
        currentHeight={NOW}
        onSeeAll={onSeeAll}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: "See all open markets" }));

    expect(onSeeAll).toHaveBeenCalledOnce();
  });

  it("renders nothing at all when given an empty list", () => {
    const { container } = render(<ClosingSoonStrip list={EMPTY} currentHeight={NOW} />);

    expect(container).toBeEmptyDOMElement();
  });
});

describe("settle ready strip", () => {
  it("hides itself when no open market is past its close", () => {
    const list = settleReady(board(2, 100), NOW);

    const { container } = render(<SettleReadyStrip list={list} currentHeight={NOW} />);

    expect(container).toBeEmptyDOMElement();
  });

  it("lists the oldest waiting market first with how long it has waited", () => {
    const markets = [
      makeMarket({ id: 1n, question: "Waited one", closeHeight: NOW - 100n }),
      makeMarket({ id: 2n, question: "Waited two", closeHeight: NOW - 200n }),
    ];

    render(<SettleReadyStrip list={settleReady(markets, NOW)} currentHeight={NOW} />);

    const strip = screen.getByTestId("settle-ready");
    const rows = within(strip).getAllByRole("link");
    expect(rows[0]).toHaveTextContent("Waited two");
    expect(rows[0]).toHaveTextContent("Closed 13 min ago");
    expect(rows[1]).toHaveTextContent("Waited one");
    expect(screen.getByRole("region", { name: /Ready to settle/ })).toBe(strip);
  });

  it("keeps the full count when the list is capped", () => {
    const markets = Array.from({ length: 6 }, (_, index) =>
      makeMarket({ id: BigInt(index + 1), closeHeight: NOW - BigInt(index + 1) }),
    );

    render(<SettleReadyStrip list={settleReady(markets, NOW)} currentHeight={NOW} />);

    const strip = screen.getByTestId("settle-ready");
    expect(within(strip).getAllByRole("link")).toHaveLength(3);
    expect(strip).toHaveTextContent("6");
  });

  it("applies the board filter through the see-all action", () => {
    const onSeeAll = vi.fn();
    render(
      <SettleReadyStrip
        list={settleReady([makeMarket({ closeHeight: NOW - 10n })], NOW)}
        currentHeight={NOW}
        onSeeAll={onSeeAll}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: "See all settling markets" }));

    expect(onSeeAll).toHaveBeenCalledOnce();
  });
});
