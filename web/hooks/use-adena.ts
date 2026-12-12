"use client";

import { useCallback, useEffect, useSyncExternalStore } from "react";
import { config, normalizeTransactionHash } from "@/lib/config";
import { transactionErrorMessage, USER_MESSAGES, type WalletAction } from "@/lib/errors";

export type AdenaResponse<T> = {
  code: number;
  status: "success" | "failure";
  type: string;
  message: string;
  data: T;
};

export type AdenaAccountData = {
  address: string;
  coins: string;
  chainId?: string;
};

export type AdenaNetworkData = {
  chainId: string;
};

export type AdenaNetworkConfig = {
  chainId: string;
  rpcUrl: string;
  chainName: string;
};

export type AdenaTransactionData = {
  hash?: string;
};

export type AdenaCall = {
  func: string;
  args: string[];
  sendUgnot?: bigint;
};

type ContractEnvelope = {
  messages: Array<{
    type: "/vm.m_call";
    value: {
      caller: string;
      send: string;
      pkg_path: string;
      func: string;
      args: string[];
    };
  }>;
};

export interface AdenaApi {
  AddEstablish(appName: string): Promise<AdenaResponse<Record<string, never>>>;
  GetAccount(): Promise<AdenaResponse<AdenaAccountData>>;
  GetNetwork(): Promise<AdenaResponse<AdenaNetworkData>>;
  AddNetwork(network: AdenaNetworkConfig): Promise<AdenaResponse<AdenaNetworkConfig>>;
  SwitchNetwork(chainId: string): Promise<AdenaResponse<{ chainId: string }>>;
  DoContract(envelope: ContractEnvelope): Promise<AdenaResponse<AdenaTransactionData>>;
}

declare global {
  interface Window {
    adena?: AdenaApi;
  }
}

export type WalletStatus =
  | "checking"
  | "unavailable"
  | "disconnected"
  | "connecting"
  | "connected"
  | "error";

export type WalletState = {
  status: WalletStatus;
  address: string | null;
  balanceUgnot: bigint | null;
  chainId: string | null;
  message: string | null;
};

export type WalletView = WalletState & {
  connect: () => Promise<unknown>;
};

export type TxResult = { hash: string };

const INITIAL_STATE: WalletState = {
  status: "checking",
  address: null,
  balanceUgnot: null,
  chainId: null,
  message: null,
};

let state: WalletState = INITIAL_STATE;
const listeners = new Set<() => void>();

function setState(update: Partial<WalletState>): void {
  state = { ...state, ...update };
  listeners.forEach((listener) => listener());
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

function getSnapshot(): WalletState {
  return state;
}

function getServerSnapshot(): WalletState {
  return INITIAL_STATE;
}

function responseData<T>(response: AdenaResponse<T>): T {
  if (!response || response.status !== "success" || response.code !== 0) {
    throw new Error(response?.message || "Wallet response unavailable");
  }
  if (!response.data || typeof response.data !== "object") {
    throw new Error("Wallet response unavailable");
  }
  return response.data;
}

export function resetWalletForTests(): void {
  state = INITIAL_STATE;
  listeners.forEach((listener) => listener());
}

export function getAdenaApi(): AdenaApi | null {
  if (typeof window === "undefined") {
    return null;
  }
  const candidate = window.adena;
  if (!candidate || typeof candidate.AddEstablish !== "function") {
    return null;
  }
  return candidate;
}

export function readUgnotBalance(account: AdenaAccountData): bigint {
  if (!account || typeof account.coins !== "string") {
    throw new Error("Balance unavailable");
  }
  const coins = account.coins.trim();
  if (coins.length === 0) {
    return 0n;
  }
  let balance: bigint | undefined;
  for (const entry of coins.split(",")) {
    const match = /^([0-9]+)([A-Za-z][A-Za-z0-9/_.:-]*)$/.exec(entry.trim());
    if (!match) {
      throw new Error("Balance unavailable");
    }
    if (match[2] === "ugnot") {
      if (balance !== undefined) {
        throw new Error("Balance unavailable");
      }
      balance = BigInt(match[1]);
    }
  }
  return balance ?? 0n;
}

function accountForOnyx(account: AdenaAccountData): AdenaAccountData {
  if (typeof account.address !== "string" || account.address.length === 0) {
    throw new Error("Account unavailable");
  }
  if (account.chainId !== undefined && account.chainId !== config.chainId) {
    throw new Error(USER_MESSAGES.network);
  }
  return account;
}

export function chainIdOf(network: AdenaNetworkData | null | undefined): string | null {
  if (!network || typeof network.chainId !== "string" || network.chainId.length === 0) {
    return null;
  }
  return network.chainId;
}

export async function ensureOnyxNetwork(adena: AdenaApi): Promise<string> {
  const before = chainIdOf(responseData(await adena.GetNetwork()));
  if (before === config.chainId) {
    return config.chainId;
  }
  try {
    responseData(await adena.AddNetwork({
      chainId: config.chainId,
      rpcUrl: config.rpcUrl,
      chainName: "Onyx",
    }));
  } catch {
    // The network may already be installed. The switch below is the authority.
  }
  responseData(await adena.SwitchNetwork(config.chainId));
  const after = chainIdOf(responseData(await adena.GetNetwork()));
  if (after !== config.chainId) {
    throw new Error("Wrong network");
  }
  return config.chainId;
}

export function extractTxHash(response: unknown): string | undefined {
  if (!response || typeof response !== "object") {
    return undefined;
  }
  const data = (response as Record<string, unknown>).data;
  if (!data || typeof data !== "object") {
    return undefined;
  }
  return normalizeTransactionHash((data as Record<string, unknown>).hash);
}

export async function callRealm(
  adena: AdenaApi,
  caller: string,
  call: AdenaCall,
): Promise<TxResult> {
  const result = await callRealmMany(adena, caller, [call]);
  if (!result) {
    throw new Error("Transaction response unavailable");
  }
  return result;
}

/**
 * One signed transaction carrying several realm calls. A football fixture uses
 * this so a bettor approves a three-option market once instead of three times.
 * Returns undefined when the wallet gives no hash back.
 */
export async function callRealmMany(
  adena: AdenaApi,
  caller: string,
  calls: AdenaCall[],
): Promise<TxResult | undefined> {
  await ensureOnyxNetwork(adena);
  const account = accountForOnyx(responseData(await adena.GetAccount()));
  if (account.address !== caller) {
    throw new Error(USER_MESSAGES.account);
  }
  const response = await adena.DoContract({
    messages: calls.map((call) => ({
      type: "/vm.m_call" as const,
      value: {
        caller,
        send: call.sendUgnot && call.sendUgnot > 0n ? `${call.sendUgnot.toString()}ugnot` : "",
        pkg_path: config.realmPath,
        func: call.func,
        args: call.args,
      },
    })),
  });
  responseData(response);
  const hash = extractTxHash(response);
  return hash ? { hash } : undefined;
}

function actionError(error: unknown, action: WalletAction): Error {
  return new Error(transactionErrorMessage(error, action));
}

export function useAdena() {
  const snapshot = useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot);

  useEffect(() => {
    let disposed = false;
    let intervalId: number | undefined;
    let timeoutId: number | undefined;
    const deadline = Date.now() + 5_000;

    const stopTimers = () => {
      if (intervalId !== undefined) {
        window.clearInterval(intervalId);
        intervalId = undefined;
      }
      if (timeoutId !== undefined) {
        window.clearTimeout(timeoutId);
        timeoutId = undefined;
      }
    };

    const detect = () => {
      if (disposed) {
        return;
      }
      if (state.status !== "checking" && state.status !== "unavailable") {
        stopTimers();
        return;
      }
      if (getAdenaApi()) {
        setState({ status: "disconnected", message: null });
        stopTimers();
        return;
      }
      if (Date.now() >= deadline) {
        if (state.status === "checking") {
          setState({ status: "unavailable", message: null });
        }
        stopTimers();
      }
    };

    detect();
    if (state.status === "checking") {
      intervalId = window.setInterval(detect, 100);
      timeoutId = window.setTimeout(detect, 5_000);
    }
    window.addEventListener("load", detect);
    window.addEventListener("focus", detect);
    document.addEventListener("visibilitychange", detect);

    return () => {
      disposed = true;
      stopTimers();
      window.removeEventListener("load", detect);
      window.removeEventListener("focus", detect);
      document.removeEventListener("visibilitychange", detect);
    };
  }, []);

  const connect = useCallback(async () => {
    const adena = getAdenaApi();
    if (!adena) {
      setState({ status: "unavailable", message: "Install Adena to continue" });
      throw new Error("Wallet extension not found");
    }
    setState({ status: "connecting", message: null });
    try {
      const established = await adena.AddEstablish("Vinalize");
      if (established.type !== "ALREADY_CONNECTED") {
        responseData(established);
      }
    } catch (error) {
      const message = transactionErrorMessage(error, "connect");
      setState({ status: "error", message });
      throw actionError(error, "connect");
    }

    let chainId: string;
    try {
      chainId = await ensureOnyxNetwork(adena);
    } catch (error) {
      const message = transactionErrorMessage(error, "network");
      setState({ status: "error", message });
      throw actionError(error, "network");
    }

    try {
      const account = accountForOnyx(responseData(await adena.GetAccount()));
      const address = account.address;
      const balanceUgnot = readUgnotBalance(account);
      setState({ status: "connected", address, balanceUgnot, chainId, message: null });
      return { address, balanceUgnot };
    } catch (error) {
      const message = transactionErrorMessage(error, "connect");
      setState({ status: "error", message });
      throw actionError(error, "connect");
    }
  }, []);

  const refreshBalance = useCallback(async () => {
    if (!state.address) {
      return;
    }
    const adena = getAdenaApi();
    if (!adena) {
      return;
    }
    const connectedAddress = state.address;
    try {
      await ensureOnyxNetwork(adena);
      const account = accountForOnyx(responseData(await adena.GetAccount()));
      if (account.address !== connectedAddress) {
        setState({
          status: "disconnected",
          address: null,
          balanceUgnot: null,
          chainId: null,
          message: USER_MESSAGES.account,
        });
        return;
      }
      setState({ balanceUgnot: readUgnotBalance(account), message: null });
    } catch (error) {
      if (transactionErrorMessage(error, "network") === USER_MESSAGES.network) {
        setState({
          status: "disconnected",
          address: null,
          balanceUgnot: null,
          chainId: null,
          message: USER_MESSAGES.network,
        });
        return;
      }
      setState({ message: "Balance unavailable" });
    }
  }, []);

  const disconnect = useCallback(() => {
    setState({ status: "disconnected", address: null, balanceUgnot: null, chainId: null, message: null });
  }, []);

  const execute = useCallback(
    async (requests: AdenaCall[], action: WalletAction): Promise<TxResult> => {
      const adena = getAdenaApi();
      if (!adena || !state.address) {
        setState({ status: "disconnected", message: "Connect Adena to continue" });
        throw actionError(new Error("Wallet not connected"), "connect");
      }
      try {
        const result = await callRealmMany(adena, state.address, requests);
        if (!result) {
          throw new Error("Transaction response unavailable");
        }
        await refreshBalance();
        return result;
      } catch (error) {
        const message = transactionErrorMessage(error, action);
        if (message === USER_MESSAGES.account) {
          setState({
            status: "disconnected",
            address: null,
            balanceUgnot: null,
            chainId: null,
            message,
          });
        } else {
          setState({ message });
        }
        throw actionError(error, action);
      }
    },
    [refreshBalance],
  );

  const call = useCallback(
    (callRequest: AdenaCall, action: WalletAction) => execute([callRequest], action),
    [execute],
  );

  return {
    ...snapshot,
    connect,
    disconnect,
    refreshBalance,
    call,
    callMany: execute,
  };
}
