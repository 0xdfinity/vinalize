import { cn } from "@/lib/cn";

export type LogoProps = {
  showWordmark?: boolean;
  size?: number;
  className?: string;
};

export function Logo({ showWordmark = true, size = 28, className }: LogoProps) {
  return (
    <span className={cn("inline-flex items-center gap-2", className)}>
      <svg
        width={size}
        height={size}
        viewBox="0 0 40 40"
        fill="none"
        aria-hidden={showWordmark}
        role={showWordmark ? undefined : "img"}
        aria-label={showWordmark ? undefined : "Vinalize"}
      >
        <rect x="1" y="1" width="38" height="38" rx="9" fill="#141C24" stroke="#2B3845" />
        <path d="M10 10L20 31" stroke="#10B981" strokeWidth="5" strokeLinecap="square" />
        <path d="M30 10L20 31" stroke="#E6EDF3" strokeWidth="5" strokeLinecap="square" />
      </svg>
      {showWordmark ? (
        <span className="text-base font-semibold tracking-tight text-ink">Vinalize</span>
      ) : null}
    </span>
  );
}
