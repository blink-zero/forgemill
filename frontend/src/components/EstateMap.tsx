import { useId, useMemo, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { ArrowUpRight } from "lucide-react";
import type { ManagedVM, Target } from "@/types";
import { osFamilyLabel } from "@/components/OSBadge";
import { providerLabel } from "@/components/ProviderIcon";
import { isPoweredOn, powerLabel } from "@/lib/status";
import { cn } from "@/lib/utils";
import { OS_MARKS, PROVIDER_MARKS, type BrandMark } from "@/components/brandMarks";

/*
  The estate as one flow. Every VM is a line: it leaves the target that hosts it, gathers at the
  estate count, passes the hub (one dot per VM), fans out to a grouping (OS, template or origin)
  and ends in its power state. The lines are ink; colour is kept for power state. Pointing at a
  target, group or state lights its lines and lists its VMs on the hub; a click keeps the list
  open so a VM can be opened from it. The other headline numbers sit in a strip of cards below.
*/

export type EstateGrouping = "os" | "template" | "origin";

export interface EstateStat { label: string; value: number; sub?: string; link: string; spark?: number[]; parts?: { n: number; tone: keyof typeof PART }[] }

const W = 1400, H = 500, CY = 250, OX = 806, X_IN = 556, X_OUT = OX + 126, X_GROUP = 1076, X_STATE = 1252;
const INK = "hsl(var(--foreground) / 0.85)";
const FAINT = "hsl(var(--foreground) / 0.16)";
const STATE = { on: "hsl(var(--success))", off: "hsl(var(--muted-foreground))", suspended: "hsl(var(--warning))" } as const;
const STATE_LABEL = { on: "Running", off: "Stopped", suspended: "Suspended" } as const;
const PART = { success: "bg-success", warning: "bg-warning", destructive: "bg-destructive", primary: "bg-foreground/70", muted: "bg-muted-foreground/40" } as const;
type St = keyof typeof STATE;
const GROUPINGS: { key: EstateGrouping; label: string }[] = [{ key: "os", label: "By OS" }, { key: "template", label: "By template" }, { key: "origin", label: "By origin" }];
const ORIGIN_LABEL: Record<string, string> = { deployed: "Deployed", adopted: "Adopted", registered: "Registered" };
const MAX_GROUPS = 5, DENSE = 80, DOT_MAX = 60, PANEL_ROWS = 8;
const STATE_RANK: Record<St, number> = { suspended: 0, off: 1, on: 2 };

const stateOf = (vm: ManagedVM): St => (isPoweredOn(vm.power_state) ? "on" : vm.power_state === "suspended" ? "suspended" : "off");
const clip = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);
function groupOf(vm: ManagedVM, by: EstateGrouping): string {
  if (by === "os") return osFamilyLabel(vm.os_type, vm.platform);
  if (by === "template") return vm.template_name || "No template";
  return ORIGIN_LABEL[vm.origin || "deployed"] || vm.origin || "Deployed";
}
const spread = (n: number, gap: number, max: number) => { const span = n > 1 ? Math.min(max, (n - 1) * gap) : 0; return (i: number) => (n > 1 ? CY - span / 2 + (i * span) / (n - 1) : CY); };
const curve = (x1: number, y1: number, x2: number, y2: number, lead = "M") => { const m = (x1 + x2) / 2; return `${lead}${x1},${y1}C${m},${y1} ${m},${y2} ${x2},${y2}`; };

// A filled band between two stacks: centre and half-height at each end. `f` narrows it around its centre.
type Rib = { x1: number; c1: number; h1: number; x2: number; c2: number; h2: number };
const rib = ({ x1, c1, h1, x2, c2, h2 }: Rib, f = 1) => {
  const a = Math.max(0.5, h1 * f), b = Math.max(0.5, h2 * f), m = (x1 + x2) / 2;
  return `M${x1},${c1 - a}C${m},${c1 - a} ${m},${c2 - b} ${x2},${c2 - b}L${x2},${c2 + b}C${m},${c2 + b} ${m},${c1 + a} ${x1},${c1 + a}Z`;
};

function Mark({ mark, x, y, size }: { mark: BrandMark; x: number; y: number; size: number }) {
  const h = size * (mark.scale ?? 1), w = mark.box ? size * 2.1 : h;
  return <svg x={x - w / 2} y={y - h / 2} width={w} height={h} viewBox={mark.box ?? "0 0 24 24"} aria-hidden="true"><path d={mark.path} style={{ fill: INK }} /></svg>;
}

export default function EstateMap({ targets, vms, busyVmIds, stats, className }: { targets: Target[]; vms: ManagedVM[]; busyVmIds?: Set<number>; stats?: EstateStat[]; className?: string }) {
  const uid = useId().replace(/[^a-zA-Z0-9]/g, "");
  const navigate = useNavigate();
  const [by, setBy] = useState<EstateGrouping>("os");
  const [focus, setFocus] = useState<string | null>(null);
  const [pin, setPin] = useState<string | null>(null);

  const m = useMemo(() => {
    const known = new Set(targets.map((t) => t.id));
    const all = vms.filter((v) => known.has(v.target_id));
    const n = all.length;
    const sp = Math.min(4.2, (n > 16 ? 88 : 54) / Math.max(n, 1)), lw = Math.max(0.9, Math.min(2.6, sp * 0.55));

    // Past five targets the column keeps a readable gap and the canvas grows instead.
    const tY = spread(targets.length, 78, Math.max(330, (targets.length - 1) * 58)), tHalf = Math.max(Math.abs(tY(0) - CY), 1);
    const arcX = (y: number) => 268 + 40 * (1 - Math.pow((y - CY) / (tHalf + 56), 2));
    const tNodes = targets.map((target, i) => ({ key: `t${target.id}`, target, x: arcX(tY(i)), y: tY(i), count: all.filter((v) => v.target_id === target.id).length }));
    const tBy = new Map(tNodes.map((t) => [t.target.id, t]));
    let arc = "";
    for (let y = tY(0) - 56; y <= tY(targets.length - 1) + 56.5; y += 8) arc += `${arc ? "L" : "M"}${arcX(y).toFixed(1)},${y.toFixed(1)}`;

    const sizes = new Map<string, number>();
    for (const v of all) sizes.set(groupOf(v, by), (sizes.get(groupOf(v, by)) || 0) + 1);
    const ranked = [...sizes.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).map(([k]) => k);
    const kept = ranked.length > MAX_GROUPS ? ranked.slice(0, MAX_GROUPS - 1) : ranked;
    const nameFor = (v: ManagedVM) => (kept.includes(groupOf(v, by)) ? groupOf(v, by) : "Other");
    const names = kept.length < ranked.length ? [...kept, "Other"] : kept;
    const gY = spread(names.length, 96, 350);
    const gNodes = names.map((name, i) => ({ key: `g${i}`, name, x: X_GROUP, y: gY(i), count: all.filter((v) => nameFor(v) === name).length }));
    const gBy = new Map(gNodes.map((g) => [g.name, g]));

    const states = (["on", "off", "suspended"] as St[]).filter((s) => s === "on" || all.some((v) => stateOf(v) === s));
    const sY = spread(states.length, 120, 280);
    const sNodes = states.map((s, i) => ({ key: `s${s}`, s, x: X_STATE, y: sY(i), count: all.filter((v) => stateOf(v) === s).length }));
    const sBy = new Map(sNodes.map((s) => [s.s, s]));

    // Left of the hub the bundle is ordered by target, right of it by group then state, so neither side crosses itself more than it must.
    const tIdx = new Map(targets.map((t, i) => [t.id, i]));
    const left = [...all].sort((a, b) => (tIdx.get(a.target_id)! - tIdx.get(b.target_id)!) || a.vm_name.localeCompare(b.vm_name));
    const right = [...all].sort((a, b) => names.indexOf(nameFor(a)) - names.indexOf(nameFor(b)) || states.indexOf(stateOf(a)) - states.indexOf(stateOf(b)) || a.vm_name.localeCompare(b.vm_name));
    const byState = [...all].sort((a, b) => states.indexOf(stateOf(a)) - states.indexOf(stateOf(b)) || names.indexOf(nameFor(a)) - names.indexOf(nameFor(b)) || a.vm_name.localeCompare(b.vm_name));
    const rank = (list: ManagedVM[], v: ManagedVM, same: (x: ManagedVM) => boolean) => { const peers = list.filter(same); return peers.indexOf(v) - (peers.length - 1) / 2; };

    // One dot per VM on rings inside the hub.
    const dot = new Map<number, { x: number; y: number }>();
    let ring = 0, placed = 0;
    while (n <= DOT_MAX && placed < byState.length && ring < 4) {
      const cap = 8 + ring * 8, r = 24 + ring * 17, c = Math.min(cap, byState.length - placed);
      for (let j = 0; j < c; j++) { const a = (j / c) * Math.PI * 2 - Math.PI / 2 + ring * 0.35; dot.set(byState[placed + j].id, { x: OX + r * Math.cos(a), y: CY + r * Math.sin(a) }); }
      placed += c; ring++;
    }

    const strands = all.map((vm, i) => {
      const t = tBy.get(vm.target_id)!, g = gBy.get(nameFor(vm))!, s = sBy.get(stateOf(vm))!;
      const a = t.y + rank(left, vm, (x) => x.target_id === vm.target_id) * sp * 0.8;
      const h1 = CY + (left.indexOf(vm) - (n - 1) / 2) * sp * 0.34;
      const h2 = CY + (right.indexOf(vm) - (n - 1) / 2) * sp;
      const b = g.y + rank(right, vm, (x) => nameFor(x) === g.name) * sp * 0.7;
      const e = s.y + rank(byState, vm, (x) => stateOf(x) === s.s) * sp;
      return {
        key: `v${vm.id}`, vm, t, g, s, state: s.s, lw, dot: dot.get(vm.id),
        dL: curve(t.x + 8, a, X_IN, h1),
        dR: `${curve(X_OUT, h2, g.x, b)}${curve(g.x, b, s.x - 14, e, "L")}`,
        delay: -((i * 0.61) % 2.6),
      };
    });
    // Past DENSE VMs single strands turn to mush, so they merge into bands whose thickness is the count.
    const u = 62 / Math.max(n, 1);
    type Rec = (typeof strands)[number];
    const bands: { key: string; grad: string; rib: Rib; vms: Rec[] }[] = [];
    if (n > DENSE) {
      let at = -n / 2;
      for (const t of tNodes) {
        const vs = strands.filter((x) => x.t === t); if (!vs.length) continue;
        bands.push({ key: `l${t.key}`, grad: t.key, vms: vs, rib: { x1: t.x + 8, c1: t.y, h1: vs.length * u * 0.3, x2: X_IN, c2: CY + (at + vs.length / 2) * u * 0.36, h2: vs.length * u * 0.18 } });
        at += vs.length;
      }
      at = -n / 2;
      const sAt = new Map(sNodes.map((x) => [x.key, -x.count / 2]));
      for (const g of gNodes) {
        const vs = strands.filter((x) => x.g === g);
        bands.push({ key: `h${g.key}`, grad: `${g.key}${sNodes[0].key}`, vms: vs, rib: { x1: X_OUT, c1: CY + (at + vs.length / 2) * u, h1: vs.length * u / 2, x2: g.x, c2: g.y, h2: vs.length * u * 0.35 } });
        at += vs.length;
        let gAt = -vs.length / 2;
        for (const st of sNodes) {
          const seg = vs.filter((x) => x.s === st); if (!seg.length) continue;
          const e = sAt.get(st.key)!;
          bands.push({ key: `o${g.key}${st.key}`, grad: `${g.key}${st.key}`, vms: seg, rib: { x1: g.x, c1: g.y + (gAt + seg.length / 2) * u * 0.7, h1: seg.length * u * 0.35, x2: st.x - 14, c2: st.y + (e + seg.length / 2) * u, h2: seg.length * u / 2 } });
          gAt += seg.length; sAt.set(st.key, e + seg.length);
        }
      }
    }
    return { all, tNodes, gNodes, sNodes, strands, bands, dense: n > DENSE, dotR: n > 40 ? 3.6 : n > 24 ? 4.2 : 5, arc, arcTop: tY(0) - 56, arcBottom: tY(targets.length - 1) + 56, arcX };
  }, [targets, vms, by]);

  const active = focus ?? pin;
  const lit = (s: (typeof m.strands)[number]) => !active || active === s.key || active === s.t.key || active === s.g.key || active === s.s.key;
  const nodeLit = (key: string) => !active || active === key || m.strands.some((s) => lit(s) && (s.t.key === key || s.g.key === key || s.s.key === key));
  const node = (key: string) => ({
    role: "button", tabIndex: 0, "aria-expanded": pin === key, "data-flow-node": key,
    className: cn("cursor-pointer outline-hidden transition-opacity duration-200", nodeLit(key) ? "opacity-100" : "opacity-25"),
    onMouseEnter: () => setFocus(key), onMouseLeave: () => setFocus(null), onFocus: () => setFocus(key), onBlur: () => setFocus(null),
    onClick: (e: React.MouseEvent) => { e.stopPropagation(); setPin((p) => (p === key ? null : key)); }, onKeyDown: (e: React.KeyboardEvent) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); setPin((p) => (p === key ? null : key)); } },
  });
  // The panel answers "which VMs are these": the hovered or pinned node's VMs, trouble first.
  const panelKey = active && !active.startsWith("v") ? active : null;
  const panelNode = panelKey ? [...m.tNodes, ...m.gNodes, ...m.sNodes].find((x) => x.key === panelKey) : undefined;
  const panelVms = panelKey ? m.strands.filter(lit).sort((a, b) => STATE_RANK[a.state] - STATE_RANK[b.state] || a.vm.vm_name.localeCompare(b.vm.vm_name)) : [];
  const panelTitle = panelNode ? ("target" in panelNode ? panelNode.target.name : "name" in panelNode ? panelNode.name : STATE_LABEL[panelNode.s]) : "";
  const onTarget = panelKey?.startsWith("t");
  // The VM list filters by target and by origin, so those lists can hand over to it exactly.
  const originKey = by === "origin" && panelKey?.startsWith("g") ? Object.keys(ORIGIN_LABEL).find((k) => ORIGIN_LABEL[k] === panelTitle) : undefined;
  const panelLink = onTarget ? `/vms?target=${encodeURIComponent(panelTitle)}` : originKey ? `/vms?origin=${originKey}` : "/vms";
  const unmanaged = targets.reduce((a, t) => a + (t.unmanaged_vms ?? 0), 0);
  // The targets column, with its heading and footer, can be taller than the canvas.
  const y0 = Math.min(0, m.arcTop - 58), vh = Math.max(H, m.arcBottom + (unmanaged > 0 ? 74 : 12)) - y0;
  const hovered = focus?.startsWith("v") ? m.strands.find((s) => s.key === focus) : undefined;

  return (
    <section data-testid="estate-map" aria-label="Estate map" className={cn("relative text-foreground", className)} onClick={() => setPin(null)} onKeyDown={(e) => { if (e.key === "Escape") setPin(null); }}>
      <div className="relative z-10 flex justify-end gap-1.5" role="group" aria-label="Group VMs by">
        {GROUPINGS.map((g) => (
          <button key={g.key} type="button" aria-pressed={by === g.key} onClick={() => setBy(g.key)}
            className={cn("rounded-full border px-3 py-1 text-xs font-medium transition-colors", by === g.key ? "border-foreground/30 bg-muted text-foreground" : "border-border text-muted-foreground hover:text-foreground")}>{g.label}</button>
        ))}
      </div>

      <div className="overflow-x-auto scrollbar-none -mt-4">
       <div className="relative min-w-[760px]">
        <svg viewBox={`0 ${y0} ${W} ${vh}`} className="block w-full h-auto select-none" role="img" aria-label={`${m.all.length} VMs on ${targets.length} targets`}>
          <defs>
            {m.tNodes.map((t) => (
              <linearGradient key={t.key} id={`${uid}-${t.key}`} gradientUnits="userSpaceOnUse" x1={t.x} y1={0} x2={X_IN} y2={0}>
                <stop offset={0} style={{ stopColor: "hsl(var(--foreground))" }} stopOpacity={0.28} /><stop offset={1} style={{ stopColor: "hsl(var(--foreground))" }} stopOpacity={0.8} />
              </linearGradient>
            ))}
            {m.gNodes.flatMap((g) => m.sNodes.map((s) => (
              <linearGradient key={g.key + s.key} id={`${uid}-${g.key}${s.key}`} gradientUnits="userSpaceOnUse" x1={X_OUT} y1={0} x2={X_STATE} y2={0}>
                <stop offset={0} style={{ stopColor: "hsl(var(--foreground))" }} stopOpacity={0.8} /><stop offset={0.46} style={{ stopColor: "hsl(var(--foreground))" }} stopOpacity={0.4} /><stop offset={0.92} style={{ stopColor: STATE[s.s] }} />
              </linearGradient>
            )))}
          </defs>

          {/* The dial the targets sit on */}
          <path d={m.arc} fill="none" style={{ stroke: FAINT }} strokeWidth={1} />
          <path d={m.arc} fill="none" style={{ stroke: FAINT }} strokeWidth={9} strokeDasharray="1 7" transform="translate(-9 0)" />
          <text x={m.arcX(m.arcTop) - 6} y={m.arcTop - 30} textAnchor="middle" className="fill-foreground text-[26px] font-semibold tabular-nums tracking-tight">{targets.length}</text>
          <text x={m.arcX(m.arcTop) - 6} y={m.arcTop - 13} textAnchor="middle" className="fill-muted-foreground text-[10px] font-semibold uppercase tracking-[0.12em]">{targets.length === 1 ? "Target" : "Targets"}</text>
          {unmanaged > 0 && (
            <g className="cursor-pointer" onClick={() => navigate("/targets")}>
              <text x={m.arcX(m.arcBottom) - 6} y={m.arcBottom + 26} textAnchor="middle" className="fill-foreground text-[15px] font-semibold tabular-nums">+{unmanaged}</text>
              <text x={m.arcX(m.arcBottom) - 6} y={m.arcBottom + 41} textAnchor="middle" className="fill-muted-foreground text-[10px] font-semibold uppercase tracking-[0.12em]">not yet managed</text>
            </g>
          )}

          <g fill="none" strokeLinecap="round">
            {m.bands.map((b) => {
              const k = b.vms.filter(lit).length;
              return (
                <g key={b.key} stroke="none">
                  <path d={rib(b.rib)} fill={`url(#${uid}-${b.grad})`} className="transition-opacity duration-200" opacity={active ? 0.1 : 0.8} />
                  {active && k > 0 && <path d={rib(b.rib, k / b.vms.length)} fill={`url(#${uid}-${b.grad})`} opacity={0.95} />}
                </g>
              );
            })}
            {!m.dense && m.strands.map((s) => (
              <g key={s.key} className="transition-opacity duration-200" opacity={lit(s) ? 1 : 0.06}>
                <path d={s.dL} stroke={`url(#${uid}-${s.t.key})`} strokeWidth={s.lw} opacity={0.9} />
                <path d={s.dR} stroke={`url(#${uid}-${s.g.key}${s.s.key})`} strokeWidth={s.lw} opacity={s.state === "on" ? 0.95 : 0.7} />
                {s.state === "on" && <>
                  <path d={s.dL} style={{ stroke: "hsl(var(--foreground))", animationDelay: `${s.delay.toFixed(2)}s` }} strokeWidth={s.lw + 0.8} className="estate-particle" />
                  <path d={s.dR} style={{ stroke: "hsl(var(--foreground))", animationDelay: `${(s.delay - 1.3).toFixed(2)}s` }} strokeWidth={s.lw + 0.8} className="estate-particle" />
                </>}
                {busyVmIds?.has(s.vm.id) && <path d={s.dL} style={{ stroke: "hsl(var(--foreground))" }} strokeWidth={s.lw + 0.6} className="estate-busy" />}
              </g>
            ))}
          </g>

          {m.tNodes.map((t) => {
            const bad = t.target.status === "error", mark = PROVIDER_MARKS[t.target.type], c = bad ? "hsl(var(--destructive))" : INK;
            return (
              <g key={t.key} {...node(t.key)}>
                <text x={t.x - 82} y={t.y - 1} textAnchor="end" className="fill-foreground text-[13px] font-medium">{clip(t.target.name, 22)}</text>
                <text x={t.x - 82} y={t.y + 14} textAnchor="end" className={cn("text-[11px]", bad ? "fill-destructive" : "fill-muted-foreground")}>{bad ? "unreachable" : `${providerLabel(t.target.type)}${t.target.deploy_supported === false ? " · inventory-only" : ""} · ${t.count} ${t.count === 1 ? "VM" : "VMs"}`}</text>
                <rect x={t.x - 72} y={t.y - 17} width={54} height={34} rx={9} className="fill-muted stroke-border" />
                {mark ? <Mark mark={mark} x={t.x - 45} y={t.y} size={18} /> : <text x={t.x - 45} y={t.y + 4} textAnchor="middle" className="fill-foreground text-[11px] font-bold">{t.target.type.slice(0, 2).toUpperCase()}</text>}
                <line x1={t.x - 18} y1={t.y} x2={t.x - 8} y2={t.y} style={{ stroke: FAINT }} />
                <circle cx={t.x} cy={t.y} r={7} strokeWidth={1.6} className="fill-background" style={{ stroke: c }} />
                <circle cx={t.x} cy={t.y} r={3.2} style={{ fill: c }} />
              </g>
            );
          })}

          {/* The estate count and its hub */}
          <g className="cursor-pointer" onClick={() => navigate("/vms")}>
            <text x={X_IN + 14} y={CY + 16} className="fill-foreground text-[48px] font-semibold tabular-nums tracking-tight">{m.all.length}</text>
            <text x={X_IN + 17} y={CY + 36} className="fill-muted-foreground text-[10px] font-semibold uppercase tracking-[0.12em]">{m.all.length === 1 ? "VM" : "VMs"}</text>
          </g>
          <g fill="none" strokeLinecap="round">
            <circle cx={OX} cy={CY} r={164} style={{ stroke: FAINT }} strokeWidth={1} strokeDasharray="180 120 60 155" className="estate-spin" />
            <circle cx={OX} cy={CY} r={146} style={{ stroke: FAINT }} strokeWidth={1} strokeDasharray="0.1 9" className="estate-spin-rev" />
            <circle cx={OX} cy={CY} r={126} style={{ stroke: "hsl(var(--foreground) / 0.3)" }} strokeWidth={10} strokeDasharray="1.4 5.2" strokeLinecap="butt" />
            <circle cx={OX} cy={CY} r={110} style={{ stroke: "hsl(var(--foreground) / 0.45)" }} strokeWidth={2.2} strokeDasharray="0.1 8.5" className="estate-spin" />
            <circle cx={OX} cy={CY} r={99} style={{ stroke: "hsl(var(--foreground) / 0.22)" }} strokeWidth={1.8} strokeDasharray="0.1 8.5" className="estate-spin-rev" />
          </g>
          <circle cx={OX} cy={CY} r={88} className="fill-background" style={{ stroke: "hsl(var(--foreground) / 0.25)" }} />
          {m.strands.map((s) => s.dot && (
            <g key={s.key} className={cn("cursor-pointer transition-opacity duration-200", lit(s) ? "opacity-100" : "opacity-20")} onMouseEnter={() => setFocus(s.key)} onMouseLeave={() => setFocus(null)} onClick={() => navigate(`/vms/${s.vm.id}`)}>
              <circle cx={s.dot.x} cy={s.dot.y} r={focus === s.key ? m.dotR + 1.5 : m.dotR} style={{ fill: STATE[s.state] }} />
              {busyVmIds?.has(s.vm.id) && <circle cx={s.dot.x} cy={s.dot.y} r={m.dotR + 3.5} fill="none" style={{ stroke: "hsl(var(--foreground) / 0.7)" }} strokeWidth={1.2} className="animate-pulse" />}
              <circle cx={s.dot.x} cy={s.dot.y} r={8} fill="transparent" />
            </g>
          ))}
          {m.all.length > DOT_MAX && (() => {
            const R = 58, C = 2 * Math.PI * R; let off = 0;
            return <g fill="none" transform={`rotate(-90 ${OX} ${CY})`}>{m.sNodes.map((s) => { const len = (s.count / m.all.length) * C, el = <circle key={s.key} cx={OX} cy={CY} r={R} strokeWidth={12} style={{ stroke: STATE[s.s] }} strokeDasharray={`${Math.max(len - 3, 1)} ${C}`} strokeDashoffset={-off} opacity={nodeLit(s.key) ? 1 : 0.2} />; off += len; return el; })}</g>;
          })()}
          <text x={OX} y={CY + 196} textAnchor="middle" className="text-[12px] fill-muted-foreground">
            {hovered ? <><tspan className="fill-foreground font-medium">{hovered.vm.vm_name}</tspan> · {powerLabel(hovered.vm.power_state)} · {hovered.t.target.name}</> : m.all.length > DOT_MAX ? "Share of VMs by power state" : "One dot per VM · hover to trace, click to open"}
          </text>

          {m.gNodes.map((g) => {
            const mark = by === "os" ? OS_MARKS[g.name] : undefined;
            return (
              <g key={g.key} {...node(g.key)}>
                <circle cx={g.x} cy={g.y} r={23} strokeWidth={1.2} className="fill-muted stroke-border" />
                {mark ? <Mark mark={mark} x={g.x} y={g.y} size={22} /> : <text x={g.x} y={g.y + 5} textAnchor="middle" className="fill-foreground text-[14px] font-semibold">{g.name.slice(0, 1).toUpperCase()}</text>}
                <text x={g.x} y={g.y - 33} textAnchor="middle" className="fill-foreground text-[13px] font-medium" style={{ paintOrder: "stroke", stroke: "hsl(var(--background))", strokeWidth: 5 }}>{clip(g.name, 24)} <tspan className="fill-muted-foreground font-normal tabular-nums">{g.count}</tspan></text>
              </g>
            );
          })}

          {m.sNodes.map((s) => (
            <g key={s.key} {...node(s.key)}>
              <circle cx={s.x} cy={s.y} r={10} strokeWidth={1.8} className="fill-background" style={{ stroke: STATE[s.s] }} />
              <circle cx={s.x} cy={s.y} r={4.8} style={{ fill: STATE[s.s] }} />
              <text x={s.x + 26} y={s.y + 8} className={cn("tabular-nums tracking-tight font-semibold", s.s === "on" ? "text-[48px]" : "text-[30px]")} style={{ fill: s.s === "off" ? "hsl(var(--foreground))" : STATE[s.s] }}>{s.count}</text>
              <text x={s.x + 28} y={s.y + 27} className="fill-muted-foreground text-[10px] font-semibold uppercase tracking-[0.12em]">{STATE_LABEL[s.s]}</text>
            </g>
          ))}
        </svg>
        {panelNode && (
          <div data-testid="flow-panel" onClick={(e) => e.stopPropagation()} onMouseEnter={() => pin && setFocus(null)}
            className={cn("absolute z-20 w-72 rounded-lg border border-border bg-popover text-popover-foreground shadow-lg", !pin || pin !== panelKey ? "pointer-events-none" : "")}
            style={{ top: `${((CY - y0) / vh) * 100}%`, left: `${(OX / W) * 100}%`, transform: "translate(-50%, -50%)" }}>
            <div className="flex items-baseline justify-between gap-3 border-b border-border px-3 py-2">
              <p className="truncate text-sm font-medium">{panelTitle}</p>
              <p className="shrink-0 text-2xs tabular-nums text-muted-foreground">{panelVms.length} {panelVms.length === 1 ? "VM" : "VMs"}</p>
            </div>
            <ul className="py-1">
              {panelVms.slice(0, PANEL_ROWS).map((v) => (
                <li key={v.key}>
                  <Link to={`/vms/${v.vm.id}`} title={`Open ${v.vm.vm_name}`} className="group/row flex items-center gap-2 px-3 py-1 text-xs hover:bg-muted">
                    <i className="h-1.5 w-1.5 shrink-0 rounded-full" style={{ background: STATE[v.state] }} />
                    <span className="min-w-0 flex-1 truncate">{v.vm.vm_name}</span>
                    <span className="shrink-0 text-2xs text-muted-foreground">{onTarget ? osFamilyLabel(v.vm.os_type, v.vm.platform) : clip(v.t.target.name, 14)}</span>
                    <span className="grid h-5 w-5 shrink-0 place-items-center rounded border border-border text-muted-foreground group-hover/row:border-foreground/40 group-hover/row:bg-background group-hover/row:text-foreground"><ArrowUpRight className="h-3 w-3" /></span>
                  </Link>
                </li>
              ))}
            </ul>
            {panelVms.length > PANEL_ROWS
              ? <Link to={panelLink} className="block border-t border-border px-3 py-2 text-xs font-medium hover:bg-muted">View all {panelVms.length}</Link>
              : !pin && <p className="border-t border-border px-3 py-1.5 text-2xs text-muted-foreground">Click to keep this open</p>}
          </div>
        )}
       </div>
      </div>

      {(stats || []).length > 0 && (
        <div className="relative z-10 mx-auto -mt-2 grid max-w-5xl grid-cols-2 gap-3 pb-1 lg:grid-cols-4">
          {(stats || []).map((st) => {
            const total = (st.parts || []).reduce((a, p) => a + p.n, 0);
            return (
              <Link key={st.label} to={st.link} className="group rounded-lg border border-border bg-card/50 px-4 py-3 backdrop-blur-sm transition-colors hover:border-foreground/30">
                <p className="text-2xs font-semibold uppercase tracking-[0.1em] text-muted-foreground">{st.label}</p>
                <div className="mt-1.5 flex items-end justify-between gap-3">
                  <p className="text-[26px] font-semibold tabular-nums leading-none tracking-tight">{st.value}</p>
                  {st.spark && <Spark values={st.spark} />}
                </div>
                {total > 0 && <div className="mt-2.5 flex h-1 gap-0.5 overflow-hidden rounded-full">{st.parts!.filter((p) => p.n > 0).map((p, i) => <i key={i} className={cn("h-full rounded-full", PART[p.tone])} style={{ width: `${(p.n / total) * 100}%` }} />)}</div>}
                {st.sub && <p className="mt-2 text-2xs text-muted-foreground">{st.sub}</p>}
              </Link>
            );
          })}
        </div>
      )}
    </section>
  );
}

function Spark({ values }: { values: number[] }) {
  const max = Math.max(...values, 1);
  return (
    <span className="flex h-7 items-end gap-[3px]" aria-hidden="true">
      {values.map((v, i) => <i key={i} className={cn("w-[5px] rounded-sm", v ? "bg-foreground/70" : "bg-foreground/15")} style={{ height: v ? `${Math.max(22, (v / max) * 100)}%` : 3 }} />)}
    </span>
  );
}
