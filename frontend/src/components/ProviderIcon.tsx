/**
 * Provider icons for VMware vCenter / ESXi and Proxmox VE targets.
 *
 * The marks are the vendors' own: the Proxmox "X" mark and the VMware
 * wordmark, path data from Simple Icons (CC0, https://simpleicons.org),
 * rendered unaltered in the foreground colour on a neutral tile, so colour
 * on a page is left to status. All tiles share one wide (2.5:1)
 * shape so they line up in lists: VMware's mark is a wordmark that would be
 * illegible in a square at row sizes, and the Proxmox mark sits centred in
 * the same tile. Both VMware products share the mark; the product name is
 * always written next to the icon where it matters.
 *
 * Trademarks belong to their owners (Broadcom Inc. / Proxmox Server Solutions
 * GmbH); they are shown only to identify which vendor a target connects to.
 */
import { PROXMOX_PATH, VMWARE_PATH } from "@/components/brandMarks";

interface ProviderIconProps {
  type: "vcenter" | "esxi" | "proxmox" | string;
  className?: string;
  /** Tile height in px; tiles are 2.5× as wide. */
  size?: number;
}


// Neutral tile: colour on a page belongs to status, not to the vendor.
const TILE = { fill: "hsl(var(--muted))", stroke: "hsl(var(--border))" } as const;
const INK = { fill: "hsl(var(--foreground) / 0.85)" } as const;

// Every provider tile is this wide relative to its height, so icons line up
// in lists whatever the vendor.
const TILE_RATIO = 2.5;

function VMwareIcon({ size = 20, className, label }: { size?: number; className?: string; label: string }) {
  const width = Math.round(size * TILE_RATIO);
  const radius = Math.max(3, Math.round(size * 0.2));
  // The wordmark occupies y≈10.1–13.95 of its 24-unit box; crop to that band
  // and let it fill the tile's width with a little padding on each side.
  const pad = size * 0.16;
  return (
    <svg width={width} height={size} viewBox={`0 0 ${width} ${size}`} className={className} role="img" aria-label={label}>
      <title>{label}</title>
      <rect x={0.5} y={0.5} width={width - 1} height={size - 1} rx={radius} style={TILE} />
      <svg x={pad} y="0" width={width - pad * 2} height={size} viewBox="0 9.9 24 4.3" preserveAspectRatio="xMidYMid meet">
        <path d={VMWARE_PATH} style={INK} />
      </svg>
    </svg>
  );
}

function ProxmoxIcon({ size = 20, className }: { size?: number; className?: string }) {
  // Same wide tile as VMware so the two line up in lists; the square mark
  // sits centred in it.
  const width = Math.round(size * TILE_RATIO);
  const radius = Math.max(3, Math.round(size * 0.2));
  const pad = size * 0.16;
  const mark = size - pad * 2;
  return (
    <svg width={width} height={size} viewBox={`0 0 ${width} ${size}`} className={className} role="img" aria-label="Proxmox VE">
      <title>Proxmox VE</title>
      <rect x={0.5} y={0.5} width={width - 1} height={size - 1} rx={radius} style={TILE} />
      <svg x={(width - mark) / 2} y={pad} width={mark} height={mark} viewBox="0 0 24 24">
        <path d={PROXMOX_PATH} style={INK} />
      </svg>
    </svg>
  );
}

export default function ProviderIcon({ type, className, size = 20 }: ProviderIconProps) {
  switch (type) {
    case "vcenter":
      return <VMwareIcon size={size} className={className} label="VMware vCenter" />;
    case "esxi":
      return <VMwareIcon size={size} className={className} label="VMware ESXi" />;
    case "vmware": // template platform, not a target type
      return <VMwareIcon size={size} className={className} label="VMware" />;
    case "proxmox":
      return <ProxmoxIcon size={size} className={className} />;
    default:
      return <span className={className} title={type}>🖥️</span>;
  }
}

/** Returns a human-readable label for a provider type */
export function providerLabel(type: string): string {
  switch (type) {
    case "vcenter": return "vCenter";
    case "esxi": return "ESXi";
    case "proxmox": return "Proxmox";
    default: return type;
  }
}
