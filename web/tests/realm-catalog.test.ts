import { afterEach, describe, expect, it, vi } from "vitest";
import {
  CURATED_REALM_PATHS,
  fetchRealmCatalog,
  filterRealms,
  parseRealmPaths,
  rankRealmPaths,
  RealmCatalogError,
  realmNoise,
  searchRealms,
} from "@/lib/realm-catalog";

const ADDRESS = "g15m4r7j2udel0ayxnvg77e5gesqjvqs4rna8plc";

describe("parse realm paths", () => {
  it("splits the newline answer, trims, dedupes and keeps only loadable realms", () => {
    const raw = [
      "gno.land/r/gnoland/wugnot",
      "  gno.land/r/gnoland/wugnot  ",
      "gno.land/r/demo",
      "gno.land/p/demo/pkg",
      "",
      "gno.land/r/aaa/simple",
    ].join("\n");
    expect(parseRealmPaths(raw)).toEqual([
      "gno.land/r/gnoland/wugnot",
      "gno.land/r/aaa/simple",
    ]);
  });

  it("returns an empty list for an empty answer", () => {
    expect(parseRealmPaths("")).toEqual([]);
  });
});

describe("realm noise", () => {
  it("is zero for a tidy namespace/name path", () => {
    expect(realmNoise("gno.land/r/gnoland/wugnot")).toBe(0);
  });

  it("counts nesting past the namespace and name", () => {
    expect(realmNoise("gno.land/r/demo/a/b/c")).toBe(2);
  });

  it("counts long and digit-heavy segments", () => {
    expect(realmNoise("gno.land/r/demo/abcdefghijklmnopqrstuvwxyz")).toBe(2);
    expect(realmNoise("gno.land/r/demo/build12345")).toBe(2);
  });

  it("treats an address namespace as mild noise", () => {
    expect(realmNoise(`gno.land/r/${ADDRESS}/game`)).toBe(1);
  });
});

describe("rank realm paths", () => {
  it("keeps the curated order", () => {
    expect(rankRealmPaths([...CURATED_REALM_PATHS].reverse())).toEqual([
      ...CURATED_REALM_PATHS,
    ]);
  });

  it("puts a curated realm before its own subpaths and everything else", () => {
    const ranked = rankRealmPaths([
      "gno.land/r/aaa/simple",
      "gno.land/r/gnoland/wugnot/v1",
      "gno.land/r/gnoland/wugnot",
    ]);
    expect(ranked).toEqual([
      "gno.land/r/gnoland/wugnot",
      "gno.land/r/gnoland/wugnot/v1",
      "gno.land/r/aaa/simple",
    ]);
  });

  it("orders the rest by noise, then alphabetically", () => {
    const ranked = rankRealmPaths([
      "gno.land/r/zzz/toolongsegmentabcdefghijklmnop",
      "gno.land/r/aaa/a/b/c/d",
      `gno.land/r/${ADDRESS}/demo`,
      "gno.land/r/aaa/build12345",
      "gno.land/r/aaa/simple",
    ]);
    expect(ranked).toEqual([
      "gno.land/r/aaa/simple",
      `gno.land/r/${ADDRESS}/demo`,
      "gno.land/r/aaa/build12345",
      "gno.land/r/zzz/toolongsegmentabcdefghijklmnop",
      "gno.land/r/aaa/a/b/c/d",
    ]);
  });

  it("drops duplicates and non-realm paths", () => {
    expect(rankRealmPaths(["gno.land/r/aaa/b", "gno.land/r/aaa/b", "gno.land/p/x/y"])).toEqual([
      "gno.land/r/aaa/b",
    ]);
  });
});

const PATHS = [
  "gno.land/r/gnoland/wugnot",
  "gno.land/r/gnoland/boards2/v0",
  "gno.land/r/demo/game",
  "gno.land/r/aaa/market",
];

describe("filter realms", () => {
  it("matches case-insensitively anywhere in the path", () => {
    expect(filterRealms(PATHS, "WUGNOT")).toEqual(["gno.land/r/gnoland/wugnot"]);
    expect(filterRealms(PATHS, "gno.land/r/gnoland")).toEqual([
      "gno.land/r/gnoland/wugnot",
      "gno.land/r/gnoland/boards2/v0",
    ]);
  });

  it("matches after the namespace, so the chain prefix is optional", () => {
    expect(filterRealms(PATHS, "gnoland/wugnot")).toEqual(["gno.land/r/gnoland/wugnot"]);
    expect(filterRealms(PATHS, "boards2/v0")).toEqual(["gno.land/r/gnoland/boards2/v0"]);
    expect(filterRealms(PATHS, "demo/")).toEqual(["gno.land/r/demo/game"]);
  });

  it("returns every path for an empty term and none for a miss", () => {
    expect(filterRealms(PATHS, "  ")).toEqual(PATHS);
    expect(filterRealms(PATHS, "nope")).toEqual([]);
  });
});

describe("search realms", () => {
  const many = Array.from({ length: 20 }, (_, index) => `gno.land/r/demo/realm${index}`);

  it("caps the typeahead at eight by default", () => {
    expect(searchRealms(many, "demo")).toHaveLength(8);
  });

  it("honours a smaller limit and never returns more than the cap", () => {
    expect(searchRealms(many, "demo", 3)).toHaveLength(3);
    expect(searchRealms(many, "demo", 500)).toHaveLength(20);
  });
});

function qpathsResponse(paths: string[]): unknown {
  return {
    jsonrpc: "2.0",
    id: 1,
    result: {
      response: {
        ResponseBase: { Error: null, Data: btoa(paths.join("\n")), Log: "", Info: "" },
      },
    },
  };
}

function stubRpc(payload: unknown) {
  const fetchMock = vi.fn<typeof fetch>(
    async () => ({ ok: true, json: async () => payload }) as Response,
  );
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

describe("fetch realm catalog", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("reads vm/qpaths at the maximum limit and ranks the answer", async () => {
    const fetchMock = stubRpc(
      qpathsResponse(["gno.land/r/aaa/b", "gno.land/r/gnoland/wugnot"]),
    );
    const catalog = await fetchRealmCatalog("https://rpc.example");
    expect(catalog).toEqual(["gno.land/r/gnoland/wugnot", "gno.land/r/aaa/b"]);

    const request = fetchMock.mock.calls[0][1];
    const body = JSON.parse(String(request?.body)) as {
      params: { path: string; data: string };
    };
    expect(body.params.path).toBe("vm/qpaths?limit=10000");
    expect(atob(body.params.data)).toBe("gno.land/r");
  });

  it("fails soft with a typed error when the node cannot be reached", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn<typeof fetch>(async () => {
        throw new Error("offline");
      }),
    );
    await expect(fetchRealmCatalog("https://rpc.example")).rejects.toBeInstanceOf(
      RealmCatalogError,
    );
  });

  it("fails soft on an rpc error envelope", async () => {
    stubRpc({ error: { code: -32602 } });
    await expect(fetchRealmCatalog("https://rpc.example")).rejects.toBeInstanceOf(
      RealmCatalogError,
    );
  });

  it("returns an empty catalog when the node lists nothing", async () => {
    stubRpc(qpathsResponse([]));
    await expect(fetchRealmCatalog("https://rpc.example")).resolves.toEqual([]);
  });
});
