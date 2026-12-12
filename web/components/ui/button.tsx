import * as React from "react";
import { cva, type VariantProps } from "class-variance-authority";
import { cn } from "@/lib/cn";

export const buttonStyles = cva(
  "inline-flex min-h-11 items-center justify-center gap-2 rounded px-4 text-sm font-medium transition-colors duration-fast focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-agent disabled:cursor-not-allowed disabled:opacity-50",
  {
    variants: {
      variant: {
        primary: "bg-ink text-page hover:bg-ink/90",
        secondary: "border border-line bg-transparent text-ink hover:border-muted hover:bg-surface",
        ghost: "bg-transparent text-muted hover:bg-surface hover:text-ink",
        yes: "border border-yes/60 bg-yes/10 text-yes hover:bg-yes/20",
        no: "border border-no/60 bg-no/10 text-no hover:bg-no/20",
        danger: "border border-no/50 bg-transparent text-no hover:bg-no/10",
      },
      size: {
        md: "h-11 px-4",
        sm: "h-9 min-h-9 px-3 text-xs",
      },
    },
    defaultVariants: {
      variant: "primary",
      size: "md",
    },
  },
);

export type ButtonProps = React.ButtonHTMLAttributes<HTMLButtonElement> &
  VariantProps<typeof buttonStyles>;

export const Button = React.forwardRef<HTMLButtonElement, ButtonProps>(
  ({ className, variant, size, type = "button", ...props }, ref) => (
    <button
      ref={ref}
      type={type}
      className={cn(buttonStyles({ variant, size }), className)}
      {...props}
    />
  ),
);
Button.displayName = "Button";
