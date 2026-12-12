import { GnoJSONRPCProvider } from "@gnolang/gno-js-client";
import { config } from "@/lib/config";
import { USER_MESSAGES } from "@/lib/errors";

export class ChainDataError extends Error {
  constructor() {
    super(USER_MESSAGES.unavailable);
    this.name = "ChainDataError";
  }
}

let providerPromise: Promise<GnoJSONRPCProvider> | null = null;

function getProvider(): Promise<GnoJSONRPCProvider> {
  if (!providerPromise) {
    providerPromise = GnoJSONRPCProvider.create(config.rpcUrl);
  }
  return providerPromise;
}

/**
 * A stalled JSON-RPC call never rejects, and a pending query keeps a market page
 * on skeletons forever. Every chain read answers or fails inside this window so
 * the app can show chain data unavailable with a retry that works.
 */
export const CHAIN_READ_TIMEOUT_MS = 12_000;

function withDeadline<T>(work: Promise<T>): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const guard = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => reject(new ChainDataError()), CHAIN_READ_TIMEOUT_MS);
  });
  return Promise.race([work, guard]).finally(() => {
    clearTimeout(timer);
  });
}

function extractString(raw: unknown): string {
  if (typeof raw === "string") {
    return raw;
  }
  if (Array.isArray(raw)) {
    if (raw.length === 1 && typeof raw[0] === "string") {
      return raw[0];
    }
    throw new ChainDataError();
  }
  if (typeof raw === "object" && raw !== null) {
    const value = raw as Record<string, unknown>;
    for (const key of ["Response", "response", "result", "value", "data"]) {
      if (typeof value[key] === "string") {
        return value[key] as string;
      }
    }
  }
  throw new ChainDataError();
}

export function decodeEvalResult(raw: unknown): unknown {
  let text = extractString(raw).trim();
  if (text.startsWith("(") && text.endsWith(")")) {
    try {
      let wrapped = text.slice(1, -1).trim();
      if (wrapped.endsWith(" string")) {
        wrapped = wrapped.slice(0, -7).trimEnd();
      }
      const parsed: unknown = JSON.parse(wrapped);
      if (typeof parsed !== "string") {
        throw new Error("Invalid evaluation wrapper");
      }
      text = parsed.trim();
    } catch {
      throw new ChainDataError();
    }
  }
  if (text.startsWith('"') && text.endsWith('"') && text.length > 1) {
    try {
      const parsed: unknown = JSON.parse(text);
      if (typeof parsed === "string") {
        text = parsed.trim();
      }
    } catch {
      throw new ChainDataError();
    }
  }
  if (text.length === 0) {
    throw new ChainDataError();
  }
  try {
    return JSON.parse(text) as unknown;
  } catch {
    throw new ChainDataError();
  }
}

function numericArgument(value: string): string {
  if (!/^[0-9]+$/.test(value)) {
    throw new ChainDataError();
  }
  return value;
}

export const viewExpressions = {
  stats: "GetProtocolStatsJSON()",
  markets: "GetMarketsJSON()",
  market: (id: string) => `GetMarketJSON(${numericArgument(id)})`,
  activity: (id: string, limit: number) =>
    `GetActivityJSON(${numericArgument(id)}, ${Math.max(0, Math.min(50, limit))})`,
  position: (id: string, address: string) =>
    `GetPositionJSON(${numericArgument(id)}, ${JSON.stringify(address)})`,
  leaderboard: (limit: number) =>
    `GetLeaderboardJSON(${Math.max(0, Math.min(100, limit))})`,
  agentActivity: (address: string, limit: number) =>
    `GetAgentActivityJSON(${JSON.stringify(address)}, ${Math.max(0, Math.min(50, limit))})`,
};

async function evaluateRaw(packagePath: string, expression: string): Promise<string> {
  if (!config.isConfigured) {
    throw new ChainDataError();
  }
  try {
    const raw = await withDeadline(
      getProvider().then((provider) => provider.evaluateExpression(packagePath, expression)),
    );
    return extractString(raw).trim();
  } catch (error) {
    if (error instanceof ChainDataError) {
      throw error;
    }
    if (process.env.NODE_ENV !== "production") {
      console.error("Chain read failed", error);
    }
    throw new ChainDataError();
  }
}

async function evaluateOn(packagePath: string, expression: string): Promise<unknown> {
  try {
    return decodeEvalResult(await evaluateRaw(packagePath, expression));
  } catch (error) {
    if (error instanceof ChainDataError) {
      throw error;
    }
    throw new ChainDataError();
  }
}

export function readView(expression: string): Promise<unknown> {
  return evaluateOn(config.realmPath, expression);
}

/**
 * GetPrice answers a Go tuple, `(4415850 int64)` per line, not a JSON view, so the
 * caller parses the text. Verified against the live feed realm on 2026-12-05.
 */
export function readFeedPrice(symbol: string): Promise<string> {
  return evaluateRaw(config.feedPath, `GetPrice(${JSON.stringify(symbol)})`);
}

export async function readChainHeight(): Promise<bigint> {
  if (!config.isConfigured) {
    throw new ChainDataError();
  }
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), CHAIN_READ_TIMEOUT_MS);
  try {
    const response = await fetch(`${config.rpcUrl.replace(/\/$/, "")}/status`, {
      cache: "no-store",
      signal: controller.signal,
    });
    if (!response.ok) {
      throw new Error("Status request failed");
    }
    const payload = (await response.json()) as {
      result?: { sync_info?: { latest_block_height?: string } };
    };
    const height = payload.result?.sync_info?.latest_block_height;
    if (!height || !/^[0-9]+$/.test(height)) {
      throw new Error("Unexpected status payload");
    }
    return BigInt(height);
  } catch (error) {
    if (process.env.NODE_ENV !== "production") {
      console.error("Chain status read failed", error);
    }
    throw new ChainDataError();
  } finally {
    clearTimeout(timer);
  }
}
