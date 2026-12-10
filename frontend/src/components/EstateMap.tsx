import { useEffect, useId, useMemo, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import type { ManagedVM, Target } from "@/types";
import { osFamilyLabel } from "@/components/OSBadge";
import { providerLabel } from "@/components/ProviderIcon";
import { isPoweredOn, powerLabel } from "@/lib/status";
import { vmAddress } from "@/lib/vmAddress";
import { cn } from "@/lib/utils";

/*
  The estate map: one strand per VM, running from the target that hosts it,
  through a grouping (OS, template or origin), to the VM itself. Strands end
  in the VM's power-state colour; a VM with an action in flight carries a
  moving dashed streak. Hovering a node isolates everything connected to it,
  clicking pins a card with the places you would go next.

  The stage is dark in both themes on purpose — the strands are light drawn
  on darkness (screen blending), which has no equivalent on a white page.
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
const TARGET_COLORS = ["#38bdf8", "#22d3ee", "#2dd4bf", "#60a5fa", "#34d399", "#7dd3fc"];
const GROUP_COLORS = ["#a78bfa", "#e879f9", "#818cf8", "#93a5fd", "#c4b5fd", "#f0abfc", "#a5b4fc", "#d8b4fe"];
const STATE = { on: "#4ade80", off: "#6b7280", suspended: "#fbbf24" } as const;
const GROUPINGS: { key: EstateGrouping; label: string; caption: string }[] = [
  { key: "os", label: "By OS", caption: "Operating system" },
  { key: "template", label: "By template", caption: "Template" },
  { key: "origin", label: "By origin", caption: "Origin" },
];
const ORIGIN_LABEL: Record<string, string> = { deployed: "Deployed", adopted: "Adopted", registered: "Registered" };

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
    return { key: `t${target.id}`, target, color: TARGET_COLORS[i % TARGET_COLORS.length], x: bow(X_TARGET, y, 70), y, count: mine.length, running: mine.filter((v) => isPoweredOn(v.power_state)).length };
  });
  const tByID = new Map(tNodes.map((t) => [t.target.id, t]));

  const vy = (i: number) => (n > 1 ? cy - half + i * step : cy);
  const gNodes: GNode[] = shownGroups.map((name, i) => {
    const idx = shown.map((v, j) => (nameFor(v) === name ? j : -1)).filter((j) => j >= 0);
    const members = all.filter((v) => nameFor(v) === name);
    const y = idx.reduce((a, j) => a + vy(j), 0) / idx.length;
    return { key: `g${i}`, name, color: GROUP_COLORS[i % GROUP_COLORS.length], x: X_GROUP, y, count: members.length, targets: new Set(members.map((v) => v.target_id)).size };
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
    className: cn("cursor-pointer outline-hidden transition-opacity duration-200 [&:focus-visible_.estate-ring]:stroke-white", on(key) ? "opacity-100" : "opacity-[0.08]"),
    onMouseEnter: () => setHover(key), onMouseLeave: () => setHover(null),
    onFocus: () => setHover(key), onBlur: () => setHover(null),
    onClick: (e: React.MouseEvent) => { e.stopPropagation(); setPin(p); },
    onKeyDown: (e: React.KeyboardEvent) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); if (p.kind === "v" && pin?.node.key === key) navigate(`/vms/${p.node.vm.id}`); else setPin(p); } },
  });

  return (
    <section
      data-testid="estate-map"
      aria-label="Estate map"
      className={cn("estate-stage relative overflow-hidden rounded-xl border border-[#1d2030] text-[#e6e9f2]", className)}
      onClick={() => setPin(null)}
    >
      <header className="relative z-10 flex flex-wrap items-end justify-between gap-x-6 gap-y-3 px-5 pt-4">
        <div className="flex items-end gap-7">
          <Stat value={vms.length} label="VMs" />
          <Stat value={running} label="Running" color={STATE.on} />
          <Stat value={vms.length - running} label="Stopped" color="#9aa1b5" />
          <Stat value={targets.length} label="Targets" />
          {busy.size > 0 && <Stat value={busy.size} label={busy.size === 1 ? "Action running" : "Actions running"} color="#7dd3fc" />}
        </div>
        <div className="flex items-center gap-1.5" role="group" aria-label="Group VMs by">
          {GROUPINGS.map((g) => (
            <button
              key={g.key} type="button" aria-pressed={by === g.key}
              onClick={(e) => { e.stopPropagation(); setBy(g.key); if (pinKey?.startsWith("g")) setPinKey(null); }}
              className={cn("rounded-full border px-3 py-0.5 text-xs transition-colors focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-[#7dd3fc]",
                by === g.key ? "border-[#3b3f5c] bg-[#171a2a] text-[#e6e9f2]" : "border-[#1d2030] bg-[#0c0e17]/80 text-[#8a90a6] hover:text-[#e6e9f2]")}
            >{g.label}</button>
          ))}
        </div>
      </header>

      <div className="relative overflow-x-auto scrollbar-none">
        <div className="relative min-w-[760px]">
          <svg viewBox={`0 0 ${W} ${map.H}`} className="block w-full h-auto select-none" role="img" aria-label={`${map.total} VMs across ${targets.length} targets`}>
            <defs>
              <filter id={`${uid}-glow`} filterUnits="userSpaceOnUse" x={0} y={0} width={W} height={map.H}><feGaussianBlur stdDeviation={6} /></filter>
              {map.vNodes.map((v) => (
                <linearGradient key={v.key} id={`${uid}-${v.key}`} gradientUnits="userSpaceOnUse" x1={v.t.x} y1={0} x2={v.x} y2={0}>
                  <stop offset={0} stopColor={v.t.color} /><stop offset={0.52} stopColor={v.g.color} /><stop offset={1} stopColor={STATE[v.state]} />
                </linearGradient>
              ))}
            </defs>

            {map.guides.map((d, i) => <path key={i} d={d} fill="none" stroke="#ffffff" strokeOpacity={0.07} strokeDasharray="2 6" />)}
            {["Targets", caption, "Virtual machines"].map((c, i) => (
              <text key={c} x={map.capX[i]} y={28} textAnchor="middle" className="fill-[#8a90a6] text-[10.5px] uppercase tracking-[0.12em]">{c}</text>
            ))}

            <g style={{ mixBlendMode: "screen" }} fill="none">
              <g filter={`url(#${uid}-glow)`}>
                {map.vNodes.map((v) => (
                  <path key={v.key} d={v.d} stroke={`url(#${uid}-${v.key})`} strokeWidth={9} className="transition-opacity duration-200" opacity={on(v.key) ? (v.state === "on" ? 0.5 : 0.22) : 0.03} />
                ))}
              </g>
              {map.vNodes.map((v) => (
                <g key={v.key} className="transition-opacity duration-200" opacity={on(v.key) ? 1 : 0.07}>
                  <path d={v.d} stroke={`url(#${uid}-${v.key})`} strokeWidth={v.state === "on" ? 2.2 : 1.4} opacity={v.state === "on" ? 0.95 : 0.55} />
                  {v.state === "on" && <path d={v.d} stroke="#fff" strokeWidth={2.6} strokeLinecap="round" opacity={0.9} className="estate-particle" style={{ animationDelay: `${v.delay.toFixed(2)}s` }} />}
                  {v.busy && <path d={v.d} stroke="#fff" strokeWidth={1.6} opacity={0.9} className="estate-busy" />}
                </g>
              ))}
            </g>

            {map.tNodes.map((t) => {
              const bad = t.target.status === "error";
              return (
                <g key={t.key} {...nodeProps(t.key, `Target ${t.target.name}, ${t.count} VMs`, { kind: "t", node: t })}>
                  <circle cx={t.x} cy={t.y} r={26} fill={bad ? "#f87171" : t.color} opacity={hover === t.key ? 0.5 : 0.18} filter={`url(#${uid}-glow)`} />
                  <circle cx={t.x} cy={t.y} r={17} fill="#0b0d16" stroke={bad ? "#f87171" : t.color} strokeWidth={1.6} className="estate-ring" />
                  <circle cx={t.x} cy={t.y} r={13} fill={t.color} />
                  <text x={t.x} y={t.y + 3.5} textAnchor="middle" className="fill-[#07080d] text-[10px] font-bold">{providerInitials(t.target.type)}</text>
                  <text x={t.x - 27} y={t.y - 1} textAnchor="end" className="fill-[#e6e9f2] text-[12.5px]">{clip(t.target.name, 24)}</text>
                  <text x={t.x - 27} y={t.y + 13} textAnchor="end" className={cn("text-[10.5px]", bad ? "fill-[#f87171]" : "fill-[#8a90a6]")}>
                    {bad ? "unreachable" : `${providerLabel(t.target.type)}${t.target.deploy_supported === false ? " · inventory-only" : ""} · ${t.count} ${t.count === 1 ? "VM" : "VMs"}`}
                  </text>
                </g>
              );
            })}

            {map.gNodes.map((g) => (
              <g key={g.key} {...nodeProps(g.key, `${g.name}, ${g.count} VMs`, { kind: "g", node: g })}>
                <circle cx={g.x} cy={g.y} r={24} fill={g.color} opacity={hover === g.key ? 0.5 : 0.18} filter={`url(#${uid}-glow)`} />
                <circle cx={g.x} cy={g.y} r={15} fill="#0b0d16" stroke={g.color} strokeWidth={1.6} className="estate-ring" />
                <circle cx={g.x} cy={g.y} r={11} fill={g.color} />
                <text x={g.x} y={g.y + 3.5} textAnchor="middle" className="fill-[#07080d] text-[10px] font-bold">{g.name.slice(0, 1).toUpperCase()}</text>
                <text x={g.x} y={g.y - 24} textAnchor="middle" className="fill-[#e6e9f2] text-[12.5px]">{clip(g.name, 26)}</text>
                <text x={g.x} y={g.y + 33} textAnchor="middle" className="fill-[#8a90a6] text-[10.5px]">{g.count} {g.count === 1 ? "VM" : "VMs"}</text>
              </g>
            ))}

            {map.vNodes.map((v) => (
              <g key={v.key} {...nodeProps(v.key, `${v.vm.vm_name}, ${powerLabel(v.vm.power_state)}`, { kind: "v", node: v })} onDoubleClick={() => navigate(`/vms/${v.vm.id}`)}>
                <circle cx={v.x} cy={v.y} r={13} fill={STATE[v.state]} opacity={hover === v.key ? 0.5 : 0.14} filter={`url(#${uid}-glow)`} />
                <circle cx={v.x} cy={v.y} r={6} fill="#0b0d16" stroke={STATE[v.state]} strokeWidth={1.6} className="estate-ring" />
                <circle cx={v.x} cy={v.y} r={3.2} fill={STATE[v.state]} />
                <text x={v.x + 15} y={v.y + 4} className="fill-[#e6e9f2] text-[12.5px]">{clip(v.vm.vm_name, 26)}</text>
                {v.busy && <text x={v.x + 15 + Math.min(v.vm.vm_name.length, 26) * 7.1 + 10} y={v.y + 4} className="fill-[#7dd3fc] text-[10.5px]">action running</text>}
              </g>
            ))}

            {map.total === 0 && (
              <text x={(X_GROUP + X_VM) / 2} y={map.H / 2 + 4} textAnchor="middle" className="fill-[#8a90a6] text-[13px]">No VMs yet — deploy one or adopt what is already there.</text>
            )}
          </svg>

          {pin && <PinCard pin={pin} h={map.H} onClose={() => setPin(null)} />}
        </div>
      </div>

      <footer className="relative z-10 flex flex-wrap items-center justify-between gap-x-6 gap-y-1 px-5 pb-3.5 text-xs text-[#8a90a6]">
        <span>
          {map.hidden > 0
            ? <>Showing {map.vNodes.length} of {map.total} VMs · <Link to="/vms" className="text-[#c7cbe0] hover:text-white underline-offset-2 hover:underline" onClick={(e) => e.stopPropagation()}>view all</Link></>
            : "Hover to trace a path · click for details"}
        </span>
        <span className="flex items-center gap-4">
          <Legend color={STATE.on} label="Running" /><Legend color={STATE.off} label="Stopped" /><Legend color={STATE.suspended} label="Suspended" />
        </span>
      </footer>
    </section>
  );
}

function Stat({ value, label, color }: { value: number; label: string; color?: string }) {
  return (
    <div>
      <div className="text-[28px] font-semibold leading-8 tabular-nums" style={color ? { color } : undefined}>{value}</div>
      <div className="text-[10.5px] uppercase tracking-[0.08em] text-[#8a90a6]">{label}</div>
    </div>
  );
}

function Legend({ color, label }: { color: string; label: string }) {
  return <span className="inline-flex items-center gap-1.5"><i className="h-2 w-2 rounded-full" style={{ background: color }} />{label}</span>;
}

function PinCard({ pin, h, onClose }: { pin: Pin; h: number; onClose: () => void }) {
  const { x, y } = pin.node;
  // Below the node (above it in the lower half), so the lit path to it stays in view.
  const above = y > h * 0.55;
  const primary = "inline-flex items-center rounded-md bg-linear-to-br from-[#22d3ee] to-[#818cf8] px-2.5 py-1 text-xs font-semibold text-[#07080d] hover:brightness-110";
  const ghost = "inline-flex items-center rounded-md border border-[#2a2e45] px-2.5 py-1 text-xs font-medium text-[#e6e9f2] hover:bg-white/5";
  let title = "", sub = "", rows: [string, string][] = [], actions: React.ReactNode = null;
  if (pin.kind === "t") {
    const t = pin.node.target;
    title = t.name; sub = `${providerLabel(t.type)} · ${t.hostname}`;
    rows = [["Status", t.status], ["VMs", String(pin.node.count)], ["Running", String(pin.node.running)]];
    if ((t.unmanaged_vms ?? 0) > 0) rows.push(["Not yet managed", String(t.unmanaged_vms)]);
    actions = <>
      <Link to="/targets" className={primary}>Open targets →</Link>
      {t.deploy_supported !== false && t.status !== "error" && <Link to="/deploy" className={ghost}>Deploy a VM</Link>}
      {(t.unmanaged_vms ?? 0) > 0 && <Link to={`/targets/${t.id}/discover`} className={ghost}>Discover</Link>}
    </>;
  } else if (pin.kind === "g") {
    title = pin.node.name; sub = "Group";
    rows = [["VMs", String(pin.node.count)], ["Targets", String(pin.node.targets)]];
    actions = <Link to="/vms" className={primary}>Open VM list →</Link>;
  } else {
    const vm = pin.node.vm;
    title = vm.vm_name; sub = powerLabel(vm.power_state) + (pin.node.busy ? " · action running" : "");
    rows = [["Target", vm.target_name || pin.node.t.target.name], ["OS", osFamilyLabel(vm.os_type, vm.platform)], ["Address", vmAddress(vm) || "—"], ["Size", `${vm.cpu} vCPU · ${Math.round(vm.memory_mb / 1024)} GB`]];
    actions = <Link to={`/vms/${vm.id}`} className={primary}>Open VM →</Link>;
  }
  return (
    <div
      data-testid="estate-card" role="dialog" aria-label={title}
      onClick={(e) => e.stopPropagation()}
      className="absolute z-20 w-60 rounded-xl border border-[#2a2e45] bg-[#0e101b]/90 p-3 text-13 shadow-[0_20px_60px_rgba(0,0,0,0.6)] backdrop-blur-md"
      style={{ left: `${(x / W) * 100}%`, top: `${(y / h) * 100}%`, transform: `translate(-50%, ${above ? "calc(-100% - 30px)" : "30px"})` }}
    >
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0"><p className="truncate font-semibold leading-5">{title}</p><p className="truncate text-xs text-[#8a90a6]">{sub}</p></div>
        <button type="button" onClick={onClose} aria-label="Close" className="-mr-1 -mt-1 rounded px-1.5 text-[#8a90a6] hover:text-white">×</button>
      </div>
      <dl className="my-2 grid grid-cols-[auto_1fr] gap-x-3 gap-y-0.5 text-xs">
        {rows.map(([k, v]) => <div key={k} className="contents"><dt className="text-[#8a90a6]">{k}</dt><dd className="truncate text-right">{v}</dd></div>)}
      </dl>
      <div className="flex flex-wrap gap-1.5">{actions}</div>
    </div>
  );
}
