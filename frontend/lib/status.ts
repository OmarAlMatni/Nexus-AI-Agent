export interface StatusMeta {
  label: string;
  color: string;
  bg: string;
  sourceLine?: string;
}

/**
 * Single status -> label/colour map. Proposal badges and run grounding chips
 * both render from this map.
 */
export const STATUS_META = {
  pending: { label: "Pending approval", color: "rgb(var(--warning))", bg: "rgb(var(--warning) / 0.14)" },
  approved: { label: "Approved", color: "rgb(var(--blue))", bg: "rgb(var(--blue) / 0.12)" },
  executed: { label: "Executed", color: "rgb(var(--success))", bg: "rgb(var(--success) / 0.14)" },
  rejected: { label: "Rejected", color: "rgb(var(--muted))", bg: "rgb(var(--muted) / 0.14)" },
  expired: { label: "Expired", color: "rgb(var(--muted))", bg: "rgb(var(--muted) / 0.14)" },
  stale: { label: "Stale", color: "rgb(var(--danger))", bg: "rgb(var(--danger) / 0.14)" },
  failed: { label: "Failed", color: "rgb(var(--danger))", bg: "rgb(var(--danger) / 0.14)" },
  passed: {
    label: "Grounding passed",
    color: "rgb(var(--success))",
    bg: "rgb(var(--success) / 0.14)",
    sourceLine: "Checked against your board",
  },
  fallback: {
    label: "Grounding fallback",
    color: "rgb(var(--warning))",
    bg: "rgb(var(--warning) / 0.14)",
    sourceLine: "Simplified answer — some claims could not be verified",
  },
  offline: {
    label: "Grounding offline",
    color: "rgb(var(--muted))",
    bg: "rgb(var(--muted) / 0.14)",
    sourceLine: "Built from your board data",
  },
} as const satisfies Record<string, StatusMeta>;

/**
 * One plain source line for an assistant answer, derived from the shared
 * status map. No raw grounding details or JSON.
 */
export function groundingSourceLine(grounding: string | null | undefined, toolCount = 0): string {
  if (grounding === "passed") {
    const count = Math.max(0, Math.round(Number.isFinite(toolCount) ? toolCount : 0));
    return `${STATUS_META.passed.sourceLine} · ${count} ${count === 1 ? "tool" : "tools"}`;
  }
  if (grounding === "fallback") return STATUS_META.fallback.sourceLine;
  return STATUS_META.offline.sourceLine;
}

export type StatusKey = keyof typeof STATUS_META;

export function isStatusKey(value: unknown): value is StatusKey {
  return typeof value === "string" && value in STATUS_META;
}

export function statusMeta(status: string): StatusMeta {
  if (isStatusKey(status)) return STATUS_META[status];
  return {
    label: status ? status.replace(/_/g, " ") : "Unknown",
    color: "rgb(var(--muted))",
    bg: "rgb(var(--muted) / 0.14)",
  };
}
