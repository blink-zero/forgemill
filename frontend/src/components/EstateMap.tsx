import { useEffect, useId, useMemo, useRef, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import type { ManagedVM, Target } from "@/types";
import { osFamilyLabel } from "@/components/OSBadge";
import { providerLabel } from "@/components/ProviderIcon";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { X } from "lucide-react";
import { isPoweredOn, powerLabel, powerVariant } from "@/lib/status";
import { vmAddress } from "@/lib/vmAddress";
import { cn } from "@/lib/utils";
import { OS_MARKS, PROVIDER_MARKS, type BrandMark } from "@/components/brandMarks";

/*
  The estate map: one strand per VM, running from the target that hosts it,
  through a grouping (OS, template or origin), to the VM itself. Strands end
  in the VM's power-state colour; a VM with an action in flight carries a
  moving dashed streak. Hovering a node isolates everything connected to it,
  clicking pins a card with the places you would go next.

  It is the hero of the home page and carries the headline numbers itself.
  In the dark theme the strands are light straight on the page (screen blending,
  glow); in the light theme the same drawing is ink on the page (multiply).
  The chrome around it — type, borders, buttons, badges — is the app's own.
*/

export type EstateGrouping = "os" | "template" | "origin";

export interface EstateStat { label: string; value: number; sub?: string; link: string; tone?: "success" | "warning" | "destructive" | "info" }

interface EstateMapProps {
  targets: Target[];
  vms: ManagedVM[];
  /** VMs with an action running or queued right now. */
  busyVmIds?: Set<number>;
  /** Headline numbers shown across the top of the stage; each links to its page. */
  stats?: EstateStat[];
  className?: string;
}

const MAX_VMS = 48;
const MAX_GROUPS = 6;
const GROUP_GAP = 86;
// The drawing is laid out at the width it is shown at (one unit = one pixel), so a wide page gets a
// wider map rather than a magnified one. Below MIN_W it scrolls sideways instead of squeezing.
const MIN_W = 760, DEFAULT_W = 1100;
// A busy estate folds its VM column into several: about this many rows each, this wide at least.
const ROWS_PER_COL = 12, COL_MIN_W = 200;
// Target and group hues are CSS variables on .estate-stage (index.css), with a bright set for the
// dark theme and a saturated one for light; status colours are the app's own tokens.
const TARGET_HUES = 6, GROUP_HUES = 8;
const TOKEN = { bad: "hsl(var(--destructive))", node: "var(--estate-node)", onDisc: "var(--estate-on-disc)", spark: "var(--estate-spark)" } as const;
const STATE = { on: "hsl(var(--success))", off: "hsl(var(--muted-foreground))", suspended: "hsl(var(--warning))" } as const;
const STATE_DOT = { on: "bg-success", off: "bg-muted-foreground", suspended: "bg-warning" } as const;
const GROUPINGS: { key: EstateGrouping; label: string; caption: string }[] = [
  { key: "os", label: "By OS", caption: "Operating system" },
  { key: "template", label: "By template", caption: "Template" },
  { key: "origin", label: "By origin", caption: "Origin" },
];
const ORIGIN_LABEL: Record<string, string> = { deployed: "Deployed", adopted: "Adopted", registered: "Registered" };

/** A vendor mark centred on a node, in the disc's ink colour. */
function NodeMark({ mark, x, y, size }: { mark: BrandMark; x: number; y: number; size: number }) {
  const h = size * (mark.scale ?? 1);
  // A mark with its own box is a wordmark: let it run wider than it is tall.
  const w = mark.box ? size * 2.3 : h;
  return (
    <svg x={x - w / 2} y={y - h / 2} width={w} height={h} viewBox={mark.box ?? "0 0 24 24"} preserveAspectRatio="xMidYMid meet" aria-hidden="true">
      <path d={mark.path} style={{ fill: TOKEN.onDisc }} />
    </svg>
  );
}

function providerInitials(type: string): string {
  const t = type.toLowerCase();
  if (t.includes("proxmox")) return "PX";
  if (t.includes("vcenter") || t.includes("vsphere")) return "vC";
  if (t.includes("esx")) return "ES";
  return type.slice(0, 2).toUpperCase() || "?";
}

function groupOf(vm: ManagedVM, by: EstateGrouping): string {
  if (by === "os") return osFamilyLabel(vm.os_type, vm.platform);
  if (by === "template") return vm.template_name || "No template";
  return ORIGIN_LABEL[vm.origin || "deployed"] || vm.origin || "Deployed";
}

const stateOf = (vm: ManagedVM): keyof typeof STATE => (isPoweredOn(vm.power_state) ? "on" : vm.power_state === "suspended" ? "suspended" : "off");
const clip = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);

interface TNode { key: string; target: Target; color: string; x: number; y: number; count: number; running: number }
interface GNode { key: string; name: string; color: string; x: number; y: number; count: number; targets: number }
interface VNode { key: string; vm: ManagedVM; t: TNode; g: GNode; x: number; y: number; state: keyof typeof STATE; busy: boolean; d: string; delay: number }

function layout(targets: Target[], vms: ManagedVM[], by: EstateGrouping, busy: Set<number>, W: number) {
  const known = new Set(targets.map((t) => t.id));
  const all = vms.filter((v) => known.has(v.target_id));

  // Groups by size; the long tail collapses into "Other" so the middle column stays readable.
  const sizes = new Map<string, number>();
  for (const v of all) sizes.set(groupOf(v, by), (sizes.get(groupOf(v, by)) || 0) + 1);
  const ranked = [...sizes.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).map(([n]) => n);
  const kept = ranked.length > MAX_GROUPS + 1 ? ranked.slice(0, MAX_GROUPS) : ranked;
  const nameFor = (v: ManagedVM) => (kept.includes(groupOf(v, by)) ? groupOf(v, by) : "Other");
  const groupOrder = kept.length < ranked.length ? [...kept, "Other"] : kept;

  const tIndex = new Map(targets.map((t, i) => [t.id, i]));
  const sorted = [...all].sort((a, b) =>
    groupOrder.indexOf(nameFor(a)) - groupOrder.indexOf(nameFor(b)) ||
    (tIndex.get(a.target_id) ?? 0) - (tIndex.get(b.target_id) ?? 0) ||
    a.vm_name.localeCompare(b.vm_name));
  const shown = sorted.slice(0, MAX_VMS);
  const shownGroups = groupOrder.filter((g) => shown.some((v) => nameFor(v) === g));

  const n = shown.length;
  // Depth is the enemy of a glanceable map: past a dozen VMs the column folds into as many as fit.
  const cols = Math.max(1, Math.min(Math.ceil(n / ROWS_PER_COL), Math.floor((W * 0.44) / COL_MIN_W)));
  const multi = cols > 1;
  const rows = Math.ceil(n / cols);
  const X_TARGET = multi ? Math.max(218, W * 0.17) : W * 0.215;
  const X_GROUP = multi ? Math.max(X_TARGET + 170, W * 0.38) : W * 0.51;
  const X_VM = multi ? W * 0.57 : W * 0.775;
  const colW = multi ? (W - X_VM - 8) / cols : W - X_VM - 8;
  const kT = multi ? 36 : 70, kV = multi ? 0 : -60;
  const nameMax = Math.max(8, Math.min(26, Math.floor((colW - 26) / 7.3)));
  // Columns are staggered by a fraction of a row, so a strand bound for a far column runs between
  // the names of the nearer ones instead of through them.
  const step = multi ? (cols === 2 ? 26 : 30) : n > 1 ? Math.min(30, Math.max(19, 600 / (n - 1))) : 0;
  const stagger = multi ? step / cols : 0;
  const span = Math.max(rows - 1, 0) * step + (multi ? (cols - 1) * stagger : 0);
  const H = Math.max(multi ? 400 : 440, span + 150, (targets.length - 1) * 64 + 170, (shownGroups.length - 1) * GROUP_GAP + 180);
  const cy = H / 2, half = Math.max(span / 2, 1);
  // Columns sit on gentle arcs; the bend is capped so a tall, sparse map does not swing its ends across the stage.
  const bow = (x: number, y: number, k: number) => x + k * Math.min(1.2, Math.pow((y - cy) / Math.max(half, 120), 2));

  const tSpan = targets.length > 1 ? Math.min(H - 170, Math.max((targets.length - 1) * 64, half * 1.45)) : 0;
  const tNodes: TNode[] = targets.map((target, i) => {
    const y = targets.length > 1 ? cy - tSpan / 2 + (i * tSpan) / (targets.length - 1) : cy;
    const mine = all.filter((v) => v.target_id === target.id);
    return { key: `t${target.id}`, target, color: `var(--estate-t${i % TARGET_HUES})`, x: bow(X_TARGET, y, kT), y, count: mine.length, running: mine.filter((v) => isPoweredOn(v.power_state)).length };
  });
  const tByID = new Map(tNodes.map((t) => [t.target.id, t]));

  const vy = (i: number) => (n > 1 ? cy - half + Math.floor(i / cols) * step + (i % cols) * stagger : cy);
  const gNodes: GNode[] = shownGroups.map((name, i) => {
    const idx = shown.map((v, j) => (nameFor(v) === name ? j : -1)).filter((j) => j >= 0);
    const members = all.filter((v) => nameFor(v) === name);
    const y = idx.reduce((a, j) => a + vy(j), 0) / idx.length;
    return { key: `g${i}`, name, color: `var(--estate-g${i % GROUP_HUES})`, x: X_GROUP, y, count: members.length, targets: new Set(members.map((v) => v.target_id)).size };
  });
  // Keep group nodes from sitting on top of each other when their VMs are few.
  if (gNodes.length && gNodes[0].y < 90) gNodes[0].y = 90;
  for (let i = 1; i < gNodes.length; i++) if (gNodes[i].y - gNodes[i - 1].y < GROUP_GAP) gNodes[i].y = gNodes[i - 1].y + GROUP_GAP;
  // Pushed past the bottom: pull back up from the last one, keeping the gap.
  for (let i = gNodes.length - 1; i >= 0; i--) { const max = i === gNodes.length - 1 ? H - 70 : gNodes[i + 1].y - GROUP_GAP; if (gNodes[i].y > max) gNodes[i].y = max; }
  const gByName = new Map(gNodes.map((g) => [g.name, g]));

  const perT = new Map<string, number>(), perG = new Map<string, number>();
  const seenT = new Map<string, number>(), seenG = new Map<string, number>();
  for (const v of shown) {
    const t = tByID.get(v.target_id)!, g = gByName.get(nameFor(v))!;
    perT.set(t.key, (perT.get(t.key) || 0) + 1); perG.set(g.key, (perG.get(g.key) || 0) + 1);
  }
  const vNodes: VNode[] = shown.map((vm, i) => {
    const t = tByID.get(vm.target_id)!, g = gByName.get(nameFor(vm))!;
    const ti = (seenT.get(t.key) || 0) + 1, gi = (seenG.get(g.key) || 0) + 1;
    seenT.set(t.key, ti); seenG.set(g.key, gi);
    const y = vy(i), x0 = bow(X_VM, y, kV), x = x0 + (i % cols) * colW;
    // Fan the strands a little where they meet a node, so a bundle reads as many lines rather than one.
    const a = t.y + (ti - (perT.get(t.key)! + 1) / 2) * 2.2;
    const b = g.y + (gi - (perG.get(g.key)! + 1) / 2) * 2.6;
    const m1 = (t.x + g.x) / 2, m2 = (g.x + x0) / 2;
    const d = `M${t.x},${a}C${m1},${a} ${m1},${b} ${g.x},${b}C${m2},${b} ${m2},${y} ${x0},${y}${x > x0 ? `H${x}` : ""}`;
    return { key: `v${vm.id}`, vm, t, g, x, y, state: stateOf(vm), busy: busy.has(vm.id), d, delay: -((i * 0.61) % 2.6) };
  });

  const guides = [[X_TARGET, kT], [X_GROUP, 0], [X_VM, kV]].map(([x, k]) => {
    let d = "";
    for (let y = 46; y <= H - 30; y += 12) d += `${d ? "L" : "M"}${bow(x, y, k).toFixed(1)},${y}`;
    return d;
  });
  return { H, tNodes, gNodes, vNodes, guides, hidden: all.length - shown.length, total: all.length, capX: [bow(X_TARGET, 46, kT), X_GROUP, multi ? X_VM + (W - X_VM) / 2 - 20 : bow(X_VM, 46, kV)], W, colW, nameMax, emptyX: (X_GROUP + X_VM) / 2 };
}

type Pin = { kind: "t"; node: TNode } | { kind: "g"; node: GNode } | { kind: "v"; node: VNode };

export default function EstateMap({ targets, vms, busyVmIds, stats, className }: EstateMapProps) {
  const uid = useId().replace(/[^a-zA-Z0-9]/g, "");
  const navigate = useNavigate();
  const [by, setBy] = useState<EstateGrouping>("os");
  const [hover, setHover] = useState<string | null>(null);
  const [pinKey, setPinKey] = useState<string | null>(null);
  const busy = useMemo(() => busyVmIds ?? new Set<number>(), [busyVmIds]);
  // Track the width the map is shown at; the layout is recomputed for it.
  const frame = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(DEFAULT_W);
  useEffect(() => {
    const el = frame.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(([e]) => setWidth(Math.max(MIN_W, Math.round(e.contentRect.width))));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const map = useMemo(() => layout(targets, vms, by, busy, width), [targets, vms, by, busy, width]);
  const W = map.W;

  // The pin is looked up by key on every layout, so it follows its node through a refresh
  // and simply disappears if a regroup or a sync removed the node.
  const pin = useMemo<Pin | null>(() => {
    if (!pinKey) return null;
    const t = map.tNodes.find((x) => x.key === pinKey); if (t) return { kind: "t", node: t };
    const g = map.gNodes.find((x) => x.key === pinKey); if (g) return { kind: "g", node: g };
    const v = map.vNodes.find((x) => x.key === pinKey); if (v) return { kind: "v", node: v };
    return null;
  }, [map, pinKey]);
  const setPin = (p: Pin | null) => setPinKey(p ? p.node.key : null);
  useEffect(() => {
    if (!pin) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") setPinKey(null); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [pin]);

  const focus = hover ?? pin?.node.key ?? null;
  const lit = useMemo(() => {
    if (!focus) return null;
    const s = new Set<string>([focus]);
    for (const v of map.vNodes) if (v.key === focus || v.t.key === focus || v.g.key === focus) { s.add(v.key); s.add(v.t.key); s.add(v.g.key); }
    return s;
  }, [focus, map]);
  const on = (key: string) => !lit || lit.has(key);

  const running = vms.filter((v) => isPoweredOn(v.power_state)).length;
  const caption = GROUPINGS.find((g) => g.key === by)!.caption;
  const nodeProps = (key: string, label: string, p: Pin) => ({
    role: "button", tabIndex: 0, "aria-label": label, "data-estate-node": key,
    className: cn("cursor-pointer outline-hidden transition-opacity duration-200 [&:focus-visible_.estate-halo]:opacity-60 [&:hover_.estate-halo]:opacity-60", on(key) ? "opacity-100" : "opacity-[0.08]"),
    onMouseEnter: () => setHover(key), onMouseLeave: () => setHover(null),
    onFocus: () => setHover(key), onBlur: () => setHover(null),
    onClick: (e: React.MouseEvent) => { e.stopPropagation(); setPin(p); },
    onKeyDown: (e: React.KeyboardEvent) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); if (p.kind === "v" && pin?.node.key === key) navigate(`/vms/${p.node.vm.id}`); else setPin(p); } },
  });

  const summary = `${map.total} ${map.total === 1 ? "VM" : "VMs"} on ${targets.length} ${targets.length === 1 ? "target" : "targets"}, ${running} running`;
  const TONE_TEXT = { success: "text-success", warning: "text-warning", destructive: "text-destructive", info: "text-info" } as const;

  return (
    <section data-testid="estate-map" aria-label="Estate map" className={cn("estate-stage relative text-foreground", className)} onClick={() => setPin(null)}>
      <header className="relative z-10 flex flex-wrap items-start justify-between gap-x-6 gap-y-3 pt-1">
        <div className="flex flex-wrap items-start gap-x-8 gap-y-3">
          {(stats || []).map((st) => (
            <Link key={st.label} to={st.link} onClick={(e) => e.stopPropagation()} className="group rounded-md focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring">
              <p className={cn("text-3xl font-semibold tracking-tight tabular-nums leading-none", st.tone && TONE_TEXT[st.tone])}>{st.value}</p>
              <p className="mt-1.5 text-2xs font-semibold uppercase tracking-[0.08em] text-muted-foreground group-hover:text-foreground transition-colors">{st.label}</p>
              {st.sub && <p className="text-2xs text-muted-foreground/80">{st.sub}</p>}
            </Link>
          ))}
        </div>
        <div className="flex items-center gap-1.5" role="group" aria-label="Group VMs by">
          {GROUPINGS.map((g) => (
            <button
              key={g.key} type="button" aria-pressed={by === g.key}
              onClick={(e) => { e.stopPropagation(); setBy(g.key); if (pinKey?.startsWith("g")) setPinKey(null); }}
              className={cn("rounded-full border px-3 py-1 text-xs font-medium transition-colors focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring",
                by === g.key ? "border-primary/50 bg-primary/15 text-foreground" : "border-border bg-background/40 text-muted-foreground hover:text-foreground")}
            >{g.label}</button>
          ))}
        </div>
      </header>

      <div className="relative overflow-x-auto scrollbar-none">
        <div ref={frame} className="relative min-w-[760px]">
          <svg viewBox={`0 0 ${W} ${map.H}`} className="block w-full h-auto select-none" role="img" aria-label={summary}>
            <defs>
              <filter id={`${uid}-glow`} filterUnits="userSpaceOnUse" x={0} y={0} width={W} height={map.H}><feGaussianBlur stdDeviation={6} /></filter>
              {map.vNodes.map((v) => (
                <linearGradient key={v.key} id={`${uid}-${v.key}`} gradientUnits="userSpaceOnUse" x1={v.t.x} y1={0} x2={v.x} y2={0}>
                  <stop offset={0} style={{ stopColor: v.t.color }} />
                  <stop offset={0.52} style={{ stopColor: v.g.color }} />
                  <stop offset={1} style={{ stopColor: STATE[v.state] }} />
                </linearGradient>
              ))}
            </defs>

            {map.guides.map((d, i) => <path key={i} d={d} fill="none" className="stroke-foreground/10" strokeDasharray="2 6" />)}
            {["Targets", caption, "Virtual machines"].map((c, i) => (
              <text key={c} x={map.capX[i]} y={28} textAnchor="middle" className="fill-muted-foreground text-[10px] font-semibold uppercase tracking-[0.1em]">{c}</text>
            ))}

            <g fill="none" className="estate-strands">
              <g filter={`url(#${uid}-glow)`} className="estate-glow">
                {map.vNodes.map((v) => (
                  <path key={v.key} d={v.d} stroke={`url(#${uid}-${v.key})`} strokeWidth={9} className="transition-opacity duration-200" opacity={on(v.key) ? (v.state === "on" ? 0.5 : 0.22) : 0.03} />
                ))}
              </g>
              {map.vNodes.map((v) => (
                <g key={v.key} className="transition-opacity duration-200" opacity={on(v.key) ? 1 : 0.07}>
                  <path d={v.d} stroke={`url(#${uid}-${v.key})`} strokeWidth={v.state === "on" ? 2.2 : 1.4} opacity={v.state === "on" ? 0.95 : 0.55} />
                  {v.state === "on" && <path d={v.d} style={{ stroke: TOKEN.spark, animationDelay: `${v.delay.toFixed(2)}s` }} strokeWidth={2.6} strokeLinecap="round" opacity={0.9} className="estate-particle" />}
                  {v.busy && <path d={v.d} style={{ stroke: TOKEN.spark }} strokeWidth={1.6} opacity={0.9} className="estate-busy" />}
                </g>
              ))}
            </g>

            {map.tNodes.map((t) => {
              const bad = t.target.status === "error";
              const c = bad ? TOKEN.bad : t.color;
              const mark = PROVIDER_MARKS[t.target.type];
              return (
                <g key={t.key} {...nodeProps(t.key, `Target ${t.target.name}, ${t.count} VMs`, { kind: "t", node: t })}>
                  <circle cx={t.x} cy={t.y} r={26} style={{ fill: c }} filter={`url(#${uid}-glow)`} className="estate-halo opacity-20 transition-opacity" />
                  <rect x={t.x - 31} y={t.y - 17} width={62} height={34} rx={17} strokeWidth={1.6} style={{ fill: TOKEN.node, stroke: c }} />
                  <rect x={t.x - 27} y={t.y - 13} width={54} height={26} rx={13} style={{ fill: c }} />
                  {mark
                    ? <NodeMark mark={mark} x={t.x} y={t.y} size={18} />
                    : <text x={t.x} y={t.y + 3.5} textAnchor="middle" className="text-[10px] font-bold" style={{ fill: TOKEN.onDisc }}>{providerInitials(t.target.type)}</text>}
                  <text x={t.x - 40} y={t.y - 1} textAnchor="end" className="fill-foreground text-[13px] font-medium">{clip(t.target.name, 24)}</text>
                  <text x={t.x - 40} y={t.y + 13} textAnchor="end" className={cn("text-[11px]", bad ? "fill-destructive" : "fill-muted-foreground")}>
                    {bad ? "unreachable" : `${providerLabel(t.target.type)}${t.target.deploy_supported === false ? " · inventory-only" : ""} · ${t.count} ${t.count === 1 ? "VM" : "VMs"}`}
                  </text>
                </g>
              );
            })}

            {map.gNodes.map((g) => {
              const mark = by === "os" ? OS_MARKS[g.name] : undefined;
              return (
                <g key={g.key} {...nodeProps(g.key, `${g.name}, ${g.count} VMs`, { kind: "g", node: g })}>
                  <circle cx={g.x} cy={g.y} r={28} style={{ fill: g.color }} filter={`url(#${uid}-glow)`} className="estate-halo opacity-20 transition-opacity" />
                  <circle cx={g.x} cy={g.y} r={19} strokeWidth={1.6} style={{ fill: TOKEN.node, stroke: g.color }} />
                  <circle cx={g.x} cy={g.y} r={15} style={{ fill: g.color }} />
                  {mark
                    ? <NodeMark mark={mark} x={g.x} y={g.y} size={18} />
                    : <text x={g.x} y={g.y + 3.5} textAnchor="middle" className="text-[10px] font-bold" style={{ fill: TOKEN.onDisc }}>{g.name.slice(0, 1).toUpperCase()}</text>}
                  <text x={g.x} y={g.y - 26} textAnchor="middle" className="estate-label fill-foreground text-[13px] font-medium">{clip(g.name, 26)}</text>
                  <text x={g.x} y={g.y + 33} textAnchor="middle" className="estate-label fill-muted-foreground text-[11px]">{g.count} {g.count === 1 ? "VM" : "VMs"}</text>
                </g>
              );
            })}

            {map.vNodes.map((v) => (
              <g key={v.key} {...nodeProps(v.key, `${v.vm.vm_name}, ${powerLabel(v.vm.power_state)}`, { kind: "v", node: v })} onDoubleClick={() => navigate(`/vms/${v.vm.id}`)}>
                <rect x={v.x - 10} y={v.y - 10} width={map.colW - 4} height={20} fill="transparent" />
                <circle cx={v.x} cy={v.y} r={13} style={{ fill: STATE[v.state] }} filter={`url(#${uid}-glow)`} className="estate-halo opacity-15 transition-opacity" />
                <circle cx={v.x} cy={v.y} r={6} strokeWidth={1.6} style={{ fill: TOKEN.node, stroke: STATE[v.state] }} />
                <circle cx={v.x} cy={v.y} r={3.2} style={{ fill: STATE[v.state] }} />
                <text x={v.x + 15} y={v.y + 4} className="fill-foreground text-[13px]">{clip(v.vm.vm_name, map.nameMax)}</text>
                {v.busy && (map.colW > 300
                  ? <text x={v.x + 15 + Math.min(v.vm.vm_name.length, map.nameMax) * 7.3 + 10} y={v.y + 4} className="fill-info text-[11px]">action running</text>
                  : <circle cx={v.x} cy={v.y} r={10} fill="none" strokeWidth={1.4} strokeDasharray="3 3" className="stroke-info" />)}
              </g>
            ))}

            {map.total === 0 && (
              <text x={map.emptyX} y={map.H / 2 + 4} textAnchor="middle" className="fill-muted-foreground text-[13px]">No VMs yet — deploy one or adopt what is already there.</text>
            )}
          </svg>

          {pin && <PinCard pin={pin} w={W} h={map.H} onClose={() => setPin(null)} />}
        </div>
      </div>

      <div className="relative z-10 flex flex-wrap items-center justify-between gap-x-6 gap-y-1 pb-1 text-xs text-muted-foreground">
        <span>
          {map.hidden > 0
            ? <>Showing {map.vNodes.length} of {map.total} VMs · <Link to="/vms" className="text-foreground hover:text-primary transition-colors" onClick={(e) => e.stopPropagation()}>View all →</Link></>
            : "Hover to trace a path · click for details"}
        </span>
        <span className="flex items-center gap-4">
          <Legend state="on" label="Running" /><Legend state="off" label="Stopped" /><Legend state="suspended" label="Suspended" />
        </span>
      </div>
    </section>
  );
}

function Legend({ state, label }: { state: keyof typeof STATE_DOT; label: string }) {
  return <span className="inline-flex items-center gap-1.5"><i className={cn("h-2 w-2 rounded-full", STATE_DOT[state])} />{label}</span>;
}

function PinCard({ pin, w, h, onClose }: { pin: Pin; w: number; h: number; onClose: () => void }) {
  const { x, y } = pin.node;
  // Below the node (above it in the lower half), so the lit path to it stays in view.
  const above = y > h * 0.55;
  let title = "", sub = "", rows: [string, React.ReactNode][] = [], actions: React.ReactNode = null;
  if (pin.kind === "t") {
    const t = pin.node.target;
    title = t.name; sub = `${providerLabel(t.type)} · ${t.hostname}`;
    rows = [
      ["Status", <Badge key="s" variant={t.status === "connected" ? "success" : t.status === "error" ? "destructive" : "secondary"} dot>{t.status}</Badge>],
      ["VMs", pin.node.count], ["Running", pin.node.running],
    ];
    if ((t.unmanaged_vms ?? 0) > 0) rows.push(["Not yet managed", t.unmanaged_vms]);
    actions = <>
      <Link to="/targets"><Button size="sm">Open targets</Button></Link>
      {t.deploy_supported !== false && t.status !== "error" && <Link to="/deploy"><Button size="sm" variant="outline">Deploy VM</Button></Link>}
      {(t.unmanaged_vms ?? 0) > 0 && <Link to={`/targets/${t.id}/discover`}><Button size="sm" variant="outline">Discover</Button></Link>}
    </>;
  } else if (pin.kind === "g") {
    title = pin.node.name; sub = "Group";
    rows = [["VMs", pin.node.count], ["Targets", pin.node.targets]];
    actions = <Link to="/vms"><Button size="sm">Open VM list</Button></Link>;
  } else {
    const vm = pin.node.vm;
    title = vm.vm_name; sub = vm.target_name || pin.node.t.target.name;
    rows = [
      ["State", <Badge key="s" variant={powerVariant(vm.power_state)} dot>{powerLabel(vm.power_state)}</Badge>],
      ["OS", osFamilyLabel(vm.os_type, vm.platform)], ["Address", <span key="a" className="font-mono">{vmAddress(vm) || "—"}</span>], ["Size", `${vm.cpu} vCPU · ${Math.round(vm.memory_mb / 1024)} GB`],
    ];
    if (pin.node.busy) rows.push(["Action", <Badge key="b" variant="info" dot pulse>running</Badge>]);
    actions = <Link to={`/vms/${vm.id}`}><Button size="sm">Open VM</Button></Link>;
  }
  return (
    <div
      data-testid="estate-card" role="dialog" aria-label={title}
      onClick={(e) => e.stopPropagation()}
      className="absolute z-20 w-64 rounded-lg border border-border bg-popover/90 p-3 text-13 text-popover-foreground shadow-lg backdrop-blur-md"
      style={{ left: `${Math.min(Math.max((x / w) * 100, 100 * 140 / w), 100 - 100 * 140 / w)}%`, top: `${(y / h) * 100}%`, transform: `translate(-50%, ${above ? "calc(-100% - 26px)" : "26px"})` }}
    >
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0"><p className="truncate font-semibold leading-5">{title}</p><p className="truncate text-xs text-muted-foreground">{sub}</p></div>
        <button type="button" onClick={onClose} aria-label="Close" className="-mr-1 -mt-0.5 rounded p-1 text-muted-foreground hover:text-foreground hover:bg-accent transition-colors"><X className="h-3.5 w-3.5" /></button>
      </div>
      <dl className="my-2.5 grid grid-cols-[auto_1fr] items-center gap-x-3 gap-y-1 text-xs">
        {rows.map(([k, v]) => <div key={k} className="contents"><dt className="text-muted-foreground">{k}</dt><dd className="truncate text-right">{v}</dd></div>)}
      </dl>
      <div className="flex flex-wrap gap-1.5">{actions}</div>
    </div>
  );
}
