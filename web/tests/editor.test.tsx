import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { Editor } from "@/components/blog/Editor";
import { makeMarket, makeWallet } from "./fixtures";
import type { BlogDraft, BlogPost, UploadedImage } from "@/lib/blog-write";

const CID = "bafybeigdyrzt5sfp7udm7hu76uh7y26nf3efuylqabf3oclgtqy55fbzdi";

type SetupOptions = {
  checkSlug?: (slug: string) => Promise<boolean>;
  uploadImage?: (file: File) => Promise<UploadedImage>;
  onSubmit?: (draft: BlogDraft) => Promise<unknown>;
  markets?: ReturnType<typeof makeMarket>[];
  mode?: "create" | "edit";
  initialPost?: BlogPost | null;
  initialMarketID?: string;
};

function setup(options: SetupOptions = {}) {
  const onSubmit = vi.fn(options.onSubmit ?? (async () => ({ hash: "ABC" })));
  const checkSlug = vi.fn(options.checkSlug ?? (async () => false));
  const uploadImage = vi.fn(
    options.uploadImage ?? (async () => ({ cid: CID, url: `ipfs://${CID}` })),
  );
  const onWriteAnother = vi.fn();
  render(
    <Editor
      wallet={makeWallet()}
      onSubmit={onSubmit}
      checkSlug={checkSlug}
      uploadImage={uploadImage}
      markets={options.markets ?? [makeMarket({ id: 7n, question: "Will GNO ship?" })]}
      mode={options.mode}
      initialPost={options.initialPost}
      initialMarketID={options.initialMarketID}
      onWriteAnother={onWriteAnother}
    />,
  );
  return { onSubmit, checkSlug, uploadImage, onWriteAnother };
}

function title(): HTMLElement {
  return screen.getByLabelText("Title");
}

function slug(): HTMLElement {
  return screen.getByLabelText("Slug");
}

function body(): HTMLTextAreaElement {
  return screen.getByLabelText("Body") as HTMLTextAreaElement;
}

function fillDraft() {
  fireEvent.change(title(), { target: { value: "A first post" } });
  fireEvent.change(body(), { target: { value: "This body is long enough." } });
}

const EDIT_POST: BlogPost = {
  author: "g1holder",
  slug: "old-post",
  title: "Old title",
  tags: "gno",
  body: "An old body that is long enough.",
  marketId: "0",
  createdAt: "1",
  updatedAt: "1",
  likes: 0,
  comments: 0,
  reposts: 0,
};

describe("editor fields", () => {
  it("fills the slug from the title and checks it once it settles", async () => {
    const { checkSlug } = setup();

    fireEvent.change(title(), { target: { value: "Hello On-Chain World" } });

    expect(slug()).toHaveValue("hello-on-chain-world");
    await waitFor(() => expect(checkSlug).toHaveBeenCalledWith("hello-on-chain-world"), {
      timeout: 2000,
    });
    expect(await screen.findByText("Available")).toBeInTheDocument();
  });

  it("refuses a slug the author already used", async () => {
    setup({ checkSlug: async () => true });

    fireEvent.change(title(), { target: { value: "Taken slug" } });

    expect(await screen.findByText("You already have a post at this slug.")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Publish post" })).toBeDisabled();
  });

  it("stops following the title once the slug is edited by hand", () => {
    setup();

    fireEvent.change(title(), { target: { value: "First title" } });
    fireEvent.change(slug(), { target: { value: "my-own-slug" } });
    fireEvent.change(title(), { target: { value: "Second title" } });

    expect(slug()).toHaveValue("my-own-slug");
  });

  it("does not check a slug while it is too short", async () => {
    const { checkSlug } = setup();
    fireEvent.change(slug(), { target: { value: "ab" } });
    await new Promise((resolve) => setTimeout(resolve, 600));
    expect(checkSlug).not.toHaveBeenCalled();
  });

  it("defaults the market to none", () => {
    setup();
    expect(screen.getByLabelText("Link a market (optional)")).toHaveValue("");
  });
});

describe("editor toolbar", () => {
  it("wraps the selection in bold and toggles a heading", () => {
    setup();
    const textarea = body();
    fireEvent.change(textarea, { target: { value: "hello" } });
    textarea.setSelectionRange(0, 5);

    fireEvent.click(screen.getByRole("button", { name: "Bold" }));
    expect(textarea).toHaveValue("**hello**");

    textarea.setSelectionRange(0, 0);
    fireEvent.click(screen.getByRole("button", { name: "Heading" }));
    expect(textarea).toHaveValue("## **hello**");

    textarea.setSelectionRange(3, 3);
    fireEvent.click(screen.getByRole("button", { name: "Heading" }));
    expect(textarea).toHaveValue("**hello**");
  });

  it("inserts a YouTube thumbnail link", () => {
    setup();
    fireEvent.click(screen.getByRole("button", { name: "YouTube" }));
    fireEvent.change(screen.getByLabelText("YouTube address"), {
      target: { value: "https://youtu.be/dQw4w9WgXcQ" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Insert video" }));

    expect(body().value).toContain(
      "[![Watch video](https://i.ytimg.com/vi/dQw4w9WgXcQ/hqdefault.jpg)](https://youtu.be/dQw4w9WgXcQ)",
    );
  });

  it("explains a link that is not one", () => {
    setup();
    fireEvent.click(screen.getByRole("button", { name: "Link" }));
    fireEvent.change(screen.getByLabelText("Link address"), {
      target: { value: "javascript:alert(1)" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Insert link" }));

    expect(screen.getByText("Paste a full http:// or https:// link.")).toBeInTheDocument();
    expect(body().value).toBe("");
  });

  it("shows a spinner while an image uploads, then inserts it", async () => {
    let finish!: (value: UploadedImage) => void;
    const uploadImage = vi.fn(
      () =>
        new Promise<UploadedImage>((resolve) => {
          finish = resolve;
        }),
    );
    setup({ uploadImage });

    fireEvent.change(screen.getByLabelText("Upload image"), {
      target: { files: [new File(["x"], "diagram.png", { type: "image/png" })] },
    });

    expect(screen.getByText("Uploading")).toBeInTheDocument();
    finish({ cid: CID, url: `ipfs://${CID}` });

    await waitFor(() => expect(body().value).toContain(`![diagram](ipfs://${CID})`));
    expect(screen.queryByText("Uploading")).not.toBeInTheDocument();
  });

  it("keeps an upload error in plain words", async () => {
    setup({ uploadImage: async () => Promise.reject(new Error("Images must be 5 MB or smaller.")) });
    fireEvent.change(screen.getByLabelText("Upload image"), {
      target: { files: [new File(["x"], "big.png", { type: "image/png" })] },
    });
    expect(await screen.findByText("Images must be 5 MB or smaller.")).toBeInTheDocument();
  });
});

describe("editor preview", () => {
  it("renders markdown, sanitized", () => {
    setup();
    fireEvent.change(body(), {
      target: {
        value:
          "# Hello\n\n**bold** [ok](https://gno.land) [bad](javascript:alert(1)) <script>alert(1)</script>",
      },
    });

    expect(screen.getByRole("heading", { name: "Hello" })).toBeInTheDocument();
    const preview = screen.getByRole("region", { name: "Post preview" });
    expect(within(preview).getByRole("link", { name: "ok" })).toHaveAttribute(
      "href",
      "https://gno.land/",
    );
    expect(within(preview).queryByRole("link", { name: "bad" })).not.toBeInTheDocument();
    expect(within(preview).getByText("bad")).toBeInTheDocument();
    // Raw HTML is text in the preview, exactly as gnoweb escapes it: nothing executes.
    expect(preview.querySelector("script")).toBeNull();
  });

  it("toggles between write and preview on a narrow screen", () => {
    setup();
    const write = screen.getByRole("button", { name: "Write" });
    const preview = screen.getByRole("button", { name: "Preview" });

    expect(write).toHaveAttribute("aria-pressed", "true");
    fireEvent.click(preview);
    expect(preview).toHaveAttribute("aria-pressed", "true");
    expect(write).toHaveAttribute("aria-pressed", "false");
  });

  it("says when there is nothing to preview", () => {
    setup();
    expect(
      screen.getByText("Nothing to preview yet. The body renders here as you type."),
    ).toBeInTheDocument();
  });
});

describe("editor publish", () => {
  it("publishes a title and body with no market and no tags, then offers both links", async () => {
    const writeText = vi.fn(async () => undefined);
    Object.defineProperty(navigator, "clipboard", {
      value: { writeText },
      configurable: true,
    });
    const { onSubmit, onWriteAnother } = setup();

    fillDraft();
    fireEvent.click(screen.getByRole("button", { name: "Publish post" }));

    await waitFor(() =>
      expect(onSubmit).toHaveBeenCalledWith({
        slug: "a-first-post",
        title: "A first post",
        tags: "",
        body: "This body is long enough.",
        marketID: "",
      }),
    );

    expect(await screen.findByText("Post published")).toBeInTheDocument();
    expect(screen.getByText(/\/blog\/g1holder\/a-first-post$/)).toBeInTheDocument();
    expect(screen.getByText(/gnoweb\.onyx\.testnets\.gno\.land/)).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Copy link" }));
    await waitFor(() =>
      expect(writeText).toHaveBeenCalledWith(expect.stringContaining("/blog/g1holder/a-first-post")),
    );
    expect(screen.getByRole("button", { name: "Copied" })).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Write another" }));
    expect(title()).toHaveValue("");
    expect(onWriteAnother).toHaveBeenCalled();
  });

  it("sends the linked market and canonical tags", async () => {
    const { onSubmit } = setup();
    fillDraft();
    fireEvent.change(screen.getByLabelText("Tags (optional)"), {
      target: { value: "Gno, gno, blog" },
    });
    fireEvent.change(screen.getByLabelText("Link a market (optional)"), {
      target: { value: "7" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Publish post" }));

    await waitFor(() =>
      expect(onSubmit).toHaveBeenCalledWith(
        expect.objectContaining({ tags: "Gno, gno, blog", marketID: "7" }),
      ),
    );
  });

  it("shows the exact chain error and keeps every field", async () => {
    setup({
      onSubmit: async () => {
        throw new Error("post exists");
      },
    });
    fillDraft();
    fireEvent.click(screen.getByRole("button", { name: "Publish post" }));

    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("post exists");
    expect(title()).toHaveValue("A first post");
    expect(body()).toHaveValue("This body is long enough.");
  });

  it("does not publish a body over the realm cap", async () => {
    const { onSubmit } = setup();
    fillDraft();
    fireEvent.change(body(), { target: { value: "a".repeat(12_001) } });
    fireEvent.click(screen.getByRole("button", { name: "Publish post" }));

    expect(await screen.findByText("Over the 12,000 limit by 1.")).toBeInTheDocument();
    expect(onSubmit).not.toHaveBeenCalled();
  });

  it("edits in place, with the slug locked", async () => {
    const { onSubmit, checkSlug } = setup({ mode: "edit", initialPost: EDIT_POST });

    expect(slug()).toHaveValue("old-post");
    expect(slug()).toHaveAttribute("readonly");
    fireEvent.change(title(), { target: { value: "New title" } });
    fireEvent.click(screen.getByRole("button", { name: "Save changes" }));

    await waitFor(() =>
      expect(onSubmit).toHaveBeenCalledWith(expect.objectContaining({ slug: "old-post", title: "New title" })),
    );
    expect(checkSlug).not.toHaveBeenCalled();
    expect(await screen.findByText("Post updated")).toBeInTheDocument();
  });
});
