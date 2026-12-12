import { cn } from "@/lib/utils";

const TONE = {
  success: "text-success",
  warning: "text-warning",
  destructive: "text-destructive",
  info: "text-info",
  muted: "text-muted-foreground",
} as const;

export type StatusTone = keyof typeof TONE;

/** The estate map's node marker, a ring around a dot, with the state written beside it. */
export function StatusDot({ tone, children, className }: { tone: StatusTone; children: React.ReactNode; className?: string }) {
  return (
    <span className={cn("inline-flex items-center gap-1.5 text-xs font-medium whitespace-nowrap", TONE[tone], className)}>
      <svg width={14} height={14} viewBox="0 0 14 14" aria-hidden="true" className="shrink-0">
        <circle cx={7} cy={7} r={6} fill="none" stroke="currentColor" strokeWidth={1.5} />
        <circle cx={7} cy={7} r={3.2} fill="currentColor" />
      </svg>
      {children}
    </span>
  );
}
