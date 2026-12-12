"use client";

import { useState } from "react";
import {
  CreateMarketDialog,
  useCreateMarketAction,
  useCreateMarketsAction,
  type FixtureOption,
} from "@/components/markets/create-market-dialog";
import { MarketGrid } from "@/components/markets/market-grid";
import { FollowingRail } from "@/components/social/following-rail";
import { useFixtures } from "@/hooks/use-fixtures";
import { useAdena } from "@/hooks/use-adena";
import {
  useAgentActivity,
  useChainHeight,
  useFollowingActivity,
  useMarkets,
  useProtocolStats,
  useWalletCount,
} from "@/hooks/use-markets";
import { config } from "@/lib/config";
import { deriveAgentStats } from "@/lib/agents";
import { fixtureNamesLookup } from "@/lib/market";
import type { StarterBet } from "@/lib/starter-bets";

export default function HomePage() {
  const marketsQuery = useMarkets();
  const statsQuery = useProtocolStats();
  const agentQuery = useAgentActivity(config.agentAddress, 50);
  const heightQuery = useChainHeight();
  const fixturesQuery = useFixtures();
  const following = useFollowingActivity();
  const wallet = useAdena();
  const [createOpen, setCreateOpen] = useState(false);
  const [starter, setStarter] = useState<StarterBet | null>(null);
  const createMarket = useCreateMarketAction();
  const createMarkets = useCreateMarketsAction();

  const agentActivity = agentQuery.data ?? [];
  const agentMarketIds = Array.from(
    new Set(agentActivity.map((activity) => activity.marketId.toString())),
  );
  const agentStats = deriveAgentStats({ activities: agentActivity });
  const walletCount = useWalletCount({
    markets: marketsQuery.data ?? [],
    agentAddress: config.agentAddress,
    agentHasActivity: agentStats.state === "betting",
  });

  const fixtures: FixtureOption[] = (fixturesQuery.data ?? []).map((fixture) => ({
    matchId: fixture.matchId,
    home: fixture.home,
    away: fixture.away,
    competition: fixture.competition,
    kickoffMs: Date.parse(fixture.kickoff),
  }));
  const fixturesStatus = fixturesQuery.isPending
    ? "loading"
    : fixturesQuery.isError
      ? "error"
      : "ready";

  return (
    <>
      <MarketGrid
        markets={marketsQuery.data ?? []}
        stats={statsQuery.data}
        walletCount={walletCount}
        agentMarketIds={agentMarketIds}
        agentStats={config.isConfigured ? agentStats : undefined}
        namesFor={fixtureNamesLookup(fixtures, marketsQuery.data ?? [])}
        status={
          !config.isConfigured
            ? "error"
            : marketsQuery.isPending
              ? "loading"
              : marketsQuery.isError
                ? "error"
                : "ready"
        }
        currentHeight={heightQuery.data ?? 0n}
        onRetry={config.isConfigured ? () => void marketsQuery.refetch() : undefined}
        onCreate={() => {
          setStarter(null);
          setCreateOpen(true);
        }}
        onPickStarter={(picked) => {
          setStarter(picked);
          setCreateOpen(true);
        }}
      />
      <FollowingRail entries={following.entries} status={following.status} />
      <CreateMarketDialog
        open={createOpen}
        onOpenChange={setCreateOpen}
        wallet={wallet}
        currentHeight={heightQuery.data ?? 0n}
        onCreate={createMarket}
        onCreateMany={createMarkets}
        starter={starter}
        fixtures={fixtures}
        fixturesStatus={fixturesStatus}
      />
    </>
  );
}
