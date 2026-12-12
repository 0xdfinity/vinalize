import type { Side } from "@/lib/market";

/**
 * Reads the side a copy link asks for. Anything the market cannot bet is
 * ignored so a mistyped link lands on the normal ticket instead of a wrong one.
 */
export function copySideFromSearch(search: string): Side | null {
  const raw = new URLSearchParams(search).get("side");
  if (raw === null) {
    return null;
  }
  const value = raw.trim().toLowerCase();
  return value === "yes" || value === "no" ? value : null;
}
