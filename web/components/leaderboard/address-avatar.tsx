"use client";

import { cn } from "@/lib/cn";

/**
 * Curated hues that stay readable on the dark page. An address maps to one of
 * these by hash, so the same bettor always gets the same color on every screen.
 */
const HUES = [12, 32, 48, 78, 140, 168, 190, 215, 252, 280, 315, 340];

function hashAddress(address: string): number {
  let hash = 2166136261;
  for (let index = 0; index < address.length; index += 1) {
    hash ^= address.charCodeAt(index);
    hash = Math.imul(hash, 16777619);
  }
  return hash >>> 0;
}

/** Deterministic identity color for an address. Nothing is stored or looked up. */
export function accentColor(address: string): string {
  return `hsl(${HUES[hashAddress(address) % HUES.length]}, 62%, 58%)`;
}

export function AddressAvatar({
  address,
  ring = false,
  className,
}: {
  address: string;
  ring?: boolean;
  className?: string;
}) {
  const color = accentColor(address);

  return (
    <span
      aria-hidden="true"
      data-testid="bettor-avatar"
      className={cn("inline-block h-7 w-7 shrink-0 rounded-full", className)}
      style={{
        backgroundColor: color,
        boxShadow: ring ? "0 0 0 2px #0b0e14, 0 0 0 3.5px currentColor" : undefined,
        color,
      }}
    />
  );
}
