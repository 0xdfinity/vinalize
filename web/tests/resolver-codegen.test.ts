import { describe, expect, it } from "vitest";
import { BLOCK_SECONDS } from "@/lib/format";
import {
  comparisonsForReturnType,
  deployerBasePath,
  estimateCloseHeight,
  estimateCloseTime,
  generateResolverCode,
  isComparisonAllowed,
  renderGnoLiteral,
  resolverDeployCommand,
  resolverPackagePath,
  resolverSlug,
  type ResolverCodegenInput,
} from "@/lib/resolver-codegen";

const BASE: ResolverCodegenInput = {
  targetPath: "gno.land/r/demo/game",
  getter: "GetWinner",
  params: [{ name: "gameID", type: "uint64" }],
  args: ["7"],
  comparison: ">=",
  expectedValue: "1",
  returnType: "uint64",
  deployerBasePath: "gno.land/r/user",
  slug: "demo_game",
};

describe("resolver slug", () => {
  it("derives a package suffix from the target path", () => {
    expect(resolverSlug("gno.land/r/demo/game")).toBe("demo_game");
    expect(resolverSlug("gno.land/r/demo/rps/boards")).toBe("demo_rps_boards");
    expect(resolverSlug("gno.land/p/demo/token")).toBe("demo_token");
  });

  it("collapses separators and caps the length", () => {
    expect(resolverSlug("gno.land/r/Demo-Realm/Game.RPS")).toBe("demo_realm_game_rps");
    expect(resolverSlug(`gno.land/r/demo/${"x".repeat(60)}`)).toHaveLength(40);
  });

  it("rejects paths without a usable name", () => {
    expect(() => resolverSlug("gno.land/r/")).toThrow();
    expect(() => resolverSlug("")).toThrow();
  });
});

describe("deployer base path", () => {
  it("drops the final realm segment", () => {
    expect(deployerBasePath("gno.land/r/user/vinalize")).toBe("gno.land/r/user");
    expect(deployerBasePath("gno.land/r/user/verdict6")).toBe("gno.land/r/user");
    expect(deployerBasePath("gno.land/r/user/vinalize/")).toBe("gno.land/r/user");
  });

  it("returns null without a usable realm base", () => {
    expect(deployerBasePath("gno.land/r/user")).toBeNull();
    expect(deployerBasePath("")).toBeNull();
    expect(deployerBasePath("not-a-path")).toBeNull();
  });

  it("builds the resolver package path", () => {
    expect(resolverPackagePath("gno.land/r/user", "demo_game")).toBe(
      "gno.land/r/user/resolver_demo_game",
    );
  });
});

describe("comparison gating", () => {
  it("gates comparisons by return type", () => {
    expect(comparisonsForReturnType("string")).toEqual(["==", "!=", "contains"]);
    expect(comparisonsForReturnType("uint64")).toEqual(["==", "!=", ">=", "<="]);
    expect(comparisonsForReturnType("int")).toEqual(["==", "!=", ">=", "<="]);
    expect(comparisonsForReturnType("int64")).toEqual(["==", "!=", ">=", "<="]);
    expect(comparisonsForReturnType("bool")).toEqual(["==", "!="]);
    expect(comparisonsForReturnType("address")).toEqual(["==", "!=", "contains"]);
  });

  it("reports whether a comparison is allowed", () => {
    expect(isComparisonAllowed("uint64", "contains")).toBe(false);
    expect(isComparisonAllowed("string", "contains")).toBe(true);
    expect(isComparisonAllowed("string", ">=")).toBe(false);
    expect(isComparisonAllowed("uint64", ">=")).toBe(true);
  });
});

describe("gno literals", () => {
  it("quotes strings and addresses", () => {
    expect(renderGnoLiteral("string", 'say "hi"')).toBe('"say \\"hi\\""');
    expect(renderGnoLiteral("address", "g1abc")).toBe('"g1abc"');
  });

  it("accepts booleans and numbers only", () => {
    expect(renderGnoLiteral("bool", "true")).toBe("true");
    expect(renderGnoLiteral("uint64", "42")).toBe("42");
    expect(renderGnoLiteral("int64", "-42")).toBe("-42");
    expect(renderGnoLiteral("int", "0")).toBe("0");
    expect(() => renderGnoLiteral("bool", "yes")).toThrow();
    expect(() => renderGnoLiteral("uint64", "-1")).toThrow();
    expect(() => renderGnoLiteral("int", "1.5")).toThrow();
    expect(() => renderGnoLiteral("string", "")).toThrow();
  });

  it("keeps a numeric literal inside the type it is passed as", () => {
    expect(renderGnoLiteral("uint64", "18446744073709551615")).toBe("18446744073709551615");
    expect(() => renderGnoLiteral("uint64", "18446744073709551616")).toThrow();
    expect(renderGnoLiteral("int64", "9223372036854775807")).toBe("9223372036854775807");
    expect(renderGnoLiteral("int64", "-9223372036854775808")).toBe("-9223372036854775808");
    expect(() => renderGnoLiteral("int64", "9223372036854775808")).toThrow();
    expect(() => renderGnoLiteral("int64", "-9223372036854775809")).toThrow();
    expect(() => renderGnoLiteral("int", "9223372036854775808")).toThrow();
  });
});

describe("generate resolver code", () => {
  it("renders the numeric comparison shape", () => {
    const code = generateResolverCode(BASE);
    expect(code).toContain("package resolver_demo_game");
    expect(code).toContain('vinalize "gno.land/r/user/vinalize"');
    expect(code).toContain('target "gno.land/r/demo/game"');
    expect(code).toContain("value := target.GetWinner(7)");
    expect(code).toContain("if value >= 1 {");
    expect(code).toContain('vinalize.Report(cross(cur), marketID, "yes")');
    expect(code).toContain('vinalize.Report(cross(cur), marketID, "no")');
    expect(code).not.toContain("strings");
    expect(code).toContain("Reports YES when GetWinner(7) is at least 1.");
  });

  it.each([
    ["==", "if value == 3 {"],
    ["!=", "if value != 3 {"],
    [">=", "if value >= 3 {"],
    ["<=", "if value <= 3 {"],
  ] as const)("renders the %s comparison", (comparison, expected) => {
    const code = generateResolverCode({
      ...BASE,
      comparison,
      expectedValue: "3",
    });
    expect(code).toContain(expected);
  });

  it("renders equality for strings and bools", () => {
    const text = generateResolverCode({
      ...BASE,
      params: [],
      args: [],
      comparison: "==",
      expectedValue: "open",
      returnType: "string",
    });
    expect(text).toContain('value := target.GetWinner()');
    expect(text).toContain('if value == "open" {');
    expect(text).toContain('Reports YES when GetWinner() equals \\"open\\".');

    const flag = generateResolverCode({
      ...BASE,
      params: [],
      args: [],
      comparison: "!=",
      expectedValue: "true",
      returnType: "bool",
    });
    expect(flag).toContain("if value != true {");
  });

  it("renders contains with the strings import", () => {
    const code = generateResolverCode({
      ...BASE,
      params: [],
      args: [],
      comparison: "contains",
      expectedValue: "ko",
      returnType: "string",
    });
    expect(code).toContain('strings "strings"');
    expect(code).toContain('if strings.Contains(value, "ko") {');
    expect(code).toContain('Reports YES when GetWinner() contains \\"ko\\".');
  });

  it("keeps the imports free of strings without contains", () => {
    const code = generateResolverCode(BASE);
    expect(code).not.toContain('"strings"');
    const importBlock = code.slice(code.indexOf("import ("), code.indexOf(")") + 1);
    expect(importBlock.split("\n")).toEqual([
      "import (",
      '\tvinalize "gno.land/r/user/vinalize"',
      '\ttarget "gno.land/r/demo/game"',
      ")",
    ]);
  });

  it("quotes string getter arguments", () => {
    const code = generateResolverCode({
      ...BASE,
      getter: "GetStatus",
      params: [
        { name: "player", type: "address" },
        { name: "tag", type: "string" },
      ],
      args: ["g1abc", 'say "hi"'],
      comparison: "==",
      expectedValue: "active",
      returnType: "string",
    });
    expect(code).toContain('value := target.GetStatus("g1abc", "say \\"hi\\"")');
    expect(code).toContain("Reports YES when GetStatus(");
    expect(code).toContain('equals \\"active\\".');
  });

  it.each([
    {
      ...BASE,
      comparison: "contains" as const,
      returnType: "uint64",
      expectedValue: "1",
    },
    {
      ...BASE,
      comparison: ">=" as const,
      returnType: "string",
      expectedValue: "1",
    },
    { ...BASE, targetPath: "not-a-path" },
    { ...BASE, getter: "getWinner" },
    { ...BASE, deployerBasePath: "gno.land/r" },
    { ...BASE, slug: "Bad Slug" },
    { ...BASE, args: [] },
    { ...BASE, expectedValue: "" },
  ])("rejects an unusable input %#", (input) => {
    expect(() => generateResolverCode(input)).toThrow();
  });
});

describe("resolver deploy command", () => {
  it("names the package, folder, and network", () => {
    expect(
      resolverDeployCommand({
        packagePath: "gno.land/r/user/resolver_demo_game",
        slug: "demo_game",
        rpcUrl: "https://rpc.onyx.testnets.gno.land:443",
        chainId: "onyx-1",
      }),
    ).toBe(
      "gnokey maketx addpkg --pkgpath gno.land/r/user/resolver_demo_game " +
        "--pkgdir ./resolver_demo_game --gas-wanted 5000000 --send \"\" KEYNAME " +
        "--remote https://rpc.onyx.testnets.gno.land:443 --chainid onyx-1 --broadcast",
    );
  });
});

describe("estimate close height", () => {
  it("converts a future date into an estimated height", () => {
    const now = Date.parse("2026-12-01T00:00:00Z");
    const target = Date.parse("2026-12-01T00:01:00Z");
    expect(estimateCloseHeight(target, now, 1000n, 3)).toBe(1020n);
    expect(estimateCloseHeight(target, now, 1000n)).toBe(
      1000n + BigInt(Math.floor(60 / BLOCK_SECONDS)),
    );
  });

  it("never estimates a height in the past", () => {
    const now = Date.parse("2026-12-01T00:00:00Z");
    const target = Date.parse("2025-01-01T00:00:00Z");
    expect(estimateCloseHeight(target, now, 1000n)).toBe(1000n);
  });

  it("returns null without a usable current height", () => {
    expect(estimateCloseHeight(1, 0, 0n)).toBeNull();
    expect(estimateCloseHeight(Number.NaN, 0, 1000n)).toBeNull();
  });
});

describe("estimate close time", () => {
  it("reads a block height back as the wall clock it lands on", () => {
    const now = Date.parse("2026-12-01T00:00:00Z");
    expect(estimateCloseTime(1020n, 1000n, now, 3)).toBe(now + 60_000);
  });

  it("round trips a picked time through the height it becomes", () => {
    const now = Date.parse("2026-12-01T00:00:00Z");
    const target = Date.parse("2026-12-01T05:00:00Z");
    const height = estimateCloseHeight(target, now, 1000n);
    expect(height).not.toBeNull();
    const projected = estimateCloseTime(height as bigint, 1000n, now);
    expect(projected).not.toBeNull();
    // The height is a whole block count, so the clock it implies can sit up to
    // one block before the time asked for, and never further behind than that.
    expect(projected as number).toBeGreaterThan(target - BLOCK_SECONDS * 1000 - 1);
    expect(projected as number).toBeLessThanOrEqual(target);
  });

  it("returns null when the height is not usable", () => {
    expect(estimateCloseTime(1000n, 1000n, Number.NaN)).toBeNull();
    expect(estimateCloseTime(0n, 1000n, 0)).toBeNull();
  });
});
