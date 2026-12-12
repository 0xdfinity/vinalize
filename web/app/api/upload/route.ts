import { IMAGE_TYPES, MAX_IMAGE_BYTES, sniffImageType } from "@/lib/blog-write";

export const runtime = "nodejs";

/** Lighthouse's IPFS add endpoint. The API key never leaves this process. */
const LIGHTHOUSE_UPLOAD_URL = "https://upload.lighthouse.storage/api/v0/add";
const UPLOAD_TIMEOUT_MS = 20_000;

function json(body: unknown, status: number, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      "content-type": "application/json",
      "cache-control": "no-store",
      ...headers,
    },
  });
}

function error(message: string, status: number, headers: Record<string, string> = {}): Response {
  return json({ error: message }, status, headers);
}

/**
 * Best-effort per-instance rate limit. Serverless instances each hold their own
 * map, so this raises the cost of abuse rather than promising a global quota.
 */
const RATE_WINDOW_MS = 60_000;
const RATE_MAX_UPLOADS = 5;
const rateHits = new Map<string, { count: number; resetAt: number }>();

function rateLimited(request: Request): { limited: boolean; retryAfter: number } {
  const forwarded = request.headers.get("x-forwarded-for") ?? "";
  const ip = forwarded.split(",")[0]?.trim() || request.headers.get("x-real-ip") || "unknown";
  const now = Date.now();
  const entry = rateHits.get(ip);
  if (!entry || entry.resetAt <= now) {
    rateHits.set(ip, { count: 1, resetAt: now + RATE_WINDOW_MS });
    return { limited: false, retryAfter: 0 };
  }
  entry.count += 1;
  if (entry.count > RATE_MAX_UPLOADS) {
    return { limited: true, retryAfter: Math.ceil((entry.resetAt - now) / 1000) };
  }
  return { limited: false, retryAfter: 0 };
}

/** A multipart file entry, without depending on which realm's File class parsed it. */
type FileLike = {
  name?: string;
  type: string;
  size: number;
  arrayBuffer(): Promise<ArrayBuffer>;
};

function isFileLike(value: unknown): value is FileLike {
  if (typeof value !== "object" || value === null) {
    return false;
  }
  const candidate = value as Partial<FileLike>;
  return (
    typeof candidate.type === "string" &&
    typeof candidate.size === "number" &&
    typeof candidate.arrayBuffer === "function"
  );
}

/** Lighthouse answers { Name, Hash, Size }; only the CID is ours to trust. */
function readCid(payload: unknown): string | null {
  if (typeof payload !== "object" || payload === null) {
    return null;
  }
  const value = (payload as Record<string, unknown>).Hash;
  return typeof value === "string" && /^[A-Za-z0-9]{10,128}$/.test(value) ? value : null;
}

/**
 * Validates one parsed form and forwards the image. The multipart parse is
 * Next's own, so this takes the FormData it produced.
 */
async function uploadForm(form: FormData): Promise<Response> {
  const apiKey = process.env.LIGHTHOUSE_API_KEY;
  if (!apiKey || apiKey.trim().length === 0) {
    return error("Image upload is not configured on this deployment.", 503);
  }

  const file = form.get("file");
  if (file === null) {
    return error("Pick an image to upload.", 400);
  }
  if (!isFileLike(file)) {
    return error("Send the image as a form file field.", 400);
  }
  if (file.size === 0) {
    return error("That image is empty.", 400);
  }
  if (file.size > MAX_IMAGE_BYTES) {
    return error("Images must be 5 MB or smaller.", 413);
  }

  let bytes: Uint8Array<ArrayBuffer>;
  try {
    bytes = new Uint8Array(await file.arrayBuffer());
  } catch {
    return error("That file could not be read.", 400);
  }
  const mime = sniffImageType(bytes);
  if (!mime) {
    return error("Use a JPG, PNG, WebP or GIF image.", 415);
  }

  const upstream = new FormData();
  // A generated name keeps the author's own file name out of the pin record, and
  // the sniffed type is the real one, not the client's claim.
  upstream.append("file", new Blob([bytes], { type: mime }), `upload.${IMAGE_TYPES[mime]}`);

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), UPLOAD_TIMEOUT_MS);
  let response: Response;
  try {
    response = await fetch(LIGHTHOUSE_UPLOAD_URL, {
      method: "POST",
      headers: { Authorization: `Bearer ${apiKey}` },
      body: upstream,
      signal: controller.signal,
    });
  } catch {
    return error("Can't reach the image host. Try again.", 502);
  } finally {
    clearTimeout(timer);
  }

  if (!response.ok) {
    return error("The image host refused the upload. Try again.", 502);
  }
  let payload: unknown;
  try {
    payload = await response.json();
  } catch {
    return error("The image host sent an unreadable answer.", 502);
  }
  const cid = readCid(payload);
  if (!cid) {
    return error("The image host did not return a CID.", 502);
  }
  return json({ cid, url: `ipfs://${cid}` }, 200);
}

/** POST /api/upload with one multipart image field named "file". */
export async function POST(request: Request): Promise<Response> {
  const limited = rateLimited(request);
  if (limited.limited) {
    return error("Too many uploads. Try again in a minute.", 429, {
      "retry-after": String(limited.retryAfter),
    });
  }
  // A body without a declared length would be buffered whole before any check,
  // so it is refused instead. Browsers always send content-length for FormData.
  const declared = Number(request.headers.get("content-length"));
  if (!Number.isFinite(declared) || declared <= 0) {
    return error("The upload must declare its size.", 411);
  }
  if (declared > MAX_IMAGE_BYTES + 64 * 1024) {
    return error("Images must be 5 MB or smaller.", 413);
  }
  let form: FormData;
  try {
    form = await request.formData();
  } catch {
    return error("Send the image as a form file field.", 400);
  }
  return uploadForm(form);
}
