"use client";

import type { ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { formatAmountWithUnit } from "@/lib/format";
import { canFinalizeLoss, claimableAmount, type Market, type Position } from "@/lib/market";
import type { WalletView } from "@/hooks/use-adena";

export function ClaimPanel({
  market,
  position,
  wallet,
  pending = false,
  message = null,
  onClaim,
}: {
  market: Market;
  position: Position | null;
  wallet: WalletView;
  pending?: boolean;
  /** A failed claim or wallet message, kept beside the action that caused it. */
  message?: string | null;
  onClaim: () => Promise<void>;
}) {
  const amount = claimableAmount(market, position);
  const finalizeLoss = canFinalizeLoss(market, position);
  const label = market.outcome === "invalid" ? "Claim refund" : "Claim winnings";

  let body: ReactNode;

  if (wallet.status !== "connected") {
    body = (
      <>
        <p className="text-sm text-muted">Connect Adena to check your claim.</p>
        {wallet.status === "checking" ? (
          <Button className="mt-3 w-full" disabled aria-busy="true">
            Checking wallet
          </Button>
        ) : wallet.status === "connecting" ? (
          <Button className="mt-3 w-full" disabled aria-busy="true">
            Connecting to Adena
          </Button>
        ) : (
          <Button className="mt-3 w-full" onClick={() => void wallet.connect()}>
            Connect Adena
          </Button>
        )}
      </>
    );
  } else if (position?.claimed) {
    body = (
      <>
        <p className="text-sm text-ink">Claim complete.</p>
        <p className="mt-1 text-sm text-muted">This address already claimed its payout.</p>
      </>
    );
  } else if (finalizeLoss) {
    body = (
      <>
        <p className="text-sm text-muted">No payout.</p>
        <p className="mt-1 text-sm text-muted">
          This position lost. Finalizing closes it on chain.
        </p>
        <Button
          className="mt-3 w-full"
          onClick={() => void onClaim()}
          disabled={pending}
          aria-busy={pending}
        >
          {pending ? "Waiting for Adena" : "Finalize loss"}
        </Button>
      </>
    );
  } else if (amount <= 0n) {
    body = (
      <>
        <p className="text-sm text-muted">Nothing to claim.</p>
        <p className="mt-1 text-sm text-muted">
          This address held no stake that pays out in this market.
        </p>
      </>
    );
  } else {
    body = (
      <>
        <div className="flex items-baseline justify-between gap-4">
          <span className="text-sm text-muted">Estimated claim</span>
          <span className="min-w-0 break-words text-right font-mono text-sm tabular-nums text-ink">
            {formatAmountWithUnit(amount)}
          </span>
        </div>
        {market.outcome === "invalid" ? (
          <p className="mt-1 text-xs leading-5 text-muted">
            Invalid result, so the full stake is refunded.
          </p>
        ) : null}
        <Button
          className="mt-3 w-full"
          onClick={() => void onClaim()}
          disabled={pending}
          aria-busy={pending}
        >
          {pending ? "Waiting for Adena" : label}
        </Button>
      </>
    );
  }

  return (
    <div className="border-t border-line pt-4">
      {body}
      {message ? (
        <p role="alert" className="mt-3 text-xs text-no">
          {message}
        </p>
      ) : null}
    </div>
  );
}
