import type { ReactNode } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { CommentThread } from "@/components/blog/CommentThread";
import { truncateAddress } from "@/lib/format";

const AUTHOR = "g1jg8mtutu9khhfwc4nxmuhcpftf0pajdhfvsqf5";
const SLUG = "why-markets-work";
const CREATED_AT = 1_780_000_000;

type CommentFields = { id: string; author: string; body: string; createdAt: number };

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

function commentsJSON(comments: CommentFields[]): string {
  return JSON.stringify({
    comments: comments.map((comment) => ({
      ...comment,
      createdAt: String(comment.createdAt),
    })),
  });
}

let thread: CommentFields[] = [];

function renderThread() {
  return render(<CommentThread author={AUTHOR} slug={SLUG} />, { wrapper });
}

beforeEach(() => {
  wallet.current = walletState();
  thread = [
    { id: "3", author: AUTHOR, body: "Newest thought", createdAt: CREATED_AT },
    {
      id: "2",
      author: "g1103lx8v5figrpaq24adfcrgvjpe3nq493sq8l5",
      body: "Older thought",
      createdAt: CREATED_AT - 3600,
    },
  ];
  chain.evaluateExpression.mockReset();
  chain.evaluateExpression.mockImplementation(async (_path: string, expression: string) => {
    if (expression.startsWith("GetCommentsJSON(")) {
      return commentsJSON(thread);
    }
    if (expression.startsWith("GetPostJSON(")) {
      return JSON.stringify({
        author: AUTHOR,
        slug: SLUG,
        title: "Why markets work",
        tags: "",
        marketId: "7",
        createdAt: String(CREATED_AT),
        updatedAt: String(CREATED_AT),
        likes: 1,
        comments: thread.length,
        reposts: 0,
      });
    }
    throw new Error(`Unexpected expression: ${expression}`);
  });
  chain.doContract.mockReset();
  chain.doContract.mockResolvedValue({
    status: "success",
    code: 0,
    data: { hash: "ABC123" },
  });
  chain.getAccount.mockReset();
  chain.getAccount.mockResolvedValue({
    status: "success",
    code: 0,
    data: { address: AUTHOR },
  });
});

describe("comment thread", () => {
  it("lists the newest comments with a short address, a date and plain text", async () => {
    thread = [
      {
        id: "3",
        author: AUTHOR,
        body: '<img src=x onerror="alert(1)">',
        createdAt: CREATED_AT,
      },
    ];
    const { container } = renderThread();

    expect(await screen.findByText('<img src=x onerror="alert(1)">')).toBeInTheDocument();
    expect(screen.getByText(truncateAddress(AUTHOR))).toBeInTheDocument();
    const time = container.querySelector("time");
    expect(time?.getAttribute("dateTime")).toBe(new Date(CREATED_AT * 1000).toISOString());
    expect(container.querySelector("img")).toBeNull();
  });

  it("says the thread is empty instead of showing a blank block", async () => {
    thread = [];
    renderThread();

    expect(
      await screen.findByText("No comments yet."),
    ).toBeInTheDocument();
  });

  it("offers a retry when the thread cannot be read", async () => {
    chain.evaluateExpression.mockRejectedValue(new Error("network down"));
    renderThread();

    // The hook retries once before it reports the error.
    expect(
      await screen.findByText("Can't reach the network", {}, { timeout: 5000 }),
    ).toBeInTheDocument();

    chain.evaluateExpression.mockImplementation(async () => commentsJSON(thread));
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));

    expect(await screen.findByText("Newest thought")).toBeInTheDocument();
  });

  it("asks for a wallet instead of offering a dead post button", async () => {
    wallet.current = walletState({ status: "disconnected", address: null });
    renderThread();

    expect(await screen.findByLabelText("Add a comment")).toBeEnabled();
    expect(screen.queryByRole("button", { name: "Post comment" })).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Connect Adena to comment" }));
    expect(wallet.current.connect).toHaveBeenCalledOnce();
  });

  it("holds the submit until the comment is 1-2000 characters", async () => {
    renderThread();

    const field = await screen.findByLabelText("Add a comment");
    const submit = () => screen.getByRole("button", { name: /Post comment/ });
    expect(submit()).toBeDisabled();

    fireEvent.change(field, { target: { value: "a".repeat(2001) } });
    expect(screen.getByText("Use 2000 characters or fewer.")).toBeInTheDocument();
    expect(submit()).toBeDisabled();

    fireEvent.change(field, { target: { value: "a".repeat(2000) } });
    expect(submit()).toBeEnabled();

    fireEvent.change(field, { target: { value: "   " } });
    expect(submit()).toBeDisabled();
  });

  it("posts a comment, clears the draft and shows the new comment", async () => {
    renderThread();
    const field = await screen.findByLabelText("Add a comment");

    fireEvent.change(field, { target: { value: "  Nice post  " } });
    // The chain keeps the comment, so the refetch after the write sees it.
    thread = [
      { id: "4", author: AUTHOR, body: "Nice post", createdAt: CREATED_AT + 60 },
      ...thread,
    ];
    fireEvent.click(screen.getByRole("button", { name: "Post comment" }));

    await waitFor(() => expect(chain.doContract).toHaveBeenCalledOnce());
    expect(chain.doContract.mock.calls[0][0].messages[0].value).toMatchObject({
      func: "Comment",
      args: [AUTHOR, SLUG, "Nice post"],
    });
    expect(await screen.findByText("Comment posted.")).toBeInTheDocument();
    expect(field).toHaveValue("");
    expect(await screen.findByText("Nice post")).toBeInTheDocument();
  });

  it("keeps the draft and shows the chain error when the write fails", async () => {
    chain.doContract.mockResolvedValue({
      status: "failure",
      code: 1,
      message: "invalid comment",
      data: null,
    });
    renderThread();

    const field = await screen.findByLabelText("Add a comment");
    fireEvent.change(field, { target: { value: "Still here" } });
    fireEvent.click(screen.getByRole("button", { name: "Post comment" }));

    expect(await screen.findByRole("alert")).toHaveTextContent("invalid comment");
    expect(field).toHaveValue("Still here");
  });
});
