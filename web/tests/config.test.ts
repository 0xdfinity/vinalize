import { describe, expect, it, vi } from "vitest";
import { GNOWEB_BASE_URL, gnowebRealmUrl } from "@/lib/config";

describe("gnoweb links", () => {
  it("uses the gnoweb host that serves Onyx realms", () => {
    expect(GNOWEB_BASE_URL).toBe("https://gnoweb.onyx.testnets.gno.land");
  });

  it("maps a chain realm path onto its gnoweb page", () => {
    expect(
      gnowebRealmUrl("gno.land/r/g15m4r7j2udel0ayxnvg77e5gesqjvqs4rna8plc/vinalize"),
    ).toBe("https://gnoweb.onyx.testnets.gno.land/r/g15m4r7j2udel0ayxnvg77e5gesqjvqs4rna8plc/vinalize");
  });

  it("drops a trailing slash and falls back to the host when empty", () => {
    expect(gnowebRealmUrl("gno.land/r/demo/game/")).toBe(
      "https://gnoweb.onyx.testnets.gno.land/r/demo/game",
    );
    expect(gnowebRealmUrl("  ")).toBe("https://gnoweb.onyx.testnets.gno.land");
  });
});

describe("chain defaults", () => {
  const deployedRealm = "gno.land/r/g15m4r7j2udel0ayxnvg77e5gesqjvqs4rna8plc/vinalize";
  const keys = [
    "NEXT_PUBLIC_GNO_RPC_URL",
    "NEXT_PUBLIC_GNO_CHAIN_ID",
    "NEXT_PUBLIC_REALM_PATH",
    "NEXT_PUBLIC_AGENT_ADDRESS",
    "NEXT_PUBLIC_GNOSCAN_BASE_URL",
  ] as const;

  it("reads the live board with no environment file behind it", async () => {
    const saved = Object.fromEntries(keys.map((key) => [key, process.env[key]]));
    for (const key of keys) delete process.env[key];
    try {
      vi.resetModules();
      const { config } = await import("@/lib/config");
      expect(config.isConfigured).toBe(true);
      expect(config.realmPath).toBe(deployedRealm);
      expect(config.rpcUrl).toBe("https://rpc.onyx.testnets.gno.land:443");
      expect(config.agentAddress).toBe("");
    } finally {
      for (const key of keys) {
        const value = saved[key];
        if (value === undefined) delete process.env[key];
        else process.env[key] = value;
      }
    }
  });

  it("keeps an explicit realm path ahead of the default", async () => {
    const saved = process.env.NEXT_PUBLIC_REALM_PATH;
    process.env.NEXT_PUBLIC_REALM_PATH = "gno.land/r/demo/other";
    try {
      vi.resetModules();
      const { config } = await import("@/lib/config");
      expect(config.realmPath).toBe("gno.land/r/demo/other");
    } finally {
      if (saved === undefined) delete process.env.NEXT_PUBLIC_REALM_PATH;
      else process.env.NEXT_PUBLIC_REALM_PATH = saved;
    }
  });
});

describe("published agent wallet", () => {
  const AGENT = "g1a0000000000000000000000000000000000000";

  async function readEnv(value: string | undefined): Promise<string> {
    const saved = process.env.NEXT_PUBLIC_AGENT_ADDRESS;
    if (value === undefined) delete process.env.NEXT_PUBLIC_AGENT_ADDRESS;
    else process.env.NEXT_PUBLIC_AGENT_ADDRESS = value;
    try {
      vi.resetModules();
      const { config } = await import("@/lib/config");
      return config.agentAddress;
    } finally {
      if (saved === undefined) delete process.env.NEXT_PUBLIC_AGENT_ADDRESS;
      else process.env.NEXT_PUBLIC_AGENT_ADDRESS = saved;
    }
  }

  it("keeps a well formed wallet", async () => {
    expect(await readEnv(AGENT)).toBe(AGENT);
  });

  it("trims the value around it", async () => {
    expect(await readEnv(`  ${AGENT}\t`)).toBe(AGENT);
  });

  it("treats a blank value as no agent published", async () => {
    expect(await readEnv(undefined)).toBe("");
    expect(await readEnv("")).toBe("");
    expect(await readEnv("   ")).toBe("");
  });

  it("drops a wallet that is not a real address instead of labelling nothing", async () => {
    expect(await readEnv("g1short")).toBe("");
    expect(await readEnv("gno.land/r/demo/agents")).toBe("");
    expect(await readEnv(AGENT.toUpperCase())).toBe("");
    expect(await readEnv(`${AGENT}extra`)).toBe("");
  });
});
