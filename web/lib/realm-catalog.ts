import { queryOptions } from "@tanstack/react-query";
import { ADDRESS_FORMAT } from "@/lib/config";
import { queryVm } from "@/lib/realm-explorer";
import { isRealmPath } from "@/lib/resolvers";

/** Every realm lives under this prefix, so one qpaths read lists them all. */
export const REALM_PREFIX = "gno.land/r";

/**
 * The node answers at most 1,000 paths by default and 10,000 at the limit
 * carried in the query path. Onyx has more realms than the default, so the
 * catalog asks for the maximum; the node still cuts the answer at 1 MB.
 */
export const REALM_PATHS_QUERY = "vm/qpaths?limit=10000";

/** How long the catalog is trusted before another read is worth it. */
export const REALM_CATALOG_STALE_MS = 5 * 60_000;

/** The typeahead shows a handful at a time. */
export const REALM_SEARCH_LIMIT = 8;

/** A caller may ask for more, but never the whole chain in a dropdown. */
const REALM_SEARCH_MAX_LIMIT = 50;

/**
 * Realms placed first, in this order: the ones this product has verified or
 * documented (its own market, feed, host and counter resolver), then the shared
 * Onyx realms a market is likely to settle from. A path under one of these is
 * boosted too, so a versioned subpackage such as boards2/v0 stays with its
 * family even when the exact path is not listed here.
 */
export const CURATED_REALM_PATHS: readonly string[] = [
  "gno.land/r/g15m4r7j2udel0ayxnvg77e5gesqjvqs4rna8plc/vinalize",
  "gno.land/r/g15m4r7j2udel0ayxnvg77e5gesqjvqs4rna8plc/feed",
  "gno.land/r/g15m4r7j2udel0ayxnvg77e5gesqjvqs4rna8plc/vinalize_host",
  "gno.land/r/g15m4r7j2udel0ayxnvg77e5gesqjvqs4rna8plc/resolver_counter",
  "gno.land/r/gnoland/wugnot",
  "gno.land/r/gnoland/boards2",
  "gno.land/r/gnops/valopers",
  "gno.land/r/gov/dao",
  "gno.land/r/sys/namereg",
  "gno.land/r/sys/validators",
];

/** Why the catalog could not be read. */
export type RealmCatalogFailure = "network";

export class RealmCatalogError extends Error {
  readonly reason: RealmCatalogFailure;

  constructor(message = "Can't load the realm list", reason: RealmCatalogFailure = "network") {
    super(message);
    this.name = "RealmCatalogError";
    this.reason = reason;
  }
}

/**
 * Splits a vm/qpaths answer into paths. The node answers newline-separated
 * paths, may repeat one, and can include a path that is not a loadable realm
 * (a bare namespace, for example), so the list is deduped and narrowed to
 * paths the create dialog would accept.
 */
export function parseRealmPaths(raw: string): string[] {
  const seen = new Set<string>();
  const paths: string[] = [];
  for (const line of raw.split("\n")) {
    const path = line.trim();
    if (!path.startsWith(`${REALM_PREFIX}/`) || seen.has(path) || !isRealmPath(path)) {
      continue;
    }
    seen.add(path);
    paths.push(path);
  }
  return paths;
}

/**
 * How much a path reads as test spam. Zero is a tidy `namespace/name` path;
 * each level nested past that, each unreadable address namespace, and each
 * long segment carrying a run of digits adds to it. Used only to order the
 * list, never to hide a realm.
 */
export function realmNoise(path: string): number {
  const segments = path.split("/").slice(2);
  let noise = 0;
  segments.forEach((segment, index) => {
    if (index >= 2) {
      noise += 1;
    }
    if (ADDRESS_FORMAT.test(segment)) {
      // A legitimate namespace, but unreadable next to a named one.
      noise += 1;
    } else {
      if (segment.length > 20) {
        noise += 2;
      }
      if (/[a-z]/.test(segment) && /\d{4,}/.test(segment)) {
        noise += 2;
      }
    }
  });
  return noise;
}

function curatedRank(path: string): number {
  for (let index = 0; index < CURATED_REALM_PATHS.length; index++) {
    const curated = CURATED_REALM_PATHS[index];
    if (path === curated || path.startsWith(`${curated}/`)) {
      return index;
    }
  }
  return CURATED_REALM_PATHS.length;
}

/**
 * Dedupes and orders paths: curated first, then the tidiest, then alphabetical.
 * Ordering is stable for equal scores so the list does not jump between reads.
 */
export function rankRealmPaths(paths: readonly string[]): string[] {
  const unique = [...new Set(paths)].filter(isRealmPath);
  return unique
    .map((path) => ({ path, curated: curatedRank(path), noise: realmNoise(path) }))
    .sort(
      (a, b) =>
        a.curated - b.curated || a.noise - b.noise || a.path.localeCompare(b.path),
    )
    .map((entry) => entry.path);
}

/**
 * Case-insensitive substring filter. A path is matched whole, so a term may be
 * the chain prefix, a namespace, or anything after the namespace: "wugnot",
 * "gnoland/wugnot" and "gno.land/r/gnoland/wugnot" all find the same realm.
 */
export function filterRealms(paths: readonly string[], term: string): string[] {
  const needle = term.trim().toLowerCase();
  if (needle.length === 0) {
    return [...paths];
  }
  return paths.filter((path) => {
    const lower = path.toLowerCase();
    if (lower.includes(needle)) {
      return true;
    }
    const withoutChain = lower.startsWith(`${REALM_PREFIX}/`)
      ? lower.slice(REALM_PREFIX.length + 1)
      : lower;
    if (withoutChain.includes(needle)) {
      return true;
    }
    const afterNamespace = withoutChain.split("/").slice(1).join("/");
    return afterNamespace.includes(needle);
  });
}

/** The filtered list, cut to what a typeahead can show. */
export function searchRealms(
  paths: readonly string[],
  term: string,
  limit: number = REALM_SEARCH_LIMIT,
): string[] {
  const capped = Math.max(0, Math.min(limit, REALM_SEARCH_MAX_LIMIT));
  return filterRealms(paths, term).slice(0, capped);
}

/**
 * Reads every public realm from the node and ranks it. A qpaths answer is a
 * plain newline list, so the same ABCI helper the realm source reader uses
 * serves it; a node that does not answer becomes a typed error the UI can show
 * next to the manual path field instead of a blank list.
 */
export async function fetchRealmCatalog(rpcUrl: string): Promise<string[]> {
  try {
    const answer = await queryVm(rpcUrl, REALM_PATHS_QUERY, REALM_PREFIX);
    return rankRealmPaths(parseRealmPaths(answer.data));
  } catch (cause) {
    if (cause instanceof RealmCatalogError) {
      throw cause;
    }
    throw new RealmCatalogError();
  }
}

export function realmCatalogQueryKey(rpcUrl: string) {
  return ["realm-catalog", rpcUrl] as const;
}

/** Shared react-query options: one read, trusted for five minutes. */
export function realmCatalogQueryOptions(rpcUrl: string) {
  return queryOptions({
    queryKey: realmCatalogQueryKey(rpcUrl),
    queryFn: () => fetchRealmCatalog(rpcUrl),
    staleTime: REALM_CATALOG_STALE_MS,
    gcTime: REALM_CATALOG_STALE_MS * 4,
  });
}
