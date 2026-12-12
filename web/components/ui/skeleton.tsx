import { cn } from "@/lib/cn";

export function Skeleton({ className }: { className?: string }) {
  return (
    <div
      aria-hidden="true"
      className={cn("h-4 rounded bg-line/70 motion-safe:animate-pulse", className)}
    />
  );
}
