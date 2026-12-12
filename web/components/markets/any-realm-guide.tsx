import { ExternalLink } from "lucide-react";
import { config, gnowebRealmUrl } from "@/lib/config";
import { deployerBasePath } from "@/lib/resolver-codegen";

const STEPS = [
  {
    title: "Point at a realm",
    body: "Paste a public realm path. Vinalize reads its source and lists the getters that return a plain value: bool, string, address, int, int64, uint64.",
  },
  {
    title: "Write the resolver",
    body: "Pick a getter, fill its arguments, and choose the comparison and expected value. The dialog writes the resolver: it reads that getter and calls Report with yes or no. Review the code, then publish it with gnokey.",
  },
  {
    title: "Settle from its report",
    body: "After the close block, anyone can settle the market. The report is the outcome, and the first valid report is final.",
  },
] as const;

const PROPERTIES = [
  {
    title: "Only your resolver can report",
    body: "The package path is pinned when the market is created. Vinalize rejects a report from any other caller.",
  },
  {
    title: "The rule is fixed",
    body: "Gno package paths are immutable once published, so the resolver you review is the resolver that reports.",
  },
  {
    title: "Anyone can settle",
    body: "Settle is open to every account after the close block. No admin action can change the outcome.",
  },
  {
    title: "No report, full refund",
    body: "If the resolver never reports, settlement marks the market invalid and every position gets its exact stake back.",
  },
] as const;

function RuleRow({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="grid gap-1 py-3 sm:grid-cols-[9rem_minmax(0,1fr)] sm:gap-6">
      <dt className="text-xs text-muted">{label}</dt>
      <dd className="min-w-0 text-sm leading-6 text-ink">{children}</dd>
    </div>
  );
}

export function AnyRealmGuide() {
  const base = deployerBasePath(config.realmPath);
  const counterPath = base ? `${base}/resolver_counter` : "";

  return (
    <div className="mt-10 space-y-12">
      <section aria-labelledby="any-realm-steps-heading">
        <h2 id="any-realm-steps-heading" className="text-base font-medium text-ink">
          How it works
        </h2>
        <ol className="mt-3 divide-y divide-line border-y border-line">
          {STEPS.map((step) => (
            <li
              key={step.title}
              className="grid gap-1 py-5 sm:grid-cols-[9rem_minmax(0,1fr)] sm:gap-6"
            >
              <h3 className="text-sm font-medium text-ink">{step.title}</h3>
              <p className="max-w-2xl text-sm leading-6 text-muted">{step.body}</p>
            </li>
          ))}
        </ol>
      </section>

      <section aria-labelledby="any-realm-trust-heading">
        <h2 id="any-realm-trust-heading" className="text-base font-medium text-ink">
          What protects the market
        </h2>
        <dl className="mt-3 divide-y divide-line border-y border-line">
          {PROPERTIES.map((property) => (
            <div key={property.title} className="grid gap-1 py-4 sm:grid-cols-[9rem_minmax(0,1fr)] sm:gap-6">
              <dt className="text-sm font-medium text-ink">{property.title}</dt>
              <dd className="max-w-2xl text-sm leading-6 text-muted">{property.body}</dd>
            </div>
          ))}
        </dl>
      </section>

      <section aria-labelledby="any-realm-example-heading">
        <h2 id="any-realm-example-heading" className="text-base font-medium text-ink">
          Live example
        </h2>
        <p className="mt-2 max-w-2xl text-sm leading-6 text-muted">
          The deployed counter resolver reads a counter realm and reports yes once the count reaches
          the threshold passed to Trigger.
        </p>
        <dl className="mt-4 divide-y divide-line border-y border-line">
          {counterPath ? (
            <RuleRow label="Resolver path">
              <span className="break-all font-mono text-xs text-ink">{counterPath}</span>
            </RuleRow>
          ) : null}
          <RuleRow label="Entry point">
            <pre
              tabIndex={0}
              aria-label="Counter resolver entry point"
              className="overflow-x-auto rounded border border-line bg-surface p-3 font-mono text-xs leading-5 text-ink"
            >
              {"func Trigger(cur realm, marketID uint64, threshold int64)"}
            </pre>
          </RuleRow>
          <RuleRow label="Report">
            Yes when the counter has reached the threshold, no otherwise. A resolver that stays
            silent leaves the market invalid and refunded.
          </RuleRow>
        </dl>
        {counterPath ? (
          <a
            href={gnowebRealmUrl(counterPath)}
            target="_blank"
            rel="noopener noreferrer"
            className="mt-3 inline-flex min-h-11 items-center gap-1.5 text-sm text-yes hover:underline focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-agent"
          >
            Read resolver_counter on gnoweb
            <ExternalLink size={12} aria-hidden="true" />
          </a>
        ) : null}
      </section>
    </div>
  );
}
