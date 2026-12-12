export type PublicConfig = {
  rpcUrl: string;
  chainId: string;
  realmPath: string;
  /**
   * The feed realm the price and match markets settle from. The create flow reads
   * the current price off it so a level is chosen against a real number.
   */
  feedPath: string;
  /**
   * The on-chain blog realm. Posts, likes, comments and reposts live there, not
   * in the market realm, so a blog read never touches settlement state.
   */
  blogRealmPath: string;
  /**
   * The one published agent wallet. It is the whole basis for calling a bet an
   * agent bet, because a realm record carries no agent flag of its own. Empty is
   * a supported value: it turns agent labeling off across the app.
   */
  agentAddress: string;
  siteUrl: string;
  explorerBaseUrl: string;
  isConfigured: boolean;
};

const DEFAULT_RPC_URL = "https://rpc.onyx.testnets.gno.land:443";
const DEFAULT_CHAIN_ID = "onyx-1";
const DEFAULT_EXPLORER = "https://gnoscan.io";
const REALM_PREFIX = "gno.land/r/";

/** The realm live on Onyx today. A clone with no env file still reads the real board. */
const DEFAULT_REALM_PATH = "gno.land/r/g15m4r7j2udel0ayxnvg77e5gesqjvqs4rna8plc/vinalize";

/** The feed is published by the same account, so it sits beside the market realm. */
const DEFAULT_FEED_PATH = "gno.land/r/g15m4r7j2udel0ayxnvg77e5gesqjvqs4rna8plc/feed";

/** The blog realm published beside the market realm. */
const DEFAULT_BLOG_REALM_PATH = "gno.land/r/g15m4r7j2udel0ayxnvg77e5gesqjvqs4rna8plc/blog";

export const ADDRESS_FORMAT = /^g1[0-9a-z]{38}$/;

/** Official Gno faucet hub, linked from docs.gno.land. Serves the Onyx faucet for onyx-1. */
export const FAUCET_URL = "https://faucet.gno.land/";

function readPublicValue(value: string | undefined, fallback: string): string {
  return value && value.trim().length > 0 ? value.trim() : fallback;
}

/**
 * A malformed agent address would label nothing and read back as "no agent bets",
 * which is the wrong kind of quiet. It falls back to the unregistered state so the
 * UI says the agent is not published instead of implying it never bet.
 */
function readAgentAddress(value: string | undefined): string {
  const address = readPublicValue(value, "");
  return ADDRESS_FORMAT.test(address) ? address : "";
}

function isHttpUrl(value: string): boolean {
  try {
    const url = new URL(value);
    return url.protocol === "https:" || url.protocol === "http:";
  } catch {
    return false;
  }
}

function buildConfig(): PublicConfig {
  const rpcUrl = readPublicValue(process.env.NEXT_PUBLIC_GNO_RPC_URL, DEFAULT_RPC_URL);
  const chainId = readPublicValue(process.env.NEXT_PUBLIC_GNO_CHAIN_ID, DEFAULT_CHAIN_ID);
  const realmPath = readPublicValue(process.env.NEXT_PUBLIC_REALM_PATH, DEFAULT_REALM_PATH);
  const feedPath = readPublicValue(process.env.NEXT_PUBLIC_FEED_PATH, DEFAULT_FEED_PATH);
  const blogRealmPath = readPublicValue(
    process.env.NEXT_PUBLIC_BLOG_REALM_PATH,
    DEFAULT_BLOG_REALM_PATH,
  );
  const agentAddress = readAgentAddress(process.env.NEXT_PUBLIC_AGENT_ADDRESS);
  /** Canonical site origin, so a prompt handed to an agent names a card it can reach. */
  const siteUrl = readPublicValue(process.env.NEXT_PUBLIC_SITE_URL, "").replace(/\/+$/, "");
  const explorerBaseUrl = readPublicValue(
    process.env.NEXT_PUBLIC_GNOSCAN_BASE_URL,
    DEFAULT_EXPLORER,
  );

  return {
    rpcUrl,
    chainId,
    realmPath,
    feedPath,
    blogRealmPath,
    agentAddress,
    siteUrl: isHttpUrl(siteUrl) ? siteUrl : "",
    explorerBaseUrl,
    isConfigured:
      isHttpUrl(rpcUrl) &&
      chainId === DEFAULT_CHAIN_ID &&
      realmPath.startsWith(REALM_PREFIX) &&
      feedPath.startsWith(REALM_PREFIX),
  };
}

export const config: PublicConfig = buildConfig();

export function normalizeTransactionHash(value: unknown): string | undefined {
  if (typeof value !== "string") {
    return undefined;
  }
  const hash = value.trim();
  if (/^(?:0x)?[0-9a-fA-F]{64}$/.test(hash)) {
    return hash.replace(/^0x/, "").toUpperCase();
  }
  if (!/^[A-Za-z0-9+/]{43}=$/.test(hash)) {
    return undefined;
  }
  try {
    const decoded = atob(hash);
    if (btoa(decoded) !== hash) {
      return undefined;
    }
    return Array.from(decoded, (character) =>
      character.charCodeAt(0).toString(16).padStart(2, "0"),
    ).join("").toUpperCase();
  } catch {
    return undefined;
  }
}

export function explorerTransactionUrl(hash: string): string {
  const normalized = normalizeTransactionHash(hash);
  if (!normalized) {
    throw new Error("Transaction hash unavailable");
  }
  const query = new URLSearchParams({ txhash: normalized, chainId: config.chainId });
  return `${config.explorerBaseUrl.replace(/\/$/, "")}/transactions/details?${query.toString()}`;
}

/** gnoweb host for the Onyx testnet realms. */
export const GNOWEB_BASE_URL = "https://gnoweb.onyx.testnets.gno.land";

/** gnoweb page for a realm package path, e.g. gno.land/r/demo/game. */
export function gnowebRealmUrl(realmPath: string): string {
  const trimmed = realmPath.trim().replace(/^\/+|\/+$/g, "");
  if (trimmed.length === 0) {
    return GNOWEB_BASE_URL;
  }
  const withoutChain = trimmed.startsWith("gno.land/") ? trimmed.slice("gno.land".length) : `/${trimmed}`;
  return `${GNOWEB_BASE_URL}${withoutChain}`;
}
