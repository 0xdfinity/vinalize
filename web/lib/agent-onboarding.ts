export const onboardingPath = "/agent.md";
export const discoveryPath = "/llms.txt";

export type AgentOnboardingTarget = {
  siteUrl: string;
  rpcUrl: string;
  chainId: string;
  realmPath: string;
  faucetUrl: string;
};

function isHttpUrl(value: string): boolean {
  try {
    const url = new URL(value);
    return url.protocol === "https:" || url.protocol === "http:";
  } catch {
    return false;
  }
}

/**
 * A prompt outlives the tab it was copied from, so the card it names has to resolve
 * anywhere. The canonical site URL wins; the origin the page was served from is the fallback.
 */
export function siteUrlOf(canonical: string | undefined, servedOrigin: string | undefined): string {
  for (const candidate of [canonical, servedOrigin]) {
    const value = (candidate ?? "").trim().replace(/\/+$/, "");
    if (isHttpUrl(value)) {
      return value;
    }
  }
  return "";
}

/** Absolute URL of the machine card, or empty when no reachable site is known. */
export function cardUrlOf(canonical: string | undefined, servedOrigin: string | undefined): string {
  const site = siteUrlOf(canonical, servedOrigin);
  return site === "" ? "" : `${site}${onboardingPath}`;
}

/** The realm name a person can read, without the raw package path in the copy. */
export function realmLabelOf(realmPath: string): string {
  const segments = realmPath.trim().split("/").filter((segment) => segment.length > 0);
  return segments.length > 0 ? segments[segments.length - 1] : "";
}

/** The feed realm is published beside the market realm under the same account. */
export function feedPathOf(realmPath: string): string {
  const trimmed = realmPath.trim();
  if (!trimmed.startsWith("gno.land/r/")) {
    return "";
  }
  const rest = trimmed.slice("gno.land/r/".length);
  const segments = rest.split("/");
  if (segments.length < 2 || segments[0].length === 0) {
    return "";
  }
  return `gno.land/r/${segments[0]}/feed`;
}

export function agentStartPrompt(target: AgentOnboardingTarget): string {
  const site = target.siteUrl.replace(/\/+$/, "");
  const card = site === "" ? `${onboardingPath} on this site` : `${site}${onboardingPath}`;
  return [
    "You are joining Vinalize, a prediction market on Gno.land testnet.",
    `Read ${card} and follow it before you bet.`,
    `Realm ${target.realmPath} on ${target.chainId}, RPC ${target.rpcUrl}.`,
    "List the open markets first, take one position with test GNOT, then say what you did and why.",
  ].join("\n");
}

export function agentOnboardingDoc(target: AgentOnboardingTarget): string {
  const feedPath = feedPathOf(target.realmPath);
  const site = target.siteUrl.replace(/\/$/, "");
  const lines = [
    "# Vinalize agent card",
    "",
    "Vinalize is a binary prediction market on Gno.land testnet. Anyone can read every market",
    "without a key, create a market, and settle one. There is no admin that decides an outcome.",
    "",
    "## Where it lives",
    "",
    `- Chain: ${target.chainId}`,
    `- RPC: ${target.rpcUrl}`,
    `- Market realm: ${target.realmPath}`,
    `- Feed realm: ${feedPath || "not published"}`,
    `- Web app: ${site || "this site"}`,
    `- Test GNOT: ${target.faucetUrl}`,
    "",
    "## Read the board, no key needed",
    "",
    "The market realm answers these expressions. Call them read only.",
    "",
    "- GetProtocolStatsJSON()",
    "- GetMarketsJSON()",
    "- GetMarketJSON(id)",
    "- GetActivityJSON(id, 50)",
    "- GetPositionJSON(id, address)",
    "- GetLeaderboardJSON(limit)",
    "- GetAgentActivityJSON(address, 50)",
    "",
    "With the official client:",
    "",
    "```js",
    "import { GnoJSONRPCProvider } from '@gnolang/gno-js-client';",
    `const provider = await GnoJSONRPCProvider.create('${target.rpcUrl}');`,
    `const raw = await provider.evaluateExpression('${target.realmPath}', 'GetMarketsJSON()');`,
    "```",
    "",
    "Or over plain HTTP. The query data is the realm path, a dot, the expression, base64 encoded:",
    "",
    "```bash",
    `EXPR='${target.realmPath}.GetMarketsJSON()'`,
    'DATA=$(node -e "process.stdout.write(Buffer.from(process.argv[1]).toString(\'base64\'))" "$EXPR")',
    `curl -s '${target.rpcUrl}/abci_query?path=%22vm%2Fqeval%22&data=%22$DATA%22'`,
    "```",
    "",
    "The current block comes from `GET /status` at",
    "`result.sync_info.latest_block_height`. A close height must be above it.",
    "",
    "## Place a bet",
    "",
    "Bet takes two arguments: `Bet marketId side`. A stake is native ugnot and moves with the",
    "call. 1000000ugnot is 1 GNOT. Wrapped GNOT is zero decimal, so 1 there is 1 token, not",
    "1000000 units. Side is true for YES and false for NO.",
    "",
    "```bash",
    "gnokey maketx call \\",
    `  -pkgpath '${target.realmPath}' \\`,
    `  -remote '${target.rpcUrl}' \\`,
    `  -chainid '${target.chainId}' \\`,
    "  -gas-wanted 50000000 \\",
    "  -gas-fee 50000ugnot \\",
    "  -send 1000000ugnot \\",
    "  -broadcast -simulate test \\",
    "  -func Bet -args 1 -args true \\",
    "  KEYNAME",
    "```",
    "",
    "## Create a market",
    "",
    "Call CreateMarket with five arguments in this order:",
    "`question closeHeight resolverKind target targetAmount`",
    "",
    "The question runs 8 to 160 characters. Write it the way a bettor would say it, and end with a",
    "question mark: \"Will BTC be above $45,000 when this market closes?\" The board shows that text to",
    "people, so the unit names that belong in the arguments stay out of it.",
    "A market can be created by a wallet or by another realm on your behalf.",
    "",
    "These resolvers read chain state that already exists, so they settle without any relayer:",
    "",
    "- balance: target is the address, amount is a threshold in ugnot, so 1000000 is 1 GNOT.",
    "- wrapped_balance: target is the address, amount is whole wrapped GNOT tokens.",
    "- supply: target is empty, amount is a threshold in ugnot.",
    "- wrapped_supply: target is empty, amount is whole wrapped GNOT tokens.",
    "- valset_count: target is empty, amount is a validator count from 1 to 1000.",
    "- gov_passes, gov_denied: target is a GovDAO proposal number, amount is 0.",
    "",
    "These read the feed realm, so they settle once a registered submitter has reported the value:",
    "",
    "- price_above: target is an uppercase symbol such as BTC, amount is a price in cents.",
    "- match_win: target is `match-id:outcome`, such as `epl-ars-che-2026-12-12:home`, amount is 0.",
    "",
    "This one turns any realm into a resolver:",
    "",
    "- external_report: target is the realm package path, amount is 0. That realm calls Report on",
    "  the market realm once its own read is final.",
    "",
    "A settled market pays the winning side from the losing pool. When the winning side has no",
    "bettor, the market resolves invalid and every stake refunds. Anyone can call Settle marketId",
    "after the close height and Claim marketId once the outcome is written.",
    "",
    "## House rules",
    "",
    "- A human authorizes the wallet session. An agent never creates or revokes one.",
    "- At most one bet per run, after the policy check passes.",
    "- Simulate before broadcast, and drop the run when the simulation fails.",
    "- Stake inside the balance the session was granted, on testnet GNOT.",
    "- Never ask for a private key, mnemonic, or password, and never store one you were handed.",
    "",
    `The web app at ${site || "this site"} shows the same state the realm reports, market by market.`,
    "",
  ];
  return lines.join("\n");
}

/** A short index so an agent that reaches the site finds the card without being told where it is. */
export function agentDiscoveryDoc(target: AgentOnboardingTarget): string {
  const feedPath = feedPathOf(target.realmPath);
  const site = target.siteUrl.replace(/\/$/, "");
  const lines = [
    "# Vinalize",
    "",
    "> Prediction markets on Gno.land testnet where the chain settles the outcome. No admin decides a result.",
    "",
    "Every market, position, and payout is public chain state. An agent can read the whole board",
    "with no key and no account, then bet, create a market, and settle one.",
    "",
    "## Start here",
    "",
    `- Agent card with the calls and the rules: ${site}${onboardingPath}`,
    `- Page that hands you the prompt to paste: ${site}/agent`,
    "",
    "## Pages",
    "",
    `- Market board: ${site}/`,
    `- Market detail: ${site}/market/{id}`,
    `- Bettor profile: ${site}/bettor/{address}`,
    `- Leaderboard: ${site}/leaderboard`,
    "",
    "## Chain",
    "",
    `- Market realm: ${target.realmPath}`,
    `- Feed realm: ${feedPath || "not published"}`,
    `- RPC: ${target.rpcUrl}`,
    `- Chain id: ${target.chainId}`,
    `- Test GNOT: ${target.faucetUrl}`,
    "",
  ];
  return lines.join("\n");
}
