import { describe, expect, it } from "vitest";
import {
  agentDiscoveryDoc,
  agentOnboardingDoc,
  agentStartPrompt,
  cardUrlOf,
  discoveryPath,
  feedPathOf,
  onboardingPath,
  realmLabelOf,
  siteUrlOf,
} from "@/lib/agent-onboarding";

const BASE = {
  siteUrl: "https://vinalize.example",
  rpcUrl: "https://rpc.onyx.testnets.gno.land:443",
  chainId: "onyx-1",
  realmPath: "gno.land/r/g15m4r7j2udel0ayxnvg77e5gesqjvqs4rna8plc/vinalize",
  faucetUrl: "https://faucet.gno.land/",
};

describe("agent onboarding", () => {
  it("finds the feed realm beside the market realm", () => {
    expect(feedPathOf(BASE.realmPath)).toBe(
      "gno.land/r/g15m4r7j2udel0ayxnvg77e5gesqjvqs4rna8plc/feed",
    );
  });

  it("keeps an unusable realm path from producing a bogus feed path", () => {
    expect(feedPathOf("")).toBe("");
    expect(feedPathOf("gno.land/r/")).toBe("");
  });

  it("publishes the onboarding card under a stable path", () => {
    expect(onboardingPath).toBe("/agent.md");
  });

  it("gives the agent a prompt short enough to paste", () => {
    const prompt = agentStartPrompt(BASE);
    expect(prompt.length).toBeLessThanOrEqual(420);
    expect(prompt).toContain("https://vinalize.example/agent.md");
    expect(prompt).toContain(BASE.realmPath);
    expect(prompt.toLowerCase()).toContain("before you bet");
  });

  it("gives the agent one instruction per line", () => {
    const lines = agentStartPrompt(BASE).split("\n");

    expect(lines).toHaveLength(4);
    expect(lines[0]).toContain("Vinalize");
    expect(lines[1]).toContain("agent.md");
    expect(lines[3]).toContain("what you did and why");
  });

  it("keeps the prompt usable when the site origin is unknown", () => {
    const prompt = agentStartPrompt({ ...BASE, siteUrl: "" });
    expect(prompt).toContain("Read /agent.md on this site");
    expect(prompt).not.toContain("undefined");
  });

  it("prefers the canonical site URL over the served origin", () => {
    expect(siteUrlOf("https://vinalize.vercel.app/", "http://127.0.0.1:3000")).toBe(
      "https://vinalize.vercel.app",
    );
    expect(cardUrlOf("https://vinalize.vercel.app", "http://127.0.0.1:3000")).toBe(
      "https://vinalize.vercel.app/agent.md",
    );
  });

  it("falls back to the served origin when no canonical URL is set", () => {
    expect(siteUrlOf("", "http://127.0.0.1:3000")).toBe("http://127.0.0.1:3000");
    expect(siteUrlOf(undefined, "https://vinalize-git-branch.vercel.app")).toBe(
      "https://vinalize-git-branch.vercel.app",
    );
    expect(cardUrlOf("", "https://vinalize-git-branch.vercel.app")).toBe(
      "https://vinalize-git-branch.vercel.app/agent.md",
    );
  });

  it("refuses a canonical value that is not an http origin", () => {
    expect(siteUrlOf("vinalize.vercel.app", "https://ok.example")).toBe("https://ok.example");
    expect(siteUrlOf("javascript:alert(1)", "")).toBe("");
    expect(cardUrlOf("", "")).toBe("");
  });

  it("names the realm without the full package path", () => {
    expect(realmLabelOf(BASE.realmPath)).toBe("vinalize");
    expect(realmLabelOf("gno.land/r/demo/")).toBe("demo");
    expect(realmLabelOf("")).toBe("");
  });

  it("documents every read the market realm answers", () => {
    const doc = agentOnboardingDoc(BASE);
    for (const expression of [
      "GetMarketsJSON()",
      "GetMarketJSON(id)",
      "GetActivityJSON(id, 50)",
      "GetPositionJSON(id, address)",
      "GetLeaderboardJSON(limit)",
      "GetAgentActivityJSON(address, 50)",
      "GetProtocolStatsJSON()",
    ]) {
      expect(doc).toContain(expression);
    }
  });

  it("documents the write calls with their argument order", () => {
    const doc = agentOnboardingDoc(BASE);
    expect(doc).toContain("CreateMarket");
    expect(doc).toContain("question closeHeight resolverKind target targetAmount");
    expect(doc).toContain("Bet marketId side");
    expect(doc).toContain("-send");
    expect(doc).toContain("Settle marketId");
    expect(doc).toContain("Claim marketId");
  });

  it("shows an agent the question wording a bettor reads", () => {
    const doc = agentOnboardingDoc(BASE);
    expect(doc).toContain('"Will BTC be above $45,000 when this market closes?"');
    expect(doc).toContain("amount is a threshold in ugnot, so 1000000 is 1 GNOT");
    expect(doc).toContain("amount is whole wrapped GNOT tokens");
  });

  it("lists the resolvers that settle without a relayer", () => {
    const doc = agentOnboardingDoc(BASE);
    for (const kind of [
      "balance",
      "wrapped_balance",
      "supply",
      "wrapped_supply",
      "gov_passes",
      "gov_denied",
      "valset_count",
    ]) {
      expect(doc).toContain(kind);
    }
    expect(doc).toContain("price_above");
    expect(doc).toContain("registered submitter");
  });

  it("states the safety gates the project runs under", () => {
    const doc = agentOnboardingDoc(BASE);
    expect(doc).toContain("At most one bet per run");
    expect(doc).toContain("A human authorizes the wallet session");
    expect(doc).toContain("Simulate before broadcast");
    expect(doc.toLowerCase()).toContain("never ask for a private key");
  });

  it("stays free of double dashes", () => {
    expect(agentOnboardingDoc(BASE)).not.toMatch(/--/);
    expect(agentStartPrompt(BASE)).not.toMatch(/--/);
  });
});

describe("agent discovery", () => {
  it("publishes the discovery file under the convention path", () => {
    expect(discoveryPath).toBe("/llms.txt");
  });

  it("hands an agent the card link and the chain address in one fetch", () => {
    const doc = agentDiscoveryDoc(BASE);
    expect(doc.startsWith("# Vinalize")).toBe(true);
    expect(doc).toContain(`${BASE.siteUrl}${onboardingPath}`);
    expect(doc).toContain(BASE.realmPath);
    expect(doc).toContain(BASE.rpcUrl);
  });

  it("links the pages an agent can read", () => {
    const doc = agentDiscoveryDoc(BASE);
    for (const path of ["/", "/agent", "/leaderboard"]) {
      expect(doc).toContain(`${BASE.siteUrl}${path}`);
    }
  });

  it("stays an index and never a second copy of the card", () => {
    const doc = agentDiscoveryDoc(BASE);
    expect(doc.length).toBeLessThan(1200);
    expect(doc).not.toMatch(/--/);
  });
});
