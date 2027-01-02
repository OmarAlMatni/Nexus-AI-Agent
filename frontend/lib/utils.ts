import { clsx, type ClassValue } from "clsx";
import { twMerge } from "tailwind-merge";
import type { ProjectStatus, RiskLevel, TaskPriority, TaskStatus } from "./types";

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}

export const TASK_STATUSES: { value: TaskStatus; label: string; dot: string }[] = [
  { value: "backlog", label: "Backlog", dot: "rgb(var(--muted))" },
  { value: "todo", label: "To Do", dot: "rgb(var(--blue))" },
  { value: "in_progress", label: "In Progress", dot: "rgb(var(--warning))" },
  { value: "in_review", label: "In Review", dot: "rgb(var(--info))" },
  { value: "done", label: "Done", dot: "rgb(var(--success))" },
];

export const TASK_PRIORITIES: { value: TaskPriority; label: string; color: string; bg: string }[] = [
  { value: "urgent", label: "Urgent", color: "rgb(var(--danger))", bg: "rgb(var(--danger) / 0.12)" },
  { value: "high", label: "High", color: "rgb(var(--warning))", bg: "rgb(var(--warning) / 0.14)" },
  { value: "medium", label: "Medium", color: "rgb(var(--blue))", bg: "rgb(var(--blue) / 0.12)" },
  { value: "low", label: "Low", color: "rgb(var(--muted))", bg: "rgb(var(--muted) / 0.14)" },
];

export const PROJECT_STATUSES: { value: ProjectStatus; label: string; color: string; bg: string }[] = [
  { value: "planning", label: "Planning", color: "rgb(var(--blue))", bg: "rgb(var(--blue) / 0.12)" },
  { value: "active", label: "Active", color: "rgb(var(--success))", bg: "rgb(var(--success) / 0.14)" },
  { value: "on_hold", label: "On hold", color: "rgb(var(--warning))", bg: "rgb(var(--warning) / 0.14)" },
  { value: "completed", label: "Completed", color: "rgb(var(--primary))", bg: "rgb(var(--primary) / 0.14)" },
  { value: "archived", label: "Archived", color: "rgb(var(--muted))", bg: "rgb(var(--muted) / 0.14)" },
];

export const RISK_META: Record<RiskLevel, { label: string; color: string; bg: string }> = {
  low: { label: "Low risk", color: "rgb(var(--success))", bg: "rgb(var(--success) / 0.14)" },
  medium: { label: "Medium risk", color: "rgb(var(--warning))", bg: "rgb(var(--warning) / 0.14)" },
  high: { label: "High risk", color: "rgb(var(--danger))", bg: "rgb(var(--danger) / 0.14)" },
};

export function statusLabel(status: string): string {
  return TASK_STATUSES.find((s) => s.value === status)?.label || PROJECT_STATUSES.find((s) => s.value === status)?.label || status.replace(/_/g, " ");
}

export function priorityMeta(priority: string) {
  return TASK_PRIORITIES.find((p) => p.value === priority) || TASK_PRIORITIES[2];
}

export function projectStatusMeta(status: string) {
  return PROJECT_STATUSES.find((p) => p.value === status) || PROJECT_STATUSES[1];
}

export function initials(name?: string | null): string {
  if (!name) return "?";
  return name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((p) => p[0]?.toUpperCase())
    .join("");
}

/** Pick a readable ink color for initials on a colored chip or avatar. */
export function inkForColor(hex?: string | null): string {
  if (!hex) return "#ffffff";
  const value = hex.replace("#", "");
  if (!/^[0-9a-fA-F]{6}$/.test(value)) return "#ffffff";
  const [r, g, b] = [0, 2, 4].map((i) => {
    const channel = parseInt(value.slice(i, i + 2), 16) / 255;
    return channel <= 0.03928 ? channel / 12.92 : Math.pow((channel + 0.055) / 1.055, 2.4);
  });
  const luminance = 0.2126 * r + 0.7152 * g + 0.0722 * b;
  const vsWhite = 1.05 / (luminance + 0.05);
  const vsDark = (luminance + 0.05) / 0.0546;
  return vsDark > vsWhite * 1.05 ? "#0b0d12" : "#ffffff";
}

export function formatDate(value?: string | null, opts?: { withYear?: boolean }): string {
  if (!value) return "—";
  const d = value.length <= 10 ? new Date(`${value}T00:00:00`) : new Date(value);
  if (Number.isNaN(d.getTime())) return "—";
  return d.toLocaleDateString("en-US", { month: "short", day: "numeric", ...(opts?.withYear ? { year: "numeric" } : {}) });
}

export function daysUntil(dateStr?: string | null): number | null {
  if (!dateStr) return null;
  const due = new Date(`${dateStr.slice(0, 10)}T00:00:00`);
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  return Math.round((due.getTime() - today.getTime()) / 86400000);
}

export function dueLabel(dateStr?: string | null, done = false): { text: string; tone: "muted" | "warning" | "danger" | "normal" } {
  if (!dateStr) return { text: "No due date", tone: "muted" };
  const diff = daysUntil(dateStr)!;
  if (done) return { text: formatDate(dateStr), tone: "muted" };
  if (diff < 0) return { text: `${formatDate(dateStr)} · ${Math.abs(diff)}d late`, tone: "danger" };
  if (diff === 0) return { text: "Due today", tone: "warning" };
  if (diff === 1) return { text: "Due tomorrow", tone: "warning" };
  if (diff <= 3) return { text: `Due in ${diff} days`, tone: "warning" };
  return { text: formatDate(dateStr), tone: "normal" };
}

export function timeAgo(value?: string | null): string {
  if (!value) return "";
  const d = new Date(value);
  const seconds = Math.max(1, Math.floor((Date.now() - d.getTime()) / 1000));
  if (seconds < 60) return "just now";
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${minutes}m ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours}h ago`;
  const days = Math.floor(hours / 24);
  if (days < 7) return `${days}d ago`;
  return d.toLocaleDateString("en-US", { month: "short", day: "numeric" });
}

export const PROJECT_COLORS = ["#7465F5", "#3B82F6", "#20C997", "#F5B544", "#F06565", "#EC4899", "#8B5CF6", "#14B8A6"];

export function severityMeta(severity: string): { label: string; color: string; bg: string } {
  switch (severity) {
    case "critical":
      return { label: "Critical", color: "rgb(var(--danger))", bg: "rgb(var(--danger) / 0.14)" };
    case "high":
      return { label: "High", color: "rgb(var(--warning))", bg: "rgb(var(--warning) / 0.14)" };
    case "medium":
      return { label: "Medium", color: "rgb(var(--blue))", bg: "rgb(var(--blue) / 0.12)" };
    case "info":
      return { label: "AI insight", color: "rgb(var(--info))", bg: "rgb(var(--info) / 0.14)" };
    default:
      return { label: "Low", color: "rgb(var(--muted))", bg: "rgb(var(--muted) / 0.14)" };
  }
}

export function capacityMeta(state: string): { label: string; color: string } {
  switch (state) {
    case "overloaded":
      return { label: "Overloaded", color: "rgb(var(--danger))" };
    case "high":
      return { label: "High load", color: "rgb(var(--warning))" };
    case "balanced":
      return { label: "Balanced", color: "rgb(var(--success))" };
    default:
      return { label: "Idle", color: "rgb(var(--muted))" };
  }
}

export function taskStatusLabel(status: string): string {
  return TASK_STATUSES.find((s) => s.value === status)?.label || status;
}

export function truncate(text: string, max = 120): string {
  if (text.length <= max) return text;
  return text.slice(0, max - 1).trimEnd() + "…";
}
