import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import type { WalletView } from "@/hooks/use-adena";
import { Navbar } from "@/components/layout/navbar";
import { makeWallet } from "./fixtures";

const mocks = vi.hoisted(() => ({
  useAdena: vi.fn(),
  usePathname: vi.fn(),
}));

vi.mock("@/hooks/use-adena", () => ({ useAdena: mocks.useAdena }));
vi.mock("next/navigation", () => ({ usePathname: mocks.usePathname }));

function setup(wallet: Partial<WalletView>, pathname = "/") {
  mocks.useAdena.mockReturnValue({
    ...makeWallet(),
    address: null,
    balanceUgnot: null,
    chainId: null,
    ...wallet,
  });
  mocks.usePathname.mockReturnValue(pathname);
  render(<Navbar />);
}

describe("navbar wallet action", () => {
  it("links to the markets, agent and leaderboard routes", () => {
    setup({ status: "disconnected" });
    expect(screen.getByRole("link", { name: "Markets" })).toHaveAttribute("href", "/");
    expect(screen.getByRole("link", { name: "Agent" })).toHaveAttribute("href", "/agent");
    expect(screen.getByRole("link", { name: "Leaderboard" })).toHaveAttribute(
      "href",
      "/leaderboard",
    );
  });

  it("offers to install Adena when no wallet is present", () => {
    setup({ status: "unavailable" });
    expect(screen.getByRole("link", { name: "Install Adena" })).toHaveAttribute(
      "href",
      "https://adena.app",
    );
    expect(screen.queryByRole("button", { name: "Connect Adena" })).not.toBeInTheDocument();
  });

  it("offers to connect when a wallet is present", () => {
    setup({ status: "disconnected" });
    expect(screen.getByRole("button", { name: "Connect Adena" })).toBeEnabled();
    expect(screen.queryByRole("link", { name: "Install Adena" })).not.toBeInTheDocument();
  });

  it("names no wallet action before detection resolves", () => {
    setup({ status: "checking" });
    expect(screen.queryByRole("button", { name: "Connect Adena" })).not.toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "Install Adena" })).not.toBeInTheDocument();
  });
});

describe("navbar menu", () => {
  it("renders one set of links, Any realm included, not a desktop and a mobile copy", () => {
    setup({ status: "disconnected" });

    expect(screen.getAllByRole("link", { name: "Markets" })).toHaveLength(1);
    expect(screen.getByRole("link", { name: "Any realm" })).toHaveAttribute(
      "href",
      "/any-realm",
    );
    expect(screen.getAllByRole("navigation", { name: "Primary" })).toHaveLength(1);
  });

  it("toggles the one menu and closes it from a link", () => {
    setup({ status: "disconnected" });

    const toggle = screen.getByRole("button", { name: "Open menu" });
    expect(toggle).toHaveAttribute("aria-expanded", "false");
    fireEvent.click(toggle);
    expect(screen.getByRole("button", { name: "Close menu" })).toHaveAttribute(
      "aria-expanded",
      "true",
    );

    const link = screen.getByRole("link", { name: "Leaderboard" });
    // jsdom cannot navigate; keep the click for the menu's own handler only.
    link.addEventListener("click", (event) => event.preventDefault());
    fireEvent.click(link);
    expect(screen.getByRole("button", { name: "Open menu" })).toHaveAttribute(
      "aria-expanded",
      "false",
    );
  });

  it("closes the menu with Escape and returns focus to the toggle", () => {
    setup({ status: "disconnected" });

    fireEvent.click(screen.getByRole("button", { name: "Open menu" }));
    fireEvent.keyDown(screen.getByRole("link", { name: "Markets" }), { key: "Escape" });

    const toggle = screen.getByRole("button", { name: "Open menu" });
    expect(toggle).toHaveAttribute("aria-expanded", "false");
    expect(toggle).toHaveFocus();
  });

  it("marks exactly the current section, including its child routes", () => {
    setup({ status: "disconnected" }, "/agent/123");

    expect(screen.getByRole("link", { name: "Agent" })).toHaveAttribute(
      "aria-current",
      "page",
    );
    expect(screen.getByRole("link", { name: "Markets" })).not.toHaveAttribute(
      "aria-current",
    );
    expect(screen.getByRole("link", { name: "Any realm" })).not.toHaveAttribute(
      "aria-current",
    );
  });

  it("keeps Markets current on the home route only", () => {
    setup({ status: "disconnected" }, "/");
    expect(screen.getByRole("link", { name: "Markets" })).toHaveAttribute(
      "aria-current",
      "page",
    );
  });
});
