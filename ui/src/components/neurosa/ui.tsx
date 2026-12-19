import type { ButtonHTMLAttributes, ReactNode } from "react";
import { toast } from "sonner";

import type { Gate, Status } from "@/lib/neurosa";
import { cn } from "@/lib/utils";

const STATUS_STYLE: Record<Status, string> = {
  PASS: "border-primary/50 bg-primary/10 text-primary",
  FAIL: "border-destructive/60 bg-destructive/15 text-destructive",
  BLOCKED: "border-warning/50 bg-warning/10 text-warning",
  UNKNOWN: "border-muted-foreground/40 bg-muted text-muted-foreground",
};

export function StatusBadge({ status, className }: { status: Status; className?: string }) {
  return (
    <span
      data-testid="status-badge"
      className={cn(
        "inline-flex shrink-0 items-center gap-1.5 rounded-sm border px-2 py-0.5 font-mono text-[11px] font-bold tracking-widest",
        STATUS_STYLE[status],
        className,
      )}
    >
      <span className="size-1.5 rounded-full bg-current" />
      {status}
    </span>
  );
}

const GATE_STYLE: Record<Gate, string> = {
  ZIELONA: "border-primary/50 text-primary",
  ZOLTA: "border-warning/60 text-warning",
  CZERWONA: "border-destructive/70 text-destructive",
};
export const GATE_LABEL: Record<Gate, string> = { ZIELONA: "ZIELONA", ZOLTA: "ŻÓŁTA", CZERWONA: "CZERWONA" };

export function GateBadge({ gate, className }: { gate: Gate; className?: string }) {
  return (
    <span
      className={cn(
        "inline-flex shrink-0 items-center rounded-sm border px-2 py-0.5 font-mono text-[11px] font-bold tracking-widest",
        GATE_STYLE[gate],
        className,
      )}
    >
      {GATE_LABEL[gate]}
    </span>
  );
}

type BtnVariant = "primary" | "outline" | "danger" | "ghost";
const BTN: Record<BtnVariant, string> = {
  primary: "bg-primary text-primary-foreground hover:bg-primary-glow",
  outline: "border border-input text-foreground hover:border-primary hover:text-primary",
  danger: "border border-destructive/70 bg-destructive/15 text-destructive hover:bg-destructive hover:text-destructive-foreground",
  ghost: "text-muted-foreground hover:bg-muted hover:text-foreground",
};

export function btnClass(variant: BtnVariant = "primary", className?: string) {
  return cn(
    "inline-flex min-h-11 cursor-pointer items-center justify-center gap-2 rounded-md px-4 py-2 text-center text-sm font-semibold transition-colors focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring disabled:pointer-events-none disabled:opacity-40 [&_svg]:size-4 [&_svg]:shrink-0",
    BTN[variant],
    className,
  );
}

export function Btn({
  variant = "primary",
  className,
  type = "button",
  ...props
}: ButtonHTMLAttributes<HTMLButtonElement> & { variant?: BtnVariant }) {
  return <button type={type} className={btnClass(variant, className)} {...props} />;
}

export function Panel({ className, children }: { className?: string; children: ReactNode }) {
  return <section className={cn("panel min-w-0 p-4 sm:p-6", className)}>{children}</section>;
}

export function PanelTitle({ kicker, title, children }: { kicker: string; title: string; children?: ReactNode }) {
  return (
    <header className="mb-4">
      <p className="label-mono text-primary">{kicker}</p>
      <h2 className="mt-1 text-xl font-semibold text-foreground">{title}</h2>
      {children ? <p className="mt-1 text-sm text-muted-foreground">{children}</p> : null}
    </header>
  );
}

export const fieldClass =
  "w-full min-w-0 rounded-md border border-input bg-background px-3 py-2.5 text-base text-foreground placeholder:text-muted-foreground/60 focus-visible:border-primary focus-visible:outline-hidden focus-visible:ring-1 focus-visible:ring-ring sm:text-sm";

export function CodeBlock({ children, className, ...rest }: { children: string; className?: string; "data-testid"?: string }) {
  return (
    <pre
      {...rest}
      className={cn(
        "max-h-96 max-w-full overflow-auto rounded-md border border-border bg-background p-3 font-mono text-xs leading-relaxed text-foreground/90",
        className,
      )}
    >
      {children}
    </pre>
  );
}

export function shortHash(hash: string, size = 10): string {
  return hash.length > size * 2 ? `${hash.slice(0, size)}…${hash.slice(-6)}` : hash;
}

export function formatTime(iso: string): string {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? iso : d.toLocaleString("pl-PL", { dateStyle: "short", timeStyle: "medium" });
}

export async function copyText(text: string) {
  try {
    await navigator.clipboard.writeText(text);
    toast.success("Skopiowano do schowka");
  } catch {
    toast.error("Nie udało się skopiować — zaznacz tekst ręcznie");
  }
}
