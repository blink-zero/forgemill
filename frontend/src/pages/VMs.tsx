import { useEffect, useMemo, useState, useCallback } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { vms as vmApi, targets as targetApi } from "@/api/client";
import type { ManagedVM, Target } from "@/types";
import { Card, CardContent } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Search, Monitor, Cpu, MemoryStick, HardDrive, RefreshCw, Play, Square, Rocket, MoreHorizontal, ExternalLink, Terminal, Camera, RotateCw, X, Box, Clock, CalendarDays, Import } from "lucide-react";
import ProviderIcon from "@/components/ProviderIcon";
import { isInventoryOnly } from "@/components/InventoryOnlyBadge";
import { cn, getErrorMessage, timeAgo, copyText } from "@/lib/utils";
import { Select } from "@/components/ui/select";
import { Pagination } from "@/components/ui/pagination";
import { SkeletonVMCard, Skeleton } from "@/components/ui/skeleton";
import { ViewToggle } from "@/components/ui/view-toggle";
import { PageHeader } from "@/components/ui/page-header";
import { usePreference } from "@/context/PreferencesContext";
import { SortableTh } from "@/components/ui/sortable-th";
import { useTableSort } from "@/hooks/useTableSort";
import { usePageSize } from "@/hooks/usePageSize";
import { useVisiblePolling } from "@/hooks/useVisiblePolling";
import { useNowTick } from "@/hooks/useNowTick";
import { osFamilyLabel } from "@/components/OSBadge";
import { OSIcon } from "@/components/OSIcon";
import { StatusDot } from "@/components/ui/status-dot";
import { StatRow } from "@/components/ui/stat-row";
import { DropdownMenu, DropdownMenuItem, DropdownMenuSeparator } from "@/components/ui/dropdown-menu";
import { useToast } from "@/components/ui/toast";
import { TimeWithTooltip } from "@/components/ui/time-with-tooltip";
import { vmLifecycleLabel, parseVMQuery, matchesUptimeQuery, matchesAgeQuery } from "@/lib/vmLifecycle";
import { powerLabel, powerTone, isPoweredOn, isPoweredOff } from "@/lib/status";
import { vmAddress } from "@/lib/vmAddress";

/** A VM row with its effective address (manual override wins) resolved once, so the table can sort on it. */
type VMRow = ManagedVM & { address: string };


export default function VMs() {
  const navigate = useNavigate();
  const { toast } = useToast();
  const [vmList, setVmList] = useState<ManagedVM[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState<string>("all");
  // Origin filter is URL-bound (?origin=adopted) so Discover can land here after an adopt.
  const [searchParams, setSearchParams] = useSearchParams();
  // The estate map hands over with ?target=<name>; from there the filter is the user's.
  const [targetFilter, setTargetFilter] = useState<string>(() => searchParams.get("target") || "all");
  const originFilter = ["deployed", "adopted", "registered"].includes(searchParams.get("origin") || "") ? (searchParams.get("origin") as string) : "all";
  const setOriginFilter = (v: string) => { const next = new URLSearchParams(searchParams); if (v === "all") next.delete("origin"); else next.set("origin", v); setSearchParams(next, { replace: true }); };
  // Targets for the Discover entry point (one target → straight there).
  const [targetRows, setTargetRows] = useState<Target[]>([]);
  useEffect(() => { targetApi.list().then((res) => setTargetRows(res.data || [])).catch(() => { /* entry point degrades to the Targets page */ }); }, []);
  const targetTypeByName = useMemo(() => Object.fromEntries(targetRows.map((t) => [t.name, t.type])), [targetRows]);
  // Inventory-only hosts reject power operations; say so instead of failing.
  const hvNoteByName = useMemo(() => Object.fromEntries(targetRows.filter((t) => isInventoryOnly(t)).map((t) => [t.name, t.capability_note || "This target's license prohibits hypervisor write operations."])), [targetRows]);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = usePageSize("vms", 25);
  const [syncing, setSyncing] = useState(false);
  const [syncingOne, setSyncingOne] = useState<number | null>(null);
  const [actingOn, setActingOn] = useState<number | null>(null);

  const reload = useCallback(() => {
    vmApi.list()
      .then((res) => setVmList(res.data || []))
      .catch(() => setError("Failed to load virtual machines"));
  }, []);

  useEffect(() => {
    vmApi.list()
      .then((res) => setVmList(res.data || []))
      .catch(() => setError("Failed to load virtual machines"))
      .finally(() => setLoading(false));
  }, []);
  useVisiblePolling(reload, 30000);

  const targets = useMemo(
    () => [...new Set(vmList.map((v) => v.target_name).filter(Boolean))].sort(),
    [vmList]
  );
  const powerStates = useMemo(
    () => [...new Set(vmList.map((v) => v.power_state).filter(Boolean))].sort(),
    [vmList]
  );

  // Freshness readout: most recent last_synced_at across the list
  const mostRecentSync = useMemo(() => {
    let latest: number | null = null;
    for (const v of vmList) {
      if (!v.last_synced_at) continue;
      const t = new Date(v.last_synced_at).getTime();
      if (!Number.isNaN(t) && (latest === null || t > latest)) latest = t;
    }
    return latest ? new Date(latest).toISOString() : null;
  }, [vmList]);

  // Single shared clock for every relative-time display on this page — one
  // 60s tick re-renders the whole list, instead of each row polling on its own.
  const now = useNowTick();

  // Search box doubles as a qualifier parser: "state:stopped", "uptime>30d",
  // "age>14d" are stripped out and matched separately, the rest is plain
  // substring search exactly as before.
  const parsedQuery = useMemo(() => parseVMQuery(search), [search]);

  // Filters + sort share a single sorted array used by both views.
  const rows = useMemo<VMRow[]>(() => vmList.map((v) => ({ ...v, address: vmAddress(v) })), [vmList]);
  const filtered = useMemo(() => {
    const q = parsedQuery.text;
    return rows.filter((v) => {
      const matchesSearch =
        !q ||
        (v.vm_name || "").toLowerCase().includes(q) ||
        (v.target_name || "").toLowerCase().includes(q) ||
        v.address.toLowerCase().includes(q) ||
        (v.os_type || "").toLowerCase().includes(q) ||
        (v.template_name || "").toLowerCase().includes(q);
      const matchesStatus = statusFilter === "all" || v.power_state === statusFilter;
      const matchesTarget = targetFilter === "all" || v.target_name === targetFilter;
      const matchesOrigin = originFilter === "all" || (v.origin || "deployed") === originFilter;
      const matchesQueryState = !parsedQuery.state || v.power_state === parsedQuery.state;
      const matchesUptime = !parsedQuery.uptime || matchesUptimeQuery(v, parsedQuery.uptime, now);
      const matchesAge = !parsedQuery.age || matchesAgeQuery(v, parsedQuery.age, now);
      return matchesSearch && matchesStatus && matchesTarget && matchesQueryState && matchesUptime && matchesAge && matchesOrigin;
    });
  }, [rows, parsedQuery, statusFilter, targetFilter, originFilter, now]);

  const viewMode = usePreference("view_mode", "cards");
  const { sorted, sortField, sortDir, toggleSort } = useTableSort(filtered, "vm_name");

  const paginated = sorted.slice((page - 1) * pageSize, page * pageSize);

  useEffect(() => {
    setPage(1);
  }, [search, statusFilter, targetFilter, originFilter, sortField, sortDir, pageSize]);

  const activeFilters =
    (search ? 1 : 0) + (statusFilter !== "all" ? 1 : 0) + (targetFilter !== "all" ? 1 : 0) + (originFilter !== "all" ? 1 : 0);
  const clearFilters = () => {
    setOriginFilter("all");
    setSearch("");
    setStatusFilter("all");
    setTargetFilter("all");
  };

  const doSyncAll = async () => {
    setSyncing(true);
    try {
      const res = await vmApi.syncAll();
      const orphaned = res.data.orphaned_vms || [];
      if (orphaned.length > 0) {
        const names = orphaned.slice(0, 3).map((v) => v.vm_name).join(", ");
        const more = orphaned.length > 3 ? ` and ${orphaned.length - 3} more` : "";
        toast(
          `Sync complete — ${orphaned.length} VM${orphaned.length === 1 ? "" : "s"} untracked because the hypervisor no longer reports ${orphaned.length === 1 ? "it" : "them"}: ${names}${more}`,
          "error"
        );
      } else {
        toast("Sync complete — all tracked VMs are up to date");
      }
      reload();
    } catch (e) {
      toast(getErrorMessage(e, "Sync failed"), "error");
    } finally {
      setSyncing(false);
    }
  };

  const doSyncOne = async (vmId: number) => {
    setSyncingOne(vmId);
    try {
      const res = await vmApi.sync(vmId);
      setVmList((prev) => prev.map((v) => (v.id === vmId ? { ...v, ...res.data } : v)));
    } catch (e) {
      toast(getErrorMessage(e, "Failed to sync VM"), "error");
    } finally {
      setSyncingOne(null);
    }
  };

  const doQuickPower = async (e: React.MouseEvent | React.SyntheticEvent, vmId: number, action: string) => {
    e.preventDefault();
    e.stopPropagation();
    setActingOn(vmId);
    try {
      await vmApi.power(vmId, action);
      setVmList((prev) =>
        prev.map((v) =>
          v.id === vmId
            ? { ...v, power_state: action === "start" ? "poweredOn" : "poweredOff" }
            : v
        )
      );
    } catch (err) {
      toast(getErrorMessage(err, "Power action failed"), "error");
    } finally {
      setActingOn(null);
    }
  };

  const doCopySSH = async (vm: ManagedVM) => {
    const address = vmAddress(vm);
    if (!address) {
      toast("This VM has no address yet", "error");
      return;
    }
    // Try to fetch credentials for a full "ssh user@ip" command. Falls back
    // to "ssh <ip>" if this VM wasn't deployed through Forgemill or creds
    // aren't retrievable.
    let cmd = `ssh ${address}`;
    try {
      const res = await vmApi.credentials(vm.id);
      if (res.data?.username) cmd = `ssh ${res.data.username}@${address}`;
    } catch {
      // ignore — use fallback
    }
    try {
      await copyText(cmd);
      toast(`Copied: ${cmd}`);
    } catch {
      toast("Could not copy to clipboard", "error");
    }
  };

  const doCopyIP = async (vm: ManagedVM) => {
    const address = vmAddress(vm);
    if (!address) {
      toast("This VM has no address yet", "error");
      return;
    }
    try {
      await copyText(address);
      toast(`Copied ${address}`);
    } catch {
      toast("Could not copy to clipboard", "error");
    }
  };

  const doOpenConsole = async (vm: ManagedVM) => {
    try {
      const res = await vmApi.console(vm.id);
      if (res.data?.url) {
        window.open(res.data.url, "_blank", "noopener,noreferrer");
      } else {
        toast("No console URL returned", "error");
      }
    } catch (e) {
      toast(getErrorMessage(e, "Could not open console"), "error");
    }
  };

  if (loading) {
    return (
      <div className="space-y-6">
        <div className="flex items-center justify-between">
          <Skeleton className="h-8 w-40" />
          <div className="flex items-center gap-3">
            <Skeleton className="h-10 w-64" />
            <Skeleton className="h-10 w-24" />
          </div>
        </div>
        <Skeleton className="h-16 w-full rounded-lg" />
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {[1, 2, 3, 4, 5, 6].map((i) => (
            <SkeletonVMCard key={i} />
          ))}
        </div>
      </div>
    );
  }

  if (error) {
    return <div className="text-center py-12 text-destructive">{error}</div>;
  }

  // Row actions menu used in both views. Centralised so both views render
  // the same menu items.
  const RowActions = ({ vm }: { vm: ManagedVM }) => (
    <DropdownMenu
      trigger={
        <Button variant="ghost" size="sm" className="h-7 w-7 p-0" aria-label="VM actions">
          <MoreHorizontal className="h-4 w-4" />
        </Button>
      }
    >
      <DropdownMenuItem icon={<ExternalLink />} onClick={() => navigate(`/vms/${vm.id}`)}>
        Open detail
      </DropdownMenuItem>
      <DropdownMenuItem icon={<Monitor />} disabled={!vmAddress(vm)} onClick={() => doOpenConsole(vm)}>
        Open console
      </DropdownMenuItem>
      <DropdownMenuSeparator />
      <DropdownMenuItem icon={<Terminal />} disabled={!vmAddress(vm)} onClick={() => doCopySSH(vm)}>
        Copy SSH command
      </DropdownMenuItem>
      <DropdownMenuItem icon={<Box />} disabled={!vmAddress(vm)} onClick={() => doCopyIP(vm)}>
        Copy address
      </DropdownMenuItem>
      <DropdownMenuSeparator />
      <DropdownMenuItem icon={<Camera />} onClick={() => navigate(`/vms/${vm.id}?tab=snapshots`)}>
        Snapshots
      </DropdownMenuItem>
      <DropdownMenuItem
        icon={<RotateCw className={syncingOne === vm.id ? "animate-spin" : ""} />}
        disabled={syncingOne === vm.id}
        onClick={() => doSyncOne(vm.id)}
      >
        Sync now
      </DropdownMenuItem>
    </DropdownMenu>
  );

  const suspendedCount = vmList.filter((v) => powerTone(v.power_state) === "warning").length;

  return (
    <div className="space-y-6">
      <PageHeader
        title={
          <span className="flex items-center gap-2">
            Virtual Machines
            {vmList.length > 0 && <Badge variant="outline">{vmList.length}</Badge>}
          </span>
        }
        description="Tracked virtual machines across your targets."
        actions={
          <>
            <div className="relative w-full sm:w-64">
              <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
              <Input
                placeholder="Search, or state:stopped uptime>30d..."
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                className="pl-9"
              />
            </div>
            <ViewToggle />
            {targetRows.length === 1 ? (
              <Link to={`/targets/${targetRows[0].id}/discover`}>
                <Button variant="outline" size="sm" className="shrink-0" title="Find VMs on your target that Forgemill doesn't manage yet">
                  <Import className="h-4 w-4 mr-1" />
                  Discover
                </Button>
              </Link>
            ) : targetRows.length > 1 ? (
              <DropdownMenu
                trigger={
                  <Button variant="outline" size="sm" className="shrink-0" title="Find VMs on a target that Forgemill doesn't manage yet">
                    <Import className="h-4 w-4 mr-1" />
                    Discover
                  </Button>
                }
              >
                {targetRows.map((t) => (
                  <DropdownMenuItem key={t.id} onClick={() => navigate(`/targets/${t.id}/discover`)}>
                    {t.name}{(t.unmanaged_vms ?? 0) > 0 ? ` · ${t.unmanaged_vms} unmanaged` : ""}
                  </DropdownMenuItem>
                ))}
              </DropdownMenu>
            ) : null}
            <Link to="/deploy">
              <Button size="sm" className="shrink-0">
                <Rocket className="h-4 w-4 mr-1" />
                Deploy VM
              </Button>
            </Link>
            <Button variant="outline" size="sm" onClick={doSyncAll} disabled={syncing} className="shrink-0" title={mostRecentSync ? `Last hypervisor sync: ${timeAgo(mostRecentSync)}` : undefined}>
              <RefreshCw className={cn("h-4 w-4 mr-1", syncing && "animate-spin")} />
              {syncing ? "Syncing..." : "Sync All"}
            </Button>
          </>
        }
      />

      {vmList.length > 0 && (
        <StatRow
          stats={[
            { label: "VMs", value: vmList.length },
            { label: "Running", value: vmList.filter((v) => isPoweredOn(v.power_state)).length, tone: "success" },
            { label: "Stopped", value: vmList.filter((v) => isPoweredOff(v.power_state)).length },
            { label: "Suspended", value: suspendedCount, tone: suspendedCount > 0 ? "warning" : undefined },
            { label: "Adopted", value: vmList.filter((v) => v.origin === "adopted").length, sub: "discovered on a target" },
          ]}
        />
      )}

      {/* Filter + freshness bar */}
      <div className="flex flex-wrap items-center gap-3">
        <Select
          value={statusFilter}
          onChange={(e) => setStatusFilter(e.target.value)}
          className="w-auto"
          aria-label="Filter by power state"
        >
          <option value="all">All states</option>
          {powerStates.map((s) => (
            <option key={s} value={s}>{powerLabel(s)}</option>
          ))}
        </Select>
        <Select
          value={targetFilter}
          onChange={(e) => setTargetFilter(e.target.value)}
          className="w-auto"
          aria-label="Filter by target"
        >
          <option value="all">All targets</option>
          {targets.map((t) => (
            <option key={t} value={t}>{t}</option>
          ))}
        </Select>
        <Select
          value={originFilter}
          onChange={(e) => setOriginFilter(e.target.value)}
          className="w-auto"
          aria-label="Filter by origin"
        >
          <option value="all">All origins</option>
          <option value="deployed">Deployed by Forgemill</option>
          <option value="adopted">Adopted</option>
          <option value="registered">Registered by ref</option>
        </Select>

        {activeFilters > 0 && (
          <button
            onClick={clearFilters}
            className="inline-flex items-center gap-1 text-xs text-muted-foreground hover:text-foreground border border-border rounded-md px-2 py-1 transition-colors"
            title="Clear all filters"
          >
            <X className="h-3 w-3" />
            {activeFilters} filter{activeFilters > 1 ? "s" : ""} active · Clear
          </button>
        )}

        {mostRecentSync && (
          <span className="ml-auto text-xs text-muted-foreground">
            Synced <span title={new Date(mostRecentSync).toLocaleString()}>{timeAgo(mostRecentSync)}</span>
          </span>
        )}
      </div>

      {paginated.length === 0 ? (
        <div className="text-center py-12 text-muted-foreground">
          <Monitor className="h-12 w-12 mx-auto mb-4 opacity-50" />
          <p>{vmList.length === 0 ? "No VMs deployed yet" : "No VMs match current filters"}</p>
          {vmList.length === 0 ? (
            <p className="text-sm mt-1">Deploy a VM from the Deploy page and it will appear here automatically.</p>
          ) : (
            <button onClick={clearFilters} className="text-sm mt-2 text-primary hover:underline">
              Clear filters
            </button>
          )}
        </div>
      ) : (
        <>
          {viewMode === "table" ? (
            <div className="rounded-md border">
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b bg-muted/50">
                    <SortableTh label="ID" field="id" currentField={sortField} currentDir={sortDir} onSort={toggleSort} className="w-16" />
                    <SortableTh label="Name" field="vm_name" currentField={sortField} currentDir={sortDir} onSort={toggleSort} />
                    <SortableTh label="IP Address" field="address" currentField={sortField} currentDir={sortDir} onSort={toggleSort} className="hidden sm:table-cell" />
                    <th className="text-left px-4 py-2 font-medium hidden md:table-cell">Specs</th>
                    <SortableTh label="Target" field="target_name" currentField={sortField} currentDir={sortDir} onSort={toggleSort} className="hidden lg:table-cell" />
                    <SortableTh label="Status" field="power_state" currentField={sortField} currentDir={sortDir} onSort={toggleSort} />
                    <SortableTh label="Created" field="created_at" currentField={sortField} currentDir={sortDir} onSort={toggleSort} className="hidden xl:table-cell" />
                    <SortableTh label="State Duration" field="state_changed_at" currentField={sortField} currentDir={sortDir} onSort={toggleSort} className="hidden xl:table-cell" />
                    <th className="text-right px-4 py-2 font-medium w-24">Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {paginated.map((vm) => (
                    <tr
                      key={vm.id}
                      onClick={() => navigate(`/vms/${vm.id}`)}
                      className="border-b last:border-0 hover:bg-muted/30 transition-colors cursor-pointer"
                    >
                      <td className="px-4 py-2.5 text-muted-foreground font-mono text-xs">#{vm.id}</td>
                      <td className="px-4 py-2.5">
                        <div className="flex items-center gap-2 flex-wrap">
                          <OSIcon family={osFamilyLabel(vm.os_type, vm.platform)} size={22} />
                          <span className="font-medium">{vm.vm_name}</span>
                          {vm.template_name && (
                            <span className="text-[10px] text-muted-foreground/70 font-mono" title={`From template ${vm.template_name}`}>
                              {vm.template_name}
                            </span>
                          )}
                          {vm.origin === "adopted" && (
                            <span className="inline-flex items-center gap-1 text-[10px] font-medium px-1.5 py-0.5 rounded border border-border bg-muted text-muted-foreground" title="Discovered on the target and adopted into Forgemill"><Import className="h-2.5 w-2.5" />adopted</span>
                          )}
                        </div>
                      </td>
                      <td className="px-4 py-2.5 font-mono text-xs text-muted-foreground hidden sm:table-cell" title={vm.address_override ? "Set manually — the hypervisor reports no address" : undefined}>
                        {vm.address || "—"}
                      </td>
                      <td className="px-4 py-2.5 text-muted-foreground hidden md:table-cell whitespace-nowrap">
                        {vm.cpu || "?"}C · {vm.memory_mb ? `${Math.round(vm.memory_mb / 1024)}G` : "?"} · {vm.disk_gb || "?"}G
                      </td>
                      <td className="px-4 py-2.5 text-muted-foreground hidden lg:table-cell">
                        <span className="inline-flex items-center gap-1.5">
                          {targetTypeByName[vm.target_name] && <ProviderIcon type={targetTypeByName[vm.target_name]} size={14} className="shrink-0" />}
                          {vm.target_name}
                          {hvNoteByName[vm.target_name] && <span className="text-[10px] font-medium px-1.5 py-0.5 rounded bg-warning/15 text-warning" title={hvNoteByName[vm.target_name]}>inventory-only</span>}
                        </span>
                      </td>
                      <td className="px-4 py-2.5">
                        <StatusDot tone={powerTone(vm.power_state)}>{powerLabel(vm.power_state)}</StatusDot>
                        {vmLifecycleLabel(vm, now).label && (
                          <div className="mt-0.5">
                            <TimeWithTooltip iso={vm.state_changed_at} className="text-[11px] text-muted-foreground">
                              {vmLifecycleLabel(vm, now).label}
                            </TimeWithTooltip>
                          </div>
                        )}
                      </td>
                      <td className="px-4 py-2.5 text-muted-foreground hidden xl:table-cell whitespace-nowrap">
                        <TimeWithTooltip iso={vm.created_at}>{timeAgo(vm.created_at)}</TimeWithTooltip>
                      </td>
                      <td className="px-4 py-2.5 text-muted-foreground hidden xl:table-cell whitespace-nowrap">
                        <TimeWithTooltip iso={vm.state_changed_at}>
                          {vmLifecycleLabel(vm, now).label || "—"}
                        </TimeWithTooltip>
                      </td>
                      <td className="px-2 py-2.5 text-right" onClick={(e) => e.stopPropagation()}>
                        <div className="flex items-center justify-end gap-0.5">
                          {isPoweredOn(vm.power_state) ? (
                            <Button variant="ghost" size="sm" className="h-7 w-7 p-0" onClick={(e) => doQuickPower(e, vm.id, "stop")} disabled={actingOn === vm.id || Boolean(hvNoteByName[vm.target_name])} title={hvNoteByName[vm.target_name] || "Stop"}>
                              <Square className="h-3.5 w-3.5" />
                            </Button>
                          ) : isPoweredOff(vm.power_state) ? (
                            <Button variant="ghost" size="sm" className="h-7 w-7 p-0" onClick={(e) => doQuickPower(e, vm.id, "start")} disabled={actingOn === vm.id || Boolean(hvNoteByName[vm.target_name])} title={hvNoteByName[vm.target_name] || "Start"}>
                              <Play className="h-3.5 w-3.5" />
                            </Button>
                          ) : null}
                          <RowActions vm={vm} />
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
              {paginated.map((vm) => (
                <Card
                  key={vm.id}
                  onClick={() => navigate(`/vms/${vm.id}`)}
                  className="hover:border-primary/50 transition-colors cursor-pointer"
                >
                  <CardContent className="p-4 space-y-3">
                    {/* Header row */}
                    <div className="flex items-start justify-between gap-3">
                      <OSIcon family={osFamilyLabel(vm.os_type, vm.platform)} size={38} />
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-2 flex-wrap">
                          <span className="font-semibold text-foreground truncate">{vm.vm_name}</span>
                        </div>
                        <div className="text-xs text-muted-foreground mt-0.5 flex items-center gap-1.5 flex-wrap">
                          {targetTypeByName[vm.target_name] && <ProviderIcon type={targetTypeByName[vm.target_name]} size={12} className="shrink-0" />}
                          <span>{vm.target_name}</span>
                          {hvNoteByName[vm.target_name] && <span className="text-[10px] font-medium px-1.5 py-0.5 rounded bg-warning/15 text-warning" title={hvNoteByName[vm.target_name]}>inventory-only</span>}
                          <span className="font-mono opacity-60">· #{vm.id}</span>
                        </div>
                        {vm.template_name && (
                          <div className="text-[11px] text-muted-foreground/80 mt-1 truncate">
                            from <span className="font-mono">{vm.template_name}</span>
                          </div>
                        )}
                      </div>
                      <div className="flex items-center gap-1 shrink-0" onClick={(e) => e.stopPropagation()}>
                        {isPoweredOn(vm.power_state) ? (
                          <Button variant="ghost" size="sm" className="h-7 w-7 p-0" onClick={(e) => doQuickPower(e, vm.id, "stop")} disabled={actingOn === vm.id || Boolean(hvNoteByName[vm.target_name])} title={hvNoteByName[vm.target_name] || "Stop"}>
                            <Square className="h-3 w-3" />
                          </Button>
                        ) : isPoweredOff(vm.power_state) ? (
                          <Button variant="ghost" size="sm" className="h-7 w-7 p-0" onClick={(e) => doQuickPower(e, vm.id, "start")} disabled={actingOn === vm.id || Boolean(hvNoteByName[vm.target_name])} title={hvNoteByName[vm.target_name] || "Start"}>
                            <Play className="h-3 w-3" />
                          </Button>
                        ) : null}
                        <RowActions vm={vm} />
                      </div>
                    </div>

                    {/* Status + IP row */}
                    <div className="flex items-center justify-between gap-2">
                      <StatusDot tone={powerTone(vm.power_state)}>{powerLabel(vm.power_state)}</StatusDot>
                      {vm.address && (
                        <span className="font-mono text-xs text-muted-foreground truncate" title={vm.address_override ? `${vm.address} (set manually)` : vm.address}>
                          {vm.address}
                        </span>
                      )}
                    </div>

                    {/* Resources */}
                    <div className="grid grid-cols-3 gap-2 pt-1">
                      <div className="flex flex-col items-start">
                        <div className="flex items-center gap-1 text-muted-foreground">
                          <Cpu className="h-3 w-3" />
                          <span className="text-[10px] uppercase tracking-wider">CPU</span>
                        </div>
                        <span className="text-sm font-mono">{vm.cpu || "?"}</span>
                      </div>
                      <div className="flex flex-col items-start">
                        <div className="flex items-center gap-1 text-muted-foreground">
                          <MemoryStick className="h-3 w-3" />
                          <span className="text-[10px] uppercase tracking-wider">RAM</span>
                        </div>
                        <span className="text-sm font-mono">
                          {vm.memory_mb ? `${Math.round(vm.memory_mb / 1024)}G` : "?"}
                        </span>
                      </div>
                      <div className="flex flex-col items-start">
                        <div className="flex items-center gap-1 text-muted-foreground">
                          <HardDrive className="h-3 w-3" />
                          <span className="text-[10px] uppercase tracking-wider">Disk</span>
                        </div>
                        <span className="text-sm font-mono">{vm.disk_gb ? `${vm.disk_gb}G` : "?"}</span>
                      </div>
                    </div>

                    {/* Lifecycle strip */}
                    {(vmLifecycleLabel(vm, now).label || vm.created_at) && (
                      <div className="flex items-center gap-3 text-[11px] text-muted-foreground pt-1 border-t border-border" onClick={(e) => e.stopPropagation()}>
                        {vmLifecycleLabel(vm, now).label && (
                          <TimeWithTooltip iso={vm.state_changed_at} className="inline-flex items-center gap-1">
                            <Clock className="h-3 w-3" /> {vmLifecycleLabel(vm, now).label}
                          </TimeWithTooltip>
                        )}
                        <TimeWithTooltip iso={vm.created_at} className="inline-flex items-center gap-1">
                          <CalendarDays className="h-3 w-3" /> Age: {timeAgo(vm.created_at)}
                        </TimeWithTooltip>
                      </div>
                    )}

                    {/* Footer */}
                    <div className="flex items-center justify-between text-[11px] text-muted-foreground pt-1 border-t border-border">
                      <span title={vm.last_synced_at ? new Date(vm.last_synced_at).toLocaleString() : undefined}>
                        Synced {timeAgo(vm.last_synced_at)}
                      </span>
                      <span className="inline-flex items-center gap-1 text-primary/80 group-hover:text-primary">
                        Details →
                      </span>
                    </div>
                  </CardContent>
                </Card>
              ))}
            </div>
          )}

          <Pagination
            page={page}
            pageSize={pageSize}
            totalItems={sorted.length}
            onPageChange={setPage}
            onPageSizeChange={setPageSize}
            itemLabel="VMs"
          />
        </>
      )}
    </div>
  );
}
