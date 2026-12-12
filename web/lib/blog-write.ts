import { GnoJSONRPCProvider } from "@gnolang/gno-js-client";
import { config, gnowebRealmUrl } from "@/lib/config";
import { formatUgnot } from "@/lib/format";
import { CHAIN_READ_TIMEOUT_MS, ChainDataError, decodeEvalResult } from "@/lib/gno";
import { MAX_INT64 } from "@/lib/math";

/**
 * The write side of the on-chain blog. Every bound here is copied from
 * p/blog/validate.gno, the package the realm enforces, so the editor refuses
 * exactly what the chain would panic on and nothing more.
 */
export const SLUG_MIN_LENGTH = 3;
export const SLUG_MAX_LENGTH = 50;
export const TITLE_MIN_LENGTH = 3;
export const TITLE_MAX_LENGTH = 100;
export const BODY_MIN_LENGTH = 10;
export const BODY_MAX_LENGTH = 12_000;
export const MAX_TAG_COUNT = 10;
export const MAX_TAG_LENGTH = 20;
export const MAX_TAGS_LENGTH = 100;

/** Onyx charges 100 ugnot per stored byte, so a post's size is its deposit. */
export const UGNOT_PER_STORED_BYTE = 100n;

/**
 * Struct fields, map keys and sequence bookkeeping that surround the visible
 * text. The exact figure belongs to the VM; this keeps the estimate honest
 * instead of pretending only the body is stored.
 */
const POST_OVERHEAD_BYTES = 192;

export type BlogDraft = {
  slug: string;
  title: string;
  tags: string;
  body: string;
  /** Decimal int64. Empty means no market, which the chain stores as 0. */
  marketID: string;
};

/** One post as GetPostJSON returns it, body included. */
export type BlogPost = {
  author: string;
  slug: string;
  title: string;
  tags: string;
  body: string;
  marketId: string;
  createdAt: string;
  updatedAt: string;
  likes: number;
  comments: number;
  reposts: number;
};

export type BlogField = "slug" | "title" | "tags" | "body" | "marketID";
export type BlogFieldErrors = Partial<Record<BlogField, string>>;

/** The two realm calls the editor makes. Author is always the caller. */
export type BlogWrite =
  | { func: "Publish"; args: string[] }
  | { func: "Edit"; args: string[] }
  | { func: "Delete"; args: string[] };

/** Go counts runes, not UTF-16 units, so an emoji is one character to the realm. */
export function runeCount(value: string): number {
  return Array.from(value).length;
}

/** A title read as a slug: lowercase ASCII, runs of anything else become one hyphen. */
export function slugify(value: string): string {
  const ascii = value
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase();
  return ascii
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, SLUG_MAX_LENGTH)
    .replace(/-+$/g, "");
}

/** The slug field's own filter while typing: never allows a character the chain rejects. */
export function normalizeSlugInput(value: string): string {
  return value
    .toLowerCase()
    .replace(/[^a-z0-9-]+/g, "-")
    .slice(0, SLUG_MAX_LENGTH);
}

export function isValidSlug(slug: string): boolean {
  return new RegExp(`^[a-z0-9-]{${SLUG_MIN_LENGTH},${SLUG_MAX_LENGTH}}$`).test(slug);
}

export function isValidTitle(title: string): boolean {
  const trimmed = title.trim();
  const length = runeCount(trimmed);
  return length >= TITLE_MIN_LENGTH && length <= TITLE_MAX_LENGTH;
}

export function isValidBody(body: string): boolean {
  const length = runeCount(body.trim());
  return length >= BODY_MIN_LENGTH && length <= BODY_MAX_LENGTH;
}

/** Splits, trims, lowercases and de-duplicates, keeping first-seen order. */
export function normalizeTags(tags: string): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const part of tags.split(",")) {
    const tag = part.trim().toLowerCase();
    if (tag === "" || seen.has(tag)) continue;
    seen.add(tag);
    out.push(tag);
  }
  return out;
}

/** The canonical stored form: the realm writes exactly this string. */
export function formatTags(tags: string): string {
  return normalizeTags(tags).join(", ");
}

const TAG_TOKEN = /^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$/;

/** The first reason the realm would reject these tags, or null. Empty is valid. */
export function tagIssue(tags: string): string | null {
  const normalized = normalizeTags(tags);
  if (runeCount(normalized.join(", ")) > MAX_TAGS_LENGTH) {
    return "Tags are too long; keep them under 100 characters.";
  }
  for (const tag of normalized) {
    if (tag.length > MAX_TAG_LENGTH) {
      return `"${tag}" is longer than 20 characters.`;
    }
    if (!TAG_TOKEN.test(tag)) {
      return `"${tag}" can only use lowercase letters, numbers and hyphens.`;
    }
  }
  if (normalized.length > MAX_TAG_COUNT) {
    return "Keep it to 10 tags.";
  }
  return null;
}

export function isValidTags(tags: string): boolean {
  return tagIssue(tags) === null;
}

/** The market id the chain receives: empty is the documented "no market". */
export function normalizedMarketID(value: string): string {
  const trimmed = value.trim();
  return trimmed === "" ? "0" : trimmed;
}

/** Every field the realm would refuse, worded for the person fixing it. */
export function validateDraft(draft: BlogDraft): BlogFieldErrors {
  const errors: BlogFieldErrors = {};

  const slug = draft.slug.trim();
  if (slug.length === 0) {
    errors.slug = "Slug is required.";
  } else if (!isValidSlug(slug)) {
    errors.slug = "Use 3-50 lowercase letters, numbers or hyphens.";
  }

  const titleLength = runeCount(draft.title.trim());
  if (titleLength < TITLE_MIN_LENGTH) {
    errors.title = "Title needs at least 3 characters.";
  } else if (titleLength > TITLE_MAX_LENGTH) {
    errors.title = `Title is ${titleLength} characters; the chain keeps 100.`;
  }

  const tags = tagIssue(draft.tags);
  if (tags) {
    errors.tags = tags;
  }

  const bodyLength = runeCount(draft.body.trim());
  if (bodyLength < BODY_MIN_LENGTH) {
    errors.body = "Write at least 10 characters.";
  } else if (bodyLength > BODY_MAX_LENGTH) {
    errors.body = `Over the 12,000 limit by ${bodyLength - BODY_MAX_LENGTH}.`;
  }

  const market = normalizedMarketID(draft.marketID);
  if (!/^[0-9]+$/.test(market)) {
    errors.marketID = "Market must be a number.";
  } else if (BigInt(market) > MAX_INT64) {
    errors.marketID = "Market number is too large.";
  }

  return errors;
}

/** UTF-8 bytes the realm stores for this post, indexes included. */
export function storedBytes(draft: BlogDraft): number {
  const encoder = new TextEncoder();
  const tags = formatTags(draft.tags);
  const payload = [
    draft.slug.trim(),
    draft.title.trim(),
    tags,
    draft.body.trim(),
    normalizedMarketID(draft.marketID),
  ].join("");
  // Tags are stored twice: on the post and once per token in the tag index.
  return encoder.encode(payload).length + encoder.encode(tags).length + POST_OVERHEAD_BYTES;
}

/** The deposit this post locks, at the chain's 100 ugnot per byte. */
export function estimateStorageUgnot(draft: BlogDraft): bigint {
  return BigInt(storedBytes(draft)) * UGNOT_PER_STORED_BYTE;
}

/** One line the author reads before signing. */
export function storageWords(draft: BlogDraft): string {
  return `This post locks about ${formatUgnot(estimateStorageUgnot(draft))} GNOT in the realm.`;
}

/**
 * Publish and Edit take the same five arguments, in this order. Tags go out
 * canonical and the market id as a decimal string because Adena args are
 * strings all the way down.
 */
export function buildPostArgs(draft: BlogDraft): string[] {
  return [
    draft.slug.trim(),
    draft.title.trim(),
    formatTags(draft.tags),
    draft.body.trim(),
    normalizedMarketID(draft.marketID),
  ];
}

/** The Adena contract envelope, aimed at the blog realm rather than the market realm. */
export function blogCallEnvelope(
  caller: string,
  write: BlogWrite,
  packagePath: string = config.blogRealmPath,
) {
  return {
    messages: [
      {
        type: "/vm.m_call" as const,
        value: {
          caller,
          send: "",
          pkg_path: packagePath,
          func: write.func,
          args: write.args,
        },
      },
    ],
  };
}

/** The one expression the write flow reads: a post, or null when the slug is free. */
export function viewGetPostJSON(author: string, slug: string): string {
  return `GetPostJSON(${JSON.stringify(author.trim())}, ${JSON.stringify(slug.trim())})`;
}

function stringField(value: unknown): string | null {
  return typeof value === "string" ? value : null;
}

function countField(value: unknown): number {
  return typeof value === "number" && Number.isFinite(value) && value >= 0
    ? Math.floor(value)
    : 0;
}

function decimalField(value: unknown): string {
  return typeof value === "string" && /^[0-9]+$/.test(value) ? value : "0";
}

/**
 * GetPostJSON is a hand-built JSON string, so the frontend validates its shape
 * instead of trusting a cast. Null (the string "null" included) means no post.
 */
export function parseBlogPost(raw: unknown): BlogPost | null {
  if (raw === null || raw === undefined || raw === "null") {
    return null;
  }
  if (typeof raw !== "object" || Array.isArray(raw)) {
    return null;
  }
  const value = raw as Record<string, unknown>;
  const author = stringField(value.author);
  const slug = stringField(value.slug);
  const title = stringField(value.title);
  const tags = stringField(value.tags);
  const body = stringField(value.body);
  if (!author || !slug || !title || tags === null || body === null) {
    return null;
  }
  return {
    author,
    slug,
    title,
    tags,
    body,
    marketId: decimalField(value.marketId),
    createdAt: decimalField(value.createdAt),
    updatedAt: decimalField(value.updatedAt),
    likes: countField(value.likes),
    comments: countField(value.comments),
    reposts: countField(value.reposts),
  };
}

/** The page a published post lives on. */
export function postPath(author: string, slug: string): string {
  return `/blog/${author.trim()}/${slug.trim()}`;
}

/** The same path as a link a person can paste, rooted at the site when it is known. */
export function absolutePostUrl(author: string, slug: string, origin = config.siteUrl): string {
  const base = origin.trim().replace(/\/+$/, "");
  const path = postPath(author, slug);
  return base ? `${base}${path}` : path;
}

/** gnoweb has no per-post permalink, so the honest link is the realm that holds it. */
export function gnowebPostUrl(): string {
  return gnowebRealmUrl(config.blogRealmPath);
}

let providerPromise: Promise<GnoJSONRPCProvider> | null = null;

function getProvider(): Promise<GnoJSONRPCProvider> {
  if (!providerPromise) {
    providerPromise = GnoJSONRPCProvider.create(config.rpcUrl);
  }
  return providerPromise;
}

/**
 * Reads one post through an injected evaluator, so the parsing is testable
 * without a node. Null means the slug is free; a malformed answer throws
 * instead of reading as free, so an availability check never lies.
 */
export async function readBlogPostWith(
  reader: (expression: string) => Promise<unknown>,
  author: string,
  slug: string,
): Promise<BlogPost | null> {
  const raw = await reader(viewGetPostJSON(author, slug));
  if (raw === null || raw === undefined || raw === "null") {
    return null;
  }
  const post = parseBlogPost(raw);
  if (!post) {
    throw new Error("Unexpected blog answer");
  }
  return post;
}

/**
 * Reads GetPostJSON from the blog realm. A stalled node would otherwise leave
 * the availability check spinning forever, so the read has the same deadline
 * as every other chain view.
 */
export async function readBlogPost(author: string, slug: string): Promise<BlogPost | null> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const provider = await getProvider();
    const raw = await Promise.race([
      provider.evaluateExpression(config.blogRealmPath, viewGetPostJSON(author, slug)),
      new Promise<never>((_resolve, reject) => {
        timer = setTimeout(() => reject(new ChainDataError()), CHAIN_READ_TIMEOUT_MS);
      }),
    ]);
    return parseBlogPost(decodeEvalResult(raw));
  } catch (error) {
    if (error instanceof ChainDataError) {
      throw error;
    }
    throw new ChainDataError();
  } finally {
    if (timer !== undefined) {
      clearTimeout(timer);
    }
  }
}

export type UploadedImage = { cid: string; url: string };

/** What the browser checks before it spends a round trip; the route checks it again. */
export const MAX_IMAGE_BYTES = 5 * 1024 * 1024;

export const IMAGE_TYPES = {
  "image/jpeg": "jpg",
  "image/png": "png",
  "image/webp": "webp",
  "image/gif": "gif",
} as const;

export type ImageMime = keyof typeof IMAGE_TYPES;

/** Magic bytes, because a declared content type is only a claim from the client. */
export function sniffImageType(bytes: Uint8Array): ImageMime | null {
  const startsWith = (signature: number[], offset = 0) =>
    signature.every((byte, index) => bytes[offset + index] === byte);

  if (startsWith([0xff, 0xd8, 0xff])) return "image/jpeg";
  if (startsWith([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) return "image/png";
  if (startsWith([0x47, 0x49, 0x46, 0x38])) return "image/gif";
  if (startsWith([0x52, 0x49, 0x46, 0x46]) && startsWith([0x57, 0x45, 0x42, 0x50], 8)) {
    return "image/webp";
  }
  return null;
}

/**
 * An ipfs:// image is not something a browser fetches, so previews use a
 * gateway. The default matches the origin next.config.mjs allows in img-src.
 */
export const IPFS_GATEWAY = (() => {
  const configured = (process.env.NEXT_PUBLIC_IPFS_GATEWAY ?? "").trim();
  const base = configured || "https://ipfs.io/ipfs/";
  return base.endsWith("/") ? base : `${base}/`;
})();

export function ipfsToGatewayUrl(src: string): string {
  return src.startsWith("ipfs://") ? `${IPFS_GATEWAY}${src.slice("ipfs://".length)}` : src;
}

/** Uploads one image through the server route, which holds the key. */
export async function uploadBlogImage(
  file: File,
  fetchImpl: typeof fetch = fetch,
): Promise<UploadedImage> {
  if (!(file.type in IMAGE_TYPES)) {
    throw new Error("Use a JPG, PNG, WebP or GIF image.");
  }
  if (file.size === 0) {
    throw new Error("That image is empty.");
  }
  if (file.size > MAX_IMAGE_BYTES) {
    throw new Error("Images must be 5 MB or smaller.");
  }

  const form = new FormData();
  form.append("file", file, file.name);

  let response: Response;
  try {
    response = await fetchImpl("/api/upload", { method: "POST", body: form });
  } catch {
    throw new Error("Can't reach the image upload. Check your connection and try again.");
  }

  const payload: unknown = await response.json().catch(() => null);
  const record =
    payload && typeof payload === "object" ? (payload as Record<string, unknown>) : null;
  if (!response.ok) {
    const message = record && typeof record.error === "string" ? record.error : "Image upload failed.";
    throw new Error(message);
  }
  const cid = record && typeof record.cid === "string" ? record.cid : "";
  if (!/^[A-Za-z0-9]{10,128}$/.test(cid)) {
    throw new Error("The image host did not return a CID.");
  }
  // The stored markdown carries the gateway URL, not ipfs://: gnoweb only
  // renders http(s) images, and the gateway origin is what both CSPs allow.
  const stored = typeof record?.url === "string" ? record.url : `ipfs://${cid}`;
  return { cid, url: ipfsToGatewayUrl(stored) };
}

/** Only addresses a reader can safely follow become links. */
export function safeLinkUrl(value: string): string | null {
  try {
    const url = new URL(value.trim());
    return url.protocol === "https:" || url.protocol === "http:" ? url.toString() : null;
  } catch {
    return null;
  }
}

const YOUTUBE_ID = /^[A-Za-z0-9_-]{11}$/;

/** Accepts a bare id or any of the usual YouTube links, and nothing else. */
export function parseYouTubeId(input: string): string | null {
  const value = input.trim();
  if (YOUTUBE_ID.test(value)) {
    return value;
  }
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return null;
  }
  if (url.protocol !== "https:" && url.protocol !== "http:") {
    return null;
  }
  const host = url.hostname.toLowerCase().replace(/^(?:www|m)\./, "");
  if (host === "youtu.be") {
    const id = url.pathname.split("/").filter(Boolean)[0] ?? "";
    return YOUTUBE_ID.test(id) ? id : null;
  }
  if (host === "youtube.com" || host === "music.youtube.com" || host === "youtube-nocookie.com") {
    const param = url.searchParams.get("v");
    if (param && YOUTUBE_ID.test(param)) {
      return param;
    }
    const match = /^\/(?:embed|shorts|live)\/([A-Za-z0-9_-]{11})(?:\/|$)/.exec(url.pathname);
    return match ? match[1] : null;
  }
  return null;
}

/**
 * The thumbnail-link form: our app can show the thumbnail, while gnoweb has no
 * video player and simply renders the link.
 */
export function youtubeMarkdown(input: string): string | null {
  const id = parseYouTubeId(input);
  if (!id) {
    return null;
  }
  return `[![Watch video](https://i.ytimg.com/vi/${id}/hqdefault.jpg)](https://youtu.be/${id})`;
}

/** A markdown image, with the alt text flattened and the address scheme checked. */
export function markdownImage(alt: string, src: string): string {
  const cleanAlt = alt.replace(/[[\]\r\n]+/g, " ").trim() || "image";
  const cleanSrc = src.trim();
  if (!/^(?:https?:\/\/|ipfs:\/\/)[^\s()]+$/.test(cleanSrc)) {
    throw new Error("Unsupported image address");
  }
  return `![${cleanAlt}](${cleanSrc})`;
}
