"use client";

import { useState, type FormEvent } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { cn } from "@/lib/cn";
import { truncateAddress } from "@/lib/format";
import { blogQueryKeys, formatPostDate, postDateISO } from "@/lib/blog";
import {
  chainErrorMessage,
  COMMENT_PAGE_LIMIT,
  ConnectWalletButton,
  MAX_COMMENT_LENGTH,
  runeLength,
  useBlogComments,
  writeBlogCall,
} from "@/components/blog/PostActions";
import { useAdena } from "@/hooks/use-adena";

/**
 * The comment thread for one on-chain post: newest comments first, and a
 * composer that only sends when a wallet is connected. The realm returns
 * newest-first and caps one page at 100, so the newest 50 are read here.
 */
export function CommentThread({ author, slug }: { author: string; slug: string }) {
  const wallet = useAdena();
  const queryClient = useQueryClient();
  const commentsQuery = useBlogComments(author, slug, COMMENT_PAGE_LIMIT);

  const [body, setBody] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const address = wallet.status === "connected" && wallet.address ? wallet.address : null;
  const length = runeLength(body.trim());
  const tooLong = length > MAX_COMMENT_LENGTH;
  const canPost = length > 0 && !tooLong && !busy;

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!address || !canPost) {
      return;
    }
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      await writeBlogCall(address, "Comment", [author, slug, body.trim()]);
      setBody("");
      setNotice("Comment posted.");
      await Promise.all([
        queryClient.invalidateQueries({
          queryKey: blogQueryKeys.comments(author, slug, COMMENT_PAGE_LIMIT),
        }),
        // The post's comment count lives on the post view.
        queryClient.invalidateQueries({ queryKey: blogQueryKeys.post(author, slug) }),
      ]);
    } catch (caught) {
      setError(chainErrorMessage(caught));
    } finally {
      setBusy(false);
    }
  }

  if (!author || !slug) {
    return null;
  }

  const comments = commentsQuery.data ?? [];

  return (
    <section id="comments" aria-labelledby="comments-heading" className="mt-10">
      <h2 id="comments-heading" className="text-base font-medium text-ink">
        Comments
      </h2>

      <form onSubmit={(event) => void submit(event)} className="mt-4">
        <label htmlFor="comment-body" className="text-sm text-ink">
          Add a comment
        </label>
        <textarea
          id="comment-body"
          value={body}
          onChange={(event) => {
            setBody(event.target.value);
            setError(null);
            setNotice(null);
          }}
          rows={3}
          aria-describedby="comment-body-help"
          aria-invalid={tooLong}
          className="mt-2 w-full resize-y rounded border border-line bg-page px-3 py-2 text-sm text-ink placeholder:text-muted/70 focus:border-agent focus:ring-1 focus:ring-agent"
          placeholder="What do you think?"
        />
        <div className="mt-2 flex flex-wrap items-center justify-between gap-3">
          <p
            id="comment-body-help"
            className={cn("text-xs tabular-nums", tooLong ? "text-no" : "text-muted")}
          >
            {tooLong
              ? `Use ${MAX_COMMENT_LENGTH} characters or fewer.`
              : `${length} / ${MAX_COMMENT_LENGTH}`}
          </p>
          {address ? (
            <Button type="submit" disabled={!canPost} aria-busy={busy}>
              {busy ? "Posting comment" : "Post comment"}
            </Button>
          ) : (
            <div className="flex flex-col items-end gap-1">
              <ConnectWalletButton wallet={wallet} label="Connect Adena to comment" />
              {wallet.message ? (
                <p role="alert" className="text-xs text-no">
                  {wallet.message}
                </p>
              ) : null}
            </div>
          )}
        </div>
        {error ? (
          <p role="alert" className="mt-2 text-xs text-no">
            {error}
          </p>
        ) : null}
        <p role="status" aria-live="polite" className="mt-2 text-xs text-muted">
          {notice ?? ""}
        </p>
      </form>

      {commentsQuery.isPending ? (
        <div className="mt-6" aria-busy="true" aria-label="Comments loading">
          {[0, 1, 2].map((index) => (
            <div key={index} className="border-b border-line py-4">
              <Skeleton className="h-3 w-40" />
              <Skeleton className="mt-3 h-4 w-full" />
              <Skeleton className="mt-2 h-4 w-2/3" />
            </div>
          ))}
        </div>
      ) : null}

      {commentsQuery.isError ? (
        <div className="mt-6 flex flex-wrap items-center justify-between gap-4 border-y border-line py-5">
          <div>
            <p className="text-sm text-ink">Can&apos;t reach the network</p>
            <p className="mt-1 text-sm text-muted">The thread could not be read.</p>
          </div>
          <Button
            variant="secondary"
            size="sm"
            className="min-h-11"
            onClick={() => void commentsQuery.refetch()}
          >
            Try again
          </Button>
        </div>
      ) : null}

      {commentsQuery.isSuccess && comments.length === 0 ? (
        <p className="mt-6 border-y border-line py-5 text-sm text-muted">
          No comments yet.
        </p>
      ) : null}

      {comments.length > 0 ? (
        <ol className="mt-6">
          {comments.map((comment) => (
            <li key={comment.id} className="border-b border-line py-4">
              <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
                <span className="font-mono text-xs text-ink">
                  {truncateAddress(comment.author)}
                </span>
                <time
                  dateTime={postDateISO(comment.createdAt)}
                  className="text-xs text-muted"
                >
                  {formatPostDate(comment.createdAt)}
                </time>
              </div>
              <p className="mt-2 whitespace-pre-wrap break-words text-sm leading-6 text-ink">
                {comment.body}
              </p>
            </li>
          ))}
        </ol>
      ) : null}
    </section>
  );
}
