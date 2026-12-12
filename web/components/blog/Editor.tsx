"use client";

import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type FormEvent,
  type ReactNode,
} from "react";
import Link from "next/link";
import ReactMarkdown from "react-markdown";
import rehypeSanitize, { defaultSchema } from "rehype-sanitize";
import {
  Bold,
  Check,
  Copy,
  ExternalLink,
  Heading2,
  ImagePlus,
  Link2,
  Loader2,
  Youtube,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button, buttonStyles } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import type { WalletView } from "@/hooks/use-adena";
import type { Market } from "@/lib/market";
import { config } from "@/lib/config";
import { formatCount, truncateAddress } from "@/lib/format";
import {
  BODY_MAX_LENGTH,
  MAX_TAG_COUNT,
  SLUG_MAX_LENGTH,
  TITLE_MAX_LENGTH,
  absolutePostUrl,
  gnowebPostUrl,
  ipfsToGatewayUrl,
  isValidSlug,
  markdownImage,
  normalizeSlugInput,
  normalizeTags,
  postPath,
  readBlogPost,
  runeCount,
  safeLinkUrl,
  slugify,
  storageWords,
  uploadBlogImage,
  validateDraft,
  youtubeMarkdown,
  type BlogDraft,
  type BlogPost,
  type UploadedImage,
} from "@/lib/blog-write";

/** How long the slug sits still before the chain is asked about it. */
export const SLUG_CHECK_DEBOUNCE_MS = 400;

type SlugStatus = "idle" | "checking" | "available" | "taken" | "error";
type SlugCheck = { slug: string; status: SlugStatus };

type UploadState = { status: "idle" | "uploading"; error: string | null };

export type EditorProps = {
  wallet: WalletView;
  mode?: "create" | "edit";
  /** The post being edited. Required for mode="edit". */
  initialPost?: BlogPost | null;
  initialMarketID?: string;
  markets?: Market[];
  marketsStatus?: "loading" | "ready" | "error";
  /** Signs and sends Publish or Edit. The page owns the wallet boundary. */
  onSubmit: (draft: BlogDraft) => Promise<unknown>;
  /** Answers true when the author already has a post at this slug. */
  checkSlug?: (slug: string) => Promise<boolean>;
  uploadImage?: (file: File) => Promise<UploadedImage>;
  onWriteAnother?: () => void;
};

type Published = { author: string; slug: string; title: string };

/**
 * The sanitize policy for the live preview. It is the GitHub default plus
 * ipfs:// for image sources, because an uploaded image is addressed that way.
 */
const PREVIEW_SCHEMA = {
  ...defaultSchema,
  protocols: {
    ...defaultSchema.protocols,
    src: [...(defaultSchema.protocols?.src ?? []), "ipfs"],
  },
};

function PreviewImage({ src, alt }: { src?: string | Blob; alt?: string }) {
  if (typeof src !== "string" || src.length === 0) {
    return null;
  }
  return (
    // eslint-disable-next-line @next/next/no-img-element -- a markdown image is an arbitrary remote URL
    <img
      src={ipfsToGatewayUrl(src)}
      alt={alt ?? ""}
      loading="lazy"
      className="max-h-80 w-auto rounded border border-line"
    />
  );
}

function PreviewLink({ href, children }: { href?: string; children?: ReactNode }) {
  const safe = href && safeLinkUrl(href);
  if (!safe) {
    return <span>{children}</span>;
  }
  return (
    <a href={safe} target="_blank" rel="noopener noreferrer nofollow" className="text-yes underline underline-offset-4">
      {children}
    </a>
  );
}

const PREVIEW_COMPONENTS = { img: PreviewImage, a: PreviewLink };

/** The prose the rendered markdown needs, without adding a typography plugin. */
const PREVIEW_PROSE =
  "text-sm leading-6 text-ink [&_a]:text-yes [&_a]:underline [&_blockquote]:my-3 [&_blockquote]:border-l [&_blockquote]:border-line [&_blockquote]:pl-3 [&_blockquote]:text-muted [&_code]:rounded [&_code]:bg-page [&_code]:px-1 [&_code]:py-0.5 [&_code]:font-mono [&_code]:text-xs [&_h1]:mt-4 [&_h1]:text-xl [&_h1]:font-semibold [&_h2]:mt-4 [&_h2]:text-lg [&_h2]:font-semibold [&_h3]:mt-3 [&_h3]:text-base [&_h3]:font-medium [&_hr]:my-4 [&_hr]:border-line [&_img]:my-3 [&_img]:max-w-full [&_li]:ml-5 [&_ol]:list-decimal [&_p]:mt-2 [&_pre]:my-3 [&_pre]:overflow-x-auto [&_pre]:rounded [&_pre]:border [&_pre]:border-line [&_pre]:bg-page [&_pre]:p-3 [&_ul]:list-disc";

function marketOptionLabel(market: Market): string {
  const question = market.question.length > 64 ? `${market.question.slice(0, 61)}…` : market.question;
  return `#${market.id.toString()} · ${question}`;
}

/**
 * The whole write surface: compose markdown, watch it render sanitized, and
 * sign one realm call. The page supplies the wallet call, so this component
 * holds no chain write of its own and can be exercised without a wallet.
 */
export function Editor({
  wallet,
  mode = "create",
  initialPost = null,
  initialMarketID = "",
  markets = [],
  marketsStatus = "ready",
  onSubmit,
  checkSlug,
  uploadImage,
  onWriteAnother,
}: EditorProps) {
  const editing = mode === "edit" && initialPost !== null;
  const author = wallet.address ?? "";

  const [title, setTitle] = useState(initialPost?.title ?? "");
  const [slug, setSlug] = useState(initialPost?.slug ?? "");
  const [slugTouched, setSlugTouched] = useState(editing);
  const [tags, setTags] = useState(initialPost?.tags ?? "");
  const [body, setBody] = useState(initialPost?.body ?? "");
  const [marketID, setMarketID] = useState(initialMarketID || initialPost?.marketId || "");
  const [attempted, setAttempted] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [published, setPublished] = useState<Published | null>(null);
  const [slugCheck, setSlugCheck] = useState<SlugCheck>({ slug: "", status: "idle" });
  const [upload, setUpload] = useState<UploadState>({ status: "idle", error: null });
  const [tool, setTool] = useState<"link" | "youtube" | null>(null);
  const [toolValue, setToolValue] = useState("");
  const [toolHint, setToolHint] = useState<string | null>(null);
  const [previewOpen, setPreviewOpen] = useState(false);
  const [copyState, setCopyState] = useState<"idle" | "copied" | "failed">("idle");

  const bodyRef = useRef<HTMLTextAreaElement>(null);
  // The caret is restored after React writes the new body, never before.
  const pendingCaret = useRef<number | null>(null);

  const draft: BlogDraft = {
    slug: slug.trim(),
    title,
    tags,
    body,
    marketID: marketID.trim(),
  };
  const errors = validateDraft(draft);
  const draftTags = normalizeTags(tags);
  const bodyLength = runeCount(body.trim());
  const estimateDraft: BlogDraft = { ...draft, marketID: marketID.trim() || "0" };

  const check = useCallback(
    async (candidate: string): Promise<boolean> => {
      if (checkSlug) {
        return checkSlug(candidate);
      }
      if (!author) {
        throw new Error("Connect Adena to check a slug.");
      }
      return (await readBlogPost(author, candidate)) !== null;
    },
    [checkSlug, author],
  );

  // Ask about the slug only after it stops changing, and only for a valid one.
  // An edit keeps its own slug, so there is nothing to ask.
  useEffect(() => {
    const candidate = slug.trim();
    const ownEdit = editing && candidate === initialPost?.slug;
    if (!author || !isValidSlug(candidate) || ownEdit) {
      setSlugCheck({ slug: candidate, status: "idle" });
      return;
    }
    setSlugCheck({ slug: candidate, status: "checking" });
    let cancelled = false;
    const timer = setTimeout(() => {
      check(candidate)
        .then((taken) => {
          if (!cancelled) {
            setSlugCheck({ slug: candidate, status: taken ? "taken" : "available" });
          }
        })
        .catch(() => {
          if (!cancelled) {
            setSlugCheck({ slug: candidate, status: "error" });
          }
        });
    }, SLUG_CHECK_DEBOUNCE_MS);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [slug, author, check, editing, initialPost?.slug]);

  // Put the caret back where an inserted snippet expects it.
  useEffect(() => {
    if (pendingCaret.current !== null && bodyRef.current) {
      const position = pendingCaret.current;
      pendingCaret.current = null;
      bodyRef.current.focus();
      bodyRef.current.setSelectionRange(position, position);
    }
  }, [body]);

  function changeTitle(value: string) {
    setTitle(value);
    if (!slugTouched) {
      setSlug(slugify(value));
    }
  }

  function changeSlug(value: string) {
    setSlugTouched(true);
    setSlug(normalizeSlugInput(value));
  }

  function useTitleSlug() {
    setSlugTouched(false);
    setSlug(slugify(title));
  }

  function wrapSelection(prefix: string, suffix: string, fallback: string) {
    const textarea = bodyRef.current;
    const start = textarea?.selectionStart ?? body.length;
    const end = textarea?.selectionEnd ?? body.length;
    const selected = body.slice(start, end) || fallback;
    const text = `${prefix}${selected}${suffix}`;
    setBody(body.slice(0, start) + text + body.slice(end));
    pendingCaret.current = start + prefix.length + selected.length;
  }

  function toggleHeading() {
    const textarea = bodyRef.current;
    const start = textarea?.selectionStart ?? body.length;
    const lineStart = body.lastIndexOf("\n", Math.max(0, start - 1)) + 1;
    if (body.startsWith("## ", lineStart)) {
      setBody(body.slice(0, lineStart) + body.slice(lineStart + 3));
      pendingCaret.current = Math.max(lineStart, start - 3);
    } else {
      setBody(body.slice(0, lineStart) + "## " + body.slice(lineStart));
      pendingCaret.current = start + 3;
    }
  }

  /** Drops a block at the caret with the blank lines markdown needs around it. */
  function insertBlock(markdown: string) {
    const textarea = bodyRef.current;
    const start = textarea?.selectionStart ?? body.length;
    const end = textarea?.selectionEnd ?? body.length;
    const before = body.slice(0, start);
    const after = body.slice(end);
    const lead = before.length === 0 ? "" : before.endsWith("\n\n") ? "" : before.endsWith("\n") ? "\n" : "\n\n";
    const trail = after.length === 0 ? "" : after.startsWith("\n\n") ? "" : after.startsWith("\n") ? "\n" : "\n\n";
    const text = `${lead}${markdown}${trail}`;
    setBody(before + text + after);
    pendingCaret.current = start + text.length;
  }

  function insertLink() {
    const url = safeLinkUrl(toolValue);
    if (!url) {
      setToolHint("Paste a full http:// or https:// link.");
      return;
    }
    const textarea = bodyRef.current;
    const start = textarea?.selectionStart ?? body.length;
    const end = textarea?.selectionEnd ?? body.length;
    const label = body.slice(start, end) || "link text";
    const text = `[${label.replace(/[[\]]/g, "")}](${url})`;
    setBody(body.slice(0, start) + text + body.slice(end));
    pendingCaret.current = start + text.length;
    setTool(null);
    setToolValue("");
    setToolHint(null);
  }

  function insertYouTube() {
    const markdown = youtubeMarkdown(toolValue);
    if (!markdown) {
      setToolHint("Paste a YouTube link, like https://youtu.be/dQw4w9WgXcQ.");
      return;
    }
    insertBlock(markdown);
    setTool(null);
    setToolValue("");
    setToolHint(null);
  }

  async function uploadFile(file: File) {
    setUpload({ status: "uploading", error: null });
    try {
      const result = await (uploadImage ?? uploadBlogImage)(file);
      const alt = file.name.replace(/\.[^.]+$/, "").replace(/[[\]\r\n]+/g, " ").trim() || "image";
      insertBlock(markdownImage(alt, result.url));
      setUpload({ status: "idle", error: null });
    } catch (error) {
      setUpload({
        status: "idle",
        error: error instanceof Error && error.message ? error.message : "Image upload failed.",
      });
    }
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setAttempted(true);
    setSubmitError(null);
    if (Object.keys(validateDraft(draft)).length > 0) {
      return;
    }
    if (!editing && slugCheck.status === "taken") {
      return;
    }
    setSubmitting(true);
    try {
      await onSubmit(draft);
      setPublished({ author, slug: draft.slug, title: draft.title.trim() });
    } catch (error) {
      // The wallet or the realm said something specific; show that, not a shrug.
      setSubmitError(error instanceof Error && error.message ? error.message : "Transaction failed.");
    } finally {
      setSubmitting(false);
    }
  }

  function writeAnother() {
    setTitle("");
    setSlug("");
    setSlugTouched(false);
    setTags("");
    setBody("");
    setMarketID("");
    setAttempted(false);
    setSubmitError(null);
    setPublished(null);
    setSlugCheck({ slug: "", status: "idle" });
    setUpload({ status: "idle", error: null });
    setTool(null);
    setToolValue("");
    setToolHint(null);
    setCopyState("idle");
    onWriteAnother?.();
  }

  const slugVisible = slugCheck.slug === slug.trim();
  const slugStatus: SlugStatus = slugVisible ? slugCheck.status : "idle";
  const slugBlocked = !editing && slugStatus === "taken";
  const canSubmit = !submitting && !slugBlocked;

  const shareOrigin = config.siteUrl || (typeof window === "undefined" ? "" : window.location.origin);
  const publishedPath = published ? postPath(published.author, published.slug) : "";
  const publishedAbsolute = published
    ? absolutePostUrl(published.author, published.slug, shareOrigin)
    : "";

  const marketChoices = useMemo(() => {
    const options = markets.map((market) => ({
      value: market.id.toString(),
      label: marketOptionLabel(market),
    }));
    // A ?marketID= link may name a market that is not in the first page of the board.
    if (marketID && !options.some((option) => option.value === marketID)) {
      options.unshift({ value: marketID, label: `#${marketID} · linked market` });
    }
    return options;
  }, [markets, marketID]);

  const previewBody = body.trim();

  async function copyPublishedLink() {
    try {
      await navigator.clipboard.writeText(publishedAbsolute);
      setCopyState("copied");
    } catch {
      setCopyState("failed");
    }
  }

  if (published) {
    return (
      <section aria-labelledby="published-heading" className="rounded-lg border border-line bg-surface p-5">
        <p className="flex items-center gap-2 text-sm text-yes">
          <Check size={16} aria-hidden="true" />
          {editing ? "Post updated" : "Post published"}
        </p>
        <h2 id="published-heading" className="mt-2 text-lg font-medium text-ink">
          {published.title}
        </h2>
        <dl className="mt-4 space-y-2 text-sm">
          <div className="flex flex-col gap-0.5 sm:flex-row sm:gap-3">
            <dt className="w-24 shrink-0 text-muted">Vinalize</dt>
            <dd className="min-w-0 break-all font-mono text-xs leading-5 text-ink">
              <Link href={publishedPath} className="hover:underline">
                {publishedAbsolute}
              </Link>
            </dd>
          </div>
          <div className="flex flex-col gap-0.5 sm:flex-row sm:gap-3">
            <dt className="w-24 shrink-0 text-muted">gnoweb</dt>
            <dd className="min-w-0 break-all font-mono text-xs leading-5 text-ink">
              <a href={gnowebPostUrl()} target="_blank" rel="noopener noreferrer" className="hover:underline">
                {gnowebPostUrl()}
              </a>
            </dd>
          </div>
        </dl>
        <div className="mt-5 flex flex-wrap gap-2">
          <Button onClick={() => void copyPublishedLink()}>
            {copyState === "copied" ? <Check size={15} aria-hidden="true" /> : <Copy size={15} aria-hidden="true" />}
            {copyState === "copied" ? "Copied" : "Copy link"}
          </Button>
          <Link href={publishedPath} className={buttonStyles({ variant: "secondary" })}>
            View post
            <ExternalLink size={14} aria-hidden="true" />
          </Link>
          {editing ? (
            <Button variant="ghost" onClick={() => setPublished(null)}>
              Keep editing
            </Button>
          ) : (
            <Button variant="ghost" onClick={writeAnother}>
              Write another
            </Button>
          )}
        </div>
        {copyState === "failed" ? (
          <p className="mt-2 text-xs text-no">Copy failed. Select the Vinalize link and copy it.</p>
        ) : null}
      </section>
    );
  }

  return (
    <form onSubmit={(event) => void submit(event)} className="space-y-5" noValidate>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex gap-1 rounded border border-line p-1 lg:hidden" role="group" aria-label="Editor view">
          <button
            type="button"
            aria-pressed={!previewOpen}
            onClick={() => setPreviewOpen(false)}
            className={`min-h-11 rounded px-3 text-xs ${!previewOpen ? "bg-surface text-ink" : "text-muted"}`}
          >
            Write
          </button>
          <button
            type="button"
            aria-pressed={previewOpen}
            onClick={() => setPreviewOpen(true)}
            className={`min-h-11 rounded px-3 text-xs ${previewOpen ? "bg-surface text-ink" : "text-muted"}`}
          >
            Preview
          </button>
        </div>
        {editing ? <Badge variant="outline">Editing an existing post</Badge> : null}
      </div>

      <div className="grid gap-6 lg:grid-cols-2">
        <div className={`min-w-0 space-y-5 ${previewOpen ? "hidden lg:block" : ""}`}>
          <div>
            <label htmlFor="post-title" className="text-sm text-muted">
              Title
            </label>
            <Input
              id="post-title"
              value={title}
              onChange={(event) => changeTitle(event.target.value)}
              placeholder="What the post is about"
              aria-invalid={Boolean(errors.title && (attempted || title.length > 0))}
              aria-describedby="post-title-count"
              className="mt-1 h-12 text-lg"
            />
            <p id="post-title-count" className="mt-1 flex justify-between text-xs text-muted">
              <span>{errors.title && (attempted || title.length > 0) ? <span className="text-no">{errors.title}</span> : "3 to 100 characters."}</span>
              <span className="font-mono tabular-nums">
                {formatCount(runeCount(title.trim()))}/{TITLE_MAX_LENGTH}
              </span>
            </p>
          </div>

          <div>
            <div className="flex items-baseline justify-between gap-2">
              <label htmlFor="post-slug" className="text-sm text-muted">
                Slug
              </label>
              {!editing && slug !== slugify(title) ? (
                <button
                  type="button"
                  onClick={useTitleSlug}
                  className="text-xs text-muted underline-offset-4 hover:text-ink hover:underline"
                >
                  Use the title
                </button>
              ) : null}
            </div>
            <Input
              id="post-slug"
              value={slug}
              onChange={(event) => changeSlug(event.target.value)}
              readOnly={editing}
              placeholder="my-first-post"
              maxLength={SLUG_MAX_LENGTH}
              aria-invalid={Boolean(errors.slug && (attempted || slug.length > 0))}
              aria-describedby="post-slug-state"
              className="mt-1 font-mono"
            />
            <div id="post-slug-state" className="mt-1 flex min-h-5 flex-wrap items-center gap-2 text-xs">
              {editing ? (
                <span className="text-muted">The slug is the post&apos;s identity and can&apos;t change on edit.</span>
              ) : slugStatus === "checking" ? (
                <span className="flex items-center gap-1 text-muted">
                  <Loader2 size={12} className="animate-spin" aria-hidden="true" />
                  Checking
                </span>
              ) : slugStatus === "available" ? (
                <span className="flex items-center gap-1 text-yes">
                  <Check size={12} aria-hidden="true" />
                  Available
                </span>
              ) : slugStatus === "taken" ? (
                <span className="text-no">You already have a post at this slug.</span>
              ) : slugStatus === "error" ? (
                <span className="text-muted">Can&apos;t check right now. The chain checks on publish.</span>
              ) : errors.slug && (attempted || slug.length > 0) ? (
                <span className="text-no">{errors.slug}</span>
              ) : (
                <span className="text-muted">Lowercase letters, numbers and hyphens. Unique to your wallet.</span>
              )}
            </div>
          </div>

          <div>
            <label htmlFor="post-tags" className="text-sm text-muted">
              Tags (optional)
            </label>
            <Input
              id="post-tags"
              value={tags}
              onChange={(event) => setTags(event.target.value)}
              placeholder="gno, prediction-markets"
              aria-invalid={Boolean(errors.tags && (attempted || tags.length > 0))}
              aria-describedby="post-tags-hint"
              className="mt-1"
            />
            <div id="post-tags-hint" className="mt-1 flex min-h-5 flex-wrap items-center gap-1.5 text-xs">
              {errors.tags && (attempted || tags.length > 0) ? (
                <span className="text-no">{errors.tags}</span>
              ) : draftTags.length > 0 ? (
                <>
                  {draftTags.map((tag) => (
                    <span key={tag} className="rounded border border-line px-1.5 py-0.5 font-mono text-[11px] text-muted">
                      {tag}
                    </span>
                  ))}
                  <span className="text-muted">
                    {draftTags.length}/{MAX_TAG_COUNT}
                  </span>
                </>
              ) : (
                <span className="text-muted">Comma separated. The realm stores them lowercase.</span>
              )}
            </div>
          </div>

          <div>
            <label htmlFor="post-market" className="text-sm text-muted">
              Link a market (optional)
            </label>
            <Select
              id="post-market"
              value={marketID}
              onChange={(event) => setMarketID(event.target.value)}
              aria-describedby="post-market-hint"
              className="mt-1"
            >
              <option value="">No market</option>
              {marketChoices.map((option) => (
                <option key={option.value} value={option.value}>
                  {option.label}
                </option>
              ))}
            </Select>
            <p id="post-market-hint" className="mt-1 text-xs text-muted">
              {marketsStatus === "loading"
                ? "Loading the board"
                : marketsStatus === "error"
                  ? "The board didn't load. You can still publish without one."
                  : marketID
                    ? "The post appears beside this market."
                    : "A post does not need a market."}
            </p>
            {errors.marketID ? <p className="mt-1 text-xs text-no">{errors.marketID}</p> : null}
          </div>

          <div>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <label htmlFor="post-body" className="text-sm text-muted">
                Body
              </label>
              <span className="font-mono text-xs tabular-nums text-muted">
                {formatCount(bodyLength)}/{formatCount(BODY_MAX_LENGTH)}
              </span>
            </div>
            <div className="mt-1 flex flex-wrap items-center gap-1 border border-b-0 border-line px-1.5 py-1.5">
              <button
                type="button"
                onClick={() => wrapSelection("**", "**", "bold text")}
                aria-label="Bold"
                className="inline-flex min-h-11 min-w-11 items-center justify-center rounded text-muted hover:bg-surface hover:text-ink"
              >
                <Bold size={15} aria-hidden="true" />
              </button>
              <button
                type="button"
                onClick={toggleHeading}
                aria-label="Heading"
                className="inline-flex min-h-11 min-w-11 items-center justify-center rounded text-muted hover:bg-surface hover:text-ink"
              >
                <Heading2 size={15} aria-hidden="true" />
              </button>
              <button
                type="button"
                onClick={() => {
                  setTool(tool === "link" ? null : "link");
                  setToolValue("");
                  setToolHint(null);
                }}
                aria-label="Link"
                aria-expanded={tool === "link"}
                className="inline-flex min-h-11 min-w-11 items-center justify-center rounded text-muted hover:bg-surface hover:text-ink"
              >
                <Link2 size={15} aria-hidden="true" />
              </button>
              <button
                type="button"
                onClick={() => {
                  setTool(tool === "youtube" ? null : "youtube");
                  setToolValue("");
                  setToolHint(null);
                }}
                aria-label="YouTube"
                aria-expanded={tool === "youtube"}
                className="inline-flex min-h-11 min-w-11 items-center justify-center rounded text-muted hover:bg-surface hover:text-ink"
              >
                <Youtube size={15} aria-hidden="true" />
              </button>
              <label
                className={`inline-flex min-h-11 min-w-11 cursor-pointer items-center justify-center rounded text-muted hover:bg-surface hover:text-ink ${
                  upload.status === "uploading" ? "pointer-events-none opacity-60" : ""
                }`}
              >
                {upload.status === "uploading" ? (
                  <Loader2 size={15} className="animate-spin" aria-hidden="true" />
                ) : (
                  <ImagePlus size={15} aria-hidden="true" />
                )}
                <input
                  type="file"
                  accept="image/jpeg,image/png,image/webp,image/gif"
                  className="sr-only"
                  aria-label="Upload image"
                  disabled={upload.status === "uploading"}
                  onChange={(event) => {
                    const file = event.target.files?.[0];
                    event.target.value = "";
                    if (file) void uploadFile(file);
                  }}
                />
              </label>
              {upload.status === "uploading" ? <span className="px-1 text-xs text-muted">Uploading</span> : null}
              {upload.error ? <span className="px-1 text-xs text-no">{upload.error}</span> : null}
            </div>

            {tool ? (
              <div className="flex flex-wrap items-center gap-2 border border-b-0 border-line bg-surface px-2 py-2">
                <Input
                  value={toolValue}
                  onChange={(event) => {
                    setToolValue(event.target.value);
                    setToolHint(null);
                  }}
                  placeholder={tool === "link" ? "https://gno.land" : "https://youtu.be/…"}
                  aria-label={tool === "link" ? "Link address" : "YouTube address"}
                  className="h-9 max-w-xs flex-1"
                />
                <Button
                  size="sm"
                  variant="secondary"
                  onClick={tool === "link" ? insertLink : insertYouTube}
                >
                  {tool === "link" ? "Insert link" : "Insert video"}
                </Button>
                {toolHint ? <span className="text-xs text-no">{toolHint}</span> : null}
              </div>
            ) : null}

            <textarea
              id="post-body"
              ref={bodyRef}
              value={body}
              onChange={(event) => setBody(event.target.value)}
              rows={14}
              placeholder={"Write in markdown.\n\n## A heading\n\nSome **bold** text, a [link](https://gno.land), an image or a video."}
              aria-invalid={Boolean(errors.body && (attempted || body.length > 0))}
              aria-describedby="post-body-count"
              className="min-h-[280px] w-full resize-y rounded border border-line bg-page p-3 font-mono text-sm leading-6 text-ink placeholder:text-muted/70 focus:border-agent focus:ring-1 focus:ring-agent"
            />
            <p id="post-body-count" className="mt-1 text-xs">
              {errors.body && (attempted || body.length > 0) ? (
                <span className="text-no">{errors.body}</span>
              ) : (
                <span className="text-muted">
                  Markdown. The chain keeps 12,000 characters, about {formatCount(BODY_MAX_LENGTH)}.
                </span>
              )}
            </p>
          </div>

          <div className="space-y-3 border-t border-line pt-4">
            <p className="text-xs text-muted">{storageWords(estimateDraft)}</p>
            {slugBlocked ? (
              <p className="text-xs text-no">Pick a free slug before publishing; the chain would refuse this one.</p>
            ) : null}
            {submitError ? (
              <p role="alert" className="rounded border border-no/40 bg-no/10 px-3 py-2 text-sm text-no">
                {submitError}
              </p>
            ) : null}
            <div className="flex flex-wrap items-center gap-3">
              <Button type="submit" disabled={!canSubmit}>
                {submitting ? <Loader2 size={15} className="animate-spin" aria-hidden="true" /> : null}
                {submitting ? (editing ? "Saving" : "Publishing") : editing ? "Save changes" : "Publish post"}
              </Button>
              <span className="text-xs text-muted">
                {author ? `Signed by ${truncateAddress(author)}` : "Connect Adena to sign"}
              </span>
            </div>
          </div>
        </div>

        <div className={`min-w-0 ${previewOpen ? "" : "hidden lg:block"}`}>
          <div className="lg:sticky lg:top-6" role="region" aria-label="Post preview">
            <div className="flex items-center justify-between border-b border-line pb-2">
              <h2 className="text-sm font-medium text-ink">Preview</h2>
              <span className="text-xs text-muted">Images load from the IPFS gateway</span>
            </div>
            {previewBody.length > 0 ? (
              <div className={PREVIEW_PROSE}>
                <ReactMarkdown
                  skipHtml
                  rehypePlugins={[[rehypeSanitize, PREVIEW_SCHEMA]]}
                  components={PREVIEW_COMPONENTS}
                >
                  {body}
                </ReactMarkdown>
              </div>
            ) : (
              <p className="mt-4 text-sm text-muted">
                Nothing to preview yet. The body renders here as you type.
              </p>
            )}
          </div>
        </div>
      </div>
    </form>
  );
}
