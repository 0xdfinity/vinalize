import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  BlogViewError,
  blogUrlTransform,
  blogViewExpressions,
  clearAuthorNameCache,
  DEFAULT_IPFS_GATEWAY,
  fetchPosts,
  formatPostDate,
  ipfsGateway,
  mapComments,
  mapPost,
  mapPosts,
  markdownSanitizeSchema,
  parseNameResult,
  postDateISO,
  postMarkdownProps,
  resolveAuthorName,
  resolveIpfsUrl,
} from "@/lib/blog";

const sdk = vi.hoisted(() => ({ evaluateExpression: vi.fn() }));

vi.mock("@gnolang/gno-js-client", () => ({
  GnoJSONRPCProvider: {
    create: async () => ({ evaluateExpression: sdk.evaluateExpression }),
  },
}));

const AUTHOR = "g1jg8mtutu9khhfwc4nxmuhcpftf0pajdhfvsqf5";
const OTHER = "g15m4r7j2udel0ayxnvg77e5gesqjvqs4rna8plc";

function postRecord(over: Record<string, unknown> = {}) {
  return {
    author: AUTHOR,
    slug: "hello-chain",
    title: "Hello from the chain",
    tags: "gno,blog",
    marketId: "7",
    createdAt: "1765152000",
    updatedAt: "1765152000",
    likes: 3,
    comments: 1,
    reposts: 0,
    ...over,
  };
}

beforeEach(() => {
  clearAuthorNameCache();
  sdk.evaluateExpression.mockReset();
});

describe("blog post mapping", () => {
  it("maps the list view, splitting tags and reading string numbers", () => {
    const posts = mapPosts({ posts: [postRecord()] });

    expect(posts).toHaveLength(1);
    expect(posts[0]).toMatchObject({
      author: AUTHOR,
      slug: "hello-chain",
      title: "Hello from the chain",
      tags: ["gno", "blog"],
      marketId: 7,
      createdAt: 1765152000,
      likes: 3,
      comments: 1,
      reposts: 0,
      body: null,
    });
  });

  it("maps the detail view with its body and the literal null miss", () => {
    expect(mapPost({ ...postRecord(), body: "# Title\n\nBody" })?.body).toBe("# Title\n\nBody");
    expect(mapPost(null)).toBeNull();
  });

  it("keeps an untitled-free post strict: malformed records throw", () => {
    expect(() => mapPosts({ posts: [postRecord({ title: "" })] })).toThrow(BlogViewError);
    expect(() => mapPosts({ posts: [postRecord({ author: "not-an-address" })] })).toThrow(
      BlogViewError,
    );
    expect(() => mapPosts({ posts: [postRecord({ slug: "Bad Slug" })] })).toThrow(BlogViewError);
    expect(() => mapPosts({ posts: [postRecord({ likes: -1 })] })).toThrow(BlogViewError);
    expect(() => mapPosts({ posts: [postRecord({ createdAt: "soon" })] })).toThrow(BlogViewError);
    expect(() => mapPosts({})).toThrow(BlogViewError);
  });

  it("normalizes a tag array and drops duplicates", () => {
    expect(mapPosts({ posts: [postRecord({ tags: ["Gno", " gno ", "blog"] })] })[0].tags).toEqual([
      "gno",
      "blog",
    ]);
  });

  it("maps comments with string ids", () => {
    expect(
      mapComments({
        comments: [{ id: "12", author: AUTHOR, body: "Nice", createdAt: "1765152000" }],
      }),
    ).toEqual([{ id: "12", author: AUTHOR, body: "Nice", createdAt: 1765152000 }]);
    expect(() => mapComments({ comments: [{ id: "x" }] })).toThrow(BlogViewError);
  });
});

describe("blog view expressions", () => {
  it("builds the bounded listing call", () => {
    expect(blogViewExpressions.posts()).toBe("GetPostsJSON(20, 0)");
    expect(blogViewExpressions.posts(500, -3)).toBe("GetPostsJSON(100, 0)");
  });

  it("quotes validated identifiers and refuses injected ones", () => {
    expect(blogViewExpressions.post(AUTHOR, "hello-chain")).toBe(
      `GetPostJSON("${AUTHOR}", "hello-chain")`,
    );
    expect(() => blogViewExpressions.post('g1"bad', "hello-chain")).toThrow(BlogViewError);
    expect(() => blogViewExpressions.post(AUTHOR, "hello:chain")).toThrow(BlogViewError);
    expect(() => blogViewExpressions.comments(AUTHOR, "UPPER")).toThrow(BlogViewError);
  });

  it("reads the listing through the deployed realm", async () => {
    sdk.evaluateExpression.mockResolvedValue(`("{\\"posts\\":[]}" string)`);
    await expect(fetchPosts(5, 0)).resolves.toEqual([]);
    expect(sdk.evaluateExpression).toHaveBeenCalledWith(
      expect.stringContaining("/blog"),
      "GetPostsJSON(5, 0)",
    );
  });
});

describe("author names", () => {
  it("parses the typed string result and falls back on anything else", () => {
    expect(parseNameResult('("test1" string)')).toBe("test1");
    expect(parseNameResult('"test1"')).toBe("test1");
    expect(parseNameResult("plain")).toBe("plain");
    expect(parseNameResult("")).toBeNull();
    expect(parseNameResult("(42 int)")).toBeNull();
  });

  it("resolves once per address and caches the hit", async () => {
    sdk.evaluateExpression.mockResolvedValue('("test1" string)');

    await expect(resolveAuthorName(AUTHOR)).resolves.toBe("test1");
    await expect(resolveAuthorName(AUTHOR)).resolves.toBe("test1");
    expect(sdk.evaluateExpression).toHaveBeenCalledTimes(1);
    expect(sdk.evaluateExpression).toHaveBeenCalledWith(
      "gno.land/r/sys/users",
      `ResolveAddress("${AUTHOR}").Name()`,
    );
  });

  it("caches a miss so an unknown name is not re-read", async () => {
    sdk.evaluateExpression.mockRejectedValue(new Error("VM panic"));

    await expect(resolveAuthorName(OTHER)).resolves.toBeNull();
    await expect(resolveAuthorName(OTHER)).resolves.toBeNull();
    expect(sdk.evaluateExpression).toHaveBeenCalledTimes(1);
  });

  it("never reads the registry for a malformed address", async () => {
    await expect(resolveAuthorName("not-an-address")).resolves.toBeNull();
    expect(sdk.evaluateExpression).not.toHaveBeenCalled();
  });
});

describe("ipfs rendering", () => {
  it("rewrites only ipfs sources, for rendering", () => {
    expect(resolveIpfsUrl("ipfs://bafyabc/cover.png")).toBe(
      `${DEFAULT_IPFS_GATEWAY}bafyabc/cover.png`,
    );
    expect(resolveIpfsUrl("ipfs://ipfs/bafyabc")).toBe(`${DEFAULT_IPFS_GATEWAY}bafyabc`);
    expect(resolveIpfsUrl("https://example.com/a.png")).toBe("https://example.com/a.png");
    expect(resolveIpfsUrl("")).toBe("");
  });

  it("honors the configured gateway and normalizes its slash", () => {
    const previous = process.env.NEXT_PUBLIC_IPFS_GATEWAY;
    process.env.NEXT_PUBLIC_IPFS_GATEWAY = "https://gateway.example/ipfs";
    try {
      expect(ipfsGateway()).toBe("https://gateway.example/ipfs/");
      expect(resolveIpfsUrl("ipfs://bafyabc")).toBe("https://gateway.example/ipfs/bafyabc");
    } finally {
      if (previous === undefined) {
        delete process.env.NEXT_PUBLIC_IPFS_GATEWAY;
      } else {
        process.env.NEXT_PUBLIC_IPFS_GATEWAY = previous;
      }
    }
  });
});

describe("markdown rendering contract", () => {
  it("allows ipfs through sanitize and rewrites it before rendering", () => {
    expect(markdownSanitizeSchema.protocols?.src).toContain("ipfs");
    expect(markdownSanitizeSchema.protocols?.href).toContain("ipfs");
    expect(blogUrlTransform("ipfs://bafyabc")).toBe(`${DEFAULT_IPFS_GATEWAY}bafyabc`);
    expect(blogUrlTransform("https://example.com")).toBe("https://example.com");
    expect(blogUrlTransform("javascript:alert(1)")).toBe("");
  });

  it("ships the sanitize plugin as the only rehype pass", () => {
    expect(postMarkdownProps.rehypePlugins).toHaveLength(1);
    expect(postMarkdownProps.urlTransform).toBe(blogUrlTransform);
  });
});

describe("post dates", () => {
  it("formats chain seconds as a stable UTC date", () => {
    expect(formatPostDate(1765152000)).toBe("Dec 8, 2025");
    expect(postDateISO(1765152000)).toBe("2025-12-08T00:00:00.000Z");
  });

  it("names a missing timestamp instead of inventing one", () => {
    expect(formatPostDate(0)).toBe("Unknown date");
    expect(postDateISO(0)).toBe("");
  });
});
