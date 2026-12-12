import * as React from "react";
import { cva, type VariantProps } from "class-variance-authority";
import { cn } from "@/lib/cn";

const badgeStyles = cva(
  "inline-flex h-6 items-center rounded border px-2 text-xs font-medium leading-none",
  {
    variants: {
      variant: {
        neutral: "border-line bg-surface text-muted",
        outline: "border-line bg-transparent text-ink",
        yes: "border-yes/40 bg-yes/10 text-yes",
        no: "border-no/40 bg-no/10 text-no",
        agent: "border-agent/40 bg-agent/10 text-agent",
      },
    },
    defaultVariants: { variant: "neutral" },
  },
);

export type BadgeProps = React.HTMLAttributes<HTMLSpanElement> &
  VariantProps<typeof badgeStyles>;

export function Badge({ className, variant, ...props }: BadgeProps) {
  return <span className={cn(badgeStyles({ variant }), className)} {...props} />;
}
