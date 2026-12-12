import type { Metadata } from "next";
import "@/app/globals.css";
import { Navbar } from "@/components/layout/navbar";
import { AppProviders } from "@/components/providers/app-providers";
import { inter, jetbrainsMono } from "@/lib/fonts";
import { config } from "@/lib/config";

const SUMMARY = "Prediction markets on Gno.land testnet where the chain settles the outcome.";

export const metadata: Metadata = {
  metadataBase: config.siteUrl === "" ? undefined : new URL(config.siteUrl),
  title: "Vinalize | On-chain prediction markets",
  description: `${SUMMARY} No admin decides a result.`,
  openGraph: {
    siteName: "Vinalize",
    title: "Vinalize | On-chain prediction markets",
    description: `${SUMMARY} No admin decides a result.`,
    type: "website",
  },
  icons: { icon: "/icon.svg" },
};

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="en" className={`${inter.variable} ${jetbrainsMono.variable}`}>
      <body className="min-h-screen bg-page font-sans text-ink antialiased">
        <AppProviders>
          <Navbar />
          <main className="mx-auto w-full max-w-workspace px-4 pb-20 pt-8 sm:px-6 lg:px-8">
            {children}
          </main>
        </AppProviders>
      </body>
    </html>
  );
}
