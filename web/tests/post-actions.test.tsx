import type { ReactNode } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { PostActions } from "@/components/blog/PostActions";
import { RelatedPosts } from "@/components/blog/RelatedPosts";
import { config } from "@/lib/config";

const AUTHOR = "g1jg8mtutu9khhfwc4nxmuhcpftf0pajdhfvsqf5";
const SLUG = "why-markets-work";

const chain = vi.hoisted(() => ({
  evaluateExpression: vi.fn(),
  doContract: vi.fn(),
  getAccount: vi.fn(),
}));

vi.mock("@gnolang/gno-js-client", () => ({
  GnoJSONRPCProvider: {
    create: async () => ({ evaluateExpression: chain.evaluateExpression }),
  },
}));

const wallet = vi.hoisted(() => ({
  current: {} as Record<string, unknown>,
}));

vi.mock("@/hooks/use-adena", () => ({
  useAdena: () => wallet.current,
  getAdenaApi: () => ({ GetAccount: chain.getAccount, DoContract: chain.doContract }),
  ensureOnyxNetwork: async () => "onyx-1",
  extractTxHash: () => "ABC123",
}));

type PostFields = {
  author: string;
  slug: string;
  title: string;
  marketId: string;
  createdAt: number;
  likes: number;
  comments: number;
  reposts: number;
};

function postJSON(overrides: Partial<PostFields> = {}): string {
  const post: PostFields = {
    author: AUTHOR,
    slug: SLUG,
    title: "Why markets work",
    marketId: "7",
    createdAt: 1_780_000_000,
    likes: 2,
    comments: 1,
    reposts: 0,
    ...overrides,
  };
  return JSON.stringify({
    ...post,
    tags: "",
    body: "The post body",
    marketId: post.marketId,
    createdAt: String(post.createdAt),
    updatedAt: String(post.createdAt),
  });
}

function walletState(overrides: Record<string, unknown> = {}) {
  return {
    status: "connected",
    address: AUTHOR,
    balanceUgnot: null,
    chainId: "onyx-1",
    message: null,
    connect: vi.fn(async () => undefined),
    ...overrides,
  };
}

function wrapper({ children }: { children: ReactNode }) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return <QueryClientProvider client={client}>{children}</QueryClientProvider>;
}

function renderActions() {
  return render(<PostActions author={AUTHOR} slug={SLUG} />, { wrapper });
}

beforeEach(() => {
  wallet.current = walletState();
  chain.evaluateExpression.mockReset();
  chain.doContract.mockReset();
  chain.getAccount.mockReset();
  chain.getAccount.mockResolvedValue({
    status: "success",
    code: 0,
    data: { address: AUTHOR },
  });
  chain.doContract.mockResolvedValue({
    status: "success",
    code: 0,
    data: { hash: "ABC123" },
  });
});

describe("post actions", () => {
  it("shows the on-chain counts and a connect hint without a wallet", async () => {
    wallet.current = walletState({ status: "disconnected", address: null });
    chain.evaluateExpression.mockResolvedValue(postJSON({ likes: 2, comments: 1, reposts: 0 }));
    renderActions();

    expect(await screen.findByText("2 likes")).toBeInTheDocument();
    expect(await screen.findByText("1 comment")).toBeInTheDocument();
    expect(await screen.findByText("0 reposts")).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Connect Adena to like or repost" }),
    ).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Connect Adena to like or repost" }));
    expect(wallet.current.connect).toHaveBeenCalledOnce();
  });

  it("likes a post through Adena and refreshes the count", async () => {
    chain.evaluateExpression
      .mockResolvedValueOnce(postJSON({ likes: 2 }))
      .mockResolvedValue(postJSON({ likes: 3 }));
    renderActions();

    fireEvent.click(await screen.findByRole("button", { name: /^Like/ }));

    await waitFor(() => expect(chain.doContract).toHaveBeenCalledOnce());
    const envelope = chain.doContract.mock.calls[0][0];
    expect(envelope.messages[0].value).toMatchObject({
      caller: AUTHOR,
      pkg_path: config.blogRealmPath,
      func: "Like",
      args: [AUTHOR, SLUG],
    });
    expect(await screen.findByRole("button", { name: /^Unlike/ })).toHaveTextContent("3");
  });

  it("unlikes after a like in the same visit", async () => {
    chain.evaluateExpression.mockResolvedValue(postJSON());
    renderActions();

    fireEvent.click(await screen.findByRole("button", { name: /^Like/ }));
    await waitFor(() => expect(chain.doContract).toHaveBeenCalledTimes(1));
    fireEvent.click(await screen.findByRole("button", { name: /^Unlike/ }));
    await waitFor(() => expect(chain.doContract).toHaveBeenCalledTimes(2));
    expect(chain.doContract.mock.calls[1][0].messages[0].value.func).toBe("Unlike");
  });

  it("reposts with a short comment from the dialog", async () => {
    chain.evaluateExpression.mockResolvedValue(postJSON());
    renderActions();

    fireEvent.click(await screen.findByRole("button", { name: /^Repost/ }));
    const dialog = screen.getByRole("dialog", { name: "Repost this post" });
    fireEvent.change(within(dialog).getByLabelText("Repost comment (optional)"), {
      target: { value: "  Worth a read  " },
    });
    fireEvent.click(within(dialog).getByRole("button", { name: "Repost" }));

    await waitFor(() => expect(chain.doContract).toHaveBeenCalledOnce());
    expect(chain.doContract.mock.calls[0][0].messages[0].value).toMatchObject({
      func: "Repost",
      args: [AUTHOR, SLUG, "Worth a read"],
    });
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    expect(await screen.findByRole("button", { name: /Reposted/ })).toBeDisabled();
  });

  it("keeps a repost comment inside the realm's 500-rune limit", async () => {
    chain.evaluateExpression.mockResolvedValue(postJSON());
    renderActions();

    fireEvent.click(await screen.findByRole("button", { name: /^Repost/ }));
    const dialog = screen.getByRole("dialog", { name: "Repost this post" });
    fireEvent.change(within(dialog).getByLabelText("Repost comment (optional)"), {
      target: { value: "a".repeat(501) },
    });

    expect(within(dialog).getByText("Use 500 characters or fewer.")).toBeInTheDocument();
    expect(within(dialog).getByRole("button", { name: "Repost" })).toBeDisabled();
  });

  it("shows the chain's own error when a write fails", async () => {
    chain.evaluateExpression.mockResolvedValue(postJSON());
    chain.doContract.mockResolvedValue({
      status: "failure",
      code: 1,
      message: "post not found",
      data: null,
    });
    renderActions();

    fireEvent.click(await screen.findByRole("button", { name: /^Like/ }));

    expect(await screen.findByRole("alert")).toHaveTextContent("post not found");
  });

  it("disables the action while the wallet is signing", async () => {
    chain.evaluateExpression.mockResolvedValue(postJSON());
    chain.doContract.mockImplementation(() => new Promise(() => undefined));
    renderActions();

    fireEvent.click(await screen.findByRole("button", { name: /^Like/ }));

    expect(await screen.findByRole("button", { name: /Liking/ })).toBeDisabled();
  });
});

describe("related posts", () => {
  function listJSON(posts: Array<Partial<PostFields>>): string {
    return JSON.stringify({
      posts: posts.map((entry) => {
        const base: PostFields = {
          author: AUTHOR,
          slug: "a-post",
          title: "A post",
          marketId: "7",
          createdAt: 1_780_000_000,
          likes: 0,
          comments: 0,
          reposts: 0,
          ...entry,
        };
        return {
          ...base,
          tags: "",
          createdAt: String(base.createdAt),
          updatedAt: String(base.createdAt),
        };
      }),
    });
  }

  it("lists only the posts attached to the market", async () => {
    chain.evaluateExpression.mockResolvedValue(
      listJSON([
        { title: "Market seven post", marketId: "7", likes: 4 },
        { title: "Another market post", marketId: "8", slug: "other" },
        { title: "Untied post", marketId: "0", slug: "untied" },
      ]),
    );

    render(<RelatedPosts marketId="7" />, { wrapper });

    expect(await screen.findByText("Market seven post")).toBeInTheDocument();
    expect(screen.getByText("4")).toBeInTheDocument();
    expect(screen.queryByText("Another market post")).not.toBeInTheDocument();
    expect(screen.queryByText("Untied post")).not.toBeInTheDocument();
  });

  it("renders nothing when no post is attached", async () => {
    chain.evaluateExpression.mockResolvedValue(listJSON([{ marketId: "8" }]));

    const { container } = render(<RelatedPosts marketId="7" />, { wrapper });

    await waitFor(() => expect(chain.evaluateExpression).toHaveBeenCalled());
    await waitFor(() => expect(container).toBeEmptyDOMElement());
  });

  it("says so when the newest page is full and more may exist", async () => {
    chain.evaluateExpression.mockResolvedValue(
      listJSON(
        Array.from({ length: 100 }, (_, index) => ({
          slug: `post-${index}`,
          title: `Post ${index}`,
          marketId: index === 0 ? "7" : "8",
        })),
      ),
    );

    render(<RelatedPosts marketId="7" />, { wrapper });

    expect(await screen.findByText("Post 0")).toBeInTheDocument();
    expect(screen.getByText("Matches come from the 100 newest posts.")).toBeInTheDocument();
  });
});
