import { describe, expect, it, vi } from "vitest";
import { config, gnowebRealmUrl } from "@/lib/config";
import {
  BODY_MAX_LENGTH,
  MAX_IMAGE_BYTES,
  absolutePostUrl,
  blogCallEnvelope,
  buildPostArgs,
  estimateStorageUgnot,
  formatTags,
  gnowebPostUrl,
  ipfsToGatewayUrl,
  isValidBody,
  isValidSlug,
  isValidTags,
  markdownImage,
  normalizeSlugInput,
  normalizeTags,
  parseBlogPost,
  parseYouTubeId,
  postPath,
  readBlogPostWith,
  runeCount,
  safeLinkUrl,
  slugify,
  sniffImageType,
  storageWords,
  storedBytes,
  tagIssue,
  uploadBlogImage,
  validateDraft,
  viewGetPostJSON,
  youtubeMarkdown,
  type BlogDraft,
} from "@/lib/blog-write";

const AUTHOR = "g1pymrz428hx9fwat04ahwxe9y9hlvetjw7y0p2t";

function draft(overrides: Partial<BlogDraft> = {}): BlogDraft {
  return {
    slug: "my-first-post",
    title: "My first post",
    tags: "gno, blog",
    body: "This body is long enough for the realm.",
    marketID: "",
    ...overrides,
  };
}

describe("runes and slugs", () => {
  it("counts code points the way Go counts runes", () => {
    expect(runeCount("abc")).toBe(3);
    expect(runeCount("😀")).toBe(1);
    expect(runeCount("é")).toBe(1);
    expect("😀".length).toBe(2);
  });

  it("turns a title into a slug the realm accepts", () => {
    expect(slugify("Hello, Gno World!")).toBe("hello-gno-world");
    expect(slugify("  Crème brûlée  ")).toBe("creme-brulee");
    expect(slugify("---")).toBe("");
    expect(slugify("")).toBe("");
  });

  it("caps a generated slug at 50 characters without a trailing hyphen", () => {
    const slug = slugify(`${"word ".repeat(20)}end`);
    expect(slug.length).toBeLessThanOrEqual(50);
    expect(isValidSlug(slug)).toBe(true);
    expect(slug.endsWith("-")).toBe(false);
  });

  it("filters the slug field to the chain charset while typing", () => {
    expect(normalizeSlugInput("My Post!!")).toBe("my-post-");
    expect(normalizeSlugInput("UPPER_case")).toBe("upper-case");
    expect(normalizeSlugInput("a".repeat(80))).toHaveLength(50);
  });

  it("mirrors the realm's slug bound", () => {
    expect(isValidSlug("abc")).toBe(true);
    expect(isValidSlug("a".repeat(50))).toBe(true);
    expect(isValidSlug("ab")).toBe(false);
    expect(isValidSlug("a".repeat(51))).toBe(false);
    expect(isValidSlug("Has-Upper")).toBe(false);
    expect(isValidSlug("under_score")).toBe(false);
    expect(isValidSlug("post:1")).toBe(false);
  });
});

describe("field bounds", () => {
  it("measures the title and body in runes after trimming", () => {
    expect(isValidBody(`  ${"a".repeat(BODY_MAX_LENGTH)}  `)).toBe(true);
    expect(isValidBody("a".repeat(BODY_MAX_LENGTH + 1))).toBe(false);
    expect(isValidBody(`  ${"😀".repeat(BODY_MAX_LENGTH)}  `)).toBe(true);
    expect(isValidBody("long enough")).toBe(true);
    expect(isValidBody("short")).toBe(false);
  });
});

describe("tags", () => {
  it("normalizes the way the realm does: trim, lowercase, dedupe, keep order", () => {
    expect(normalizeTags(" Gno, gno ,Prediction-Markets ")).toEqual(["gno", "prediction-markets"]);
    expect(normalizeTags("")).toEqual([]);
    expect(normalizeTags(",, ,")).toEqual([]);
    expect(formatTags("Gno, GNO, blog")).toBe("gno, blog");
  });

  it("accepts empty tags and refuses what the realm refuses", () => {
    expect(isValidTags("")).toBe(true);
    expect(isValidTags("gno, blog")).toBe(true);
    expect(isValidTags("has space")).toBe(false);
    expect(isValidTags("a".repeat(21))).toBe(false);
    expect(isValidTags(Array.from({ length: 11 }, (_v, i) => `tag${i}`).join(","))).toBe(false);
    expect(tagIssue("ok, #hashtag")).toContain("#hashtag");
  });
});

describe("draft validation", () => {
  it("accepts a title and body with everything else empty", () => {
    expect(validateDraft(draft({ tags: "", marketID: "" }))).toEqual({});
  });

  it("names each missing required field", () => {
    const errors = validateDraft(draft({ slug: "", title: "", body: "" }));
    expect(errors.slug).toBeTruthy();
    expect(errors.title).toBeTruthy();
    expect(errors.body).toBeTruthy();
    expect(errors.tags).toBeUndefined();
  });

  it("counts the over-limit body against the cap", () => {
    const errors = validateDraft(draft({ body: "a".repeat(BODY_MAX_LENGTH + 5) }));
    expect(errors.body).toContain("12,000");
    expect(errors.body).toContain("5");
  });

  it("treats an empty market as 0 and refuses a non-number", () => {
    expect(validateDraft(draft({ marketID: "" })).marketID).toBeUndefined();
    expect(validateDraft(draft({ marketID: "-1" })).marketID).toBeTruthy();
    expect(validateDraft(draft({ marketID: "1e3" })).marketID).toBeTruthy();
    expect(validateDraft(draft({ marketID: "99999999999999999999" })).marketID).toBeTruthy();
  });
});

describe("storage estimate", () => {
  it("is exactly 100 ugnot per stored byte", () => {
    expect(estimateStorageUgnot(draft())).toBe(BigInt(storedBytes(draft())) * 100n);
  });

  it("grows with the body and reads as GNOT", () => {
    const small = estimateStorageUgnot(draft({ body: "a".repeat(100) }));
    const big = estimateStorageUgnot(draft({ body: "a".repeat(1_000) }));
    expect(big).toBeGreaterThan(small);
    expect(storageWords(draft())).toMatch(/^This post locks about [\d,.]+ GNOT in the realm\.$/);
  });

  it("shows a full post as more than a GNOT of deposit", () => {
    expect(estimateStorageUgnot(draft({ body: "a".repeat(BODY_MAX_LENGTH) }))).toBeGreaterThan(
      1_000_000n,
    );
    expect(estimateStorageUgnot(draft({ body: "😀".repeat(BODY_MAX_LENGTH) }))).toBeGreaterThan(
      4_000_000n,
    );
  });
});

describe("chain arguments", () => {
  it("sends the five positional args, tags canonical and market defaulted", () => {
    expect(buildPostArgs(draft({ title: "  Title  ", tags: "Gno, GNO", marketID: "" }))).toEqual([
      "my-first-post",
      "Title",
      "gno",
      "This body is long enough for the realm.",
      "0",
    ]);
  });

  it("aims the call at the blog realm, not the market realm", () => {
    const envelope = blogCallEnvelope(AUTHOR, { func: "Publish", args: ["a", "b"] });
    expect(envelope.messages).toHaveLength(1);
    expect(envelope.messages[0].value.pkg_path).toBe(config.blogRealmPath);
    expect(envelope.messages[0].value.pkg_path).not.toBe(config.realmPath);
    expect(envelope.messages[0].value).toMatchObject({
      caller: AUTHOR,
      send: "",
      func: "Publish",
      args: ["a", "b"],
    });
  });

  it("quotes both arguments so a value can never leave its string", () => {
    expect(viewGetPostJSON(AUTHOR, "my-post")).toBe(`GetPostJSON("${AUTHOR}", "my-post")`);
    expect(viewGetPostJSON('g1"bad', "a\\b")).toBe('GetPostJSON("g1\\"bad", "a\\\\b")');
  });
});

describe("GetPostJSON parsing", () => {
  const payload = {
    author: AUTHOR,
    slug: "my-post",
    title: "My post",
    tags: "gno, blog",
    body: "# Hello",
    marketId: "3",
    createdAt: "1",
    updatedAt: "2",
    likes: 4,
    comments: 5,
    reposts: 6,
  };

  it("reads the detail payload", () => {
    expect(parseBlogPost(payload)).toEqual({
      author: AUTHOR,
      slug: "my-post",
      title: "My post",
      tags: "gno, blog",
      body: "# Hello",
      marketId: "3",
      createdAt: "1",
      updatedAt: "2",
      likes: 4,
      comments: 5,
      reposts: 6,
    });
  });

  it("reads null as no post", () => {
    expect(parseBlogPost(null)).toBeNull();
    expect(parseBlogPost("null")).toBeNull();
  });

  it("rejects a payload that is not the documented shape", () => {
    expect(parseBlogPost({ ...payload, body: undefined })).toBeNull();
    expect(parseBlogPost({ ...payload, author: 7 })).toBeNull();
    expect(parseBlogPost([payload])).toBeNull();
    expect(parseBlogPost("not json")).toBeNull();
  });

  it("keeps counters honest when the realm sends something odd", () => {
    const parsed = parseBlogPost({ ...payload, likes: -2, comments: 1.7, reposts: "9", marketId: "x" });
    expect(parsed).toMatchObject({ likes: 0, comments: 1, reposts: 0, marketId: "0" });
  });

  it("reads through an injected evaluator", async () => {
    const reader = vi.fn(async () => payload);
    await expect(readBlogPostWith(reader, AUTHOR, "my-post")).resolves.toMatchObject({
      slug: "my-post",
    });
    expect(reader).toHaveBeenCalledWith(`GetPostJSON("${AUTHOR}", "my-post")`);
    await expect(readBlogPostWith(async () => null, AUTHOR, "free")).resolves.toBeNull();
    await expect(
      readBlogPostWith(async () => ({ slug: "missing the rest" }), AUTHOR, "broken"),
    ).rejects.toThrow("Unexpected blog answer");
    await expect(
      readBlogPostWith(async () => {
        throw new Error("node down");
      }, AUTHOR, "my-post"),
    ).rejects.toThrow("node down");
  });
});

describe("post links", () => {
  it("builds the Vinalize path and the absolute form", () => {
    expect(postPath(AUTHOR, "my-post")).toBe(`/blog/${AUTHOR}/my-post`);
    expect(absolutePostUrl(AUTHOR, "my-post", "https://vinalize.xyz/")).toBe(
      `https://vinalize.xyz/blog/${AUTHOR}/my-post`,
    );
    expect(absolutePostUrl(AUTHOR, "my-post", "")).toBe(`/blog/${AUTHOR}/my-post`);
  });

  it("links gnoweb to the realm that holds the post", () => {
    expect(gnowebPostUrl()).toBe(gnowebRealmUrl(config.blogRealmPath));
    expect(gnowebPostUrl()).toContain("gnoweb.onyx.testnets.gno.land");
  });
});

describe("YouTube", () => {
  it("accepts an id or any usual link", () => {
    expect(parseYouTubeId("dQw4w9WgXcQ")).toBe("dQw4w9WgXcQ");
    expect(parseYouTubeId("https://youtu.be/dQw4w9WgXcQ?t=10")).toBe("dQw4w9WgXcQ");
    expect(parseYouTubeId("https://www.youtube.com/watch?v=dQw4w9WgXcQ")).toBe("dQw4w9WgXcQ");
    expect(parseYouTubeId("https://m.youtube.com/shorts/dQw4w9WgXcQ")).toBe("dQw4w9WgXcQ");
    expect(parseYouTubeId("https://www.youtube.com/embed/dQw4w9WgXcQ")).toBe("dQw4w9WgXcQ");
  });

  it("refuses anything that is not a video", () => {
    expect(parseYouTubeId("javascript:alert(1)")).toBeNull();
    expect(parseYouTubeId("https://example.com/watch?v=dQw4w9WgXcQ")).toBeNull();
    expect(parseYouTubeId("not a link")).toBeNull();
    expect(parseYouTubeId("short")).toBeNull();
    expect(youtubeMarkdown("javascript:alert(1)")).toBeNull();
  });

  it("writes the thumbnail-link form", () => {
    expect(youtubeMarkdown("https://youtu.be/dQw4w9WgXcQ")).toBe(
      "[![Watch video](https://i.ytimg.com/vi/dQw4w9WgXcQ/hqdefault.jpg)](https://youtu.be/dQw4w9WgXcQ)",
    );
  });
});

describe("markdown helpers", () => {
  it("only links addresses a reader can follow", () => {
    expect(safeLinkUrl("https://gno.land")).toBe("https://gno.land/");
    expect(safeLinkUrl("http://example.com/a")).toBe("http://example.com/a");
    expect(safeLinkUrl("javascript:alert(1)")).toBeNull();
    expect(safeLinkUrl("/blog")).toBeNull();
    expect(safeLinkUrl("")).toBeNull();
  });

  it("builds a safe image and refuses an unsafe one", () => {
    expect(markdownImage("diagram", "ipfs://bafybeigdyrzt5sfp7udm7hu76uh7y26nf3efuylqabf3oclgtqy55fbzdi")).toBe("![diagram](ipfs://bafybeigdyrzt5sfp7udm7hu76uh7y26nf3efuylqabf3oclgtqy55fbzdi)");
    expect(markdownImage("[x]\n", "https://example.com/a.png")).toBe("![x](https://example.com/a.png)");
    expect(() => markdownImage("x", "javascript:alert(1)")).toThrow("Unsupported image address");
  });

  it("maps ipfs addresses to a gateway for previews only", () => {
    expect(
      ipfsToGatewayUrl("ipfs://bafybeigdyrzt5sfp7udm7hu76uh7y26nf3efuylqabf3oclgtqy55fbzdi"),
    ).toBe(
      "https://ipfs.io/ipfs/bafybeigdyrzt5sfp7udm7hu76uh7y26nf3efuylqabf3oclgtqy55fbzdi",
    );
    expect(ipfsToGatewayUrl("https://example.com/a.png")).toBe("https://example.com/a.png");
  });
});

describe("image sniffing", () => {
  it("recognizes the four accepted formats by magic bytes", () => {
    expect(sniffImageType(new Uint8Array([0xff, 0xd8, 0xff, 0xe0]))).toBe("image/jpeg");
    expect(sniffImageType(new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))).toBe(
      "image/png",
    );
    expect(sniffImageType(new TextEncoder().encode("GIF89a"))).toBe("image/gif");
    const webp = new Uint8Array(12);
    webp.set(new TextEncoder().encode("RIFF"), 0);
    webp.set(new TextEncoder().encode("WEBP"), 8);
    expect(sniffImageType(webp)).toBe("image/webp");
  });

  it("rejects text and truncated input", () => {
    expect(sniffImageType(new TextEncoder().encode("<svg></svg>"))).toBeNull();
    expect(sniffImageType(new Uint8Array([0x89]))).toBeNull();
    expect(sniffImageType(new Uint8Array())).toBeNull();
  });
});

describe("upload client", () => {
  function pngFile(): File {
    return new File([new Uint8Array([0x89, 0x50, 0x4e, 0x47])], "photo.png", {
      type: "image/png",
    });
  }

  it("posts the file and reads the CID back", async () => {
    const fetchImpl = vi.fn(async () =>
      new Response(JSON.stringify({ cid: "bafybeigdyrzt5sfp7udm7hu76uh7y26nf3efuylqabf3oclgtqy55fbzdi", url: "ipfs://bafybeigdyrzt5sfp7udm7hu76uh7y26nf3efuylqabf3oclgtqy55fbzdi" }), { status: 200 }),
    ) as unknown as typeof fetch;
    await expect(uploadBlogImage(pngFile(), fetchImpl)).resolves.toEqual({
      cid: "bafybeigdyrzt5sfp7udm7hu76uh7y26nf3efuylqabf3oclgtqy55fbzdi",
      url: "https://ipfs.io/ipfs/bafybeigdyrzt5sfp7udm7hu76uh7y26nf3efuylqabf3oclgtqy55fbzdi",
    });
    expect(fetchImpl).toHaveBeenCalledWith("/api/upload", expect.objectContaining({ method: "POST" }));
  });

  it("defaults the url to the CID when the route omits it", async () => {
    const fetchImpl = vi.fn(async () =>
      new Response(JSON.stringify({ cid: "bafybeigdyrzt5sfp7udm7hu76uh7y26nf3efuylqabf3oclgtqy55fbzdi" }), { status: 200 }),
    ) as unknown as typeof fetch;
    await expect(uploadBlogImage(pngFile(), fetchImpl)).resolves.toEqual({
      cid: "bafybeigdyrzt5sfp7udm7hu76uh7y26nf3efuylqabf3oclgtqy55fbzdi",
      url: "https://ipfs.io/ipfs/bafybeigdyrzt5sfp7udm7hu76uh7y26nf3efuylqabf3oclgtqy55fbzdi",
    });
  });

  it("shows the route's own error", async () => {
    const fetchImpl = vi.fn(async () =>
      new Response(JSON.stringify({ error: "Images must be 5 MB or smaller." }), { status: 413 }),
    ) as unknown as typeof fetch;
    await expect(uploadBlogImage(pngFile(), fetchImpl)).rejects.toThrow(
      "Images must be 5 MB or smaller.",
    );
  });

  it("names a network failure instead of leaking one", async () => {
    const fetchImpl = vi.fn(async () => {
      throw new Error("ECONNREFUSED 10.0.0.1");
    }) as unknown as typeof fetch;
    await expect(uploadBlogImage(pngFile(), fetchImpl)).rejects.toThrow(
      "Can't reach the image upload. Check your connection and try again.",
    );
  });

  it("refuses a bad file before spending a request", async () => {
    const fetchImpl = vi.fn();
    const text = new File(["hello"], "notes.txt", { type: "text/plain" });
    await expect(uploadBlogImage(text, fetchImpl as unknown as typeof fetch)).rejects.toThrow(
      "Use a JPG, PNG, WebP or GIF image.",
    );
    const big = pngFile();
    Object.defineProperty(big, "size", { value: MAX_IMAGE_BYTES + 1 });
    await expect(uploadBlogImage(big, fetchImpl as unknown as typeof fetch)).rejects.toThrow(
      "5 MB",
    );
    expect(fetchImpl).not.toHaveBeenCalled();
  });
});
