import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { ResolutionCondition } from "@/components/markets/resolution-condition";
import { describeRule } from "@/lib/rule-copy";
import { makeResolverMarket, RESOLVER_CASES } from "./fixtures";

describe("resolution condition", () => {
  it.each(RESOLVER_CASES)(
    "leads with the plain sentence and keeps the chain wording in the disclosure for a $kind market",
    (resolverCase) => {
      const market = makeResolverMarket(resolverCase);
      const { container } = render(<ResolutionCondition market={market} />);

      const firstParagraph = container.querySelector("section p");
      // The lead is the plain sentence, never the chain's own text or a path word.
      expect(firstParagraph?.textContent).not.toBe(market.resolver.description);
      expect(firstParagraph?.textContent).not.toMatch(/gno\.land|_[a-z]/);
      if (market.resolver.kind !== "external_report") {
        expect(firstParagraph?.textContent).toBe(describeRule(market));
      }
      expect(screen.getByText("On-chain rule")).toBeInTheDocument();
      expect(container.querySelector("details")).toHaveTextContent(market.resolver.description);
    },
  );

  it("states the balance threshold in GNOT instead of chain units", () => {
    const market = makeResolverMarket(RESOLVER_CASES[0]);
    render(<ResolutionCondition market={market} />);

    expect(
      screen.getByText("Yes if this wallet holds at least 250,000 GNOT when the market closes."),
    ).toBeInTheDocument();
    expect(screen.queryByText(/scaled units/)).not.toBeInTheDocument();
  });

  it("names a realm the way a person writes it for external report markets", () => {
    const caseItem = RESOLVER_CASES.find((item) => item.kind === "external_report");
    const market = makeResolverMarket(caseItem!);
    render(<ResolutionCondition market={market} />);

    expect(
      screen.getByText(
        "Yes when Resolver Game publishes yes for this market. A realm that never reports refunds every bet.",
      ),
    ).toBeInTheDocument();
  });
});
