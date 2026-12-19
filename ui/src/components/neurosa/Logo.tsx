import { cn } from "@/lib/utils";

export function LogoMark({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 64 64" className={cn("size-9", className)} aria-hidden>
      <g fill="none" className="stroke-primary" strokeWidth="3.2" strokeLinecap="round" strokeLinejoin="round">
        <path d="M30 5 51 17v26L30 56 9 44V18z" />
        <path d="M30 5v20L9 44M30 25l21 18M9 18l21 13 21-14M30 31v25" />
        <path d="M19 12v25l11 8 11-8V12M19 37l11-12 11 12" />
      </g>
    </svg>
  );
}

export function Logo({ className }: { className?: string }) {
  return (
    <span className={cn("inline-flex items-center gap-2.5", className)}>
      <LogoMark />
      <span className="font-display text-xl font-semibold tracking-tight text-foreground">
        Neur<span className="text-primary">OSA</span>
      </span>
    </span>
  );
}
