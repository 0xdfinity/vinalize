import { fixtureKeyOf, type FixtureNamesLookup, type Market } from "@/lib/market";
import { realmTail, realmWords } from "@/lib/questions";
import { describeRule } from "@/lib/rule-copy";

/** A fixture list names both clubs or neither; a half-named fixture is no better than the key. */
function teamNames(market: Market, namesFor: FixtureNamesLookup | null) {
  const key = fixtureKeyOf(market);
  const fixture = key ? namesFor?.(key) : null;
  const home = fixture?.home?.trim() ?? "";
  const away = fixture?.away?.trim() ?? "";
  return home && away ? { home, away } : null;
}

/** The reporting realm introduced by its name, so no sentence quotes a path segment. */
function realmName(market: Market): string | null {
  return market.resolver.kind === "external_report"
    ? realmWords(realmTail(market.resolver.target))
    : null;
}

export function ResolutionCondition({
  market,
  namesFor = null,
}: {
  market: Market;
  namesFor?: FixtureNamesLookup | null;
}) {
  return (
    <section aria-labelledby="resolution-heading" className="mt-8 border-y border-line py-5">
      <h2 id="resolution-heading" className="text-base font-medium text-ink">
        How this resolves
      </h2>
      <p className="mt-2 max-w-2xl text-sm leading-6 text-ink">
        {describeRule(market, teamNames(market, namesFor), realmName(market))}
      </p>
      <details className="mt-3">
        <summary className="inline-flex min-h-11 cursor-pointer items-center text-xs text-muted hover:text-ink">
          On-chain rule
        </summary>
        <p className="mt-2 max-w-2xl break-words text-xs leading-5 text-muted">
          {market.resolver.description}
        </p>
      </details>
    </section>
  );
}
