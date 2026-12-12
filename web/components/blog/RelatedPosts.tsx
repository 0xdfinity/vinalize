"use client";

import Link from "next/link";
import { Heart, MessageCircle } from "lucide-react";
import { Button } from "@/components/ui/button";
import { formatPostDate, postDateISO } from "@/lib/blog";
import { postPath } from "@/lib/blog-write";
import { formatCount, truncateAddress } from "@/lib/format";
import { BLOG_PAGE_LIMIT, useBlogPosts } from "@/components/blog/PostActions";

/**
 * The posts attached to one market. The blog realm has no per-market JSON
 * view, so the newest page of posts is read once and filtered by marketId
 * here. That page is capped at 100, which is stated in the UI when it fills.
 */
export function RelatedPosts({ marketId }: { marketId: string | number }) {
  const postsQuery = useBlogPosts(BLOG_PAGE_LIMIT);
  const wanted = Number(marketId);

  if (postsQuery.isError) {
    return (
      <div className="mt-3 flex flex-wrap items-center justify-between gap-3 border-y border-line py-3">
        <p className="text-sm text-muted">Related writing could not be read.</p>
        <Button
          variant="secondary"
          size="sm"
          className="min-h-11"
          onClick={() => void postsQuery.refetch()}
        >
          Try again
        </Button>
      </div>
    );
  }

  // marketId 0 is the realm's "not tied to a market" value, never a market.
  const related = Number.isSafeInteger(wanted) && wanted > 0
    ? (postsQuery.data ?? []).filter((post) => post.marketId === wanted)
    : [];
  if (related.length === 0) {
    return null;
  }

  const capped = (postsQuery.data?.length ?? 0) >= BLOG_PAGE_LIMIT;

  return (
    <div>
      <ul className="mt-2 divide-y divide-line">
        {related.map((post) => (
          <li key={`${post.author}:${post.slug}`} className="py-3">
            <Link
              href={postPath(post.author, post.slug)}
              className="text-sm font-medium text-ink underline-offset-4 hover:text-yes hover:underline"
            >
              {post.title}
            </Link>
            <p className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 font-mono text-xs tabular-nums text-muted">
              <span>{truncateAddress(post.author)}</span>
              <time dateTime={postDateISO(post.createdAt)}>
                {formatPostDate(post.createdAt)}
              </time>
              <span className="inline-flex items-center gap-1">
                <Heart size={12} aria-hidden="true" />
                {formatCount(post.likes)}
                <span className="sr-only">likes</span>
              </span>
              <span className="inline-flex items-center gap-1">
                <MessageCircle size={12} aria-hidden="true" />
                {formatCount(post.comments)}
                <span className="sr-only">comments</span>
              </span>
            </p>
          </li>
        ))}
      </ul>
      {capped ? (
        <p className="mt-2 text-xs text-muted">
          Matches come from the {BLOG_PAGE_LIMIT} newest posts.
        </p>
      ) : null}
    </div>
  );
}
