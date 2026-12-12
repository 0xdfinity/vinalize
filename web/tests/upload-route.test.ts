import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { POST } from "@/app/api/upload/route";
import { MAX_IMAGE_BYTES } from "@/lib/blog-write";

const KEY = "lh-test-key";
const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]);
const CID = "bafybeigdyrzt5sfp7udm7hu76uh7y26nf3efuylqabf3oclgtqy55fbzdi";

// jsdom's Blob predates arrayBuffer(); the route reads bytes through it.
if (typeof Blob.prototype.arrayBuffer !== "function") {
  Blob.prototype.arrayBuffer = function arrayBuffer(this: Blob): Promise<ArrayBuffer> {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(reader.result as ArrayBuffer);
      reader.onerror = () => reject(reader.error);
      reader.readAsArrayBuffer(this);
    });
  };
}

function imageFile(bytes: ArrayLike<number> = PNG, name = "photo.png", type = "image/png"): File {
  return new File([new Uint8Array(bytes)], name, { type });
}

function formWith(file: File): FormData {
  const form = new FormData();
  form.append("file", file);
  return form;
}

/** The route's half of the contract: a Request whose multipart body is already parsed. */
let requestCounter = 0;

/** A unique client per request keeps the route's per-IP rate limit out of the way. */
function nextClient(): Headers {
  requestCounter += 1;
  return new Headers({
    "content-length": "128",
    "x-forwarded-for": `10.0.${Math.floor(requestCounter / 250)}.${requestCounter % 250}`,
  });
}

function postForm(form: FormData): Promise<Response> {
  return POST({ headers: nextClient(), formData: async () => form } as unknown as Request);
}

function jsonResponse(payload: unknown, status = 200): Response {
  return new Response(JSON.stringify(payload), {
    status,
    headers: { "content-type": "application/json" },
  });
}

function upstream(payload: unknown = { Name: "upload.png", Hash: CID, Size: 12 }, status = 200) {
  return vi.fn<typeof fetch>(async () => jsonResponse(payload, status));
}

async function body(response: Response): Promise<Record<string, unknown>> {
  return (await response.json()) as Record<string, unknown>;
}

beforeEach(() => {
  vi.stubEnv("LIGHTHOUSE_API_KEY", KEY);
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe("upload route", () => {
  it("refuses to upload without a configured key, and never calls out", async () => {
    vi.stubEnv("LIGHTHOUSE_API_KEY", "");
    const fetchSpy = vi.fn();
    vi.stubGlobal("fetch", fetchSpy);

    const response = await postForm(formWith(imageFile()));

    expect(response.status).toBe(503);
    expect((await body(response)).error).toContain("not configured");
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("rejects a form with no file field", async () => {
    const response = await postForm(new FormData());
    expect(response.status).toBe(400);
    expect((await body(response)).error).toBe("Pick an image to upload.");
  });

  it("rejects a plain text field posing as a file", async () => {
    const form = new FormData();
    form.append("file", "just text");
    const response = await postForm(form);
    expect(response.status).toBe(400);
  });

  it("rejects an empty image", async () => {
    const response = await postForm(formWith(imageFile(new Uint8Array())));
    expect(response.status).toBe(400);
    expect((await body(response)).error).toBe("That image is empty.");
  });

  it("rejects an image over 5 MB before uploading", async () => {
    const fetchSpy = vi.fn();
    vi.stubGlobal("fetch", fetchSpy);
    const big = imageFile();
    Object.defineProperty(big, "size", { value: MAX_IMAGE_BYTES + 1 });

    const response = await postForm(formWith(big));

    expect(response.status).toBe(413);
    expect((await body(response)).error).toBe("Images must be 5 MB or smaller.");
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("trusts magic bytes over the declared type", async () => {
    const fake = imageFile(new TextEncoder().encode("<svg onload=alert(1)>") as Uint8Array, "x.png", "image/png");
    const response = await postForm(formWith(fake));
    expect(response.status).toBe(415);
    expect((await body(response)).error).toBe("Use a JPG, PNG, WebP or GIF image.");
  });

  it("uploads the image and returns the CID", async () => {
    const fetchSpy = upstream();
    vi.stubGlobal("fetch", fetchSpy);

    const response = await postForm(formWith(imageFile()));

    expect(response.status).toBe(200);
    expect(await body(response)).toEqual({ cid: CID, url: `ipfs://${CID}` });
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(fetchSpy).toHaveBeenCalledTimes(1);
    const [url, init] = fetchSpy.mock.calls[0];
    expect(url).toBe("https://upload.lighthouse.storage/api/v0/add");
    expect(init?.method).toBe("POST");
    expect((init?.headers as Record<string, string>).Authorization).toBe(`Bearer ${KEY}`);
    const sent = init?.body as FormData;
    const file = sent.get("file") as File;
    expect(file.type).toBe("image/png");
    expect(file.size).toBe(PNG.length);
    expect(file.name).toBe("upload.png");
  });

  it("keeps the key out of every answer", async () => {
    for (const payload of [{ Hash: CID }, {}, { Hash: "bad cid" }]) {
      vi.stubGlobal("fetch", upstream(payload));
      const response = await postForm(formWith(imageFile()));
      expect(await response.text()).not.toContain(KEY);
    }
  });

  it("reports an upstream refusal honestly", async () => {
    vi.stubGlobal("fetch", upstream({}, 401));
    const response = await postForm(formWith(imageFile()));
    expect(response.status).toBe(502);
    expect((await body(response)).error).toBe("The image host refused the upload. Try again.");
  });

  it("reports an unreachable host", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => {
        throw new Error("ECONNREFUSED 10.0.0.1");
      }),
    );
    const response = await postForm(formWith(imageFile()));
    expect(response.status).toBe(502);
    expect((await body(response)).error).toBe("Can't reach the image host. Try again.");
  });

  it("reports an unreadable upstream answer", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response("not json", { status: 200 })));
    const response = await postForm(formWith(imageFile()));
    expect(response.status).toBe(502);
    expect((await body(response)).error).toBe("The image host sent an unreadable answer.");
  });

  it("reports a missing CID", async () => {
    vi.stubGlobal("fetch", upstream({ Name: "upload.png" }));
    const response = await postForm(formWith(imageFile()));
    expect(response.status).toBe(502);
    expect((await body(response)).error).toBe("The image host did not return a CID.");
  });

  it("answers a non-multipart POST with a 400", async () => {
    const request = new Request("http://localhost/api/upload", {
      method: "POST",
      headers: { "content-type": "text/plain", "content-length": "5", "x-forwarded-for": "10.9.9.9" },
      body: "hello",
    });
    const response = await POST(request);
    expect(response.status).toBe(400);
  });

  it("refuses a body with no declared length", async () => {
    const request = {
      headers: new Headers({ "x-forwarded-for": "10.9.9.10" }),
      formData: vi.fn(),
    } as unknown as Request;

    const response = await POST(request);

    expect(response.status).toBe(411);
  });

  it("rate limits one client after five uploads", async () => {
    vi.stubGlobal("fetch", upstream({ Name: "upload.png", Hash: "QmRateLimitTestCid" }));
    const headers = new Headers({ "content-length": "128", "x-forwarded-for": "10.7.7.7" });
    for (let index = 0; index < 5; index += 1) {
      await POST({ headers, formData: async () => formWith(imageFile()) } as unknown as Request);
    }
    const response = await POST({
      headers,
      formData: async () => formWith(imageFile()),
    } as unknown as Request);
    expect(response.status).toBe(429);
  });

  it("refuses an oversized body before parsing it", async () => {
    const formData = vi.fn();
    const request = {
      headers: new Headers({
        "content-length": String(MAX_IMAGE_BYTES + 1024 * 1024),
        "x-forwarded-for": "10.8.8.8",
      }),
      formData,
    } as unknown as Request;

    const response = await POST(request);

    expect(response.status).toBe(413);
    expect((await body(response)).error).toBe("Images must be 5 MB or smaller.");
    expect(formData).not.toHaveBeenCalled();
  });
});
