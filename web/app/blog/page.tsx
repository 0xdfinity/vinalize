"use client";

import Link from "next/link";
import { useQuery } from "@tanstack/react-query";
import { PostCard } from "@/components/blog/PostCard";
import { Button, buttonStyles } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { blogQueryKeys, fetchPosts, useAuthorNames } from "@/lib/blog";
import { cn } from "@/lib/cn";
import { config } from "@/lib/config";

const PAGE_SIZE = 20;

export default function BlogPage() {
  const postsQuery = useQuery({
    queryKey: blogQueryKeys.posts(PAGE_SIZE, 0),
    queryFn: () => fetchPosts(PAGE_SIZE, 0),
    enabled: config.isConfigured,
    refetchInterval: 60_000,
  });

  const posts = postsQuery.data ?? [];
  const names = useAuthorNames(posts.map((post) => post.author));

  return (
    <section aria-labelledby="blog-heading">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1
            id="blog-heading"
            className="text-2xl font-semibold leading-8 tracking-tight text-ink"
          >
            Blog
          </h1>
          <p className="mt-1 max-w-2xl text-sm text-muted">
            Posts from Vinalize traders and builders, written on chain.
          </p>
        </div>
        <Link href="/blog/write" className={cn(buttonStyles(), "min-h-11")}>
          Write a post
        </Link>
      </div>

      {config.isConfigured && postsQuery.isPending ? (
        <ul aria-busy="true" aria-label="Loading posts" className="mt-8 border-t border-line">
          {[0, 1, 2, 3].map((index) => (
            <li key={index} className="border-b border-line py-6">
              <Skeleton className="h-5 w-2/3" />
              <Skeleton className="mt-3 h-3 w-40" />
              <Skeleton className="mt-3 h-3 w-24" />
            </li>
          ))}
        </ul>
      ) : null}

      {!config.isConfigured || (postsQuery.isError && !postsQuery.data) ? (
        <div className="mt-8 flex flex-wrap items-center justify-between gap-4 border-y border-line py-8">
          <div>
            <p className="text-sm text-ink">Can&apos;t reach the network</p>
            <p className="mt-1 text-sm text-muted">The blog did not answer. Try again in a moment.</p>
          </div>
          {config.isConfigured ? (
            <Button onClick={() => void postsQuery.refetch()}>Try again</Button>
          ) : null}
        </div>
      ) : null}

      {postsQuery.isSuccess && posts.length === 0 ? (
        <div className="mt-8 border-y border-line py-12">
          <p className="text-sm text-ink">No posts yet. Be the first to write.</p>
          <Link
            href="/blog/write"
            className={cn(buttonStyles({ variant: "secondary" }), "mt-6 min-h-11")}
          >
            Write a post
          </Link>
        </div>
      ) : null}

      {postsQuery.isError && postsQuery.data ? (
        <div className="mt-6 flex flex-wrap items-center justify-between gap-3 border-y border-line py-3">
          <p className="text-sm text-ink">The last read failed. Showing the last known posts.</p>
          <Button
            variant="secondary"
            size="sm"
            className="min-h-11"
            onClick={() => void postsQuery.refetch()}
          >
            Try again
          </Button>
        </div>
      ) : null}

      {posts.length > 0 ? (
        <div className="mt-8 border-t border-line">
          {posts.map((post) => (
            <PostCard key={`${post.author}:${post.slug}`} post={post} authorName={names.get(post.author) ?? post.author} />
          ))}
        </div>
      ) : null}
    </section>
  );
}
