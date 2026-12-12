"use client";

import { useParams } from "next/navigation";
import { BettorProfile } from "@/components/bettor/bettor-profile";
import { useAgentActivity, useLeaderboard, useMarkets } from "@/hooks/use-markets";
import { ADDRESS_FORMAT } from "@/lib/config";
import { marketQuestion } from "@/lib/market";

export default function BettorPage() {
  const params = useParams<{ address: string }>();
  const address = typeof params.address === "string" ? params.address : "";
  const valid = ADDRESS_FORMAT.test(address);

  const activityQuery = useAgentActivity(valid ? address : "", 50);
  const leaderboardQuery = useLeaderboard(100);
  const marketsQuery = useMarkets();
  const activities = activityQuery.data ?? [];
  const netUgnot =
    leaderboardQuery.data?.find((entry) => entry.address === address)?.netUgnot ?? null;
  const questions = new Map(
    (marketsQuery.data ?? []).map((market) => [market.id.toString(), marketQuestion(market)]),
  );

  return (
    <BettorProfile
      address={address}
      activities={activities}
      netUgnot={netUgnot}
      questions={questions}
      status={!valid ? "invalid" : activityQuery.isPending ? "loading" : activityQuery.isError ? "error" : "ready"}
      onRetry={() => void activityQuery.refetch()}
    />
  );
}
