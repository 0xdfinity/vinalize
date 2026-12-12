"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { ExternalLink, Menu, X } from "lucide-react";
import { Logo } from "@/components/brand/logo";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { useAdena } from "@/hooks/use-adena";
import { cn } from "@/lib/cn";
import { FAUCET_URL } from "@/lib/config";
import { formatUgnot, truncateAddress } from "@/lib/format";

const LINKS = [
  { href: "/", label: "Markets" },
  { href: "/blog", label: "Blog" },
  { href: "/any-realm", label: "Any realm" },
  { href: "/agent", label: "Agent" },
  { href: "/leaderboard", label: "Leaderboard" },
];

/** A link is current on its own route and under it, never for every path. */
function isActive(pathname: string, href: string): boolean {
  return pathname === href || (href !== "/" && pathname.startsWith(`${href}/`));
}

export function Navbar() {
  const pathname = usePathname();
  const wallet = useAdena();
  const [menuOpen, setMenuOpen] = useState(false);
  const toggleRef = useRef<HTMLButtonElement>(null);

  // A route change from anywhere, including the back button, closes the menu.
  useEffect(() => {
    setMenuOpen(false);
  }, [pathname]);

  return (
    <header
      className="border-b border-line"
      onKeyDown={(event) => {
        if (event.key === "Escape" && menuOpen) {
          setMenuOpen(false);
          toggleRef.current?.focus();
        }
      }}
    >
      <div className="mx-auto flex w-full max-w-workspace flex-wrap items-center gap-x-4 gap-y-2 px-4 py-3 sm:px-6 lg:px-8">
        <Link
          href="/"
          aria-label="Vinalize home"
          className="mr-auto inline-flex min-h-11 shrink-0 items-center"
        >
          <Logo />
        </Link>

        <button
          ref={toggleRef}
          type="button"
          aria-expanded={menuOpen}
          aria-controls="primary-menu"
          aria-label={menuOpen ? "Close menu" : "Open menu"}
          onClick={() => setMenuOpen((open) => !open)}
          className="inline-flex min-h-11 min-w-11 items-center justify-center rounded text-muted transition-colors duration-fast hover:bg-surface hover:text-ink lg:hidden"
        >
          {menuOpen ? (
            <X size={18} aria-hidden="true" />
          ) : (
            <Menu size={18} aria-hidden="true" />
          )}
        </button>

        {/*
          One set of links for every size: a full-width panel under the brand
          row below lg, and at lg the wrapper becomes `contents` so the same
          children sit inline in the header row. Nothing wraps arbitrarily.
        */}
        <div
          id="primary-menu"
          className={cn(
            "basis-full flex-col gap-2 border-t border-line pt-2 lg:contents",
            menuOpen ? "flex" : "hidden",
          )}
        >
          <nav aria-label="Primary" className="flex flex-col lg:flex-row lg:items-center lg:gap-1">
            {LINKS.map((link) => {
              const active = isActive(pathname, link.href);
              return (
                <Link
                  key={link.href}
                  href={link.href}
                  aria-current={active ? "page" : undefined}
                  onClick={() => setMenuOpen(false)}
                  className={cn(
                    "flex min-h-11 items-center rounded px-3 text-sm transition-colors duration-fast",
                    active ? "bg-surface text-ink" : "text-muted hover:text-ink",
                  )}
                >
                  {link.label}
                </Link>
              );
            })}
          </nav>

          <Badge variant="outline" className="self-start lg:self-auto">
            Testnet
          </Badge>

          <a
            href={FAUCET_URL}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex min-h-11 items-center gap-1.5 self-start rounded px-3 text-sm text-muted transition-colors duration-fast hover:text-ink lg:self-auto lg:px-2"
          >
            Claim test GNOT
            <ExternalLink size={12} aria-hidden="true" />
          </a>

          {wallet.status === "connected" && wallet.address ? (
            <div className="flex flex-wrap items-center gap-3 border-t border-line pt-2 lg:border-l lg:border-t-0 lg:pl-4 lg:pt-0">
              <div className="text-left lg:text-right">
                <p className="font-mono text-xs tabular-nums text-ink">
                  {wallet.balanceUgnot === null
                    ? "Balance unavailable"
                    : `${formatUgnot(wallet.balanceUgnot)} GNOT`}
                </p>
                <p className="font-mono text-xs text-muted">{truncateAddress(wallet.address)}</p>
              </div>
              <Button
                size="sm"
                variant="ghost"
                className="min-h-11"
                onClick={wallet.disconnect}
              >
                Disconnect
              </Button>
            </div>
          ) : wallet.status === "checking" ? (
            <div aria-hidden className="h-11 w-36 rounded bg-surface" />
          ) : wallet.status === "unavailable" ? (
            <a
              href="https://adena.app"
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex min-h-11 items-center self-start rounded bg-ink px-4 text-sm font-medium text-page lg:self-auto"
            >
              Install Adena
            </a>
          ) : (
            <Button
              className="self-start lg:self-auto"
              onClick={() => void wallet.connect()}
              disabled={wallet.status === "connecting"}
            >
              {wallet.status === "connecting"
                ? "Connecting"
                : wallet.message === "Wrong network"
                  ? "Switch to Onyx"
                  : "Connect Adena"}
            </Button>
          )}
        </div>
      </div>
    </header>
  );
}
