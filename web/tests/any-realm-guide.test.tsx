import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import AnyRealmPage from "@/app/any-realm/page";
import { AnyRealmGuide } from "@/components/markets/any-realm-guide";
import { config, gnowebRealmUrl } from "@/lib/config";
import { deployerBasePath } from "@/lib/resolver-codegen";

function counterPath(): string {
  const base = deployerBasePath(config.realmPath);
  return base ? `${base}/resolver_counter` : "";
}

describe("any realm guide", () => {
  it("walks the three steps: point, write, settle", () => {
    render(<AnyRealmGuide />);

    expect(screen.getByRole("heading", { name: "Point at a realm" })).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Write the resolver" })).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Settle from its report" })).toBeInTheDocument();
  });

  it("states who can report, who can settle and what a silent resolver does", () => {
    render(<AnyRealmGuide />);

    expect(screen.getByText("Only your resolver can report")).toBeInTheDocument();
    expect(screen.getByText(/rejects a report from any other caller/)).toBeInTheDocument();
    expect(screen.getByText("Anyone can settle")).toBeInTheDocument();
    expect(screen.getByText(/No admin action can change the outcome/)).toBeInTheDocument();
    expect(screen.getByText("No report, full refund")).toBeInTheDocument();
    expect(screen.getByText(/every position gets its exact stake back/)).toBeInTheDocument();
  });

  it("shows the deployed counter resolver with a gnoweb link", () => {
    render(<AnyRealmGuide />);

    const path = counterPath();
    expect(path).toMatch(/\/resolver_counter$/);
    expect(screen.getByText(path)).toBeInTheDocument();
    expect(
      screen.getByLabelText("Counter resolver entry point").textContent,
    ).toContain("threshold int64");
    expect(
      screen.getByRole("link", { name: /Read resolver_counter on gnoweb/ }),
    ).toHaveAttribute("href", gnowebRealmUrl(path));
  });

  it("ends the page with one create CTA back to the markets board", () => {
    render(<AnyRealmPage />);

    expect(
      screen.getByRole("heading", { name: "Create a market on any realm" }),
    ).toBeInTheDocument();
    const cta = screen.getByRole("link", { name: "Create a market" });
    expect(cta).toHaveAttribute("href", "/");
    expect(cta).toHaveClass("bg-ink");
  });
});
