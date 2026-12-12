import { afterEach, describe, expect, it, vi } from "vitest";
import {
  decodeQfileResponse,
  gnoSourceFiles,
  packageExists,
  parseRealmFunctions,
  realmFunctionSignature,
  RealmSourceError,
} from "@/lib/realm-explorer";

const FIXTURE = `
package game

import (
\t"fmt"
)

// GetWinner is a simple getter.
func GetWinner(gameID uint64) bool {
\treturn score(gameID) > 0
}

func getScore(gameID uint64) int {
\treturn 0
}

func GetName() string {
\treturn "game"
}

func (g Game) Count() uint64 {
\treturn 0
}

func GetPair(value int) (bool, string) {
\treturn true, "x"
}

func GetList() []string {
\treturn nil
}

func GetLookup(lookup map[string]string) bool {
\treturn false
}

func GetHolder() address {
\treturn ""
}

func GetCount() int {
\treturn 0
}

func GetBalance(value uint64, flag bool) uint64 {
\treturn value
}

func GetMutates(value int) {
\tvalue++
}

// func GetCommented() bool { return true }
`;

describe("parse realm functions", () => {
  it("lists exported getters with simple signatures", () => {
    const names = parseRealmFunctions(FIXTURE).map((fn) => fn.name);
    expect(names).toEqual([
      "GetWinner",
      "GetName",
      "GetHolder",
      "GetCount",
      "GetBalance",
    ]);
  });

  it("captures getter params and return types", () => {
    const winner = parseRealmFunctions(FIXTURE)[0];
    expect(winner.params).toEqual([{ name: "gameID", type: "uint64" }]);
    expect(winner.returnType).toBe("bool");
    expect(realmFunctionSignature(winner)).toBe("GetWinner(gameID uint64)");
  });

  it("captures zero param getters", () => {
    const named = parseRealmFunctions(FIXTURE).find((fn) => fn.name === "GetName");
    expect(named?.params).toEqual([]);
    expect(named?.returnType).toBe("string");
  });

  it("skips multi returns and complex types", () => {
    const names = parseRealmFunctions(FIXTURE).map((fn) => fn.name);
    expect(names).not.toContain("GetPair");
    expect(names).not.toContain("GetList");
    expect(names).not.toContain("GetLookup");
    expect(names).not.toContain("GetMutates");
  });

  it("skips unexported functions and methods", () => {
    const names = parseRealmFunctions(FIXTURE).map((fn) => fn.name);
    expect(names).not.toContain("getScore");
    expect(names).not.toContain("Count");
  });

  it("ignores functions inside comments", () => {
    const names = parseRealmFunctions(FIXTURE).map((fn) => fn.name);
    expect(names).not.toContain("GetCommented");
  });

  it("handles multi line signatures", () => {
    const source = `
func GetWinner(
\tgameID uint64,
) bool {
\treturn true
}
`;
    expect(parseRealmFunctions(source)).toEqual([
      { name: "GetWinner", params: [{ name: "gameID", type: "uint64" }], returnType: "bool" },
    ]);
  });

  it("returns an empty list for a source with no getters", () => {
    expect(parseRealmFunctions("package only\n\nfunc helper() {}\n")).toEqual([]);
  });
});

describe("gno source files", () => {
  it("keeps plain gno files from a qfile listing", () => {
    expect(gnoSourceFiles("proxy.gno\ngnomod.toml\ntypes.gno\n")).toEqual([
      "proxy.gno",
      "types.gno",
    ]);
  });

  it("skips test files", () => {
    expect(gnoSourceFiles("game.gno\ngame_test.gno\ngame_filetest.gno\n")).toEqual(["game.gno"]);
  });
});

function responseBase(data: string | null, log = ""): unknown {
  return {
    jsonrpc: "2.0",
    id: 1,
    result: {
      response: {
        ResponseBase: { Error: null, Data: data, Events: null, Log: log, Info: "" },
        Key: null,
        Value: null,
        Proof: null,
        Height: "0",
      },
    },
  };
}

describe("decode qfile response", () => {
  it("decodes the base64 file payload", () => {
    const payload = responseBase(btoa("package game\n"));
    expect(decodeQfileResponse(payload)).toBe("package game\n");
  });

  it("throws when the chain reports the file or package unavailable", () => {
    const payload = responseBase(null, "package \"gno.land/r/none\" is not available");
    expect(() => decodeQfileResponse(payload)).toThrow(RealmSourceError);
    expect(() => decodeQfileResponse(payload)).toThrow("Realm not found");
  });

  it("throws on an rpc error envelope", () => {
    expect(() => decodeQfileResponse({ error: { code: -32602 } })).toThrow(RealmSourceError);
    expect(() => decodeQfileResponse({ error: { code: -32602 } })).toThrow(
      "Can't reach the network",
    );
  });

  it("throws on an empty payload", () => {
    expect(() => decodeQfileResponse(responseBase(null))).toThrow(RealmSourceError);
    expect(() => decodeQfileResponse({ result: {} })).toThrow(RealmSourceError);
    expect(() => decodeQfileResponse(null)).toThrow(RealmSourceError);
  });
});

function stubRpc(payload: unknown) {
  const fetchMock = vi.fn(async () => ({ ok: true, json: async () => payload }) as Response);
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

describe("package exists", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("is true when the package returns a source file list", async () => {
    const fetchMock = stubRpc(responseBase(btoa("resolver.gno\ngnomod.toml\n")));
    await expect(
      packageExists("https://rpc.example", "gno.land/r/demo/resolver"),
    ).resolves.toBe(true);
    expect(fetchMock).toHaveBeenCalledOnce();
  });

  it("is false when the chain reports the package not available", async () => {
    stubRpc(responseBase(null, 'package "gno.land/r/demo/resolver" is not available'));
    await expect(
      packageExists("https://rpc.example", "gno.land/r/demo/resolver"),
    ).resolves.toBe(false);
  });

  it("throws when the chain cannot be reached", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => {
        throw new Error("offline");
      }),
    );
    await expect(
      packageExists("https://rpc.example", "gno.land/r/demo/resolver"),
    ).rejects.toBeInstanceOf(RealmSourceError);
  });
});
