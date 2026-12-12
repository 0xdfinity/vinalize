"use client";

import { Suspense } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Editor } from "@/components/blog/Editor";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { ensureOnyxNetwork, extractTxHash, getAdenaApi, useAdena } from "@/hooks/use-adena";
import { useMarkets } from "@/hooks/use-markets";
import { ADDRESS_FORMAT, config } from "@/lib/config";
import { USER_MESSAGES } from "@/lib/errors";
import {
  blogCallEnvelope,
  buildPostArgs,
  isValidSlug,
  readBlogPost,
  type BlogDraft,
  type BlogPost,
  type BlogWrite,
} from "@/lib/blog-write";

function parseEditTarget(value: string | null): { author: string; slug: string } | null {
  if (!value) {
    return null;
  }
  const colon = value.indexOf(":");
  if (colon <= 0) {
    return null;
  }
  const author = value.slice(0, colon).trim();
  const slug = value.slice(colon + 1).trim();
  return ADDRESS_FORMAT.test(author) && isValidSlug(slug) ? { author, slug } : null;
}

function WriteScreen() {
  const search = useSearchParams();
  const wallet = useAdena();
  const queryClient = useQueryClient();
  const marketsQuery = useMarkets();
  const editTarget = parseEditTarget(search.get("edit"));
  const marketParam = search.get("marketID") ?? "";
  const initialMarketID = /^[0-9]+$/.test(marketParam) ? marketParam : "";
  const editing = editTarget !== null;

  const editQuery = useQuery<BlogPost | null>({
    queryKey: ["blog-post", editTarget?.author ?? "", editTarget?.slug ?? ""],
    enabled: editing,
    retry: 1,
    queryFn: async () =>
      editTarget ? readBlogPost(editTarget.author, editTarget.slug) : null,
  });

  /**
   * The blog realm is not the market realm, and the shared wallet hook always
   * sends to the market realm, so the envelope is built here with the blog
   * path while keeping the same network and account checks.
   */
  async function sendBlogWrite(write: BlogWrite) {
    const adena = getAdenaApi();
    if (!adena || !wallet.address) {
      throw new Error("Connect Adena to write.");
    }
    await ensureOnyxNetwork(adena);
    const account = await adena.GetAccount();
    if (account.status !== "success" || account.code !== 0 || !account.data) {
      throw new Error("Wallet response unavailable");
    }
    if (account.data.chainId !== undefined && account.data.chainId !== config.chainId) {
      throw new Error(USER_MESSAGES.network);
    }
    if (account.data.address !== wallet.address) {
      throw new Error(USER_MESSAGES.account);
    }
    const response = await adena.DoContract(blogCallEnvelope(wallet.address, write));
    if (response.status !== "success" || response.code !== 0) {
      // The realm's own panic message is the useful one; never replace it.
      throw new Error(response.message || "Transaction failed");
    }
    const hash = extractTxHash(response);
    if (!hash) {
      throw new Error("Transaction response unavailable");
    }
    return { hash };
  }

  async function submitDraft(draft: BlogDraft) {
    const write: BlogWrite = editing
      ? { func: "Edit", args: buildPostArgs(draft) }
      : { func: "Publish", args: buildPostArgs(draft) };
    const result = await sendBlogWrite(write);
    void wallet.refreshBalance();
    await queryClient.invalidateQueries({
      predicate: (query) => String(query.queryKey[0] ?? "").startsWith("blog"),
    });
    return result;
  }

  function connect() {
    wallet.connect().catch(() => undefined);
  }

  return (
    <div className="mx-auto w-full max-w-4xl">
      <header className="border-b border-line pb-5">
        <p className="text-xs uppercase tracking-wide text-muted">Vinalize blog</p>
        <h1 className="mt-1 text-2xl font-semibold leading-8 tracking-tight text-ink">
          {editing ? "Edit post" : "Write a post"}
        </h1>
        <p className="mt-2 max-w-2xl text-sm text-muted">
          {editing
            ? "Change the title, tags, body or linked market. The slug is the post's identity and stays."
            : "Your wallet signs it and the realm stores it. Only the title and body are required."}
        </p>
      </header>

      {wallet.status === "checking" ? (
        <p className="py-10 text-sm text-muted">Looking for Adena…</p>
      ) : wallet.status !== "connected" ? (
        <section aria-labelledby="connect-heading" className="max-w-xl border-b border-line py-12">
          <h2 id="connect-heading" className="text-xl font-medium text-ink">
            Connect Adena to write
          </h2>
          <p className="mt-1 text-sm text-muted">
            Your wallet is the author, and it pays the storage deposit the realm locks.
          </p>
          <Button className="mt-4" onClick={connect}>
            Connect Adena
          </Button>
          {wallet.message ? <p className="mt-2 text-xs text-no">{wallet.message}</p> : null}
        </section>
      ) : editing && editTarget && wallet.address !== editTarget.author ? (
        <section className="py-12">
          <h2 className="text-xl font-medium text-ink">This post belongs to another wallet</h2>
          <p className="mt-1 text-sm text-muted">Only its author can edit it. You can read it instead.</p>
          <Link
            href={`/blog/${editTarget.author}/${editTarget.slug}`}
            className="mt-4 inline-flex text-sm text-yes hover:underline"
          >
            Read the post
          </Link>
        </section>
      ) : editing && editQuery.isPending ? (
        <div className="space-y-4 py-8" aria-busy="true">
          <Skeleton className="h-6 w-1/2" />
          <Skeleton className="h-10 w-full" />
          <Skeleton className="h-64 w-full" />
        </div>
      ) : editing && editQuery.isError ? (
        <section className="py-12">
          <h2 className="text-xl font-medium text-ink">Can&apos;t read that post right now</h2>
          <p className="mt-1 text-sm text-muted">The chain did not answer. Try again in a moment.</p>
          <Button variant="secondary" className="mt-4" onClick={() => void editQuery.refetch()}>
            Try again
          </Button>
        </section>
      ) : editing && !editQuery.data ? (
        <section className="py-12">
          <h2 className="text-xl font-medium text-ink">Post not found</h2>
          <p className="mt-1 text-sm text-muted">No post at that author and slug.</p>
          <Link href="/blog/write" className="mt-4 inline-flex text-sm text-yes hover:underline">
            Write a new post
          </Link>
        </section>
      ) : (
        <div className="py-6">
          <Editor
            key={editTarget ? `${editTarget.author}:${editTarget.slug}` : `new:${initialMarketID}`}
            wallet={wallet}
            mode={editing ? "edit" : "create"}
            initialPost={editTarget ? (editQuery.data ?? null) : null}
            initialMarketID={initialMarketID}
            markets={marketsQuery.data ?? []}
            marketsStatus={
              marketsQuery.isPending ? "loading" : marketsQuery.isError ? "error" : "ready"
            }
            onSubmit={submitDraft}
          />
        </div>
      )}
    </div>
  );
}

export default function WritePage() {
  return (
    <Suspense fallback={<p className="py-12 text-sm text-muted">Loading the editor…</p>}>
      <WriteScreen />
    </Suspense>
  );
}
