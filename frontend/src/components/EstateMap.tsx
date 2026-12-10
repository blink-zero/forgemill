import { useEffect, useId, useMemo, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import type { ManagedVM, Target } from "@/types";
import { osFamilyLabel } from "@/components/OSBadge";
import ProviderIcon, { providerLabel } from "@/components/ProviderIcon";
import { Card, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { X } from "lucide-react";
import { isPoweredOn, powerLabel, powerVariant } from "@/lib/status";
import { vmAddress } from "@/lib/vmAddress";
import { cn } from "@/lib/utils";

/*
  The estate map: one strand per VM, running from the target that hosts it,
  through a grouping (OS, template or origin), to the VM itself. Strands end
  in the VM's power-state colour; a VM with an action in flight carries a
  moving dashed streak. Hovering a node isolates everything connected to it,
  clicking pins a card with the places you would go next.

  It is an ordinary card drawn entirely in theme tokens: strands run from the
  info colour through primary to the VM's status colour, and only the dark
  theme adds a glow.
*/

export type EstateGrouping = "os" | "template" | "origin";

interface EstateMapProps {
  targets: Target[];
  vms: ManagedVM[];
  /** VMs with an action running or queued right now. */
  busyVmIds?: Set<number>;
  className?: string;
}

const MAX_VMS = 40;
const MAX_GROUPS = 7;
const GROUP_GAP = 88;
const W = 1100;
const X_TARGET = 250, X_GROUP = 560, X_VM = 840;
// Every colour is a theme token, so the map follows light/dark and reads as part of the app.
const TOKEN = { target: "hsl(var(--info))", group: "hsl(var(--primary))", bad: "hsl(var(--destructive))", card: "hsl(var(--card))", border: "hsl(var(--border))", ink: "hsl(var(--foreground))" } as const;
const STATE = { on: "hsl(var(--success))", off: "hsl(var(--muted-foreground))", suspended: "hsl(var(--warning))" } as const;
const STATE_DOT = { on: "bg-success", off: "bg-muted-foreground", suspended: "bg-warning" } as const;
const GROUPINGS: { key: EstateGrouping; label: string; caption: string }[] = [
  { key: "os", label: "By OS", caption: "Operating system" },
  { key: "template", label: "By template", caption: "Template" },
  { key: "origin", label: "By origin", caption: "Origin" },
];
const ORIGIN_LABEL: Record<string, string> = { deployed: "Deployed", adopted: "Adopted", registered: "Registered" };

const HAS_ICON = new Set(["vcenter", "esxi", "proxmox"]);
const ICON_H = 20, ICON_W = 50; // ProviderIcon tiles are 2.5 : 1

function groupOf(vm: ManagedVM, by: EstateGrouping): string {
  if (by === "os") return osFamilyLabel(vm.os_type, vm.platform);
  if (by === "template") return vm.template_name || "No template";
  return ORIGIN_LABEL[vm.origin || "deployed"] || vm.origin || "Deployed";
}

const stateOf = (vm: ManagedVM): keyof typeof STATE => (isPoweredOn(vm.power_state) ? "on" : vm.power_state === "suspended" ? "suspended" : "off");
const clip = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);

interface TNode { key: string; target: Target; x: number; y: number; count: number; running: number }
interface GNode { key: string; name: string; x: number; y: number; count: number; targets: number }
interface VNode { key: string; vm: ManagedVM; t: TNode; g: GNode; x: number; y: number; state: keyof typeof STATE; busy: boolean; d: string; delay: number }

function layout(targets: Target[], vms: ManagedVM[], by: EstateGrouping, busy: Set<number>) {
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
  const step = n > 1 ? Math.min(30, Math.max(19, 600 / (n - 1))) : 0;
  const H = Math.max(440, (n - 1) * step + 150, (targets.length - 1) * 64 + 170, (shownGroups.length - 1) * GROUP_GAP + 190);
  const cy = H / 2, half = Math.max((n - 1) * step / 2, 1);
  // Columns sit on gentle arcs; the bend is capped so a tall, sparse map does not swing its ends across the stage.
  const bow = (x: number, y: number, k: number) => x + k * Math.min(1.2, Math.pow((y - cy) / Math.max(half, 120), 2));

  const tSpan = targets.length > 1 ? Math.min(H - 170, Math.max((targets.length - 1) * 64, half * 1.45)) : 0;
  const tNodes: TNode[] = targets.map((target, i) => {
    const y = targets.length > 1 ? cy - tSpan / 2 + (i * tSpan) / (targets.length - 1) : cy;
    const mine = all.filter((v) => v.target_id === target.id);
    return { key: `t${target.id}`, target, x: bow(X_TARGET, y, 70), y, count: mine.length, running: mine.filter((v) => isPoweredOn(v.power_state)).length };
  });
  const tByID = new Map(tNodes.map((t) => [t.target.id, t]));

  const vy = (i: number) => (n > 1 ? cy - half + i * step : cy);
  const gNodes: GNode[] = shownGroups.map((name, i) => {
    const idx = shown.map((v, j) => (nameFor(v) === name ? j : -1)).filter((j) => j >= 0);
    const members = all.filter((v) => nameFor(v) === name);
    const y = idx.reduce((a, j) => a + vy(j), 0) / idx.length;
    return { key: `g${i}`, name, x: X_GROUP, y, count: members.length, targets: new Set(members.map((v) => v.target_id)).size };
  });
  // Keep group nodes from sitting on top of each other when their VMs are few.
  if (gNodes.length && gNodes[0].y < 96) gNodes[0].y = 96;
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
    const y = vy(i), x = bow(X_VM, y, -60);
    // Fan the strands a little where they meet a node, so a bundle reads as many lines rather than one.
    const a = t.y + (ti - (perT.get(t.key)! + 1) / 2) * 2.2;
    const b = g.y + (gi - (perG.get(g.key)! + 1) / 2) * 2.6;
    const m1 = (t.x + g.x) / 2, m2 = (g.x + x) / 2;
    const d = `M${t.x},${a}C${m1},${a} ${m1},${b} ${g.x},${b}C${m2},${b} ${m2},${y} ${x},${y}`;
    return { key: `v${vm.id}`, vm, t, g, x, y, state: stateOf(vm), busy: busy.has(vm.id), d, delay: -((i * 0.61) % 2.6) };
  });

  const guides = [[X_TARGET, 70], [X_GROUP, 0], [X_VM, -60]].map(([x, k]) => {
    let d = "";
    for (let y = 46; y <= H - 30; y += 12) d += `${d ? "L" : "M"}${bow(x, y, k).toFixed(1)},${y}`;
    return d;
  });
  return { H, tNodes, gNodes, vNodes, guides, hidden: all.length - shown.length, total: all.length, capX: [bow(X_TARGET, 46, 70), X_GROUP, bow(X_VM, 46, -60)] };
}

type Pin = { kind: "t"; node: TNode } | { kind: "g"; node: GNode } | { kind: "v"; node: VNode };

export default function EstateMap({ targets, vms, busyVmIds, className }: EstateMapProps) {
  const uid = useId().replace(/[^a-zA-Z0-9]/g, "");
  const navigate = useNavigate();
  const [by, setBy] = useState<EstateGrouping>("os");
  const [hover, setHover] = useState<string | null>(null);
  const [pinKey, setPinKey] = useState<string | null>(null);
  const busy = useMemo(() => busyVmIds ?? new Set<number>(), [busyVmIds]);
  const map = useMemo(() => layout(targets, vms, by, busy), [targets, vms, by, busy]);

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
    className: cn("cursor-pointer outline-hidden transition-opacity duration-200 [&:focus-visible_.estate-ring]:stroke-ring [&:hover_.estate-ring]:stroke-ring", on(key) ? "opacity-100" : "opacity-[0.08]"),
    onMouseEnter: () => setHover(key), onMouseLeave: () => setHover(null),
    onFocus: () => setHover(key), onBlur: () => setHover(null),
    onClick: (e: React.MouseEvent) => { e.stopPropagation(); setPin(p); },
    onKeyDown: (e: React.KeyboardEvent) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); if (p.kind === "v" && pin?.node.key === key) navigate(`/vms/${p.node.vm.id}`); else setPin(p); } },
  });

  const summary = map.total === 0
    ? "No VMs yet"
    : `${map.total} ${map.total === 1 ? "VM" : "VMs"} on ${targets.length} ${targets.length === 1 ? "target" : "targets"} · ${running} running${busy.size > 0 ? ` · ${busy.size} with an action running` : ""}`;

  return (
    <Card data-testid="estate-map" aria-label="Estate map" className={cn("relative overflow-hidden", className)} onClick={() => setPin(null)}>
      <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-x-4 gap-y-2 space-y-0">
        <div className="space-y-1">
          <CardTitle>Estate</CardTitle>
          <CardDescription className="text-xs">{summary}</CardDescription>
        </div>
        <div className="flex items-center border border-border rounded-md overflow-hidden" role="group" aria-label="Group VMs by">
          {GROUPINGS.map((g) => (
            <button
              key={g.key} type="button" aria-pressed={by === g.key}
              onClick={(e) => { e.stopPropagation(); setBy(g.key); if (pinKey?.startsWith("g")) setPinKey(null); }}
              className={cn("px-2.5 py-1 text-xs font-medium transition-colors focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring",
                by === g.key ? "bg-primary text-primary-foreground" : "text-muted-foreground hover:text-foreground hover:bg-accent")}
            >{g.label}</button>
          ))}
        </div>
      </CardHeader>

      <div className="relative overflow-x-auto scrollbar-none border-t border-border">
        <div className="relative min-w-[760px]">
          <svg viewBox={`0 0 ${W} ${map.H}`} className="block w-full h-auto select-none" role="img" aria-label={summary}>
            <defs>
              <filter id={`${uid}-glow`} filterUnits="userSpaceOnUse" x={0} y={0} width={W} height={map.H}><feGaussianBlur stdDeviation={5} /></filter>
              {map.vNodes.map((v) => (
                <linearGradient key={v.key} id={`${uid}-${v.key}`} gradientUnits="userSpaceOnUse" x1={v.t.x} y1={0} x2={v.x} y2={0}>
                  <stop offset={0} style={{ stopColor: v.t.target.status === "error" ? TOKEN.bad : TOKEN.target }} />
                  <stop offset={0.52} style={{ stopColor: TOKEN.group }} />
                  <stop offset={1} style={{ stopColor: STATE[v.state] }} />
                </linearGradient>
              ))}
            </defs>

            {map.guides.map((d, i) => <path key={i} d={d} fill="none" style={{ stroke: TOKEN.border }} strokeDasharray="2 6" />)}
            {["Targets", caption, "Virtual machines"].map((c, i) => (
              <text key={c} x={map.capX[i]} y={28} textAnchor="middle" className="fill-muted-foreground text-[10px] font-semibold uppercase tracking-[0.08em]">{c}</text>
            ))}

            <g fill="none">
              {/* The glow belongs to the dark theme; on a light card it would only smudge. */}
              <g filter={`url(#${uid}-glow)`} className="hidden dark:block">
                {map.vNodes.map((v) => (
                  <path key={v.key} d={v.d} stroke={`url(#${uid}-${v.key})`} strokeWidth={7} className="transition-opacity duration-200" opacity={on(v.key) ? (v.state === "on" ? 0.4 : 0.15) : 0.02} />
                ))}
              </g>
              {map.vNodes.map((v) => (
                <g key={v.key} className="transition-opacity duration-200" opacity={on(v.key) ? 1 : 0.08}>
                  <path d={v.d} stroke={`url(#${uid}-${v.key})`} strokeWidth={v.state === "on" ? 2 : 1.4} opacity={v.state === "on" ? 0.9 : 0.5} />
                  {v.state === "on" && <path d={v.d} style={{ stroke: TOKEN.ink, animationDelay: `${v.delay.toFixed(2)}s` }} strokeWidth={2.4} strokeLinecap="round" opacity={0.85} className="estate-particle" />}
                  {v.busy && <path d={v.d} style={{ stroke: TOKEN.ink }} strokeWidth={1.4} opacity={0.8} className="estate-busy" />}
                </g>
              ))}
            </g>

            {map.tNodes.map((t) => {
              const bad = t.target.status === "error";
              const icon = HAS_ICON.has(t.target.type);
              return (
                <g key={t.key} {...nodeProps(t.key, `Target ${t.target.name}, ${t.count} VMs`, { kind: "t", node: t })}>
                  <rect x={t.x - ICON_W / 2 - 4} y={t.y - ICON_H / 2 - 4} width={ICON_W + 8} height={ICON_H + 8} rx={7} strokeWidth={1.5} className="estate-ring transition-colors" style={{ fill: TOKEN.card, stroke: bad ? TOKEN.bad : TOKEN.border }} />
                  {icon
                    ? <g transform={`translate(${t.x - ICON_W / 2},${t.y - ICON_H / 2})`}><ProviderIcon type={t.target.type} size={ICON_H} /></g>
                    : <text x={t.x} y={t.y + 4} textAnchor="middle" className="fill-foreground text-[11px] font-semibold">{clip(t.target.type || "?", 6)}</text>}
                  <text x={t.x - ICON_W / 2 - 14} y={t.y - 1} textAnchor="end" className="fill-foreground text-[13px] font-medium">{clip(t.target.name, 24)}</text>
                  <text x={t.x - ICON_W / 2 - 14} y={t.y + 13} textAnchor="end" className={cn("text-[11px]", bad ? "fill-destructive" : "fill-muted-foreground")}>
                    {bad ? "unreachable" : `${providerLabel(t.target.type)}${t.target.deploy_supported === false ? " · inventory-only" : ""} · ${t.count} ${t.count === 1 ? "VM" : "VMs"}`}
                  </text>
                </g>
              );
            })}

            {map.gNodes.map((g) => (
              <g key={g.key} {...nodeProps(g.key, `${g.name}, ${g.count} VMs`, { kind: "g", node: g })}>
                <circle cx={g.x} cy={g.y} r={16} fill="transparent" />
                <circle cx={g.x} cy={g.y} r={8} strokeWidth={1.5} className="estate-ring transition-colors" style={{ fill: TOKEN.card, stroke: TOKEN.group }} />
                <circle cx={g.x} cy={g.y} r={3.5} style={{ fill: TOKEN.group }} />
                <text x={g.x} y={g.y - 17} textAnchor="middle" className="fill-foreground text-[13px] font-medium">{clip(g.name, 26)}</text>
                <text x={g.x} y={g.y + 25} textAnchor="middle" className="fill-muted-foreground text-[11px]">{g.count} {g.count === 1 ? "VM" : "VMs"}</text>
              </g>
            ))}

            {map.vNodes.map((v) => (
              <g key={v.key} {...nodeProps(v.key, `${v.vm.vm_name}, ${powerLabel(v.vm.power_state)}`, { kind: "v", node: v })} onDoubleClick={() => navigate(`/vms/${v.vm.id}`)}>
                <rect x={v.x - 10} y={v.y - 10} width={230} height={20} fill="transparent" />
                <circle cx={v.x} cy={v.y} r={6} strokeWidth={1.5} className="estate-ring transition-colors" style={{ fill: TOKEN.card, stroke: STATE[v.state] }} />
                <circle cx={v.x} cy={v.y} r={3} style={{ fill: STATE[v.state] }} />
                <text x={v.x + 15} y={v.y + 4} className="fill-foreground text-[13px]">{clip(v.vm.vm_name, 26)}</text>
                {v.busy && <text x={v.x + 15 + Math.min(v.vm.vm_name.length, 26) * 7.3 + 10} y={v.y + 4} className="fill-info text-[11px]">action running</text>}
              </g>
            ))}

            {map.total === 0 && (
              <text x={(X_GROUP + X_VM) / 2} y={map.H / 2 + 4} textAnchor="middle" className="fill-muted-foreground text-[13px]">No VMs yet — deploy one or adopt what is already there.</text>
            )}
          </svg>

          {pin && <PinCard pin={pin} h={map.H} onClose={() => setPin(null)} />}
        </div>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-1 border-t border-border px-4 py-2.5 text-xs text-muted-foreground">
        <span>
          {map.hidden > 0
            ? <>Showing {map.vNodes.length} of {map.total} VMs · <Link to="/vms" className="text-foreground hover:text-primary transition-colors" onClick={(e) => e.stopPropagation()}>View all →</Link></>
            : "Hover to trace a path · click for details"}
        </span>
        <span className="flex items-center gap-4">
          <Legend state="on" label="Running" /><Legend state="off" label="Stopped" /><Legend state="suspended" label="Suspended" />
        </span>
      </div>
    </Card>
  );
}

function Legend({ state, label }: { state: keyof typeof STATE_DOT; label: string }) {
  return <span className="inline-flex items-center gap-1.5"><i className={cn("h-2 w-2 rounded-full", STATE_DOT[state])} />{label}</span>;
}

function PinCard({ pin, h, onClose }: { pin: Pin; h: number; onClose: () => void }) {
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
      className="absolute z-20 w-64 rounded-lg border border-border bg-popover p-3 text-13 text-popover-foreground shadow-lg"
      style={{ left: `${(x / W) * 100}%`, top: `${(y / h) * 100}%`, transform: `translate(-50%, ${above ? "calc(-100% - 26px)" : "26px"})` }}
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
