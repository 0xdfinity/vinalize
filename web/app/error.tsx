"use client";

import { useEffect } from "react";
import { FailureNotice } from "@/components/layout/failure-notice";

export default function AppError({ error }: { error: Error & { digest?: string } }) {
  useEffect(() => {
    if (process.env.NODE_ENV !== "production") {
      console.error(error);
    }
  }, [error]);

  return <FailureNotice />;
}
