import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/config", () => ({
  config: {
    rpcUrl: "https://rpc.onyx.testnets.gno.land:443",
    chainId: "onyx-1",
    realmPath: "gno.land/r/g15m4r7j2udel0ayxnvg77e5gesqjvqs4rna8plc/vinalize",
  },
  FAUCET_URL: "https://faucet.gno.land/",
}));

describe("agent card route", () => {
  it("serves plain markdown the agent can read in one fetch", async () => {
    const { GET } = await import("@/app/agent.md/route");
    const response = await GET(new Request("https://vinalize.example/agent.md"));

    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toContain("text/markdown");
    expect(response.headers.get("cache-control")).toBe("no-store");

    const body = await response.text();
    expect(body).toContain("# Vinalize agent card");
    expect(body).toContain("gno.land/r/g15m4r7j2udel0ayxnvg77e5gesqjvqs4rna8plc/vinalize");
    expect(body).toContain("GetMarketsJSON()");
    expect(body).toContain("Bet marketId side");
    expect(body).not.toMatch(/--/);
  });

  it("names the request origin as the site the card was served from", async () => {
    const { GET } = await import("@/app/agent.md/route");
    const response = await GET(new Request("https://vinalize-git-branch.vercel.app/agent.md"));

    expect(await response.text()).toContain("- Web app: https://vinalize-git-branch.vercel.app");
  });

  it("serves the site index at /llms.txt", async () => {
    const { GET } = await import("@/app/llms.txt/route");
    const response = await GET(new Request("https://vinalize.example/llms.txt"));

    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toContain("text/markdown");
    expect(response.headers.get("cache-control")).toBe("no-store");

    const body = await response.text();
    expect(body).toContain("https://vinalize.example/agent.md");
    expect(body).toContain("gno.land/r/g15m4r7j2udel0ayxnvg77e5gesqjvqs4rna8plc/vinalize");
    expect(body).not.toMatch(/--/);
  });
});
