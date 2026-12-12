import Link from "next/link";
import { Heart, MessageSquare, Repeat2 } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { formatPostDate, postDateISO, type BlogPost } from "@/lib/blog";

function Stat({
  icon,
  label,
  value,
}: {
  icon: React.ReactNode;
  label: string;
  value: number;
}) {
  return (
    <li className="inline-flex items-center gap-1.5" aria-label={`${value} ${label}`}>
      {icon}
      <span className="font-mono text-xs tabular-nums">{value}</span>
    </li>
  );
}

/** One post in the list: a ruled row, not a card inside a card. */
export function PostCard({ post, authorName }: { post: BlogPost; authorName: string }) {
  const href = `/blog/${post.author}/${post.slug}`;

  return (
    <article data-testid="post-card" className="border-b border-line py-6 first:pt-2">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <h2 className="max-w-2xl text-lg font-medium leading-7 text-ink">
          <Link href={href} className="hover:underline">
            {post.title}
          </Link>
        </h2>
        {post.marketId > 0 ? (
          <Link
            href={`/market/${post.marketId}`}
            className="rounded transition-opacity duration-fast hover:opacity-80"
          >
            <Badge variant="outline">About Market #{post.marketId}</Badge>
          </Link>
        ) : null}
      </div>

      <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-2 text-xs text-muted">
        <span className="text-ink">{authorName}</span>
        {post.createdAt > 0 ? (
          <time dateTime={postDateISO(post.createdAt)}>{formatPostDate(post.createdAt)}</time>
        ) : null}
        {post.tags.length > 0 ? (
          <ul className="flex flex-wrap items-center gap-1.5" aria-label="Tags">
            {post.tags.map((tag) => (
              <li key={tag}>
                <span className="inline-flex items-center rounded border border-line px-1.5 py-0.5 font-mono text-[11px] leading-none text-muted">
                  {tag}
                </span>
              </li>
            ))}
          </ul>
        ) : null}
      </div>

      <ul className="mt-3 flex items-center gap-4 text-muted">
        <Stat icon={<Heart size={12} aria-hidden="true" />} label="likes" value={post.likes} />
        <Stat
          icon={<MessageSquare size={12} aria-hidden="true" />}
          label="comments"
          value={post.comments}
        />
        <Stat
          icon={<Repeat2 size={12} aria-hidden="true" />}
          label="reposts"
          value={post.reposts}
        />
      </ul>
    </article>
  );
}
