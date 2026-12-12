"use client";

import { useEffect, useState, type FormEvent } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Heart, MessageCircle, Repeat2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { Skeleton } from "@/components/ui/skeleton";
import {
  blogQueryKeys,
  fetchComments,
  fetchPost,
  fetchPosts,
  type BlogPost,
} from "@/lib/blog";
import { cn } from "@/lib/cn";
import { config } from "@/lib/config";
import { formatCount } from "@/lib/format";
import {
  ensureOnyxNetwork,
  extractTxHash,
  getAdenaApi,
  useAdena,
  type WalletView,
} from "@/hooks/use-adena";

/**
 * The social controls for one post, plus the small pieces the comment thread
 * and the related-posts rail share: the query hooks over @/lib/blog's JSON
 * views, the Adena write path aimed at the blog realm, and the connect control.
 */

/** The realm caps every listing at 100 entries per call. */
export const BLOG_PAGE_LIMIT = 100;
export const COMMENT_PAGE_LIMIT = 50;
export const MAX_COMMENT_LENGTH = 2000;
export const MAX_REPOST_COMMENT_LENGTH = 500;

export const BLOG_POLL_MS = 30_000;

/** Runes, not UTF-16 units, so the limit matches the realm's own count. */
export function runeLength(value: string): number {
  return Array.from(value).length;
}

export function plural(count: number, word: string): string {
  return `${formatCount(count)} ${word}${count === 1 ? "" : "s"}`;
}

export function chainErrorMessage(error: unknown): string {
  if (error instanceof Error && error.message.trim().length > 0) {
    return error.message;
  }
  if (typeof error === "string" && error.trim().length > 0) {
    return error;
  }
  return "Transaction failed";
}

/**
 * One signed call to the blog realm. The shared wallet call targets the market
 * realm, so this builds the message against config.blogRealmPath instead. The
 * realm takes author and slug as arguments; `cur` is implicit and never sent.
 */
export async function writeBlogCall(
  address: string,
  func: string,
  args: string[],
): Promise<string> {
  const adena = getAdenaApi();
  if (!adena) {
    throw new Error("Install Adena to continue");
  }
  await ensureOnyxNetwork(adena);
  const account = await adena.GetAccount();
  if (!account || account.status !== "success" || account.code !== 0 || !account.data) {
    throw new Error(account?.message || "Wallet account unavailable");
  }
  if (account.data.address !== address) {
    throw new Error("Wallet account changed");
  }
  const response = await adena.DoContract({
    messages: [
      {
        type: "/vm.m_call",
        value: {
          caller: address,
          send: "",
          pkg_path: config.blogRealmPath,
          func,
          args,
        },
      },
    ],
  });
  if (!response || response.status !== "success" || response.code !== 0) {
    // The realm's own panic text is the most useful error, so it is kept.
    throw new Error(response?.message || "Transaction failed");
  }
  return extractTxHash(response) ?? "";
}

function postEnabled(author: string, slug: string): boolean {
  return config.isConfigured && author.length > 0 && slug.length > 0;
}

export function useBlogPost(author: string, slug: string) {
  return useQuery<BlogPost | null>({
    queryKey: blogQueryKeys.post(author, slug),
    enabled: postEnabled(author, slug),
    refetchInterval: BLOG_POLL_MS,
    retry: 1,
    queryFn: () => fetchPost(author, slug),
  });
}

export function useBlogComments(author: string, slug: string, limit = COMMENT_PAGE_LIMIT) {
  return useQuery({
    queryKey: blogQueryKeys.comments(author, slug, limit),
    enabled: postEnabled(author, slug),
    refetchInterval: BLOG_POLL_MS,
    retry: 1,
    queryFn: () => fetchComments(author, slug, limit),
  });
}

export function useBlogPosts(limit = BLOG_PAGE_LIMIT) {
  return useQuery({
    queryKey: blogQueryKeys.posts(limit, 0),
    enabled: config.isConfigured,
    // The list is the slowest read and the least urgent, so it polls half as often.
    refetchInterval: BLOG_POLL_MS * 2,
    retry: 1,
    queryFn: () => fetchPosts(limit, 0),
  });
}

/**
 * One connect control for every wallet state that is not connected. It names
 * the state instead of offering a button that cannot work.
 */
export function ConnectWalletButton({
  wallet,
  label,
  className,
}: {
  wallet: WalletView;
  label: string;
  className?: string;
}) {
  if (wallet.status === "checking") {
    return (
      <Button variant="secondary" className={cn("min-h-11", className)} disabled aria-busy="true">
        Checking wallet
      </Button>
    );
  }
  if (wallet.status === "connecting") {
    return (
      <Button variant="secondary" className={cn("min-h-11", className)} disabled aria-busy="true">
        Connecting to Adena
      </Button>
    );
  }
  if (wallet.status === "unavailable") {
    return (
      <a
        href="https://adena.app"
        target="_blank"
        rel="noopener noreferrer"
        className={cn(
          "inline-flex min-h-11 items-center justify-center rounded bg-ink px-4 text-sm font-medium text-page",
          className,
        )}
      >
        Install Adena Wallet
      </a>
    );
  }
  return (
    <Button
      variant="secondary"
      className={cn("min-h-11", className)}
      onClick={() => void wallet.connect()}
    >
      {label}
    </Button>
  );
}

function CountChip({ icon, children }: { icon: React.ReactNode; children: React.ReactNode }) {
  return (
    <span className="inline-flex min-h-11 items-center gap-1.5 px-1 text-sm text-muted">
      {icon}
      {children}
    </span>
  );
}

/**
 * Like, comment and repost for one on-chain post. Counts come from
 * GetPostJSON and are refreshed after every write.
 *
 * The JSON view carries counts only, never whether this address liked or
 * reposted, so the toggle state is known for this visit: it starts at Like and
 * flips after a confirmed write.
 */
export function PostActions({ author, slug }: { author: string; slug: string }) {
  const wallet = useAdena();
  const queryClient = useQueryClient();
  const postQuery = useBlogPost(author, slug);
  const post = postQuery.data ?? null;

  const [liked, setLiked] = useState(false);
  const [reposted, setReposted] = useState(false);
  const [busy, setBusy] = useState<"like" | "repost" | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [repostError, setRepostError] = useState<string | null>(null);
  const [repostOpen, setRepostOpen] = useState(false);
  const [repostComment, setRepostComment] = useState("");

  // A different post is a different interaction history.
  useEffect(() => {
    setLiked(false);
    setReposted(false);
    setActionError(null);
    setRepostError(null);
    setRepostComment("");
  }, [author, slug]);

  const address = wallet.status === "connected" && wallet.address ? wallet.address : null;
  const repostLength = runeLength(repostComment.trim());
  const repostTooLong = repostLength > MAX_REPOST_COMMENT_LENGTH;

  async function refresh() {
    await queryClient.invalidateQueries({ queryKey: blogQueryKeys.post(author, slug) });
  }

  async function toggleLike() {
    if (!address || busy) {
      return;
    }
    const next = !liked;
    setBusy("like");
    setActionError(null);
    try {
      await writeBlogCall(address, next ? "Like" : "Unlike", [author, slug]);
      setLiked(next);
      await refresh();
    } catch (error) {
      setActionError(chainErrorMessage(error));
    } finally {
      setBusy(null);
    }
  }

  async function submitRepost(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!address || busy || repostTooLong) {
      return;
    }
    setBusy("repost");
    setRepostError(null);
    try {
      await writeBlogCall(address, "Repost", [author, slug, repostComment.trim()]);
      setReposted(true);
      setRepostComment("");
      setRepostOpen(false);
      await refresh();
    } catch (error) {
      setRepostError(chainErrorMessage(error));
    } finally {
      setBusy(null);
    }
  }

  if (!author || !slug) {
    return null;
  }

  if (postQuery.isPending) {
    return (
      <div className="flex flex-wrap gap-2" aria-busy="true" aria-label="Post actions loading">
        <Skeleton className="h-11 w-24" />
        <Skeleton className="h-11 w-24" />
        <Skeleton className="h-11 w-24" />
      </div>
    );
  }

  if (postQuery.isError && !post) {
    return (
      <div className="flex flex-wrap items-center gap-3">
        <p className="text-sm text-muted">Can&apos;t read this post right now.</p>
        <Button
          variant="secondary"
          size="sm"
          className="min-h-11"
          onClick={() => void postQuery.refetch()}
        >
          Try again
        </Button>
      </div>
    );
  }

  if (post === null) {
    return <p className="text-sm text-muted">This post is not on chain.</p>;
  }

  return (
    <div>
      <div role="group" aria-label="Post actions" className="flex flex-wrap items-center gap-2">
        {address ? (
          <Button
            variant={liked ? "yes" : "secondary"}
            size="sm"
            className="min-h-11"
            onClick={() => void toggleLike()}
            disabled={busy !== null}
            aria-busy={busy === "like"}
            aria-pressed={liked}
          >
            <Heart
              size={16}
              aria-hidden="true"
              fill={liked ? "currentColor" : "none"}
            />
            {busy === "like" ? "Liking" : liked ? "Unlike" : "Like"}
            <span className="font-mono text-xs tabular-nums">{formatCount(post.likes)}</span>
          </Button>
        ) : (
          <CountChip icon={<Heart size={16} aria-hidden="true" />}>
            {plural(post.likes, "like")}
          </CountChip>
        )}

        <a
          href="#comments"
          className="inline-flex min-h-11 items-center gap-1.5 rounded px-2 text-sm text-muted transition-colors duration-fast hover:bg-surface hover:text-ink"
        >
          <MessageCircle size={16} aria-hidden="true" />
          {plural(post.comments, "comment")}
        </a>

        {address ? (
          <Button
            variant="secondary"
            size="sm"
            className="min-h-11"
            onClick={() => setRepostOpen(true)}
            disabled={busy !== null || reposted}
            aria-busy={busy === "repost"}
          >
            <Repeat2 size={16} aria-hidden="true" />
            {reposted ? "Reposted" : busy === "repost" ? "Reposting" : "Repost"}
            <span className="font-mono text-xs tabular-nums">{formatCount(post.reposts)}</span>
          </Button>
        ) : (
          <CountChip icon={<Repeat2 size={16} aria-hidden="true" />}>
            {plural(post.reposts, "repost")}
          </CountChip>
        )}
      </div>

      {!address ? (
        <div className="mt-2">
          <ConnectWalletButton wallet={wallet} label="Connect Adena to like or repost" />
          {wallet.message ? (
            <p role="alert" className="mt-2 text-xs text-no">
              {wallet.message}
            </p>
          ) : null}
        </div>
      ) : null}

      {actionError ? (
        <p role="alert" className="mt-2 text-xs text-no">
          {actionError}
        </p>
      ) : null}

      <Dialog
        open={repostOpen}
        onOpenChange={(open) => {
          setRepostOpen(open);
          if (!open) {
            setRepostError(null);
          }
        }}
        title="Repost this post"
        description="Add a short note, or leave it empty for a plain repost."
      >
        <form onSubmit={(event) => void submitRepost(event)}>
          <label htmlFor="repost-comment" className="text-sm text-ink">
            Repost comment (optional)
          </label>
          <textarea
            id="repost-comment"
            value={repostComment}
            onChange={(event) => setRepostComment(event.target.value)}
            rows={3}
            aria-describedby="repost-comment-help"
            className="mt-2 w-full resize-y rounded border border-line bg-page px-3 py-2 text-sm text-ink placeholder:text-muted/70 focus:border-agent focus:ring-1 focus:ring-agent"
            placeholder="Why is it worth a look?"
          />
          <p
            id="repost-comment-help"
            className={cn("mt-1 text-xs", repostTooLong ? "text-no" : "text-muted")}
          >
            {repostTooLong
              ? `Use ${MAX_REPOST_COMMENT_LENGTH} characters or fewer.`
              : `${repostLength} / ${MAX_REPOST_COMMENT_LENGTH}`}
          </p>
          {repostError ? (
            <p role="alert" className="mt-2 text-xs text-no">
              {repostError}
            </p>
          ) : null}
          <div className="mt-4 flex flex-wrap justify-end gap-2">
            <Button variant="ghost" onClick={() => setRepostOpen(false)}>
              Cancel
            </Button>
            <Button
              type="submit"
              disabled={busy !== null || repostTooLong}
              aria-busy={busy === "repost"}
            >
              {busy === "repost" ? "Reposting" : "Repost"}
            </Button>
          </div>
        </form>
      </Dialog>
    </div>
  );
}
