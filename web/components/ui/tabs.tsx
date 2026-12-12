"use client";

import { cn } from "@/lib/cn";

export type TabItem<T extends string> = { value: T; label: string; count?: number };

export type TabsProps<T extends string> = {
  items: ReadonlyArray<TabItem<T>>;
  value: T;
  onValueChange: (value: T) => void;
  ariaLabel: string;
  className?: string;
};

export function Tabs<T extends string>({
  items,
  value,
  onValueChange,
  ariaLabel,
  className,
}: TabsProps<T>) {
  return (
    <div role="tablist" aria-label={ariaLabel} className={cn("flex flex-wrap gap-1", className)}>
      {items.map((item) => {
        const selected = item.value === value;
        return (
          <button
            key={item.value}
            type="button"
            role="tab"
            aria-selected={selected}
            onClick={() => onValueChange(item.value)}
            className={cn(
              "min-h-9 rounded border px-3 text-sm transition-colors duration-fast focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-agent",
              selected
                ? "border-line bg-surface text-ink"
                : "border-transparent bg-transparent text-muted hover:text-ink",
            )}
          >
            {item.label}
            {item.count !== undefined ? (
              <span className="ml-2 font-mono text-xs tabular-nums text-muted">
                {item.count}
              </span>
            ) : null}
          </button>
        );
      })}
    </div>
  );
}
