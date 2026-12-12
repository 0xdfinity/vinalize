"use client";

import { PortfolioView } from "@/components/portfolio/portfolio-view";
import { useAdena } from "@/hooks/use-adena";
import { useChainHeight } from "@/hooks/use-markets";
import { usePortfolio } from "@/hooks/use-portfolio";
import { config } from "@/lib/config";

export default function PortfolioPage() {
  const wallet = useAdena();
  const heightQuery = useChainHeight();
  const portfolio = usePortfolio(wallet.address);

  return (
    <PortfolioView
      address={wallet.address}
      walletStatus={wallet.status}
      walletMessage={wallet.message}
      connect={wallet.connect}
      markets={portfolio.markets}
      positions={portfolio.positions}
      failedReads={portfolio.failed}
      status={portfolio.status}
      currentHeight={heightQuery.data ?? 0n}
      onRetry={config.isConfigured ? portfolio.refetch : undefined}
    />
  );
}
