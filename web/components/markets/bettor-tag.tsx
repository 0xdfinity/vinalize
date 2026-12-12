"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { Check, Copy, Info, Plus } from "lucide-react";
import { cn } from "@/lib/cn";
import { formatAmountWithUnit, truncateAddress } from "@/lib/format";
import { toggleFollow, useFollows } from "@/lib/follows";

export function BettorTag({
  address,
  netUgnot = null,
  className,
}: {
  address: string;
  netUgnot?: bigint | null;
  className?: string;
}) {
  const [open, setOpen] = useState(false);
  const [copied, setCopied] = useState(false);
  const following = useFollows().includes(address);
  const rootRef = useRef<HTMLDivElement | null>(null);
  const timerRef = useRef<number | null>(null);

  useEffect(() => {
    if (!open) {
      return;
    }
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setOpen(false);
      }
    };
    const onPointerDown = (event: MouseEvent) => {
      if (
        rootRef.current &&
        event.target instanceof Node &&
        !rootRef.current.contains(event.target)
      ) {
        setOpen(false);
      }
    };
    document.addEventListener("keydown", onKeyDown);
    document.addEventListener("mousedown", onPointerDown);
    return () => {
      document.removeEventListener("keydown", onKeyDown);
      document.removeEventListener("mousedown", onPointerDown);
    };
  }, [open]);

  useEffect(
    () => () => {
      if (timerRef.current !== null) {
        window.clearTimeout(timerRef.current);
      }
    },
    [],
  );

  function copy() {
    if (!navigator.clipboard) {
      return;
    }
    navigator.clipboard
      .writeText(address)
      .then(() => {
        setCopied(true);
        if (timerRef.current !== null) {
          window.clearTimeout(timerRef.current);
        }
        timerRef.current = window.setTimeout(() => setCopied(false), 1500);
      })
      .catch(() => undefined);
  }

  return (
    <div ref={rootRef} className={cn("relative inline-flex", className)}>
      <Link
        href={`/bettor/${address}`}
        className="font-mono text-xs tabular-nums text-muted transition-colors duration-fast hover:text-ink"
      >
        {truncateAddress(address)}
      </Link>
      <button
        type="button"
        aria-expanded={open}
        aria-haspopup="dialog"
        aria-label={`Bettor details for ${truncateAddress(address)}`}
        onClick={() => setOpen((value) => !value)}
        className="inline-flex min-h-8 items-center rounded px-1 text-muted transition-colors duration-fast hover:text-ink"
      >
        <Info size={13} aria-hidden="true" />
      </button>
      {open ? (
        <div
          role="dialog"
          aria-label="Bettor profile"
          data-testid="bettor-popover"
          className="absolute left-0 top-full z-20 mt-1 w-56 rounded border border-line bg-surface p-3"
        >
          <div className="flex items-center justify-between gap-3">
            <span className="font-mono text-xs text-ink">{truncateAddress(address)}</span>
            <button
              type="button"
              onClick={copy}
              aria-label="Copy address"
              className="inline-flex min-h-8 items-center gap-1 rounded border border-line px-2 text-xs text-muted transition-colors duration-fast hover:border-muted hover:text-ink"
            >
              {copied ? (
                <Check size={12} aria-hidden="true" />
              ) : (
                <Copy size={12} aria-hidden="true" />
              )}
              {copied ? "Copied" : "Copy"}
            </button>
          </div>
          {netUgnot !== null ? (
            <div className="mt-2 flex items-center justify-between gap-3 border-t border-line pt-2 text-xs">
              <span className="text-muted">Realized net</span>
              <span
                className={cn("font-mono tabular-nums", netUgnot >= 0n ? "text-yes" : "text-no")}
              >
                {formatAmountWithUnit(netUgnot)}
              </span>
            </div>
          ) : null}
          <button
            type="button"
            aria-pressed={following}
            onClick={() => toggleFollow(address)}
            className={cn(
              "mt-2 flex min-h-9 w-full items-center justify-center gap-1 rounded border text-xs transition-colors duration-fast",
              following
                ? "border-yes text-yes hover:bg-page"
                : "border-line text-muted hover:border-muted hover:text-ink",
            )}
          >
            {following ? <Check size={12} aria-hidden="true" /> : <Plus size={12} aria-hidden="true" />}
            {following ? "Following" : "Follow"}
          </button>
        </div>
      ) : null}
    </div>
  );
}
