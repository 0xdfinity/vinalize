import { fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import AppError from "@/app/error";
import GlobalError from "@/app/global-error";

function failingError(): Error & { digest?: string } {
  return Object.assign(new Error("Failed to fetch dynamically imported module: chunk-8f21.js"), {
    digest: "7a1b2c3d",
  });
}

describe("error boundaries", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("states the status without repeating the failure", () => {
    render(<AppError error={failingError()} />);

    expect(screen.getByRole("heading", { level: 1 })).toBeInTheDocument();
    expect(screen.queryByText(/dynamically imported/)).not.toBeInTheDocument();
    expect(screen.queryByText(/7a1b2c3d/)).not.toBeInTheDocument();
  });

  it("reloads the document, which is what clears a stale build", () => {
    const reload = vi.fn();
    vi.stubGlobal("location", { reload });
    render(<AppError error={failingError()} />);

    fireEvent.click(screen.getByRole("button", { name: "Reload the page" }));
    expect(reload).toHaveBeenCalled();
  });

  it("keeps a route back to the board beside the retry", () => {
    render(<AppError error={failingError()} />);

    expect(screen.getByRole("link", { name: "Back to the board" })).toHaveAttribute("href", "/");
  });

  it("gives the same way back when the root layout itself fails", () => {
    render(<GlobalError error={failingError()} />);

    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent("Something broke here");
    expect(screen.getByRole("button", { name: "Reload the page" })).toBeInTheDocument();
  });
});
