import { describe, expect, it } from "vitest";
import {
  COMPETITION_IDS,
  DEFAULT_GAS_FEE,
  DEFAULT_GAS_WANTED,
  loadConfig,
  parseCompetitions,
  parseGnokeyCmd,
  parseMatchLimit,
  parsePollSeconds,
  parseSymbols,
  parseWindowHours,
} from "../src/config.ts";

describe("parseGnokeyCmd", () => {
  it("defaults to the plain gnokey binary", () => {
    expect(parseGnokeyCmd(undefined)).toEqual(["gnokey"]);
    expect(parseGnokeyCmd("   ")).toEqual(["gnokey"]);
  });

  it("splits a wrapper command into argv tokens", () => {
    expect(parseGnokeyCmd("wsl.exe -e /usr/local/bin/gnokey")).toEqual([
      "wsl.exe",
      "-e",
      "/usr/local/bin/gnokey",
    ]);
  });

  it("reaches the config when the environment names a wrapper", () => {
    const config = loadConfig({ RELAYER_GNOKEY_CMD: "wsl.exe -e /usr/local/bin/gnokey" });
    expect(config.gnokeyCmd).toEqual(["wsl.exe", "-e", "/usr/local/bin/gnokey"]);
  });
});

describe("parseSymbols", () => {
  it("falls back to the six v1 default symbols when unset", () => {
    expect(parseSymbols(undefined)).toEqual(["BTC", "ETH", "SOL", "XRP", "DOGE", "BNB"]);
  });

  it("keeps every default symbol inside the realm price charset", () => {
    for (const symbol of parseSymbols(undefined)) {
      expect(/^[A-Z0-9]{1,16}$/.test(symbol)).toBe(true);
    }
  });

  it("splits on commas and drops blanks and whitespace", () => {
    expect(parseSymbols(" BTC , ETH ,,SOL ")).toEqual(["BTC", "ETH", "SOL"]);
    expect(parseSymbols("")).toEqual([]);
  });
});

describe("parseCompetitions", () => {
  it("falls back to the premier league and the champions league", () => {
    expect(parseCompetitions(undefined)).toEqual([
      { id: "epl", name: "English Premier League", tagSlug: "premier-league", prefix: "epl" },
      { id: "ucl", name: "UEFA Champions League", tagSlug: "ucl", prefix: "ucl" },
    ]);
  });

  it("keeps only the two v1 competitions in the catalogue", () => {
    expect(Object.keys(COMPETITION_IDS)).toEqual(["epl", "ucl"]);
  });

  it("matches ids case insensitively, trims and deduplicates", () => {
    expect(parseCompetitions(" UCL ,, epl ").map(c => c.id)).toEqual(["ucl", "epl"]);
    expect(parseCompetitions("ucl,UCL").map(c => c.id)).toEqual(["ucl"]);
  });

  it("drops unknown competitions and returns none for an empty override", () => {
    expect(parseCompetitions("bundesliga")).toEqual([]);
    expect(parseCompetitions("ucl,liga").map(c => c.id)).toEqual(["ucl"]);
    expect(parseCompetitions("")).toEqual([]);
  });
});

describe("parseMatchLimit", () => {
  it("accepts positive integers up to the gamma page cap and clamps the rest", () => {
    expect(parseMatchLimit("50")).toBe(50);
    expect(parseMatchLimit("500")).toBe(100);
    expect(parseMatchLimit("0")).toBe(100);
    expect(parseMatchLimit("-5")).toBe(100);
    expect(parseMatchLimit("abc")).toBe(100);
    expect(parseMatchLimit(undefined)).toBe(100);
  });
});

describe("parseWindowHours", () => {
  it("accepts positive hour counts and falls back otherwise", () => {
    expect(parseWindowHours("24")).toBe(24);
    expect(parseWindowHours("0")).toBe(72);
    expect(parseWindowHours("-1")).toBe(72);
    expect(parseWindowHours("later")).toBe(72);
    expect(parseWindowHours(undefined)).toBe(72);
  });
});

describe("parsePollSeconds", () => {
  it("accepts positive numbers and falls back to the default otherwise", () => {
    expect(parsePollSeconds("5")).toBe(5);
    expect(parsePollSeconds("0")).toBe(30);
    expect(parsePollSeconds("-2")).toBe(30);
    expect(parsePollSeconds("abc")).toBe(30);
    expect(parsePollSeconds(undefined)).toBe(30);
  });
});

describe("loadConfig", () => {
  it("applies every default", () => {
    expect(loadConfig({})).toEqual({
      symbols: ["BTC", "ETH", "SOL", "XRP", "DOGE", "BNB"],
      competitions: [
        { id: "epl", name: "English Premier League", tagSlug: "premier-league", prefix: "epl" },
        { id: "ucl", name: "UEFA Champions League", tagSlug: "ucl", prefix: "ucl" },
      ],
      matchLimit: 100,
      windowHours: 72,
      broadcast: false,
      keyName: "vinalize-relayer",
      passwordFile: null,
      gasWanted: DEFAULT_GAS_WANTED,
      gasFee: DEFAULT_GAS_FEE,
      pollSeconds: 30,
      once: false,
      gnokeyCmd: ["gnokey"],
    });
  });

  it("keeps the default gas ceiling above a measured price submission", () => {
    // A live SubmitPrice on Onyx consumed 4098548 gas during simulation.
    expect(Number(DEFAULT_GAS_WANTED)).toBeGreaterThan(4098548);
  });

  it("reads the gas fee from the environment", () => {
    expect(loadConfig({ RELAYER_GAS_FEE: "30000ugnot" }).gasFee).toBe("30000ugnot");
    expect(loadConfig({ RELAYER_GAS_FEE: "  " }).gasFee).toBe(DEFAULT_GAS_FEE);
  });

  it("enables broadcast only for the exact yes value", () => {
    expect(loadConfig({ RELAYER_BROADCAST: "yes" }).broadcast).toBe(true);
    expect(loadConfig({ RELAYER_BROADCAST: "YES" }).broadcast).toBe(false);
    expect(loadConfig({ RELAYER_BROADCAST: "1" }).broadcast).toBe(false);
    expect(loadConfig({ RELAYER_BROADCAST: "" }).broadcast).toBe(false);
  });

  it("keeps simulate only mode no matter how the sports knobs are set", () => {
    for (const env of [
      { RELAYER_COMPETITIONS: "epl,ucl" },
      { RELAYER_COMPETITIONS: "" },
      { RELAYER_MATCH_LIMIT: "100", RELAYER_RESULT_WINDOW_HOURS: "1" },
    ]) {
      expect(loadConfig(env).broadcast).toBe(false);
    }
  });

  it("passes through overrides", () => {
    const config = loadConfig({
      RELAYER_SYMBOLS: "DOGE,XRP",
      RELAYER_COMPETITIONS: "ucl",
      RELAYER_MATCH_LIMIT: "25",
      RELAYER_RESULT_WINDOW_HOURS: "6",
      RELAYER_KEY_NAME: "mykey",
      RELAYER_PASSWORD_FILE: "/run/relayer/password",
      RELAYER_GAS_WANTED: "4000000",
      RELAYER_GAS_FEE: "30000ugnot",
      RELAYER_POLL_SECONDS: "10",
    });
    expect(config.symbols).toEqual(["DOGE", "XRP"]);
    expect(config.competitions.map(c => c.id)).toEqual(["ucl"]);
    expect(config.matchLimit).toBe(25);
    expect(config.windowHours).toBe(6);
    expect(config.keyName).toBe("mykey");
    expect(config.passwordFile).toBe("/run/relayer/password");
    expect(config.gasWanted).toBe("4000000");
    expect(config.gasFee).toBe("30000ugnot");
    expect(config.pollSeconds).toBe(10);
  });

  it("turns sports results off with an empty competition override", () => {
    expect(loadConfig({ RELAYER_COMPETITIONS: "" }).competitions).toEqual([]);
  });

  it("treats blank overrides as unset", () => {
    const config = loadConfig({ RELAYER_KEY_NAME: "  ", RELAYER_PASSWORD_FILE: "", RELAYER_GAS_WANTED: " " });
    expect(config.keyName).toBe("vinalize-relayer");
    expect(config.passwordFile).toBeNull();
    expect(config.gasWanted).toBe("8000000");
  });
});

describe("parseOnce", () => {
  it("runs one round and exits only for the exact yes value", () => {
    expect(loadConfig({ RELAYER_ONCE: "yes" }).once).toBe(true);
    expect(loadConfig({ RELAYER_ONCE: "YES" }).once).toBe(false);
    expect(loadConfig({}).once).toBe(false);
  });
});
