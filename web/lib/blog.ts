import { GnoJSONRPCProvider } from "@gnolang/gno-js-client";
import { useMemo } from "react";
import { useQueries } from "@tanstack/react-query";
import { defaultUrlTransform, type Options as MarkdownOptions } from "react-markdown";
import rehypeSanitize, { defaultSchema, type Options as SanitizeSchema } from "rehype-sanitize";
import { ADDRESS_FORMAT, config } from "@/lib/config";
import { truncateAddress } from "@/lib/format";
import { ChainDataError, CHAIN_READ_TIMEOUT_MS, decodeEvalResult } from "@/lib/gno";

/** One post as the blog realm's JSON views carry it. */
export type BlogPost = {
  author: string;
  slug: string;
  title: string;
  tags: string[];
  /** 0 means the post is not tied to a market. */
  marketId: number;
  /** Unix seconds, from the chain clock. */
  createdAt: number;
  updatedAt: number;
  likes: number;
  comments: number;
  reposts: number;
  /** Only the detail view carries the markdown body. */
  body: string | null;
};

export type BlogComment = {
  id: string;
  author: string;
  body: string;
  createdAt: number;
};

/** The users registry that answers an address's registered name. */
export const USERS_REALM_PATH = "gno.land/r/sys/users";

const SLUG_FORMAT = /^[a-z0-9-]{3,50}$/;

export function isBlogAddress(value: string): boolean {
  return ADDRESS_FORMAT.test(value);
}

export function isBlogSlug(value: string): boolean {
  return SLUG_FORMAT.test(value);
}

/** A malformed chain payload, reported like every other unreadable view. */
export class BlogViewError extends Error {
  constructor() {
    super("Can't reach the network");
    this.name = "BlogViewError";
  }
}

function record(value: unknown): Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    throw new BlogViewError();
  }
  return value as Record<string, unknown>;
}

function text(value: unknown): string {
  if (typeof value !== "string") {
    throw new BlogViewError();
  }
  return value;
}

function count(value: unknown): number {
  if (typeof value === "number" && Number.isSafeInteger(value) && value >= 0) {
    return value;
  }
  if (typeof value === "string" && /^[0-9]+$/.test(value)) {
    const parsed = Number(value);
    if (Number.isSafeInteger(parsed)) {
      return parsed;
    }
  }
  throw new BlogViewError();
}

function seconds(value: unknown): number {
  const parsed = count(value);
  // A timestamp is a count of seconds; anything past the safe integer range
  // would already have failed count(), and a zero date reads as unknown.
  return parsed;
}

function addressText(value: unknown): string {
  const address = text(value).trim();
  if (!isBlogAddress(address)) {
    throw new BlogViewError();
  }
  return address;
}

function slugText(value: unknown): string {
  const slug = text(value).trim();
  if (!isBlogSlug(slug)) {
    throw new BlogViewError();
  }
  return slug;
}

/** Tags are stored as one comma-separated string; an array is tolerated. */
function tagList(value: unknown): string[] {
  const parts =
    typeof value === "string"
      ? value.split(",")
      : Array.isArray(value)
        ? value.map((item) => text(item))
        : value === undefined || value === null
          ? []
          : (() => {
              throw new BlogViewError();
            })();
  const seen = new Set<string>();
  for (const part of parts) {
    const tag = part.trim().toLowerCase();
    if (tag.length > 0) {
      seen.add(tag);
    }
  }
  return [...seen];
}

function marketIdOf(value: unknown): number {
  if (value === undefined || value === null || value === "") {
    return 0;
  }
  return count(value);
}

function mapPostRecord(value: unknown, withBody: boolean): BlogPost {
  const raw = record(value);
  const title = text(raw.title).trim();
  if (title.length === 0) {
    throw new BlogViewError();
  }
  return {
    author: addressText(raw.author),
    slug: slugText(raw.slug),
    title,
    tags: tagList(raw.tags),
    marketId: marketIdOf(raw.marketId),
    createdAt: seconds(raw.createdAt),
    updatedAt: seconds(raw.updatedAt),
    likes: count(raw.likes),
    comments: count(raw.comments),
    reposts: count(raw.reposts),
    body: withBody ? text(raw.body) : null,
  };
}

export function mapPosts(value: unknown): BlogPost[] {
  const raw = record(value);
  if (!Array.isArray(raw.posts)) {
    throw new BlogViewError();
  }
  return raw.posts.map((post) => mapPostRecord(post, false));
}

/** The detail view returns the literal null for a post that does not exist. */
export function mapPost(value: unknown): BlogPost | null {
  if (value === null) {
    return null;
  }
  return mapPostRecord(value, true);
}

export function mapComments(value: unknown): BlogComment[] {
  const raw = record(value);
  if (!Array.isArray(raw.comments)) {
    throw new BlogViewError();
  }
  return raw.comments.map((comment) => {
    const entry = record(comment);
    return {
      id: count(entry.id).toString(),
      author: addressText(entry.author),
      body: text(entry.body),
      createdAt: seconds(entry.createdAt),
    };
  });
}

/** A caller-controlled number, clamped and rendered as a plain decimal. */
function boundedCount(value: number, maximum: number): string {
  const safe = Number.isFinite(value) ? Math.floor(value) : 0;
  return String(Math.max(0, Math.min(maximum, safe)));
}

export const blogViewExpressions = {
  posts: (limit = 20, offset = 0) =>
    `GetPostsJSON(${boundedCount(limit, 100)}, ${boundedCount(offset, 100_000)})`,
  post: (author: string, slug: string) => {
    if (!isBlogAddress(author) || !isBlogSlug(slug)) {
      throw new BlogViewError();
    }
    return `GetPostJSON(${JSON.stringify(author)}, ${JSON.stringify(slug)})`;
  },
  comments: (author: string, slug: string, limit = 20) => {
    if (!isBlogAddress(author) || !isBlogSlug(slug)) {
      throw new BlogViewError();
    }
    return `GetCommentsJSON(${JSON.stringify(author)}, ${JSON.stringify(slug)}, ${boundedCount(limit, 100)})`;
  },
};

let providerPromise: Promise<GnoJSONRPCProvider> | null = null;

function getProvider(): Promise<GnoJSONRPCProvider> {
  if (!providerPromise) {
    providerPromise = GnoJSONRPCProvider.create(config.rpcUrl);
  }
  return providerPromise;
}

function withDeadline<T>(work: Promise<T>): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const guard = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => reject(new ChainDataError()), CHAIN_READ_TIMEOUT_MS);
  });
  return Promise.race([work, guard]).finally(() => {
    clearTimeout(timer);
  });
}

/** The SDK wraps a view result; unwrap it without assuming a JSON payload. */
function responseText(raw: unknown): string | null {
  if (typeof raw === "string") {
    return raw;
  }
  if (Array.isArray(raw)) {
    return raw.length === 1 && typeof raw[0] === "string" ? raw[0] : null;
  }
  if (typeof raw === "object" && raw !== null) {
    const value = raw as Record<string, unknown>;
    for (const key of ["Response", "response", "result", "value", "data"]) {
      if (typeof value[key] === "string") {
        return value[key] as string;
      }
    }
  }
  return null;
}

async function evaluateRaw(packagePath: string, expression: string): Promise<string> {
  if (!config.isConfigured) {
    throw new ChainDataError();
  }
  try {
    const raw = await withDeadline(
      getProvider().then((provider) => provider.evaluateExpression(packagePath, expression)),
    );
    const textValue = responseText(raw);
    if (textValue === null) {
      throw new ChainDataError();
    }
    return textValue.trim();
  } catch (error) {
    if (error instanceof ChainDataError) {
      throw error;
    }
    throw new ChainDataError();
  }
}

async function evaluateOn(packagePath: string, expression: string): Promise<unknown> {
  return decodeEvalResult(await evaluateRaw(packagePath, expression));
}

/** Reads one expression off the deployed blog realm. */
export function readBlogView(expression: string): Promise<unknown> {
  return evaluateOn(config.blogRealmPath, expression);
}

/**
 * A Gno string result arrives as `("value" string)` or a quoted literal.
 * Names are display data, so anything unreadable is simply no name.
 */
export function parseNameResult(raw: string): string | null {
  const textValue = raw.trim();
  if (textValue.startsWith("(") && textValue.endsWith(")")) {
    let wrapped = textValue.slice(1, -1).trim();
    if (wrapped.endsWith(" string")) {
      wrapped = wrapped.slice(0, -7).trimEnd();
    }
    try {
      const parsed: unknown = JSON.parse(wrapped);
      return typeof parsed === "string" && parsed.trim().length > 0 ? parsed.trim() : null;
    } catch {
      return null;
    }
  }
  if (textValue.startsWith('"') && textValue.endsWith('"')) {
    try {
      const parsed: unknown = JSON.parse(textValue);
      return typeof parsed === "string" && parsed.trim().length > 0 ? parsed.trim() : null;
    } catch {
      return null;
    }
  }
  return textValue.length > 0 ? textValue : null;
}

/** Bounded so a long-lived tab cannot grow one entry per address forever. */
const NAME_CACHE_LIMIT = 500;
const nameCache = new Map<string, string | null>();
const nameInflight = new Map<string, Promise<string | null>>();

/** Test hook: the cache is module state and must not leak between cases. */
export function clearAuthorNameCache(): void {
  nameCache.clear();
  nameInflight.clear();
}

/**
 * Address to registered name, cached per address including misses. A name can
 * change or be transferred, so it is display only and the address stays the
 * identity. Every failure (unknown address, unreachable registry) is a miss.
 */
export async function resolveAuthorName(address: string): Promise<string | null> {
  const key = address.trim();
  if (!isBlogAddress(key) || !config.isConfigured) {
    return null;
  }
  if (nameCache.has(key)) {
    return nameCache.get(key) ?? null;
  }
  const pending = nameInflight.get(key);
  if (pending) {
    return pending;
  }
  const promise = evaluateRaw(
    USERS_REALM_PATH,
    `ResolveAddress(${JSON.stringify(key)}).Name()`,
  )
    .then(parseNameResult)
    .catch(() => null)
    .then((name) => {
      if (nameCache.size >= NAME_CACHE_LIMIT) {
        const oldest = nameCache.keys().next();
        if (!oldest.done) {
          nameCache.delete(oldest.value);
        }
      }
      nameCache.set(key, name);
      nameInflight.delete(key);
      return name;
    });
  nameInflight.set(key, promise);
  return promise;
}

/** The name when one resolved, the short address otherwise. */
export function authorDisplayName(
  address: string,
  resolved: string | null | undefined,
): string {
  return resolved && resolved.length > 0 ? resolved : truncateAddress(address);
}

export const blogQueryKeys = {
  posts: (limit: number, offset: number) => ["blog", "posts", limit, offset] as const,
  post: (author: string, slug: string) => ["blog", "post", author, slug] as const,
  comments: (author: string, slug: string, limit: number) =>
    ["blog", "comments", author, slug, limit] as const,
  authorName: (address: string) => ["blog", "author-name", address] as const,
};

/**
 * Display names for every address on one screen. Each address is one cached
 * registry read, and repeated authors share it through the query cache.
 */
export function useAuthorNames(addresses: readonly string[]): Map<string, string> {
  const unique = useMemo(() => {
    const seen = new Set<string>();
    for (const address of addresses) {
      if (isBlogAddress(address)) {
        seen.add(address);
      }
    }
    return [...seen].sort();
  }, [addresses]);

  const queries = useQueries({
    queries: unique.map((address) => ({
      queryKey: blogQueryKeys.authorName(address),
      queryFn: () => resolveAuthorName(address),
      staleTime: Infinity,
      retry: 0,
      refetchOnWindowFocus: false,
    })),
  });

  const names = new Map<string, string>();
  unique.forEach((address, index) => {
    names.set(address, authorDisplayName(address, queries[index]?.data));
  });
  return names;
}

export async function fetchPosts(limit = 20, offset = 0): Promise<BlogPost[]> {
  return mapPosts(await readBlogView(blogViewExpressions.posts(limit, offset)));
}

export async function fetchPost(author: string, slug: string): Promise<BlogPost | null> {
  return mapPost(await readBlogView(blogViewExpressions.post(author, slug)));
}

export async function fetchComments(
  author: string,
  slug: string,
  limit = 20,
): Promise<BlogComment[]> {
  return mapComments(await readBlogView(blogViewExpressions.comments(author, slug, limit)));
}

/**
 * The gateway is a rendering detail only: stored bodies keep `ipfs://<cid>`.
 * NEXT_PUBLIC_IPFS_GATEWAY is referenced directly so Next can inline it.
 */
export const DEFAULT_IPFS_GATEWAY = "https://ipfs.io/ipfs/";

export function ipfsGateway(): string {
  const configured = process.env.NEXT_PUBLIC_IPFS_GATEWAY;
  const gateway =
    configured && configured.trim().length > 0 ? configured.trim() : DEFAULT_IPFS_GATEWAY;
  return gateway.endsWith("/") ? gateway : `${gateway}/`;
}

export function resolveIpfsUrl(url: string | null | undefined): string {
  if (!url) {
    return "";
  }
  if (!/^ipfs:\/\//i.test(url.trim())) {
    return url;
  }
  const cid = url
    .trim()
    .slice("ipfs://".length)
    .replace(/^ipfs\//i, "")
    .replace(/^\/+/, "");
  return cid.length > 0 ? `${ipfsGateway()}${cid}` : url;
}

/**
 * Sanitization keeps the GitHub-style subset. The ipfs protocol is allowed
 * through so image and link sources survive to the URL transform, which is
 * where they become gateway URLs; everything else still goes through
 * react-markdown's own protocol filter.
 */
export const markdownSanitizeSchema: SanitizeSchema = {
  ...defaultSchema,
  protocols: {
    ...defaultSchema.protocols,
    href: [...(defaultSchema.protocols?.href ?? []), "ipfs"],
    src: [...(defaultSchema.protocols?.src ?? []), "ipfs"],
  },
};

export function blogUrlTransform(url: string): string {
  return defaultUrlTransform(resolveIpfsUrl(url)) ?? "";
}

/** Props the post page spreads onto ReactMarkdown before adding components. */
export const postMarkdownProps: Pick<MarkdownOptions, "rehypePlugins" | "urlTransform"> = {
  rehypePlugins: [[rehypeSanitize, markdownSanitizeSchema]],
  urlTransform: blogUrlTransform,
};

const POST_DATE_FORMAT = new Intl.DateTimeFormat("en-US", {
  month: "short",
  day: "numeric",
  year: "numeric",
  timeZone: "UTC",
});

export function formatPostDate(unixSeconds: number): string {
  if (!Number.isFinite(unixSeconds) || unixSeconds <= 0) {
    return "Unknown date";
  }
  return POST_DATE_FORMAT.format(new Date(unixSeconds * 1000));
}

export function postDateISO(unixSeconds: number): string {
  if (!Number.isFinite(unixSeconds) || unixSeconds <= 0) {
    return "";
  }
  return new Date(unixSeconds * 1000).toISOString();
}
