"use client";

import { useEffect } from "react";
import { FailureNotice } from "@/components/layout/failure-notice";

/**
 * A failure inside the root layout replaces the whole document, so this boundary is
 * the only thing standing between a visitor and a blank page. It carries its own
 * colours because the stylesheet arrives through that same layout.
 */
export default function GlobalError({ error }: { error: Error & { digest?: string } }) {
  useEffect(() => {
    if (process.env.NODE_ENV !== "production") {
      console.error(error);
    }
  }, [error]);

  return (
    <html lang="en">
      <body
        style={{
          margin: 0,
          background: "#0B0E14",
          color: "#E6EDF3",
          fontFamily: "system-ui, sans-serif",
          minHeight: "100vh",
        }}
      >
        <main style={{ margin: "0 auto", maxWidth: "56rem", padding: "0 1.5rem" }}>
          <FailureNotice />
        </main>
      </body>
    </html>
  );
}
