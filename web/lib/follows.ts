"use client";

import { useSyncExternalStore } from "react";
import { ADDRESS_FORMAT } from "@/lib/config";

const STORAGE_KEY = "vinalize:follows";

/** Follows live in this browser, so the list stays small enough to read in one pass. */
export const FOLLOW_LIMIT = 12;

const EMPTY: string[] = [];
const listeners = new Set<() => void>();
let cache: string[] | null = null;
let cacheRaw: string | null = null;

function storage(): Storage | null {
  try {
    return globalThis.localStorage ?? null;
  } catch {
    return null;
  }
}

function normalize(value: unknown): string[] {
  if (!Array.isArray(value)) return EMPTY;
  const seen = new Set<string>();
  for (const item of value) {
    if (typeof item === "string" && ADDRESS_FORMAT.test(item)) {
      seen.add(item);
    }
    if (seen.size >= FOLLOW_LIMIT) break;
  }
  return seen.size > 0 ? [...seen] : EMPTY;
}

function read(): string[] {
  const raw = storage()?.getItem(STORAGE_KEY) ?? null;
  if (cache !== null && raw === cacheRaw) return cache;
  cache = raw === null ? EMPTY : normalize(parse(raw));
  cacheRaw = raw;
  return cache;
}

function parse(raw: string): unknown {
  try {
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

function emit() {
  for (const listener of listeners) listener();
}

export function listFollows(): string[] {
  return read();
}

export function isFollowing(address: string): boolean {
  return read().includes(address);
}

/** Returns the new follow state, or false when the address is not a wallet address. */
export function toggleFollow(address: string): boolean {
  if (!ADDRESS_FORMAT.test(address)) return false;
  const current = read();
  const next = current.includes(address)
    ? current.filter((item) => item !== address)
    : [address, ...current].slice(0, FOLLOW_LIMIT);
  cache = next;
  cacheRaw = JSON.stringify(next);
  storage()?.setItem(STORAGE_KEY, cacheRaw);
  emit();
  return next.includes(address);
}

export function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function getSnapshot(): string[] {
  return read();
}

export function useFollows(): string[] {
  return useSyncExternalStore(subscribe, getSnapshot, () => EMPTY);
}
