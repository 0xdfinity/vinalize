export type WalletAction = "connect" | "network" | "create" | "bet" | "settle" | "claim";

const MESSAGES = {
  connect: "Wallet connection rejected",
  network: "Wrong network",
  balance: "Insufficient balance",
  closed: "Market closed",
  settle: "Settlement not ready",
  claim: "Claim not available",
  account: "Wallet account changed",
  rejected: "Transaction rejected",
  failed: "Transaction failed",
  unavailable: "Can't reach the network",
} as const;

export function errorText(error: unknown): string {
  if (error instanceof Error) {
    return error.message;
  }
  if (typeof error === "string") {
    return error;
  }
  return "";
}

export function transactionErrorMessage(error: unknown, action: WalletAction): string {
  const text = errorText(error).toLowerCase();

  if (/reject|denied|refused|cancel/.test(text)) {
    if (action === "network") {
      return MESSAGES.network;
    }
    return action === "connect" ? MESSAGES.connect : MESSAGES.rejected;
  }
  if (
    /not installed|no wallet|object has no method|function is not a function/.test(text)
    || (action === "connect" && /wallet|adena|extension/.test(text) && /not found|unavailable|missing/.test(text))
  ) {
    return MESSAGES.connect;
  }
  if (/wrong network|chain id|chainid|switch/.test(text)) {
    return MESSAGES.network;
  }
  if (/account changed/.test(text)) {
    return MESSAGES.account;
  }
  if (/insufficient|not enough|funds/.test(text)) {
    return MESSAGES.balance;
  }
  if (/closed|close height|expired/.test(text)) {
    return MESSAGES.closed;
  }
  if (/settle|not ready/.test(text)) {
    return MESSAGES.settle;
  }
  if (/claim|already claimed|no position/.test(text)) {
    return MESSAGES.claim;
  }
  return MESSAGES.failed;
}

export const USER_MESSAGES = MESSAGES;
