import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import BlogPage from "@/app/blog/page";
import BlogPostPage from "@/app/blog/[author]/[slug]/page";
import type { BlogComment, BlogPost } from "@/lib/blog";
import { truncateAddress } from "@/lib/format";

const AUTHOR = "g1jg8mtutu9khhfwc4nxmuhcpftf0pajdhfvsqf5";
const OTHER = "g15m4r7j2udel0ayxnvg77e5gesqjvqs4rna8plc";

const mocks = vi.hoisted(() => ({
  fetchPosts: vi.fn(),
  fetchPost: vi.fn(),
  fetchComments: vi.fn(),
  useAuthorNames: vi.fn(),
  useParams: vi.fn(),
  useRouter: vi.fn(),
  push: vi.fn(),
  useAdena: vi.fn(),
  writeBlogCall: vi.fn(),
}));

vi.mock("@/lib/blog", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/blog")>();
  return {
    ...actual,
    fetchPosts: mocks.fetchPosts,
    fetchPost: mocks.fetchPost,
    fetchComments: mocks.fetchComments,
    useAuthorNames: mocks.useAuthorNames,
  };
});
// The real components render; only the signed chain call is stubbed.
vi.mock("@/components/blog/PostActions", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/components/blog/PostActions")>();
  return { ...actual, writeBlogCall: mocks.writeBlogCall };
});
vi.mock("next/navigation", () => ({ useParams: mocks.useParams, useRouter: mocks.useRouter }));
vi.mock("@/hooks/use-adena", () => ({ useAdena: mocks.useAdena }));

function makePost(over: Partial<BlogPost> = {}): BlogPost {
  return {
    author: AUTHOR,
    slug: "hello-chain",
    title: "Hello from the chain",
    tags: ["gno", "blog"],
    marketId: 7,
    createdAt: 1765152000,
    updatedAt: 1765152000,
    likes: 3,
    comments: 1,
    reposts: 0,
    body: "# Heading\n\nBody text",
    ...over,
  };
}

function makeComment(over: Partial<BlogComment> = {}): BlogComment {
  return {
    id: "1",
    author: OTHER,
    body: "Good read",
    createdAt: 1765152000,
    ...over,
  };
}

function renderPage(ui: React.ReactElement) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(<QueryClientProvider client={client}>{ui}</QueryClientProvider>);
}

beforeEach(() => {
  mocks.fetchPosts.mockReset();
  mocks.fetchPost.mockReset();
  mocks.fetchComments.mockReset();
  mocks.useAuthorNames.mockReset();
  mocks.useRouter.mockReset();
  mocks.push.mockReset();
  mocks.useAdena.mockReset();
  mocks.writeBlogCall.mockReset();
  mocks.useParams.mockReturnValue({ author: AUTHOR, slug: "hello-chain" });
  mocks.useRouter.mockReturnValue({ push: mocks.push });
  mocks.useAdena.mockReturnValue({ status: "disconnected", address: null });
  mocks.useAuthorNames.mockReturnValue(new Map([[AUTHOR, "test1"], [OTHER, "test2"]]));
  mocks.fetchComments.mockResolvedValue([]);
});

describe("blog list page", () => {
  it("renders post cards with the author name, date, tags and counters", async () => {
    mocks.fetchPosts.mockResolvedValue([makePost()]);
    renderPage(<BlogPage />);

    expect(await screen.findByRole("link", { name: "Hello from the chain" })).toHaveAttribute(
      "href",
      `/blog/${AUTHOR}/hello-chain`,
    );
    expect(screen.getByText("test1")).toBeInTheDocument();
    expect(screen.getByText("Dec 8, 2025")).toBeInTheDocument();
    expect(screen.getByText("gno")).toBeInTheDocument();
    expect(screen.getByLabelText("3 likes")).toBeInTheDocument();
    expect(screen.getByLabelText("1 comments")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "About Market #7" })).toHaveAttribute(
      "href",
      "/market/7",
    );
    expect(screen.getByRole("link", { name: "Write a post" })).toHaveAttribute(
      "href",
      "/blog/write",
    );
  });

  it("offers the first post when the blog is empty", async () => {
    mocks.fetchPosts.mockResolvedValue([]);
    renderPage(<BlogPage />);

    expect(await screen.findByText("No posts yet. Be the first to write.")).toBeInTheDocument();
    const writeLinks = screen.getAllByRole("link", { name: "Write a post" });
    expect(writeLinks.length).toBeGreaterThan(0);
    for (const link of writeLinks) {
      expect(link).toHaveAttribute("href", "/blog/write");
    }
  });

  it("names the failure and retries the read", async () => {
    mocks.fetchPosts.mockRejectedValue(new Error("down"));
    renderPage(<BlogPage />);

    expect(await screen.findByText("Can't reach the network")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Try again" })).toBeInTheDocument();
  });

  it("holds a skeleton while the realm answers", () => {
    mocks.fetchPosts.mockReturnValue(new Promise(() => {}));
    renderPage(<BlogPage />);

    expect(screen.getByLabelText("Loading posts")).toHaveAttribute("aria-busy", "true");
  });
});

describe("blog post page", () => {
  it("renders the post header, sanitized markdown body, social controls and comment thread", async () => {
    mocks.fetchPost.mockResolvedValue(
      makePost({
        body: '# Heading\n\n<script>alert("x")</script>\n\n![cover](ipfs://bafycover.png)\n\n[bad](javascript:alert(1))',
      }),
    );
    mocks.fetchComments.mockResolvedValue([makeComment()]);
    const { container } = renderPage(<BlogPostPage />);

    expect(await screen.findByRole("heading", { level: 1, name: "Hello from the chain" })).toBeInTheDocument();
    expect(screen.getByText(AUTHOR)).toBeInTheDocument();
    expect(screen.getAllByText("Dec 8, 2025").length).toBeGreaterThan(0);
    expect(screen.getByRole("button", { name: "Copy author address" })).toBeInTheDocument();
    expect(screen.getByRole("heading", { level: 2, name: "Heading" })).toBeInTheDocument();
    expect(container.querySelector("script")).toBeNull();
    expect(screen.getByRole("img", { name: "cover" })).toHaveAttribute(
      "src",
      "https://ipfs.io/ipfs/bafycover.png",
    );
    expect(container.querySelector('a[href^="javascript:"]')).toBeNull();
    expect(screen.getByRole("link", { name: /Market #7/ })).toHaveAttribute("href", "/market/7");

    // The real actions row reads its counts from the post view.
    expect(await screen.findByText("3 likes")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "1 comment" })).toHaveAttribute("href", "#comments");
    expect(screen.getByText("0 reposts")).toBeInTheDocument();

    // The real thread lists the comment and offers the composer.
    expect(await screen.findByText("Good read")).toBeInTheDocument();
    expect(screen.getByText(truncateAddress(OTHER))).toBeInTheDocument();
    expect(screen.getByLabelText("Add a comment")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Connect Adena to comment" })).toBeInTheDocument();
  });

  it("shows edit and delete to the author, and the live action buttons", async () => {
    mocks.fetchPost.mockResolvedValue(makePost());
    mocks.useAdena.mockReturnValue({ status: "connected", address: AUTHOR });
    renderPage(<BlogPostPage />);

    const edit = await screen.findByRole("link", { name: /Edit post/ });
    expect(edit).toHaveAttribute("href", `/blog/write?edit=${AUTHOR}:hello-chain`);
    expect(screen.getByRole("button", { name: /Delete post/ })).toBeEnabled();
    expect(screen.getByRole("button", { name: /Like/ })).toBeEnabled();
    expect(screen.getByRole("button", { name: /Repost/ })).toBeEnabled();
  });

  it("keeps edit and delete away from every other viewer", async () => {
    mocks.fetchPost.mockResolvedValue(makePost());
    mocks.useAdena.mockReturnValue({ status: "connected", address: OTHER });
    renderPage(<BlogPostPage />);

    expect(await screen.findByRole("heading", { level: 1, name: "Hello from the chain" })).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: /Edit post/ })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Delete post/ })).not.toBeInTheDocument();
  });

  it("deletes the post after confirmation and returns to the blog", async () => {
    mocks.fetchPost.mockResolvedValue(makePost());
    mocks.useAdena.mockReturnValue({ status: "connected", address: AUTHOR });
    mocks.writeBlogCall.mockResolvedValue("ABCDEF");
    renderPage(<BlogPostPage />);

    fireEvent.click(await screen.findByRole("button", { name: /Delete post/ }));
    const dialog = await screen.findByRole("dialog");
    fireEvent.click(within(dialog).getByRole("button", { name: "Delete post" }));

    await waitFor(() =>
      expect(mocks.writeBlogCall).toHaveBeenCalledWith(AUTHOR, "Delete", ["hello-chain"]),
    );
    await waitFor(() => expect(mocks.push).toHaveBeenCalledWith("/blog"));
  });

  it("keeps the dialog open and shows the chain error when delete fails", async () => {
    mocks.fetchPost.mockResolvedValue(makePost());
    mocks.useAdena.mockReturnValue({ status: "connected", address: AUTHOR });
    mocks.writeBlogCall.mockRejectedValue(new Error("publish.gno: unauthorized"));
    renderPage(<BlogPostPage />);

    fireEvent.click(await screen.findByRole("button", { name: /Delete post/ }));
    const dialog = await screen.findByRole("dialog");
    fireEvent.click(within(dialog).getByRole("button", { name: "Delete post" }));

    expect(await screen.findByRole("alert")).toHaveTextContent("publish.gno: unauthorized");
    expect(screen.getByRole("dialog")).toBeInTheDocument();
    expect(mocks.push).not.toHaveBeenCalled();
  });

  it("says the post does not exist instead of showing an empty page", async () => {
    mocks.fetchPost.mockResolvedValue(null);
    renderPage(<BlogPostPage />);

    expect(await screen.findByText("Post not found")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Back to the blog" })).toHaveAttribute(
      "href",
      "/blog",
    );
  });

  it("names the failure and retries the read", async () => {
    mocks.fetchPost.mockRejectedValue(new Error("down"));
    renderPage(<BlogPostPage />);

    expect(await screen.findByText("Can't reach the network")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Try again" })).toBeInTheDocument();
  });
});
