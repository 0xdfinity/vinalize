import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import type { WalletView } from "@/hooks/use-adena";
import { Navbar } from "@/components/layout/navbar";
import { FAUCET_URL } from "@/lib/config";
import { makeWallet } from "./fixtures";

const mocks = vi.hoisted(() => ({
  useAdena: vi.fn(),
  useChainHeight: vi.fn(),
  usePathname: vi.fn(),
}));

vi.mock("@/hooks/use-adena", () => ({ useAdena: mocks.useAdena }));
vi.mock("@/hooks/use-markets", () => ({ useChainHeight: mocks.useChainHeight }));
vi.mock("next/navigation", () => ({ usePathname: mocks.usePathname }));
vi.mock("@/components/markets/create-market-dialog", () => ({
  CreateMarketDialog: () => null,
  useCreateMarketAction: () => async () => ({ hash: "ABCDEF1234567890" }),
}));

function setup(wallet: Partial<WalletView> = {}) {
  mocks.useAdena.mockReturnValue({
    ...makeWallet(),
    address: null,
    balanceUgnot: null,
    chainId: null,
    ...wallet,
  });
  mocks.useChainHeight.mockReturnValue({ data: 1489800n });
  mocks.usePathname.mockReturnValue("/");
  render(<Navbar />);
}

describe("navbar faucet action", () => {
  it("links the test GNOT faucet in a new tab", () => {
    setup({ status: "disconnected" });
    const link = screen.getByRole("link", { name: "Claim test GNOT" });
    expect(link).toHaveAttribute("href", FAUCET_URL);
    expect(link).toHaveAttribute("target", "_blank");
    expect(link).toHaveAttribute("rel", "noopener noreferrer");
  });

  it("keeps the faucet action when no wallet is present", () => {
    setup({ status: "unavailable" });
    expect(screen.getByRole("link", { name: "Claim test GNOT" })).toHaveAttribute(
      "href",
      FAUCET_URL,
    );
  });

  it("keeps the faucet action when a wallet is connected", () => {
    setup({ status: "connected", address: "g1holder" });
    expect(screen.getByRole("link", { name: "Claim test GNOT" })).toBeInTheDocument();
  });
});
