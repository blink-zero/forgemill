/*
  Shared status → tone / Badge-variant / label mappings.

  Deployments, template builds and the dashboard activity list share runTone
  and render as a StatusDot. The VM detail Actions tab still uses the older
  executionStatusVariant Badge mapping.
*/

/** Hypervisor power state → badge tone. vSphere and Proxmox spellings both accepted. */
export const powerVariant = (state: string) => {
  if (state === "poweredOn" || state === "running") return "success" as const;
  if (state === "poweredOff" || state === "stopped") return "secondary" as const;
  if (state === "suspended") return "warning" as const;
  return "secondary" as const;
};

/** Deployment, template-build or activity status → StatusDot tone. */
export const runTone = (status: string) => {
  switch (status) {
    case "completed": return "success" as const;
    case "failed": return "destructive" as const;
    case "cancelled": return "warning" as const;
    case "running": case "building": case "downloading": case "converting": return "info" as const;
    default: return "muted" as const;
  }
};

/** Hypervisor power state → StatusDot tone. Anything neither on nor off (suspended, paused) is a warning. */
export const powerTone = (state: string) => {
  if (state === "poweredOn" || state === "running") return "success" as const;
  if (state === "poweredOff" || state === "stopped") return "muted" as const;
  return "warning" as const;
};

/** Hypervisor power state → human label. Unknown states pass through unchanged. */
export const powerLabel = (state: string) => {
  if (state === "poweredOn" || state === "running") return "Running";
  if (state === "poweredOff" || state === "stopped") return "Stopped";
  if (state === "suspended") return "Suspended";
  return state;
};

export const isPoweredOn = (state: string) => state === "poweredOn" || state === "running";
export const isPoweredOff = (state: string) => state === "poweredOff" || state === "stopped";

/** Action-execution status (VM detail → Actions tab). */
export const executionStatusVariant = (status: string) => {
  if (status === "completed") return "success" as const;
  if (status === "failed") return "destructive" as const;
  if (status === "running" || status === "pending") return "warning" as const;
  if (status === "cancelled") return "secondary" as const;
  return "secondary" as const;
};
