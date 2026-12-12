import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { TradeTicket } from "@/components/markets/trade-ticket";
import { makeMarket, makePosition, makeWallet } from "./fixtures";

function handlers() {
  return {
    onBet: vi.fn(async () => undefined),
    onSettle: vi.fn(async () => undefined),
    onClaim: vi.fn(async () => undefined),
  };
}

describe("trade ticket", () => {
  it("asks a disconnected visitor to connect before trading", () => {
    const wallet = makeWallet({ status: "disconnected", connect: vi.fn(async () => undefined) });
    render(
      <TradeTicket
        market={makeMarket()}
        position={null}
        wallet={wallet}
        currentHeight={500n}
        {...handlers()}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: "Connect Adena to trade" }));
    expect(wallet.connect).toHaveBeenCalledOnce();
  });

  it("applies quick fills and previews payout with shared math", () => {
    const { rerender } = render(
      <TradeTicket
        market={makeMarket()}
        position={null}
        wallet={makeWallet()}
        currentHeight={500n}
        {...handlers()}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: "Set amount to 2.275 GNOT" }));
    expect(screen.getByLabelText("Amount")).toHaveValue("2.275");
    expect(screen.getByText("If YES wins")).toBeInTheDocument();
    expect(screen.getByText("~2.622328 GNOT back")).toBeInTheDocument();
    expect(screen.getByText("1.15x")).toBeInTheDocument();
    expect(screen.getByText("If NO wins")).toBeInTheDocument();
    expect(screen.getByText("~3.094819 GNOT back")).toBeInTheDocument();
    expect(screen.getByText("1.36x")).toBeInTheDocument();
    expect(screen.getByText("Current split")).toBeInTheDocument();
    expect(screen.getByText("66.67%")).toBeInTheDocument();
    expect(screen.getByText("33.33%")).toBeInTheDocument();
    expect(screen.getByText("Cost to place")).toBeInTheDocument();
    expect(screen.getByText("About 0.9 GNOT")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Set amount to 9.1 GNOT" }));
    expect(screen.getByLabelText("Amount")).toHaveValue("9.1");

    rerender(
      <TradeTicket
        market={makeMarket()}
        position={null}
        wallet={makeWallet({ balanceUgnot: 400_000n })}
        currentHeight={500n}
        {...handlers()}
      />,
    );
    // 0.4 GNOT cannot cover what a bet costs to place, so no stake is offered.
    expect(screen.queryByRole("button", { name: /Set amount to/ })).not.toBeInTheDocument();
  });

  it("quotes no payout until the amount is a real stake", () => {
    render(
      <TradeTicket
        market={makeMarket()}
        position={null}
        wallet={makeWallet()}
        currentHeight={500n}
        {...handlers()}
      />,
    );

    expect(screen.getByText("Enter an amount to preview a payout.")).toBeInTheDocument();
    expect(screen.queryByText("If YES wins")).not.toBeInTheDocument();
    expect(screen.queryByText("If NO wins")).not.toBeInTheDocument();

    fireEvent.change(screen.getByLabelText("Amount"), { target: { value: "1.0000001" } });
    expect(screen.getByText("Use up to six decimals.")).toBeInTheDocument();
    expect(screen.queryByText("If YES wins")).not.toBeInTheDocument();
    expect(screen.queryByText(/GNOT back/)).not.toBeInTheDocument();
  });

  it("rejects more than six decimals and balances below the stake", () => {
    const { rerender } = render(
      <TradeTicket
        market={makeMarket()}
        position={null}
        wallet={makeWallet()}
        currentHeight={500n}
        {...handlers()}
      />,
    );

    fireEvent.change(screen.getByLabelText("Amount"), { target: { value: "1.0000001" } });
    expect(screen.getByText("Use up to six decimals.")).toBeInTheDocument();

    rerender(
      <TradeTicket
        market={makeMarket()}
        position={null}
        wallet={makeWallet({ balanceUgnot: 1_000_000n })}
        currentHeight={500n}
        {...handlers()}
      />,
    );
    fireEvent.change(screen.getByLabelText("Amount"), { target: { value: "5" } });
    expect(screen.getByText("Amount exceeds your balance.")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Place bet via Adena" })).toBeDisabled();
  });

  it("offers settlement when the close block has passed", async () => {
    const calls = handlers();
    render(
      <TradeTicket
        market={makeMarket()}
        position={null}
        wallet={makeWallet()}
        currentHeight={1000n}
        {...calls}
      />,
    );

    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Settle market" }));
    });
    expect(calls.onSettle).toHaveBeenCalledOnce();
  });

  it("offers claims for winning and refundable positions", async () => {
    const calls = handlers();
    const won = makeMarket({ status: "resolved", outcome: "yes" });
    const { rerender } = render(
      <TradeTicket
        market={won}
        position={makePosition()}
        wallet={makeWallet()}
        currentHeight={1100n}
        {...calls}
      />,
    );

    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Claim winnings" }));
    });
    expect(calls.onClaim).toHaveBeenCalledOnce();
    await waitFor(() => expect(screen.getByRole("button", { name: "Claim winnings" })).toBeEnabled());

    rerender(
      <TradeTicket
        market={makeMarket({ status: "resolved", outcome: "invalid" })}
        position={makePosition({ noStakeUgnot: 500_000n })}
        wallet={makeWallet()}
        currentHeight={1100n}
        {...calls}
      />,
    );
    expect(screen.getByRole("button", { name: "Claim refund" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Place bet via Adena" })).not.toBeInTheDocument();

    rerender(
      <TradeTicket
        market={makeMarket({ status: "resolved", outcome: "no" })}
        position={makePosition()}
        wallet={makeWallet()}
        currentHeight={1100n}
        {...calls}
      />,
    );
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Finalize loss" }));
    });
    expect(calls.onClaim).toHaveBeenCalledTimes(2);
    expect(screen.queryByRole("button", { name: "Claim winnings" })).not.toBeInTheDocument();
  });

  it("reports a rejected transaction without clearing the entered amount", async () => {
    const calls = handlers();
    calls.onBet.mockRejectedValueOnce(new Error("Transaction rejected"));
    render(
      <TradeTicket
        market={makeMarket()}
        position={null}
        wallet={makeWallet()}
        currentHeight={500n}
        {...calls}
      />,
    );

    fireEvent.change(screen.getByLabelText("Amount"), { target: { value: "5" } });
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Place bet via Adena" }));
    });

    await waitFor(() => expect(screen.getByText("Transaction rejected")).toBeInTheDocument());
    expect(screen.getByLabelText("Amount")).toHaveValue("5");
    expect(calls.onBet).toHaveBeenCalledWith("yes", 5_000_000n);
  });

  it("names the wallet state instead of offering a dead connect button", () => {
    render(
      <TradeTicket
        market={makeMarket()}
        position={null}
        wallet={makeWallet({ status: "connecting", address: null })}
        currentHeight={500n}
        {...handlers()}
      />,
    );

    expect(screen.getByRole("button", { name: "Connecting to Adena" })).toBeDisabled();
    expect(screen.queryByRole("button", { name: "Connect Adena to trade" })).not.toBeInTheDocument();
  });

  it("explains a balance it cannot read and keeps the bet button closed", () => {
    render(
      <TradeTicket
        market={makeMarket()}
        position={null}
        wallet={makeWallet({ balanceUgnot: null })}
        currentHeight={500n}
        {...handlers()}
      />,
    );

    expect(
      screen.getByText("Balance unavailable. Reconnect Adena to refresh it."),
    ).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Place bet via Adena" })).toBeDisabled();
  });

  it("shows a failed settlement beside the settle action", async () => {
    const calls = handlers();
    calls.onSettle.mockRejectedValueOnce(new Error("Transaction rejected"));
    render(
      <TradeTicket
        market={makeMarket()}
        position={null}
        wallet={makeWallet()}
        currentHeight={1000n}
        {...calls}
      />,
    );

    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Settle market" }));
    });

    await waitFor(() => expect(screen.getByText("Transaction rejected")).toBeInTheDocument());
  });

  it("checks the position before saying there is nothing to claim", () => {
    const { rerender } = render(
      <TradeTicket
        market={makeMarket({ status: "resolved", outcome: "yes" })}
        position={null}
        positionStatus="loading"
        wallet={makeWallet()}
        currentHeight={1100n}
        {...handlers()}
      />,
    );

    expect(screen.getByText("Checking your position")).toBeInTheDocument();
    expect(screen.queryByText("Nothing to claim.")).not.toBeInTheDocument();

    rerender(
      <TradeTicket
        market={makeMarket({ status: "resolved", outcome: "yes" })}
        position={null}
        positionStatus="ready"
        wallet={makeWallet()}
        currentHeight={1100n}
        {...handlers()}
      />,
    );
    expect(screen.getByText("Nothing to claim.")).toBeInTheDocument();
  });

  it("offers a retry when the position read fails", () => {
    const retry = vi.fn();
    render(
      <TradeTicket
        market={makeMarket({ status: "resolved", outcome: "yes" })}
        position={null}
        positionStatus="error"
        onRetryPosition={retry}
        wallet={makeWallet()}
        currentHeight={1100n}
        {...handlers()}
      />,
    );

    expect(screen.getByText("Can't read your position")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(retry).toHaveBeenCalledOnce();
  });

  it("keeps a failed claim visible and names the refund on an invalid result", async () => {
    const calls = handlers();
    calls.onClaim.mockRejectedValueOnce(new Error("Transaction rejected"));
    const { rerender } = render(
      <TradeTicket
        market={makeMarket({ status: "resolved", outcome: "yes" })}
        position={makePosition()}
        wallet={makeWallet()}
        currentHeight={1100n}
        {...calls}
      />,
    );

    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Claim winnings" }));
    });
    await waitFor(() => expect(screen.getByText("Transaction rejected")).toBeInTheDocument());

    rerender(
      <TradeTicket
        market={makeMarket({ status: "resolved", outcome: "invalid" })}
        position={makePosition({ noStakeUgnot: 500_000n })}
        wallet={makeWallet()}
        currentHeight={1100n}
        {...calls}
      />,
    );
    expect(
      screen.getByText("Invalid result, so the full stake is refunded."),
    ).toBeInTheDocument();
  });
});
