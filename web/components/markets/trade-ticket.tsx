"use client";

import { useEffect, useRef, useState } from "react";
import { ClaimPanel } from "@/components/markets/claim-panel";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { formatBasisPoints, formatUgnot } from "@/lib/format";
import { transactionErrorMessage, type WalletAction } from "@/lib/errors";
import { calculateOdds, parseGnotAmount } from "@/lib/math";
import {
  canSettle,
  marketSideLabels,
  type FixtureNames,
  type Market,
  type Position,
  type Side,
} from "@/lib/market";
import { formatMultiple, formatPayoutBack, previewPayouts } from "@/lib/payout";
import type { WalletView } from "@/hooks/use-adena";

/**
 * Placing a bet costs the stake, the gas fee, and a deposit against the space
 * the bet adds to the realm. Measured on-chain at 873,400ugnot for a 1,000ugnot
 * bet, and the figure does not shrink with the stake, so Max keeps room for it
 * rather than offering a bet the chain will refuse.
 */
const BET_NETWORK_COST_UGNOT = 900_000n;
const BET_NETWORK_COST_LABEL = "About 0.9 GNOT";

/**
 * The realm's claim path calls `CalculatePayout` with feeBps 0, so the quote has
 * to use the same figure or it promises a number the claim will not pay.
 */
const CLAIM_FEE_BPS = 0n;

type AmountChip = { label: string; ugnot: bigint };

const AMOUNT_MESSAGES = {
  empty: "Enter an amount to preview a payout.",
  invalid: "Enter a whole amount or up to six decimals.",
  decimals: "Use up to six decimals.",
  balance: "Amount exceeds your balance.",
} as const;

/** A side (and optionally a stake) an incoming link asks the slip to start on. */
export type TradeTicketPrefill = { side: Side; amount?: string };

export type TradeTicketProps = {
  market: Market;
  position: Position | null;
  wallet: WalletView;
  currentHeight: bigint;
  initialSide?: Side;
  /** A stake the incoming link carried, so the slip survives a hop between options. */
  initialAmount?: string;
  /**
   * A one-time start from a challenge link. It lands after the first render and
   * never again, so it cannot overwrite what the user has typed since.
   */
  prefill?: TradeTicketPrefill;
  /** Lets the page stamp the current stake into the sibling option links. */
  onAmountChange?: (amount: string) => void;
  /** What the fixture behind a match option is called, once a fixture list knows. */
  fixtureNames?: FixtureNames | null;
  /** Replaces the bare market number when the page can name the fixture. */
  contextLine?: string;
  /** Whether the connected address's position has been read yet. */
  positionStatus?: "loading" | "ready" | "error";
  onRetryPosition?: () => void;
  onBet: (side: Side, ugnot: bigint) => Promise<void>;
  onSettle: () => Promise<void>;
  onClaim: () => Promise<void>;
};

export function TradeTicket({
  market,
  position,
  wallet,
  currentHeight,
  initialSide = "yes",
  initialAmount = "",
  prefill,
  onAmountChange,
  fixtureNames = null,
  contextLine,
  positionStatus = "ready",
  onRetryPosition,
  onBet,
  onSettle,
  onClaim,
}: TradeTicketProps) {
  const [side, setSide] = useState<Side>(initialSide);
  const [amount, setAmount] = useState(initialAmount);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const prefilled = useRef(false);

  useEffect(() => {
    setSide(initialSide);
  }, [initialSide]);

  // An option link can hand over a stake. Typing updates the same value, so this
  // only lands when the incoming amount genuinely differs.
  useEffect(() => {
    if (initialAmount.trim().length > 0) {
      setAmount(initialAmount);
    }
  }, [initialAmount]);

  // A challenge link gets one start, never a second: after this the slip is the
  // user's, and a re-render with the same prefill must not undo their edits.
  useEffect(() => {
    if (prefilled.current || !prefill) {
      return;
    }
    prefilled.current = true;
    setSide(prefill.side);
    if (prefill.amount !== undefined && prefill.amount.trim().length > 0) {
      setAmount(prefill.amount);
      onAmountChange?.(prefill.amount);
    }
  }, [prefill, onAmountChange]);

  function typeAmount(value: string) {
    setAmount(value);
    onAmountChange?.(value);
  }

  const sideLabels = marketSideLabels(market, fixtureNames);

  const parsed = parseGnotAmount(amount, wallet.balanceUgnot ?? undefined);
  const stake = parsed.ok ? parsed.ugnot : 0n;
  const balance = wallet.balanceUgnot;
  const spendable =
    balance !== null && balance > BET_NETWORK_COST_UGNOT ? balance - BET_NETWORK_COST_UGNOT : 0n;
  // The chain refuses a bet that cannot also pay its own cost, so the ticket
  // stops short of a stake that would fail at signing.
  const affordable = balance === null || stake <= spendable;
  const amountChips: AmountChip[] =
    balance === null
      ? []
      : [
          { label: "25%", ugnot: spendable / 4n },
          { label: "50%", ugnot: spendable / 2n },
          { label: "Max", ugnot: spendable },
        ].filter((chip) => chip.ugnot > 0n);
  const [yesBps, noBps] = calculateOdds(market.yesPoolUgnot, market.noPoolUgnot);
  // Each side is quoted as if it were the side backed and won, with the stake
  // banked into that side's pool first, exactly like placeBet on the realm.
  const payoutPreview = parsed.ok
    ? previewPayouts({
        stakeUgnot: parsed.ugnot,
        yesPoolUgnot: market.yesPoolUgnot,
        noPoolUgnot: market.noPoolUgnot,
        feeBps: CLAIM_FEE_BPS,
      })
    : null;

  const amountHasText = amount.trim().length > 0;
  const amountInvalid = amountHasText && !parsed.ok;
  const amountMessage = parsed.ok
    ? affordable
      ? null
      : `Leave room for the ${BET_NETWORK_COST_LABEL} it costs to place.`
    : AMOUNT_MESSAGES[parsed.reason];

  async function run(action: WalletAction, operation: () => Promise<void>) {
    setBusy(true);
    setError(null);
    try {
      await operation();
    } catch (cause) {
      setError(transactionErrorMessage(cause, action));
    } finally {
      setBusy(false);
    }
  }

  const settleEligible = canSettle(market, currentHeight);
  const resolved = market.status === "resolved";
  const title = resolved ? "Claim" : settleEligible ? "Settle market" : "Bet slip";
  const walletMessage = wallet.message;
  const actionMessage = error ?? walletMessage;

  /** One honest connect control for every wallet state that is not connected. */
  function connectAction(label: string) {
    if (wallet.status === "checking") {
      return (
        <Button className="w-full" disabled aria-busy="true">
          Checking wallet
        </Button>
      );
    }
    if (wallet.status === "connecting") {
      return (
        <Button className="w-full" disabled aria-busy="true">
          Connecting to Adena
        </Button>
      );
    }
    return (
      <Button className="w-full" onClick={() => void wallet.connect()}>
        {label}
      </Button>
    );
  }

  return (
    <Card className="border border-line p-5">
      <h2 className="text-base font-medium text-ink">{title}</h2>
      <p
        className={
          contextLine
            ? "mt-1 text-xs text-muted"
            : "mt-1 font-mono text-xs tabular-nums text-muted"
        }
      >
        {contextLine ?? `Market #${market.id.toString()}`}
      </p>

      {resolved ? (
        positionStatus === "loading" ? (
          <div className="border-t border-line pt-4" aria-busy="true">
            <p className="text-sm text-muted">Checking your position</p>
            <Skeleton className="mt-3 h-4 w-2/3" />
            <Skeleton className="mt-3 h-11 w-full" />
          </div>
        ) : positionStatus === "error" ? (
          <div className="border-t border-line pt-4">
            <p className="text-sm text-ink">Can&apos;t read your position</p>
            <p className="mt-1 text-sm text-muted">
              A claim needs a fresh read from the chain.
            </p>
            {onRetryPosition ? (
              <Button
                variant="secondary"
                className="mt-3 w-full"
                onClick={onRetryPosition}
              >
                Try again
              </Button>
            ) : null}
          </div>
        ) : (
          <ClaimPanel
            market={market}
            position={position}
            wallet={wallet}
            pending={busy}
            message={actionMessage}
            onClaim={() => run("claim", onClaim)}
          />
        )
      ) : settleEligible ? (
        <div className="border-t border-line pt-4">
          <p className="text-sm text-muted">
            Betting has closed. Settle the market to release payouts.
          </p>
          {actionMessage ? (
            <p role="alert" className="mt-2 text-xs text-no">
              {actionMessage}
            </p>
          ) : null}
          <div className="mt-3">
            {wallet.status !== "connected" ? (
              connectAction("Connect Adena to settle")
            ) : (
              <Button
                className="w-full"
                onClick={() => void run("settle", onSettle)}
                disabled={busy}
                aria-busy={busy}
              >
                {busy ? "Waiting for Adena" : "Settle market"}
              </Button>
            )}
          </div>
        </div>
      ) : (
        <>
          <div className="mt-4 grid grid-cols-2 gap-2" role="group" aria-label="Choose a side">
            <Button
              variant={side === "yes" ? "yes" : "secondary"}
              aria-pressed={side === "yes"}
              onClick={() => setSide("yes")}
            >
              {sideLabels.yes}
            </Button>
            <Button
              variant={side === "no" ? "no" : "secondary"}
              aria-pressed={side === "no"}
              onClick={() => setSide("no")}
            >
              {sideLabels.no}
            </Button>
          </div>

          <div className="mt-5">
            <label htmlFor="bet-amount" className="text-sm text-muted">
              Amount
            </label>
            <div className="mt-2 flex items-center gap-2">
              <Input
                id="bet-amount"
                inputMode="decimal"
                autoComplete="off"
                value={amount}
                onChange={(event) => {
                  typeAmount(event.target.value);
                  setError(null);
                }}
                placeholder="0.00"
                aria-invalid={amountInvalid}
                aria-describedby="amount-message"
                className={
                  amountInvalid || !affordable
                    ? "border-no focus:border-no focus:ring-no"
                    : undefined
                }
              />
              <span className="font-mono text-xs text-muted">GNOT</span>
            </div>
            <p
              id="amount-message"
              className={
                amountInvalid || !affordable
                  ? "mt-2 min-h-5 text-xs text-no"
                  : "mt-2 min-h-5 text-xs text-muted"
              }
            >
              {amountMessage}
            </p>
            {amountChips.length > 0 ? (
              <div className="mt-2 flex flex-wrap gap-2">
                {amountChips.map((chip) => (
                  <button
                    key={chip.label}
                    type="button"
                    aria-label={`Set amount to ${formatUgnot(chip.ugnot)} GNOT`}
                    onClick={() => {
                      typeAmount(formatUgnot(chip.ugnot));
                      setError(null);
                    }}
                    className="min-h-11 rounded border border-line px-3 font-mono text-xs tabular-nums text-muted transition-colors duration-fast hover:border-muted hover:text-ink"
                  >
                    {chip.label}
                  </button>
                ))}
              </div>
            ) : null}
          </div>

          <dl className="mt-5 border-t border-line pt-4 text-sm">
            {payoutPreview ? (
              <>
                <div className="flex items-baseline justify-between gap-4 py-1">
                  <dt className="shrink-0 text-muted">If YES wins</dt>
                  <dd className="flex min-w-0 items-baseline justify-end gap-2 font-mono tabular-nums text-ink">
                    <span className="min-w-0 break-words text-right">
                      {formatPayoutBack(payoutPreview.yes.payoutUgnot)}
                    </span>
                    <span className="shrink-0 text-xs text-muted">
                      {formatMultiple(payoutPreview.yes.multipleHundredths)}
                    </span>
                  </dd>
                </div>
                <div className="flex items-baseline justify-between gap-4 py-1">
                  <dt className="shrink-0 text-muted">If NO wins</dt>
                  <dd className="flex min-w-0 items-baseline justify-end gap-2 font-mono tabular-nums text-ink">
                    <span className="min-w-0 break-words text-right">
                      {formatPayoutBack(payoutPreview.no.payoutUgnot)}
                    </span>
                    <span className="shrink-0 text-xs text-muted">
                      {formatMultiple(payoutPreview.no.multipleHundredths)}
                    </span>
                  </dd>
                </div>
              </>
            ) : null}
            <div className="flex items-baseline justify-between gap-4 py-1">
              <dt className="shrink-0 text-muted">Current split</dt>
              <dd className="font-mono tabular-nums text-ink">
                <span className="text-yes">{formatBasisPoints(yesBps)}</span> YES
                <span className="mx-1.5 text-muted">/</span>
                <span className="text-no">{formatBasisPoints(noBps)}</span> NO
              </dd>
            </div>
            <div className="flex items-baseline justify-between gap-4 py-1">
              <dt className="shrink-0 text-muted">Cost to place</dt>
              <dd className="font-mono tabular-nums text-ink">{BET_NETWORK_COST_LABEL}</dd>
            </div>
            {wallet.status === "connected" ? (
              <div className="flex items-baseline justify-between gap-4 py-1">
                <dt className="shrink-0 text-muted">Balance</dt>
                <dd className="min-w-0 break-words text-right font-mono tabular-nums text-ink">
                  {wallet.balanceUgnot === null
                    ? "Unavailable"
                    : `${formatUgnot(wallet.balanceUgnot)} GNOT`}
                </dd>
              </div>
            ) : null}
          </dl>
          <p className="mt-2 text-xs leading-5 text-muted">
            If the result comes back invalid, every stake here is refunded in full.
          </p>

          <div className="sticky bottom-0 z-10 -mx-5 mt-5 rounded-b-lg border-t border-line bg-surface px-5 pb-5 pt-4">
            {walletMessage ? (
              <p role="alert" className="mb-3 text-xs text-no">
                {walletMessage}
              </p>
            ) : null}
            {error ? (
              <p role="alert" className="mb-3 text-xs text-no">
                {error}
              </p>
            ) : null}
            {wallet.status === "connected" && balance === null ? (
              <p className="mb-3 text-xs text-no">
                Balance unavailable. Reconnect Adena to refresh it.
              </p>
            ) : null}
            {wallet.status === "unavailable" ? (
              <a
                href="https://adena.app"
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex min-h-11 w-full items-center justify-center rounded bg-ink px-4 text-sm font-medium text-page"
              >
                Install Adena Wallet
              </a>
            ) : wallet.status !== "connected" ? (
              connectAction("Connect Adena to trade")
            ) : (
              <Button
                className="w-full"
                onClick={() => void run("bet", () => onBet(side, stake))}
                disabled={!parsed.ok || !affordable || busy || balance === null}
                aria-busy={busy}
              >
                {busy ? "Waiting for Adena" : "Place bet via Adena"}
              </Button>
            )}
          </div>
        </>
      )}
    </Card>
  );
}
