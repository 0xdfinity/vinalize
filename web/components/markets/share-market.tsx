"use client";

import { useEffect, useRef, useState } from "react";
import { Check, Link2, Share2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/cn";
import { ADDRESS_FORMAT } from "@/lib/config";
import type { Side } from "@/lib/market";

/** A challenge carried by a link: who made the call, and which side they took. */
export type MarketChallenge = { challenger: string; side: Side };

/**
 * Reads ?challenge=<g1 address>&side=yes|no. A link missing either half is not a
 * challenge, so a mistyped address or a bare ?side= keeps the normal page.
 */
export function parseChallenge(search: string): MarketChallenge | null {
  const params = new URLSearchParams(search);
  const challenger = (params.get("challenge") ?? "").trim();
  const side = (params.get("side") ?? "").trim().toLowerCase();
  if (!ADDRESS_FORMAT.test(challenger)) {
    return null;
  }
  if (side !== "yes" && side !== "no") {
    return null;
  }
  return { challenger, side };
}

/** The side a challenged friend is invited to take: the other one. */
export function opposingSide(side: Side): Side {
  return side === "yes" ? "no" : "yes";
}

/**
 * The post a share writes for the user. It carries the side and the question,
 * so the link is worth clicking even before the card loads.
 */
export function shareMessage(question: string, sideHint?: string | null): string {
  const asked = question.trim().replace(/\s+/g, " ");
  const short = asked.length > 140 ? `${asked.slice(0, 139).trimEnd()}…` : asked;
  const side = sideHint?.trim();
  if (!side) {
    return `"${short}" Take a side.`;
  }
  return `I'm on ${side}: "${short}" Take the other side.`;
}

export function xIntentUrl(message: string, url: string): string {
  return `https://x.com/intent/post?text=${encodeURIComponent(message)}&url=${encodeURIComponent(url)}`;
}

/** Resolves an app-relative market link against the origin serving the page. */
export function absoluteShareUrl(url: string): string {
  const trimmed = url.trim();
  if (/^https?:\/\//i.test(trimmed)) {
    return trimmed;
  }
  if (typeof window === "undefined") {
    return trimmed;
  }
  return `${window.location.origin}${trimmed.startsWith("/") ? "" : "/"}${trimmed}`;
}

/** Clipboard first, then the selection trick for browsers without it. */
async function copyText(text: string): Promise<boolean> {
  if (typeof navigator !== "undefined" && navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      // Fall through to the selection fallback.
    }
  }
  if (typeof document === "undefined") {
    return false;
  }
  const field = document.createElement("textarea");
  field.value = text;
  field.setAttribute("readonly", "");
  field.style.position = "fixed";
  field.style.opacity = "0";
  document.body.appendChild(field);
  field.select();
  try {
    return document.execCommand("copy");
  } catch {
    return false;
  } finally {
    document.body.removeChild(field);
  }
}

export type ShareMarketProps = {
  /** The market link, absolute or app-relative. */
  url: string;
  /** The market question, used in the prewritten post and the share sheet. */
  question: string;
  /** The sharer's side in the market's own words: "YES", "NO", a club name. */
  sideHint?: string | null;
  className?: string;
};

/**
 * One compact share control for a market: the native sheet where the browser
 * has one, an X intent where it does not, and a copy-link that reports itself.
 */
export function ShareMarket({
  url,
  question,
  sideHint = null,
  className,
}: ShareMarketProps) {
  const [copied, setCopied] = useState(false);
  const timerRef = useRef<number | null>(null);

  useEffect(
    () => () => {
      if (timerRef.current !== null) {
        window.clearTimeout(timerRef.current);
      }
    },
    [],
  );

  async function share() {
    const target = absoluteShareUrl(url);
    const message = shareMessage(question, sideHint);
    if (typeof navigator !== "undefined" && typeof navigator.share === "function") {
      try {
        await navigator.share({ title: "Vinalize", text: message, url: target });
        return;
      } catch (error) {
        // A cancelled sheet is not a failure, and reopening a tab would annoy.
        if (error instanceof DOMException && error.name === "AbortError") {
          return;
        }
      }
    }
    window.open(xIntentUrl(message, target), "_blank", "noopener,noreferrer");
  }

  async function copy() {
    const done = await copyText(absoluteShareUrl(url));
    if (!done) {
      return;
    }
    setCopied(true);
    if (timerRef.current !== null) {
      window.clearTimeout(timerRef.current);
    }
    timerRef.current = window.setTimeout(() => setCopied(false), 2000);
  }

  return (
    <div className={cn("flex flex-wrap items-center gap-2", className)}>
      <Button
        variant="secondary"
        size="sm"
        className="min-h-11"
        onClick={() => void share()}
      >
        <Share2 size={14} aria-hidden="true" />
        Share
      </Button>
      <Button
        variant="ghost"
        size="sm"
        className="min-h-11 w-32"
        onClick={() => void copy()}
      >
        {copied ? (
          <Check size={14} aria-hidden="true" />
        ) : (
          <Link2 size={14} aria-hidden="true" />
        )}
        {copied ? "Copied" : "Copy link"}
      </Button>
      <span role="status" aria-live="polite" className="sr-only">
        {copied ? "Link copied" : ""}
      </span>
    </div>
  );
}
