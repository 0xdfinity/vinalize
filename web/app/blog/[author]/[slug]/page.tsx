"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import ReactMarkdown, { type Components } from "react-markdown";
import { ArrowLeft, ArrowUpRight, Check, Copy, Pencil, Trash2 } from "lucide-react";
import { CommentThread } from "@/components/blog/CommentThread";
import { chainErrorMessage, PostActions, writeBlogCall } from "@/components/blog/PostActions";
import { Badge } from "@/components/ui/badge";
import { Button, buttonStyles } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { Skeleton } from "@/components/ui/skeleton";
import { useAdena } from "@/hooks/use-adena";
import {
  blogQueryKeys,
  fetchPost,
  formatPostDate,
  isBlogAddress,
  isBlogSlug,
  postDateISO,
  postMarkdownProps,
  resolveIpfsUrl,
  useAuthorNames,
} from "@/lib/blog";
import { cn } from "@/lib/cn";
import { config, gnowebRealmUrl } from "@/lib/config";

/**
 * Long-form reading belongs to gnoweb, which already renders the whole post.
 * Vinalize keeps the first screen or so, then hands the rest to the chain.
 */
const BODY_PREVIEW_LIMIT = 2400;

function previewBody(body: string): { text: string; truncated: boolean } {
  if (body.length <= BODY_PREVIEW_LIMIT) {
    return { text: body, truncated: false };
  }
  const slice = body.slice(0, BODY_PREVIEW_LIMIT);
  const cut = Math.max(slice.lastIndexOf("\n\n"), slice.lastIndexOf("\n"));
  const text = (cut > BODY_PREVIEW_LIMIT * 0.6 ? slice.slice(0, cut) : slice).trimEnd();
  return { text, truncated: true };
}

/**
 * The markdown subset the chain stores, styled with the app's own type scale.
 * Every element is a React node: the body is never injected as HTML.
 */
const markdownComponents: Components = {
  h1: ({ children }) => (
    <h2 className="mt-8 text-xl font-semibold leading-8 text-ink first:mt-0">{children}</h2>
  ),
  h2: ({ children }) => (
    <h3 className="mt-8 text-lg font-semibold leading-7 text-ink first:mt-0">{children}</h3>
  ),
  h3: ({ children }) => (
    <h4 className="mt-6 text-base font-semibold leading-6 text-ink first:mt-0">{children}</h4>
  ),
  h4: ({ children }) => (
    <h5 className="mt-6 text-sm font-semibold leading-6 text-ink first:mt-0">{children}</h5>
  ),
  h5: ({ children }) => (
    <h6 className="mt-6 text-sm font-semibold leading-6 text-ink first:mt-0">{children}</h6>
  ),
  h6: ({ children }) => (
    <h6 className="mt-6 text-sm font-semibold leading-6 text-ink first:mt-0">{children}</h6>
  ),
  p: ({ children }) => <p className="mt-4 leading-7 first:mt-0">{children}</p>,
  a: ({ href, children }) => {
    const external = typeof href === "string" && /^https?:/i.test(href);
    return (
      <a
        href={href}
        className="text-yes underline underline-offset-4 hover:text-yes/80"
        {...(external ? { target: "_blank", rel: "noopener noreferrer" } : {})}
      >
        {children}
      </a>
    );
  },
  ul: ({ children }) => <ul className="mt-4 list-disc space-y-1 pl-5">{children}</ul>,
  ol: ({ children }) => <ol className="mt-4 list-decimal space-y-1 pl-5">{children}</ol>,
  li: ({ children }) => <li className="leading-7">{children}</li>,
  blockquote: ({ children }) => (
    <blockquote className="mt-4 border-l-2 border-line pl-4 text-muted">{children}</blockquote>
  ),
  code: ({ className, children }) => (
    <code className={cn("rounded bg-surface px-1 py-0.5 font-mono text-[13px]", className)}>
      {children}
    </code>
  ),
  pre: ({ children }) => (
    <pre className="mt-4 overflow-x-auto rounded-lg border border-line bg-surface p-4 font-mono text-[13px] leading-6 [&_code]:bg-transparent [&_code]:p-0">
      {children}
    </pre>
  ),
  hr: () => <hr className="mt-8 border-line" />,
  img: ({ src, alt }) => (
    // eslint-disable-next-line @next/next/no-img-element
    <img alt={alt ?? ""} src={resolveIpfsUrl(typeof src === "string" ? src : "")} loading="lazy" referrerPolicy="no-referrer" className="mt-4 max-w-full rounded-lg border border-line" />
  ),
  table: ({ children }) => (
    <div className="mt-4 overflow-x-auto">
      <table className="w-full border-collapse text-sm">{children}</table>
    </div>
  ),
  th: ({ children }) => (
    <th className="border-b border-line px-3 py-2 text-left font-medium text-ink">{children}</th>
  ),
  td: ({ children }) => <td className="border-b border-line px-3 py-2 text-ink/90">{children}</td>,
};

function CopyAddressButton({ address }: { address: string }) {
  const [copied, setCopied] = useState(false);
  const timer = useRef<number | null>(null);

  useEffect(
    () => () => {
      if (timer.current !== null) {
        window.clearTimeout(timer.current);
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
        if (timer.current !== null) {
          window.clearTimeout(timer.current);
        }
        timer.current = window.setTimeout(() => setCopied(false), 1500);
      })
      .catch(() => undefined);
  }

  return (
    <button
      type="button"
      onClick={copy}
      aria-label={copied ? "Address copied" : "Copy author address"}
      className="inline-flex min-h-8 min-w-8 items-center justify-center rounded text-muted transition-colors duration-fast hover:text-ink"
    >
      {copied ? <Check size={12} aria-hidden="true" /> : <Copy size={12} aria-hidden="true" />}
    </button>
  );
}

export default function BlogPostPage() {
  const params = useParams<{ author: string; slug: string }>();
  const author = typeof params.author === "string" ? params.author : "";
  const slug = typeof params.slug === "string" ? params.slug : "";
  const readable = isBlogAddress(author) && isBlogSlug(slug);
  const wallet = useAdena();
  const router = useRouter();
  const queryClient = useQueryClient();
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);

  const postQuery = useQuery({
    queryKey: blogQueryKeys.post(author, slug),
    queryFn: () => fetchPost(author, slug),
    enabled: config.isConfigured && readable,
    refetchInterval: 60_000,
  });

  const post = postQuery.data ?? null;
  const names = useAuthorNames([author]);

  const backLink = (
    <Link
      href="/blog"
      className="inline-flex min-h-11 items-center gap-1.5 text-sm text-muted transition-colors duration-fast hover:text-ink"
    >
      <ArrowLeft size={14} aria-hidden="true" />
      All posts
    </Link>
  );

  if (config.isConfigured && readable && postQuery.isPending) {
    return (
      <div>
        {backLink}
        <div className="mt-2" aria-busy="true" aria-label="Loading post">
          <Skeleton className="h-8 w-2/3" />
          <Skeleton className="mt-4 h-4 w-1/3" />
          <Skeleton className="mt-8 h-4 w-full" />
          <Skeleton className="mt-3 h-4 w-full" />
          <Skeleton className="mt-3 h-4 w-5/6" />
        </div>
      </div>
    );
  }

  if (!config.isConfigured || (postQuery.isError && !postQuery.data)) {
    return (
      <div>
        {backLink}
        <div className="mt-2 flex flex-wrap items-center justify-between gap-4 border-y border-line py-10">
          <div>
            <h1 className="text-xl font-medium text-ink">Can&apos;t reach the network</h1>
            <p className="mt-1 text-sm text-muted">The blog did not answer. Try again in a moment.</p>
          </div>
          {config.isConfigured ? (
            <Button onClick={() => void postQuery.refetch()}>Try again</Button>
          ) : null}
        </div>
      </div>
    );
  }

  if (!post) {
    return (
      <div>
        {backLink}
        <div className="mt-2 border-y border-line py-10">
          <h1 className="text-xl font-medium text-ink">Post not found</h1>
          <p className="mt-1 text-sm text-muted">
            That address and slug do not name a published post.
          </p>
          <Link
            href="/blog"
            className={cn(buttonStyles({ variant: "secondary" }), "mt-6 min-h-11")}
          >
            Back to the blog
          </Link>
        </div>
      </div>
    );
  }

  const isAuthor = wallet.address !== null && wallet.address === post.author;
  const bodyPreview = previewBody(post.body ?? "");
  const postUrl = `${gnowebRealmUrl(config.blogRealmPath)}:@${post.author}:${post.slug}`;

  async function deletePost(postSlug: string) {
    if (!wallet.address) {
      return;
    }
    setDeleting(true);
    setDeleteError(null);
    try {
      await writeBlogCall(wallet.address, "Delete", [postSlug]);
      setDeleteOpen(false);
      await queryClient.invalidateQueries({ queryKey: ["blog", "posts"] });
      router.push("/blog");
    } catch (error) {
      // The realm's own panic text is the exact reason the call failed.
      setDeleteError(chainErrorMessage(error));
    } finally {
      setDeleting(false);
    }
  }

  return (
    <article>
      {backLink}

      <header className="mt-2 border-b border-line pb-6">
        <h1 className="max-w-3xl text-2xl font-semibold leading-9 tracking-tight text-ink sm:text-3xl sm:leading-10">
          {post.title}
        </h1>

        <div className="mt-4 flex flex-wrap items-center gap-x-3 gap-y-2 text-sm">
          <span className="text-ink">{names.get(post.author) ?? post.author}</span>
          <span className="inline-flex items-center gap-1 font-mono text-xs text-muted">
            <span className="break-all">{post.author}</span>
            <CopyAddressButton address={post.author} />
          </span>
          {post.createdAt > 0 ? (
            <time dateTime={postDateISO(post.createdAt)} className="text-xs text-muted">
              {formatPostDate(post.createdAt)}
            </time>
          ) : null}
          {post.updatedAt > post.createdAt ? (
            <span className="text-xs text-muted">Edited {formatPostDate(post.updatedAt)}</span>
          ) : null}
          <a
            href={`${gnowebRealmUrl(config.blogRealmPath)}:@${post.author}:${post.slug}`}
            target="_blank"
            rel="noopener noreferrer"
            className="text-xs text-muted underline-offset-4 hover:text-ink hover:underline"
          >
            View on gno.land
          </a>
        </div>

        {post.tags.length > 0 ? (
          <ul className="mt-3 flex flex-wrap items-center gap-1.5" aria-label="Tags">
            {post.tags.map((tag) => (
              <li key={tag}>
                <Badge variant="neutral">{tag}</Badge>
              </li>
            ))}
          </ul>
        ) : null}
      </header>

      {postQuery.isError ? (
        <div className="mt-4 flex flex-wrap items-center justify-between gap-3 border-y border-line py-3">
          <p className="text-sm text-ink">The last read failed. Showing the last known post.</p>
          <Button
            variant="secondary"
            size="sm"
            className="min-h-11"
            onClick={() => void postQuery.refetch()}
          >
            Try again
          </Button>
        </div>
      ) : null}

      <div className="mt-8 max-w-[68ch] text-[15px] leading-7 text-ink">
        <ReactMarkdown {...postMarkdownProps} components={markdownComponents}>
          {bodyPreview.text}
        </ReactMarkdown>
      </div>

      {bodyPreview.truncated ? (
        <div className="mt-8 max-w-[68ch] border-y border-line py-4">
          <p className="text-sm text-muted">
            This post continues on gno.land, where the full text lives on chain.
          </p>
          <a
            href={postUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="mt-1 inline-flex min-h-11 items-center gap-1 text-sm text-yes hover:underline"
          >
            Continue reading
            <ArrowUpRight size={14} aria-hidden="true" />
          </a>
        </div>
      ) : null}

      {post.marketId > 0 ? (
        <Link
          href={`/market/${post.marketId}`}
          className="mt-8 flex max-w-xl flex-wrap items-center justify-between gap-3 rounded-lg border border-line bg-surface px-4 py-3 transition-colors duration-fast hover:border-muted"
        >
          <span>
            <span className="block text-xs text-muted">Linked market</span>
            <span className="mt-0.5 block text-sm font-medium text-ink">
              Market #{post.marketId}
            </span>
          </span>
          <span className="inline-flex items-center gap-1 text-sm text-yes">
            Open market
            <ArrowUpRight size={14} aria-hidden="true" />
          </span>
        </Link>
      ) : null}

      <div className="mt-8 flex flex-wrap items-center gap-2 border-y border-line py-3">
        <PostActions author={post.author} slug={post.slug} />
        {isAuthor ? (
          <span className="ml-auto flex flex-wrap items-center gap-2">
            <Link
              href={`/blog/write?edit=${post.author}:${post.slug}`}
              className={cn(buttonStyles({ variant: "secondary", size: "sm" }), "min-h-11")}
            >
              <Pencil size={14} aria-hidden="true" />
              Edit post
            </Link>
            <Button
              variant="danger"
              size="sm"
              className="min-h-11"
              onClick={() => setDeleteOpen(true)}
            >
              <Trash2 size={14} aria-hidden="true" />
              Delete post
            </Button>
          </span>
        ) : null}
      </div>

      <Dialog
        open={deleteOpen}
        onOpenChange={(open) => {
          setDeleteOpen(open);
          if (!open) {
            setDeleteError(null);
          }
        }}
        title="Delete this post?"
        description="The post and its comments are removed from the chain. This cannot be undone."
      >
        {deleteError ? (
          <p role="alert" className="mb-4 break-words text-sm text-no">
            {deleteError}
          </p>
        ) : null}
        <div className="flex flex-wrap justify-end gap-2">
          <Button variant="ghost" onClick={() => setDeleteOpen(false)} disabled={deleting}>
            Cancel
          </Button>
          <Button
            variant="danger"
            onClick={() => void deletePost(post.slug)}
            disabled={deleting}
            aria-busy={deleting}
          >
            {deleting ? "Deleting post" : "Delete post"}
          </Button>
        </div>
      </Dialog>

      <CommentThread author={post.author} slug={post.slug} />
    </article>
  );
}
