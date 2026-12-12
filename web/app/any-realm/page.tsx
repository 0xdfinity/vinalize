import type { Metadata } from "next";
import Link from "next/link";
import { AnyRealmGuide } from "@/components/markets/any-realm-guide";
import { buttonStyles } from "@/components/ui/button";
import { cn } from "@/lib/cn";

export const metadata: Metadata = {
  title: "Any realm | Vinalize",
  description:
    "Create a market on any public Gno realm: point at the realm, review the resolver, and settle from its report.",
};

export default function AnyRealmPage() {
  return (
    <div className="max-w-3xl">
      <h1 className="text-2xl font-semibold leading-8 tracking-tight text-ink">
        Create a market on any realm
      </h1>
      <p className="mt-2 max-w-2xl text-sm leading-6 text-muted">
        If a public Gno realm can answer a question, it can settle a market. You name the realm and
        the value, review the resolver code, and publish it. The report decides the outcome.
      </p>

      <AnyRealmGuide />

      <section aria-labelledby="any-realm-cta-heading" className="mt-12 border-t border-line pt-6">
        <h2 id="any-realm-cta-heading" className="text-base font-medium text-ink">
          Have a realm in mind?
        </h2>
        <p className="mt-1 max-w-xl text-sm leading-6 text-muted">
          Open the markets page and choose Any realm in the create dialog.
        </p>
        <Link href="/" className={cn(buttonStyles(), "mt-4")}>
          Create a market
        </Link>
      </section>
    </div>
  );
}
