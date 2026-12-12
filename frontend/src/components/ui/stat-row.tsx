import { cn } from "@/lib/utils";

const TONE = {
  success: "text-success",
  warning: "text-warning",
  destructive: "text-destructive",
} as const;

export interface PageStat {
  label: string;
  value: number | string;
  sub?: string;
  tone?: keyof typeof TONE;
}

/** A page's headline numbers, in the same form as the dashboard's. */
export function StatRow({ stats, className }: { stats: PageStat[]; className?: string }) {
  return (
    <dl className={cn("flex flex-wrap items-start gap-x-8 gap-y-3", className)}>
      {stats.map((st) => (
        <div key={st.label} className="flex flex-col">
          <dd className={cn("text-3xl font-semibold tracking-tight tabular-nums leading-none", st.tone && TONE[st.tone])}>{st.value}</dd>
          <dt className="mt-1.5 text-2xs font-semibold uppercase tracking-[0.08em] text-muted-foreground">{st.label}</dt>
          {st.sub && <dd className="text-2xs text-muted-foreground/80">{st.sub}</dd>}
        </div>
      ))}
    </dl>
  );
}
