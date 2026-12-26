"use client";

import { useEffect, useState } from "react";
import { toast } from "sonner";
import { AlertTriangle, Check, CheckCircle2, Clock, FilePlus2, FilePenLine, X, XCircle } from "lucide-react";
import { Badge, Button, Card } from "@/components/ui";
import { ApiError, apiFetch } from "@/lib/api";
import { notifyProposalsChanged } from "@/lib/proposals";
import type { Proposal } from "@/lib/types";
import { cn, formatDate, timeAgo } from "@/lib/utils";

const STATUS_META: Record<Proposal["status"], { label: string; color: string; bg: string }> = {
  pending: { label: "Pending approval", color: "rgb(var(--warning))", bg: "rgb(var(--warning) / 0.14)" },
  approved: { label: "Approved", color: "rgb(var(--blue))", bg: "rgb(var(--blue) / 0.12)" },
  executed: { label: "Executed", color: "rgb(var(--success))", bg: "rgb(var(--success) / 0.14)" },
  rejected: { label: "Rejected", color: "rgb(var(--muted))", bg: "rgb(var(--muted) / 0.14)" },
  expired: { label: "Expired", color: "rgb(var(--muted))", bg: "rgb(var(--muted) / 0.14)" },
  stale: { label: "Stale", color: "rgb(var(--danger))", bg: "rgb(var(--danger) / 0.14)" },
  failed: { label: "Failed", color: "rgb(var(--danger))", bg: "rgb(var(--danger) / 0.14)" },
};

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
    <div className="grid grid-cols-1 gap-1 border-b border-border/60 py-2 text-xs last:border-0 sm:grid-cols-[120px_1fr]">
      <span className="font-medium capitalize text-muted">{label}</span>
      <div className="flex flex-wrap items-center gap-2">
        {current !== undefined && (
          <>
            <span className="rounded bg-surface-2 px-2 py-0.5 text-muted line-through decoration-muted/50">{humanize(current)}</span>
            <span className="text-muted">→</span>
          </>
        )}
                    <span className="rounded-md bg-primary/15 px-2 py-0.5 font-medium text-primary">{humanize(proposed)}</span>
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

  useEffect(() => {
    setCurrent(proposal);
  }, [proposal]);

  const status = STATUS_META[current.status] || STATUS_META.pending;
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
  const isPending = current.status === "pending";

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
      notifyProposalsChanged();
      onDecided?.(res.proposal, res.message);
    } catch (err) {
      const message = err instanceof ApiError ? err.message : "The decision could not be saved.";
      let fresh: Proposal | null = null;
      if (err instanceof ApiError && err.status === 409) {
        // A stale or expired decision changes the proposal on the server. Read the terminal state.
        try {
          fresh = await apiFetch<Proposal>(`/ai/proposals/${current.id}`);
          setCurrent(fresh);
        } catch {
          // Keep the current card if the refresh fails; the error message still shows.
        }
      }
      // A refreshed terminal card already shows the server explanation (stale/expired).
      if (!fresh) setError(message);
      toast.error(message);
      notifyProposalsChanged();
      onDecided?.(fresh, message);
    } finally {
      setBusy(null);
    }
  }

  return (
    <Card className={cn("overflow-hidden", isPending && "border-warning/40", className)} data-proposal-status={current.status}>
      <div className="flex flex-wrap items-start justify-between gap-2 border-b border-border/80 bg-surface-2/40 px-4 py-3">
        <div className="flex min-w-0 items-start gap-2.5">
          <span className={cn("mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-lg", isCreate ? "bg-primary/15 text-primary" : "bg-warning/10 text-warning")}>
            {isCreate ? <FilePlus2 className="h-4 w-4" /> : <FilePenLine className="h-4 w-4" />}
          </span>
          <div className="min-w-0">
            <p className="text-xs font-semibold uppercase tracking-wide text-muted">{isCreate ? "Proposed action · Create task" : "Proposed action · Update task"}</p>
            <p className="truncate text-sm font-semibold text-foreground">{affectedTask || "Untitled task"}</p>
          </div>
        </div>
        <Badge color={status.color} bg={status.bg} dot>
          {status.label}
        </Badge>
      </div>

      <div className="space-y-3 px-4 py-3">
        <div className="grid grid-cols-1 gap-x-6 gap-y-1 text-xs sm:grid-cols-2">
          <p>
            <span className="text-muted">Affected project: </span>
            <span className="font-medium text-foreground">{current.project_name || pv.project_name || "—"}</span>
          </p>
          <p>
            <span className="text-muted">Affected task: </span>
            <span className="font-medium text-foreground">{affectedTask || "New task"}</span>
          </p>
        </div>

        <div className="rounded-xl border border-border/80 bg-background/40 px-3.5 py-1">
          {created.map((row) => (
            <Row key={row.label} label={row.label} current={row.current} proposed={row.proposed} />
          ))}
        </div>

        {current.explanation && (
          <p className="text-xs leading-relaxed text-muted">
            <span className="font-medium text-foreground/90">Why: </span>
            {current.explanation}
          </p>
        )}

        {current.status === "executed" && (
          <div className="flex items-start gap-2 rounded-lg border border-success/30 bg-success/10 px-3 py-2 text-xs text-success">
            <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" />
            <div>
              <p className="font-medium">Executed and saved to the database{current.executed_at ? ` · ${timeAgo(current.executed_at)}` : ""}</p>
              {current.result?.task_id && <p className="mt-0.5 text-success/80">Task ID: {String(current.result.task_id)}</p>}
            </div>
          </div>
        )}
        {current.status === "rejected" && (
          <div className="flex items-center gap-2 rounded-lg border border-border bg-surface-2/50 px-3 py-2 text-xs text-muted">
            <XCircle className="h-4 w-4" /> Rejected{current.decided_at ? ` ${timeAgo(current.decided_at)}` : ""}. No changes were made.
          </div>
        )}
        {current.status === "failed" && (
          <div className="flex items-start gap-2 rounded-lg border border-danger/30 bg-danger/10 px-3 py-2 text-xs text-danger">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
            <span>Execution failed: {current.error || "unknown error"}. No changes were made.</span>
          </div>
        )}
        {current.status === "expired" && (
          <div className="flex items-center gap-2 rounded-lg border border-border bg-surface-2/50 px-3 py-2 text-xs text-muted">
            <Clock className="h-4 w-4" /> This proposal expired at {formatDate(current.expires_at)}. Ask the agent for a new one.
          </div>
        )}
        {current.status === "stale" && (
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

      <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border/80 px-4 py-3">
        <p className="text-[11px] text-muted">
          {isPending ? (
            <>
              <Clock className="mr-1 inline h-3 w-3" /> Expires {formatDate(current.expires_at)} · nothing changes until you approve
            </>
          ) : (
            `Proposal ${current.status}`
          )}
        </p>
        {isPending && (
          <div className="flex items-center gap-2">
            <Button variant="outline" size="sm" onClick={() => decide("reject")} loading={busy === "reject"} disabled={busy !== null}>
              <X className="h-3.5 w-3.5" /> Reject
            </Button>
            <Button size="sm" onClick={() => decide("approve")} loading={busy === "approve"} disabled={busy !== null}>
              <Check className="h-3.5 w-3.5" /> Approve
            </Button>
          </div>
        )}
      </div>
    </Card>
  );
}
