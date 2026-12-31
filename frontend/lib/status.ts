export interface StatusMeta {
  label: string;
  color: string;
  bg: string;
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
  passed: { label: "Grounding passed", color: "rgb(var(--success))", bg: "rgb(var(--success) / 0.14)" },
  fallback: { label: "Grounding fallback", color: "rgb(var(--warning))", bg: "rgb(var(--warning) / 0.14)" },
  offline: { label: "Grounding offline", color: "rgb(var(--muted))", bg: "rgb(var(--muted) / 0.14)" },
} as const satisfies Record<string, StatusMeta>;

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
