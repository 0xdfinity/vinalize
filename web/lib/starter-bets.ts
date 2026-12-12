import type { ResolverKind } from "@/lib/resolvers";

/**
 * Bets a visitor can start without writing anything. Every kind here settles
 * from chain state the realm already reads, so no relayer or feed registration
 * is involved.
 */
export type StarterBet = {
  id: string;
  question: string;
  resolverKind: ResolverKind;
  /** Base units for balance markets, validators for the validator count. */
  threshold: string;
  windowBlocks: bigint;
  windowLabel: string;
  usesWalletTarget?: boolean;
};

export const STARTER_BETS: readonly StarterBet[] = [
  {
    id: "validators-hour",
    question: "Will the network reach 60 validators within the next hour?",
    resolverKind: "valset_count",
    threshold: "60",
    windowBlocks: 7200n,
    windowLabel: "about an hour",
  },
  {
    id: "validators-day",
    question: "Will the network reach 75 validators within the next day?",
    resolverKind: "valset_count",
    threshold: "75",
    windowBlocks: 172800n,
    windowLabel: "about a day",
  },
  {
    id: "wallet-funded",
    question: "Will your wallet still hold test GNOT in two hours?",
    resolverKind: "balance",
    threshold: "1",
    windowBlocks: 14400n,
    windowLabel: "about two hours",
    usesWalletTarget: true,
  },
];

export type StarterContext = {
  currentHeight: bigint;
  walletAddress: string;
};

export function starterInput(
  starter: StarterBet,
  { currentHeight, walletAddress }: StarterContext,
): {
  question: string;
  closeHeight: string;
  resolverKind: ResolverKind;
  target: string;
  threshold: bigint;
} {
  return {
    question: starter.question,
    closeHeight: (currentHeight + starter.windowBlocks).toString(),
    resolverKind: starter.resolverKind,
    target: starter.usesWalletTarget ? walletAddress.trim() : "",
    threshold: BigInt(starter.threshold),
  };
}

export function starterRule(starter: StarterBet): string {
  const need =
    starter.resolverKind === "valset_count"
      ? `Needs ${starter.threshold} validators.`
      : "Any balance wins.";
  return `${need} Closes in ${starter.windowLabel}.`;
}
