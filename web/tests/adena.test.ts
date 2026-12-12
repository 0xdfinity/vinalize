import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  chainIdOf,
  callRealm,
  extractTxHash,
  readUgnotBalance,
  resetWalletForTests,
  useAdena,
  type AdenaApi,
  type AdenaResponse,
} from "@/hooks/use-adena";
import { config, explorerTransactionUrl } from "@/lib/config";
import { transactionErrorMessage } from "@/lib/errors";

const ADDRESS = "g1pymrz428hx9fwat04ahwxe9y9hlvetjw7y0p2t";
const SWITCHED_ADDRESS = "g1m0rgan0rla00ygmdmp55f5m0unvsvknluyg2a4";
const BASE64_HASH = "p7ezwnq4XYlzlTHwtyWYRTVT8snrhxJZ9RBjjiKGJXE=";
const HEX_HASH = "A7B7B3C27AB85D89739531F0B72598453553F2C9EB871259F510638E22862571";

function response<T>(type: string, data: T): AdenaResponse<T> {
  return { code: 0, status: "success", type, message: "Success", data };
}

function mockAdena(overrides: Partial<AdenaApi> = {}): AdenaApi {
  return {
    AddEstablish: vi.fn(async () => response("CONNECTION_SUCCESS", {})),
    GetAccount: vi.fn(async () => response("GET_ACCOUNT", {
      address: ADDRESS,
      coins: "5000000ugnot",
      chainId: "onyx-1",
    })),
    GetNetwork: vi.fn(async () => response("GET_NETWORK_SUCCESS", { chainId: "onyx-1" })),
    AddNetwork: vi.fn(async (network) => response("ADD_NETWORK_SUCCESS", network)),
    SwitchNetwork: vi.fn(async (chainId) => response("SWITCH_NETWORK_SUCCESS", { chainId })),
    DoContract: vi.fn(async () => response("TRANSACTION_SENT", { hash: BASE64_HASH })),
    ...overrides,
  };
}

function install(adena: AdenaApi) {
  window.adena = adena;
}

beforeEach(() => {
  resetWalletForTests();
  delete window.adena;
});

afterEach(() => {
  vi.useRealTimers();
});

describe("Adena wallet boundary", () => {
  it("reports a missing extension only after the detection window", async () => {
    vi.useFakeTimers();
    const { result } = renderHook(() => useAdena());
    expect(result.current.status).toBe("checking");

    await act(async () => {
      await vi.advanceTimersByTimeAsync(4_999);
    });
    expect(result.current.status).toBe("checking");

    await act(async () => {
      await vi.advanceTimersByTimeAsync(1);
    });

    expect(result.current.status).toBe("unavailable");
    expect(vi.getTimerCount()).toBe(0);
  });

  it("stops every detector when multiple hooks time out", async () => {
    vi.useFakeTimers();
    const { result } = renderHook(() => ({ first: useAdena(), second: useAdena() }));

    await act(async () => {
      await vi.advanceTimersByTimeAsync(5_000);
    });

    expect(result.current.first.status).toBe("unavailable");
    expect(result.current.second.status).toBe("unavailable");
    expect(vi.getTimerCount()).toBe(0);
  });

  it("stops detection after an early connection attempt fails", async () => {
    vi.useFakeTimers();
    const { result } = renderHook(() => useAdena());

    await act(async () => {
      await expect(result.current.connect()).rejects.toThrow("Wallet extension not found");
    });
    expect(result.current.status).toBe("unavailable");
    expect(vi.getTimerCount()).toBeGreaterThan(0);

    await act(async () => {
      await vi.advanceTimersByTimeAsync(5_000);
    });

    expect(vi.getTimerCount()).toBe(0);
  });

  it("detects a provider injected after the initial check without wallet calls", async () => {
    vi.useFakeTimers();
    const { result } = renderHook(() => useAdena());
    await act(async () => {
      await vi.advanceTimersByTimeAsync(100);
    });

    const adena = mockAdena();
    install(adena);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(100);
    });

    expect(result.current.status).toBe("disconnected");
    for (const method of Object.values(adena)) {
      expect(method).not.toHaveBeenCalled();
    }
  });

  it("recovers when Adena becomes available after an unavailable state without wallet calls", async () => {
    vi.useFakeTimers();
    const { result } = renderHook(() => useAdena());
    await act(async () => {
      await vi.advanceTimersByTimeAsync(5_000);
    });
    expect(result.current.status).toBe("unavailable");

    const adena = mockAdena();
    install(adena);
    act(() => {
      window.dispatchEvent(new Event("focus"));
    });

    expect(result.current.status).toBe("disconnected");
    for (const method of Object.values(adena)) {
      expect(method).not.toHaveBeenCalled();
    }
  });

  it("rejects a provider without a callable connection method", async () => {
    vi.useFakeTimers();
    install({} as AdenaApi);
    const { result } = renderHook(() => useAdena());
    await act(async () => {
      await vi.advanceTimersByTimeAsync(5_000);
    });

    expect(result.current.status).toBe("unavailable");
  });

  it("reports a rejected connection", async () => {
    install(
      mockAdena({
        AddEstablish: vi.fn(async () => {
          throw new Error("User rejected request");
        }),
      }),
    );
    const { result } = renderHook(() => useAdena());
    await act(async () => {
      await expect(result.current.connect()).rejects.toThrow("Wallet connection rejected");
    });
    expect(result.current.status).toBe("error");
    expect(result.current.message).toBe("Wallet connection rejected");
  });

  it("rejects a resolved connection failure", async () => {
    install(mockAdena({
      AddEstablish: vi.fn<AdenaApi["AddEstablish"]>(async () => ({
        code: 1,
        status: "failure",
        type: "CONNECTION_FAILED",
        message: "User rejected request",
        data: {},
      })),
    }));
    const { result } = renderHook(() => useAdena());
    await act(async () => {
      await expect(result.current.connect()).rejects.toThrow("Wallet connection rejected");
    });
    expect(result.current.status).toBe("error");
    expect(result.current.message).toBe("Wallet connection rejected");
  });

  it("connects through response envelopes and reads the coin string balance", async () => {
    const adena = mockAdena({
      GetNetwork: vi
        .fn()
        .mockResolvedValueOnce(response("GET_NETWORK_SUCCESS", { chainId: "other-network" }))
        .mockResolvedValue(response("GET_NETWORK_SUCCESS", { chainId: "onyx-1" })),
    });
    install(adena);
    const { result } = renderHook(() => useAdena());

    await act(async () => {
      await result.current.connect();
    });

    expect(adena.AddEstablish).toHaveBeenCalledWith("Vinalize");
    expect(adena.AddNetwork).toHaveBeenCalledWith(
      expect.objectContaining({ chainId: "onyx-1", rpcUrl: config.rpcUrl }),
    );
    expect(adena.SwitchNetwork).toHaveBeenCalledWith("onyx-1");
    expect(result.current.status).toBe("connected");
    expect(result.current.balanceUgnot).toBe(5_000_000n);
    expect(result.current.address).toBe(ADDRESS);
  });

  it("reads the active account after switching networks", async () => {
    let network = "other-network";
    const adena = mockAdena({
      GetNetwork: vi.fn(async () => response("GET_NETWORK_SUCCESS", { chainId: network })),
      SwitchNetwork: vi.fn(async (chainId) => {
        network = chainId;
        return response("SWITCH_NETWORK_SUCCESS", { chainId });
      }),
      GetAccount: vi.fn(async () => response("GET_ACCOUNT", {
        address: network === "onyx-1" ? SWITCHED_ADDRESS : ADDRESS,
        coins: "7000000ugnot",
        chainId: network,
      })),
    });
    install(adena);
    const { result } = renderHook(() => useAdena());

    await act(async () => {
      await result.current.connect();
    });

    expect(adena.GetAccount).toHaveBeenCalledOnce();
    expect(vi.mocked(adena.GetAccount).mock.invocationCallOrder[0]).toBeGreaterThan(
      vi.mocked(adena.SwitchNetwork).mock.invocationCallOrder[0],
    );
    expect(result.current.status).toBe("connected");
    expect(result.current.address).toBe(SWITCHED_ADDRESS);
    expect(result.current.balanceUgnot).toBe(7_000_000n);
  });

  it("rejects an account that still reports another network", async () => {
    install(mockAdena({
      GetAccount: vi.fn(async () => response("GET_ACCOUNT", {
        address: ADDRESS,
        coins: "5000000ugnot",
        chainId: "other-network",
      })),
    }));
    const { result } = renderHook(() => useAdena());

    await act(async () => {
      await expect(result.current.connect()).rejects.toThrow("Wrong network");
    });
    expect(result.current.status).not.toBe("connected");
    expect(result.current.address).toBeNull();
  });

  it("clears the connected account when refresh returns another address", async () => {
    let address = ADDRESS;
    const adena = mockAdena({
      GetAccount: vi.fn(async () => response("GET_ACCOUNT", {
        address,
        coins: "5000000ugnot",
        chainId: "onyx-1",
      })),
    });
    install(adena);
    const { result } = renderHook(() => useAdena());
    await act(async () => {
      await result.current.connect();
    });

    address = SWITCHED_ADDRESS;
    await act(async () => {
      await result.current.refreshBalance();
    });

    expect(result.current.status).toBe("disconnected");
    expect(result.current.address).toBeNull();
    expect(result.current.balanceUgnot).toBeNull();
    expect(result.current.message).toBe("Wallet account changed");
  });

  it("clears connected wallet state when refresh cannot switch networks", async () => {
    let network = "onyx-1";
    const adena = mockAdena({
      GetNetwork: vi.fn(async () => response("GET_NETWORK_SUCCESS", { chainId: network })),
      SwitchNetwork: vi.fn(async () => {
        throw new Error("User rejected request");
      }),
    });
    install(adena);
    const { result } = renderHook(() => useAdena());
    await act(async () => {
      await result.current.connect();
    });

    network = "other-network";
    await act(async () => {
      await result.current.refreshBalance();
    });

    expect(result.current.status).toBe("disconnected");
    expect(result.current.address).toBeNull();
    expect(result.current.balanceUgnot).toBeNull();
    expect(result.current.chainId).toBeNull();
    expect(result.current.message).toBe("Wrong network");
  });

  it("rejects a contract call when the active account no longer matches", async () => {
    let address = ADDRESS;
    const adena = mockAdena({
      GetAccount: vi.fn(async () => response("GET_ACCOUNT", {
        address,
        coins: "5000000ugnot",
        chainId: "onyx-1",
      })),
    });
    install(adena);
    const { result } = renderHook(() => useAdena());
    await act(async () => {
      await result.current.connect();
    });

    address = SWITCHED_ADDRESS;
    await act(async () => {
      await expect(
        result.current.call({ func: "Bet", args: ["1", "true"] }, "bet"),
      ).rejects.toThrow("Wallet account changed");
    });
    expect(adena.DoContract).not.toHaveBeenCalled();
  });

  it("rejects a malformed balance without connecting", async () => {
    install(mockAdena({
      GetAccount: vi.fn<AdenaApi["GetAccount"]>(async () => response("GET_ACCOUNT", {
        address: ADDRESS,
        coins: "not-a-coin",
        chainId: "onyx-1",
      })),
    }));
    const { result } = renderHook(() => useAdena());
    await act(async () => {
      await expect(result.current.connect()).rejects.toThrow();
    });
    expect(result.current.status).not.toBe("connected");
  });

  it("rejects a resolved account failure", async () => {
    install(mockAdena({
      GetAccount: vi.fn<AdenaApi["GetAccount"]>(async () => ({
        code: 1,
        status: "failure",
        type: "NO_ACCOUNT",
        message: "Account unavailable",
        data: { address: ADDRESS, coins: "5000000ugnot", chainId: "onyx-1" },
      })),
    }));
    const { result } = renderHook(() => useAdena());
    await act(async () => {
      await expect(result.current.connect()).rejects.toThrow();
    });
    expect(result.current.status).not.toBe("connected");
  });

  it("reports a rejected network switch", async () => {
    install(mockAdena({
      GetNetwork: vi.fn(async () => response("GET_NETWORK_SUCCESS", { chainId: "other-network" })),
      SwitchNetwork: vi.fn(async () => {
        throw new Error("User rejected request");
      }),
    }));
    const { result } = renderHook(() => useAdena());
    await act(async () => {
      await expect(result.current.connect()).rejects.toThrow("Wrong network");
    });
    expect(result.current.message).toBe("Wrong network");
  });

  it("signs the current call envelope and normalizes the returned base64 hash", async () => {
    const adena = mockAdena();
    install(adena);
    const { result } = renderHook(() => useAdena());
    await act(async () => {
      await result.current.connect();
    });

    let hash: string | undefined;
    await act(async () => {
      const tx = await result.current.call(
        { func: "Bet", args: ["1", "true"], sendUgnot: 1_000_000n },
        "bet",
      );
      hash = tx.hash;
    });

    expect(hash).toBe(HEX_HASH);
    expect(adena.DoContract).toHaveBeenCalledWith({
      messages: [
        {
          type: "/vm.m_call",
          value: {
            caller: ADDRESS,
            send: "1000000ugnot",
            pkg_path: config.realmPath,
            func: "Bet",
            args: ["1", "true"],
          },
        },
      ],
    });
  });

  it("reports a rejected contract call", async () => {
    install(mockAdena({
      DoContract: vi.fn(async () => {
        throw new Error("User rejected request");
      }),
    }));
    const { result } = renderHook(() => useAdena());
    await act(async () => {
      await result.current.connect();
    });
    await act(async () => {
      await expect(
        result.current.call({ func: "Bet", args: ["1", "false"] }, "bet"),
      ).rejects.toThrow("Transaction rejected");
    });
  });

  it("rejects a resolved contract failure", async () => {
    install(mockAdena({
      DoContract: vi.fn<AdenaApi["DoContract"]>(async () => ({
        code: 1,
        status: "failure",
        type: "TRANSACTION_FAILED",
        message: "Transaction failed",
        data: {},
      })),
    }));
    const { result } = renderHook(() => useAdena());
    await act(async () => {
      await result.current.connect();
    });
    await act(async () => {
      await expect(
        result.current.call({ func: "Bet", args: ["1", "false"] }, "bet"),
      ).rejects.toThrow("Transaction failed");
    });
  });

  it("rejects a successful response without a valid transaction hash", async () => {
    const adena = mockAdena({
      DoContract: vi.fn<AdenaApi["DoContract"]>(async () => response("TRANSACTION_SENT", {})),
    });
    await expect(callRealm(adena, ADDRESS, { func: "Claim", args: ["1"] })).rejects.toThrow(
      "Transaction response unavailable",
    );
  });
});

describe("wallet value helpers", () => {
  it("does not treat a missing market as a missing wallet", () => {
    expect(transactionErrorMessage(new Error("market not found"), "bet")).toBe("Transaction failed");
    expect(transactionErrorMessage(new Error("Wallet extension not found"), "connect")).toBe(
      "Wallet connection rejected",
    );
  });

  it("parses chain ids and coin string balances", () => {
    expect(chainIdOf({ chainId: "onyx-1" })).toBe("onyx-1");
    expect(chainIdOf(null)).toBeNull();
    expect(readUgnotBalance({ address: "g1", coins: "42ugnot,100stake" })).toBe(42n);
    expect(readUgnotBalance({ address: "g1", coins: "100stake" })).toBe(0n);
    expect(readUgnotBalance({ address: "g1", coins: "" })).toBe(0n);
    expect(readUgnotBalance({ address: "g1", coins: "0ugnot" })).toBe(0n);
    expect(() => readUgnotBalance({ address: "g1", coins: "-1ugnot" })).toThrow();
    expect(() => readUgnotBalance({ address: "g1", coins: "1.5ugnot" })).toThrow();
    expect(() => readUgnotBalance({ address: "g1", coins: "1ugnot,2ugnot" })).toThrow();
  });

  it("extracts and normalizes only valid transaction hashes", () => {
    expect(extractTxHash(response("TRANSACTION_SENT", { hash: BASE64_HASH }))).toBe(HEX_HASH);
    expect(extractTxHash(response("TRANSACTION_SENT", { hash: HEX_HASH.toLowerCase() }))).toBe(HEX_HASH);
    expect(extractTxHash(response("TRANSACTION_SENT", { hash: `0x${HEX_HASH}` }))).toBe(HEX_HASH);
    expect(extractTxHash(response("TRANSACTION_SENT", { hash: "ABCDEF1234567890" }))).toBeUndefined();
    expect(extractTxHash(response("TRANSACTION_SENT", {}))).toBeUndefined();
    expect(extractTxHash({ txHash: HEX_HASH })).toBeUndefined();
  });

  it("builds the Gnoscan detail route with uppercase hex and the chain id", () => {
    expect(explorerTransactionUrl(BASE64_HASH)).toBe(
      `https://gnoscan.io/transactions/details?txhash=${HEX_HASH}&chainId=onyx-1`,
    );
    expect(explorerTransactionUrl(HEX_HASH)).toBe(
      `https://gnoscan.io/transactions/details?txhash=${HEX_HASH}&chainId=onyx-1`,
    );
    expect(() => explorerTransactionUrl("invalid")).toThrow("Transaction hash unavailable");
  });
});
