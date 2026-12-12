import { describe, expect, it } from "vitest";
import { feedPriceToInput, parseGetPrice } from "@/lib/feed";

const LIVE_BTC = ["(4415850 int64)", "(2 uint8)", "(1634065 int64)", "(true bool)"].join("\n");

describe("feed price decoding", () => {
  it("reads the tuple shape the feed realm answers with", () => {
    expect(parseGetPrice("BTC", LIVE_BTC)).toEqual({
      symbol: "BTC",
      units: 4415850n,
      height: 1634065,
    });
  });

  it("treats an unobserved symbol as no price rather than a price of zero", () => {
    const empty = ["(0 int64)", "(0 uint8)", "(0 int64)", "(false bool)"].join("\n");
    expect(parseGetPrice("BTC", empty)).toBeNull();
  });

  it("rescales a quote with more decimals than a market stores", () => {
    const raw = ["(44158500000 int64)", "(6 uint8)", "(1634065 int64)", "(true bool)"].join("\n");
    expect(parseGetPrice("BTC", raw)?.units).toBe(4415850n);
  });

  it("rescales a whole-dollar quote up to cents", () => {
    const raw = ["(56 int64)", "(0 uint8)", "(1634071 int64)", "(true bool)"].join("\n");
    expect(parseGetPrice("SOL", raw)?.units).toBe(5600n);
  });

  it("refuses a truncated answer instead of guessing", () => {
    expect(parseGetPrice("BTC", "(4415850 int64)\n(2 uint8)")).toBeNull();
    expect(parseGetPrice("BTC", "")).toBeNull();
    expect(parseGetPrice("BTC", "not a tuple")).toBeNull();
  });

  it("refuses a value it cannot hold exactly", () => {
    const raw = ["(1e9 int64)", "(2 uint8)", "(1634065 int64)", "(true bool)"].join("\n");
    expect(parseGetPrice("BTC", raw)).toBeNull();
  });
});

describe("feed price as an input value", () => {
  it("drops cents a bettor would never type", () => {
    expect(feedPriceToInput(4415850n)).toBe("44158.5");
    expect(feedPriceToInput(4415800n)).toBe("44158");
    expect(feedPriceToInput(72n)).toBe("0.72");
    expect(feedPriceToInput(5n)).toBe("0.05");
    expect(feedPriceToInput(10n)).toBe("0.1");
  });
});
