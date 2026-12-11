import { cn } from "@/lib/utils";
import { OS_MARKS } from "@/components/brandMarks";

interface OSIconProps {
  /** OS family label, as returned by osFamilyLabel(). */
  family: string;
  /** Tile edge in px. */
  size?: number;
  className?: string;
}

/**
 * The OS family's own mark on a neutral tile, the square counterpart of
 * ProviderIcon. Families without a mark show their first letter.
 */
export function OSIcon({ family, size = 24, className }: OSIconProps) {
  const mark = OS_MARKS[family];
  const radius = Math.max(3, Math.round(size * 0.22));
  const inner = size * 0.54 * (mark?.scale ?? 1);
  return (
    <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} className={cn("shrink-0", className)} role="img" aria-label={family}>
      <title>{family}</title>
      <rect x={0.5} y={0.5} width={size - 1} height={size - 1} rx={radius} style={{ fill: "hsl(var(--muted))", stroke: "hsl(var(--border))" }} />
      {mark ? (
        <svg x={(size - inner) / 2} y={(size - inner) / 2} width={inner} height={inner} viewBox="0 0 24 24">
          <path d={mark.path} style={{ fill: "hsl(var(--foreground) / 0.85)" }} />
        </svg>
      ) : (
        <text x={size / 2} y={size / 2} textAnchor="middle" dominantBaseline="central" fontSize={size * 0.42} fontWeight={600} style={{ fill: "hsl(var(--foreground) / 0.85)" }}>
          {family.slice(0, 1).toUpperCase()}
        </text>
      )}
    </svg>
  );
}
