import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { PriceSparkline } from "@/components/charts/price-sparkline";

describe("price sparkline", () => {
  it("renders the trend line with the latest value", () => {
    const { container } = render(
      <PriceSparkline
        samples={[
          { height: 1n, value: 0.25 },
          { height: 2n, value: 0.4 },
          { height: 3n, value: 0.6 },
        ]}
      />,
    );

    expect(
      screen.getByRole("img", { name: /latest value 0.60/ }),
    ).toBeInTheDocument();
    expect(screen.getByText("0.60")).toBeInTheDocument();
    expect(container.querySelector("path")).not.toBeNull();
  });

  it("labels the series with the session caption", () => {
    render(<PriceSparkline samples={[{ height: 1n, value: 0.5 }]} caption="This session" />);

    expect(screen.getByText("This session")).toBeInTheDocument();
    expect(screen.getByRole("img", { name: /This session/ })).toBeInTheDocument();
  });

  it("renders nothing without samples", () => {
    const { container } = render(<PriceSparkline samples={[]} />);
    expect(container).toBeEmptyDOMElement();
  });
});
