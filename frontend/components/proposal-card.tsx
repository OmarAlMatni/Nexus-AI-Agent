"use client";

import { useEffect, useState } from "react";
import { toast } from "sonner";
import { AlertTriangle, Check, CheckCircle2, Clock, FilePlus2, FilePenLine, X, XCircle } from "lucide-react";
import { Badge, Button, Card } from "@/components/ui";
import { ApiError, apiFetch } from "@/lib/api";
import { notifyProposalDecided, notifyProposalsChanged, proposalStatusMeta, statusFromConflict } from "@/lib/proposals";
import type { Proposal } from "@/lib/types";
import { cn, formatDate, timeAgo } from "@/lib/utils";

const CURRENT_KEY: Record<string, string> = {
  status: "status",
  priority: "priority",
  assignee: "assignee",
  "due date": "due_date",
  title: "title",
  "is critical": "is_critical",
  description: "description",
};

function humanize(value: unknown): string {
  if (value === null || value === undefined || value === "") return "—";
  if (typeof value === "boolean") return value ? "Yes" : "No";
  return String(value).replace(/_/g, " ");
}

function Row({ label, current, proposed }: { label: string; current?: unknown; proposed?: unknown }) {
  return (
    <div className="grid grid-cols-1 items-center gap-1.5 border-b border-border px-2.5 py-[7px] text-xs last:border-b-0 sm:grid-cols-[96px_1fr]">
      <span className="text-[11.5px] capitalize text-muted">{label}</span>
      <div className="flex flex-wrap items-center gap-1.5">
        {current !== undefined && (
          <>
            <span className="text-[11.5px] text-muted line-through">{humanize(current)}</span>
            <span className="text-[11px] text-muted">→</span>
          </>
        )}
        <span className="rounded bg-primary-muted px-1.5 py-px text-[11.5px] font-medium text-primary">{humanize(proposed)}</span>
      </div>
    </div>
  );
}

export function ProposalCard({
  proposal,
  onDecided,
  className,
}: {
  proposal: Proposal;
  onDecided?: (proposal: Proposal | null, message?: string) => void;
  className?: string;
}) {
  const [current, setCurrent] = useState<Proposal>(proposal);
  const [busy, setBusy] = useState<"approve" | "reject" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [expiredLocally, setExpiredLocally] = useState(false);

  useEffect(() => {
    setCurrent(proposal);
  }, [proposal]);

  // Turn a pending proposal to expired in the card as soon as expires_at passes,
  // without waiting for a click or the next server refresh. Also ask the lists to reload.
  useEffect(() => {
    setExpiredLocally(false);
    if (current.status !== "pending") return;
    const remaining = new Date(current.expires_at).getTime() - Date.now();
    if (!Number.isFinite(remaining)) return;
    if (remaining <= 0) {
      setExpiredLocally(true);
      return;
    }
    const timer = window.setTimeout(() => {
      setExpiredLocally(true);
      notifyProposalsChanged();
    }, remaining + 250);
    return () => window.clearTimeout(timer);
  }, [current.status, current.expires_at]);

  const effectiveStatus = expiredLocally && current.status === "pending" ? "expired" : current.status;
  const status = proposalStatusMeta(effectiveStatus);
  const isCreate = current.action_type === "create_task";
  const pv = current.proposed_values || {};
  const cv = current.current_values || {};
  const created: { label: string; current?: unknown; proposed: unknown }[] = isCreate
    ? [
        { label: "Title", proposed: pv.title },
        { label: "Description", proposed: pv.description },
        { label: "Status", proposed: pv.status },
        { label: "Priority", proposed: pv.priority },
        { label: "Assignee", proposed: pv.assignee || "Unassigned" },
        { label: "Due date", proposed: pv.due_date || "No due date" },
        { label: "Critical", proposed: pv.is_critical ? "Yes" : "No" },
      ]
    : Object.entries(pv.changes || {}).map(([label, value]) => ({
        label,
        current: cv[CURRENT_KEY[label] ?? label],
        proposed: value,
      }));
  const affectedTask = isCreate ? pv.title : cv.title || pv.title;
  const isPending = effectiveStatus === "pending";

  async function decide(decision: "approve" | "reject") {
    setBusy(decision);
    setError(null);
    try {
      const res = await apiFetch<{ proposal: Proposal; message: string; executed: boolean }>(`/ai/proposals/${current.id}/${decision}`, { method: "POST" });
      setCurrent(res.proposal);
      if (decision === "approve") {
        if (res.executed) toast.success(res.message || "Action executed");
        else toast.error(res.message || "The action could not be completed");
      } else {
        toast.message(res.message || "Proposal rejected");
      }
      notifyProposalDecided(res.proposal);
      onDecided?.(res.proposal, res.message);
    } catch (err) {
      const message = err instanceof ApiError ? err.message : "The decision could not be saved.";
      let decided: Proposal | null = null;
      if (err instanceof ApiError && err.status === 409) {
        // The server already moved the proposal to a terminal state (stale, expired, ...).
        // Apply that state from the error payload at once so the card and counts update now.
        const nextStatus = statusFromConflict(message);
        if (nextStatus) {
          decided = { ...current, status: nextStatus, error: nextStatus === "stale" ? message : current.error };
          setCurrent(decided);
        }
      }
      if (!decided) setError(message);
      toast.error(message);
      if (decided) notifyProposalDecided(decided);
      onDecided?.(decided, message);
    } finally {
      setBusy(null);
    }
  }

  return (
    <Card className={cn("overflow-hidden", isPending ? "border-border-strong shadow-pop" : "shadow-card", className)} data-proposal-status={effectiveStatus}>
      <div className="flex flex-wrap items-start justify-between gap-2.5 border-b border-border px-3.5 py-2.5">
        <div className="flex min-w-0 items-start gap-2">
          <span className={cn("flex h-[26px] w-[26px] shrink-0 items-center justify-center rounded-md", isCreate ? "bg-primary-muted text-primary" : "bg-warning/15 text-warning")}>
            {isCreate ? <FilePlus2 className="h-3.5 w-3.5" /> : <FilePenLine className="h-3.5 w-3.5" />}
          </span>
          <div className="min-w-0">
            <p className="text-[10px] font-semibold uppercase tracking-[0.08em] text-muted">{isCreate ? "Proposed action · Create task" : "Proposed action · Update task"}</p>
            <p className="mt-0.5 truncate text-[13px] font-semibold tracking-[-0.01em] text-foreground">{affectedTask || "Untitled task"}</p>
          </div>
        </div>
        <Badge color={status.color} bg={status.bg} dot>
          {status.label}
        </Badge>
      </div>

      <div className="flex flex-col gap-2.5 px-3.5 py-3">
        <div className="grid grid-cols-2 gap-2 text-[11.5px]">
          <div>
            <p className="text-muted">Affected project</p>
            <p className="mt-0.5 font-medium text-foreground">{current.project_name || pv.project_name || "—"}</p>
          </div>
          <div>
            <p className="text-muted">Affected task</p>
            <p className="mt-0.5 font-medium text-foreground">{affectedTask || "New task"}</p>
          </div>
        </div>

        <div className="overflow-hidden rounded-lg border border-border">
          {created.map((row) => (
            <Row key={row.label} label={row.label} current={row.current} proposed={row.proposed} />
          ))}
        </div>

        {current.explanation && (
          <p className="text-[11.5px] leading-relaxed text-muted">
            <span className="font-semibold text-foreground-2">Why: </span>
            {current.explanation}
          </p>
        )}

        {effectiveStatus === "executed" && (
          <div className="flex items-start gap-2 rounded-lg border border-success/30 bg-success/10 px-3 py-2 text-xs text-success">
            <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" />
            <div>
              <p className="font-medium">Executed and saved to the database{current.executed_at ? ` · ${timeAgo(current.executed_at)}` : ""}</p>
              {current.result?.task_id && <p className="mt-0.5 opacity-80">Task ID: {String(current.result.task_id)}</p>}
            </div>
          </div>
        )}
        {effectiveStatus === "rejected" && (
          <div className="flex items-center gap-2 rounded-lg border border-border bg-surface-2/60 px-3 py-2 text-xs text-muted">
            <XCircle className="h-4 w-4" /> Rejected{current.decided_at ? ` ${timeAgo(current.decided_at)}` : ""}. No changes were made.
          </div>
        )}
        {effectiveStatus === "failed" && (
          <div className="flex items-start gap-2 rounded-lg border border-danger/30 bg-danger/10 px-3 py-2 text-xs text-danger">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
            <span>Execution failed: {current.error || "unknown error"}. No changes were made.</span>
          </div>
        )}
        {effectiveStatus === "expired" && (
          <div className="flex items-center gap-2 rounded-lg border border-border bg-surface-2/60 px-3 py-2 text-xs text-muted">
            <Clock className="h-4 w-4" /> This proposal expired at {formatDate(current.expires_at)}. Ask the agent for a new one.
          </div>
        )}
        {effectiveStatus === "stale" && (
          <div className="flex items-start gap-2 rounded-lg border border-danger/30 bg-danger/10 px-3 py-2 text-xs text-danger">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
            <span>{current.error || "The board changed since this was proposed — please re-propose it."} No changes were made.</span>
          </div>
        )}
        {error && (
          <div role="alert" className="rounded-lg border border-danger/30 bg-danger/10 px-3 py-2 text-xs text-danger">
            {error}
          </div>
        )}
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2.5 border-t border-border bg-subtle px-3.5 py-2.5">
        <p className="text-[11px] text-muted">
          {isPending ? (
            <span className="inline-flex items-center gap-1.5">
              <Clock className="h-3 w-3" /> Expires {formatDate(current.expires_at)} · nothing changes until you approve
            </span>
          ) : (
            `Proposal ${effectiveStatus}`
          )}
        </p>
        {isPending && (
          <div className="flex items-center gap-1.5">
            <Button variant="secondary" size="sm" onClick={() => decide("reject")} loading={busy === "reject"} disabled={busy !== null}>
              <X className="h-3.5 w-3.5" /> Reject
            </Button>
            <Button size="sm" className="bg-success text-on-accent hover:bg-success/90" onClick={() => decide("approve")} loading={busy === "approve"} disabled={busy !== null}>
              <Check className="h-3.5 w-3.5" /> Approve
            </Button>
          </div>
        )}
      </div>
    </Card>
  );
}
