import { isRealmPath } from "@/lib/resolvers";

export type RealmFunctionParam = { name: string; type: string };
export type RealmFunction = {
  name: string;
  params: RealmFunctionParam[];
  returnType: string;
};
export type RealmFile = { name: string; source: string };
export type RealmSource = {
  path: string;
  files: RealmFile[];
  source: string;
  functions: RealmFunction[];
};

/** Why a realm read failed: the package is absent, or the chain did not answer. */
export type RealmSourceFailure = "not-found" | "network";

export class RealmSourceError extends Error {
  readonly reason: RealmSourceFailure;

  constructor(message: string, reason: RealmSourceFailure = "network") {
    super(message);
    this.name = "RealmSourceError";
    this.reason = reason;
  }
}

/** Scalar types a market getter may take or return. Everything else is skipped. */
const SIMPLE_TYPES = new Set(["bool", "string", "address", "int", "int64", "uint64"]);

/**
 * Selects the readable realm files from a vm/qfile listing. Test files carry no
 * market getters, so they are skipped.
 */
export function gnoSourceFiles(listing: string): string[] {
  return listing
    .split("\n")
    .map((name) => name.trim())
    .filter((name) => name.endsWith(".gno"))
    .filter((name) => !name.endsWith("_test.gno") && !name.endsWith("_filetest.gno"));
}

/** One decoded abci_query answer: the UTF-8 payload and the node's log line. */
export type VmQueryAnswer = {
  /** Empty when the node answered with no payload at all. */
  data: string;
  /** Kept so a caller can tell "the package is absent" from a transport failure. */
  log: string;
};

/**
 * Extracts the payload from an abci_query response. The Onyx node answers with
 * { result: { response: { ResponseBase: { Data, Log } } } } where Data is the
 * base64 of the UTF-8 bytes. An HTTP 200 means nothing on its own: a failed
 * query carries its error in this envelope, so the shape is checked here.
 */
export function decodeVmResponse(payload: unknown): VmQueryAnswer {
  if (typeof payload !== "object" || payload === null) {
    throw new RealmSourceError("Can't reach the network");
  }
  const body = payload as Record<string, unknown>;
  if (body.error && typeof body.error === "object") {
    throw new RealmSourceError("Can't reach the network");
  }
  const result = body.result;
  if (typeof result !== "object" || result === null) {
    throw new RealmSourceError("Can't reach the network");
  }
  const response = (result as Record<string, unknown>).response;
  if (typeof response !== "object" || response === null) {
    throw new RealmSourceError("Can't reach the network");
  }
  const record = response as Record<string, unknown>;
  const base =
    typeof record.ResponseBase === "object" && record.ResponseBase !== null
      ? (record.ResponseBase as Record<string, unknown>)
      : null;
  const data = base ? base.Data : record.Data;
  const rawLog = (base ? base.Log : record.Log) ?? record.Log;
  const log = typeof rawLog === "string" ? rawLog : "";
  if (data === undefined || data === null || data === "") {
    return { data: "", log };
  }
  if (typeof data !== "string") {
    throw new RealmSourceError("Can't reach the network");
  }
  try {
    return {
      data: new TextDecoder().decode(Uint8Array.from(atob(data), (char) => char.charCodeAt(0))),
      log,
    };
  } catch {
    throw new RealmSourceError("Can't reach the network");
  }
}

/**
 * Sends one raw vm ABCI query and returns its decoded answer. The path carries
 * the endpoint and any query string (vm/qfile, vm/qpaths?limit=10000); data is
 * the request payload the endpoint reads.
 */
export async function queryVm(
  rpcUrl: string,
  path: string,
  data: string,
): Promise<VmQueryAnswer> {
  let response: Response;
  try {
    response = await fetch(rpcUrl.replace(/\/$/, ""), {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 1,
        method: "abci_query",
        params: { path, data: btoa(data), height: "0", prove: false },
      }),
    });
  } catch {
    throw new RealmSourceError("Can't reach the network");
  }
  if (!response.ok) {
    throw new RealmSourceError("Can't reach the network");
  }
  let payload: unknown;
  try {
    payload = await response.json();
  } catch {
    throw new RealmSourceError("Can't reach the network");
  }
  return decodeVmResponse(payload);
}

/** A file listing is a payload; an absent package says so in the log instead. */
function requireData(answer: VmQueryAnswer): string {
  if (answer.data.length === 0) {
    if (/not available/.test(answer.log)) {
      throw new RealmSourceError("Realm not found", "not-found");
    }
    throw new RealmSourceError("Can't reach the network");
  }
  return answer.data;
}

/**
 * Extracts the file payload from an abci_query response for vm/qfile.
 * The Onyx node answers with { result: { response: { ResponseBase: { Data } } } }
 * where Data is the base64 of the UTF-8 file bytes.
 */
export function decodeQfileResponse(payload: unknown): string {
  return requireData(decodeVmResponse(payload));
}

async function qfile(rpcUrl: string, filePath: string): Promise<string> {
  return requireData(await queryVm(rpcUrl, "vm/qfile", filePath));
}

function stripComments(source: string): string {
  return source
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/`[^`]*`/g, "")
    .replace(/\/\/[^\n]*/g, "");
}

const FUNC_DECLARATION =
  /(?:^|\n)\s*func\s+([A-Z][A-Za-z0-9_]*)\s*\(([^)]*)\)\s*(?:\(([^)]*)\)|([^{\n]*?))\s*\{/g;

function parseParams(text: string): RealmFunctionParam[] | null {
  const trimmed = text.trim().replace(/,\s*$/, "");
  if (trimmed.length === 0) {
    return [];
  }
  const params: RealmFunctionParam[] = [];
  for (const part of trimmed.split(",")) {
    const tokens = part.trim().split(/\s+/).filter(Boolean);
    if (tokens.length !== 2) {
      // Grouped declarations (a, b int) and unnamed params are not simple getters.
      return null;
    }
    const [name, type] = tokens;
    if (!/^[a-z][A-Za-z0-9_]*$/.test(name) || !SIMPLE_TYPES.has(type)) {
      return null;
    }
    params.push({ name, type });
  }
  return params;
}

function parseReturnType(grouped: string | undefined, plain: string | undefined): string | null {
  const raw = (grouped ?? plain ?? "").trim().replace(/,\s*$/, "");
  if (grouped !== undefined) {
    // Parenthesized returns are either multi returns or redundant singles.
    if (raw.includes(",")) {
      return null;
    }
  }
  const type = raw.trim();
  if (type.length === 0 || !SIMPLE_TYPES.has(type)) {
    return null;
  }
  return type;
}

/**
 * Lists exported functions with simple signatures: scalar params and a single
 * scalar return. Multi returns, methods, and complex types are skipped.
 */
export function parseRealmFunctions(source: string): RealmFunction[] {
  const clean = stripComments(source);
  const functions: RealmFunction[] = [];
  for (const match of clean.matchAll(FUNC_DECLARATION)) {
    const name = match[1];
    const params = parseParams(match[2] ?? "");
    if (!params) {
      continue;
    }
    const returnType = parseReturnType(match[3], match[4]);
    if (!returnType) {
      continue;
    }
    functions.push({ name, params, returnType });
  }
  return functions;
}

export function realmFunctionSignature(fn: { name: string; params: RealmFunctionParam[] }): string {
  const args = fn.params.map((param) => `${param.name} ${param.type}`).join(", ");
  return `${fn.name}(${args})`;
}

/**
 * Fetches a realm's source through the raw vm/qfile ABCI query and lists its
 * exported getters. A package path lists its files; each file is fetched whole.
 */
export async function fetchRealmSource(rpcUrl: string, packagePath: string): Promise<RealmSource> {
  const path = packagePath.trim();
  if (!isRealmPath(path)) {
    throw new RealmSourceError("Enter a realm path like gno.land/r/demo/game");
  }
  const listing = await qfile(rpcUrl, path);
  const fileNames = gnoSourceFiles(listing);
  if (fileNames.length === 0) {
    throw new RealmSourceError("Realm not found");
  }
  const files: RealmFile[] = [];
  for (const name of fileNames) {
    const source = await qfile(rpcUrl, `${path}/${name}`);
    files.push({ name, source });
  }
  const source = files.map((file) => file.source).join("\n\n");
  return { path, files, source, functions: parseRealmFunctions(source) };
}

/**
 * Whether a package is published on chain. A resolver is an ordinary realm, so
 * the same vm/qfile listing that backs fetchRealmSource answers it: a source
 * file list means the package exists, a not-available answer means it does not,
 * and a transport failure is thrown instead of being reported as missing.
 */
export async function packageExists(rpcUrl: string, packagePath: string): Promise<boolean> {
  const path = packagePath.trim();
  if (!isRealmPath(path)) {
    return false;
  }
  try {
    const listing = await qfile(rpcUrl, path);
    return gnoSourceFiles(listing).length > 0;
  } catch (cause) {
    if (cause instanceof RealmSourceError && cause.reason === "not-found") {
      return false;
    }
    throw cause;
  }
}
