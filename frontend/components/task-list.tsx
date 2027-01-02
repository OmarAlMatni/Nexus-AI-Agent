"use client";

import { useMemo, useState } from "react";
import { Link2, MessageSquare, Search, Star, X } from "lucide-react";
import { Avatar, Badge, Button, EmptyState, Input, Select } from "@/components/ui";
import type { Task } from "@/lib/types";
import { cn, dueLabel, priorityMeta, TASK_PRIORITIES, TASK_STATUSES, taskStatusLabel } from "@/lib/utils";

const GRID_COLS = "md:grid-cols-[minmax(0,1fr)_112px_92px_132px_104px]";

export function TaskList({ tasks, onOpenTask, showProject = false, compact = false }: { tasks: Task[]; onOpenTask: (task: Task) => void; showProject?: boolean; compact?: boolean }) {
  const [search, setSearch] = useState("");
  const [status, setStatus] = useState("all");
  const [priority, setPriority] = useState("all");

  const filtered = useMemo(() => {
    return tasks.filter((t) => {
      if (status !== "all" && t.status !== status) return false;
      if (priority !== "all" && t.priority !== priority) return false;
      if (search.trim() && !t.title.toLowerCase().includes(search.trim().toLowerCase())) return false;
      return true;
    });
  }, [tasks, status, priority, search]);

  const hasFilters = search.trim() !== "" || status !== "all" || priority !== "all";

  function clearFilters() {
    setSearch("");
    setStatus("all");
    setPriority("all");
  }

  return (
    <div>
      {!compact && (
        <>
          <div className="mb-3 flex flex-col gap-2 sm:flex-row sm:items-center">
            <div className="relative flex-1">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted" />
              <Input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search tasks…" className="pl-8" aria-label="Search tasks" />
            </div>
            <Select value={status} onChange={(e) => setStatus(e.target.value)} className="sm:w-40" aria-label="Filter by status">
              <option value="all">All statuses</option>
              {TASK_STATUSES.map((s) => (
                <option key={s.value} value={s.value}>
                  {s.label}
                </option>
              ))}
            </Select>
            <Select value={priority} onChange={(e) => setPriority(e.target.value)} className="sm:w-36" aria-label="Filter by priority">
              <option value="all">All priorities</option>
              {TASK_PRIORITIES.map((p) => (
                <option key={p.value} value={p.value}>
                  {p.label}
                </option>
              ))}
            </Select>
          </div>
          <div className="mb-2.5 flex items-center justify-between gap-2 px-0.5 text-[11px] text-muted">
            <span>
              Showing <span className="font-medium text-foreground-2">{filtered.length}</span> of {tasks.length} {tasks.length === 1 ? "task" : "tasks"}
            </span>
            {hasFilters && (
              <Button variant="ghost" size="sm" onClick={clearFilters} className="h-6 px-2 text-[11px]">
                <X className="h-3 w-3" /> Clear filters
              </Button>
            )}
          </div>
        </>
      )}

      {filtered.length === 0 ? (
        <EmptyState
          title="No tasks match these filters"
          description="Try another search or clear the filters."
          action={hasFilters && !compact ? <Button variant="secondary" size="sm" onClick={clearFilters}>Clear filters</Button> : undefined}
          className={compact ? "border-0" : undefined}
        />
      ) : (
        <div className={compact ? "" : "overflow-hidden rounded-xl border border-border bg-surface shadow-card"}>
          <div className={cn("hidden gap-2 border-b border-border bg-subtle px-3 py-2 text-[10px] font-semibold uppercase tracking-[0.07em] text-muted md:grid", compact && "px-4", GRID_COLS)}>
            <span>Task</span>
            <span>Status</span>
            <span>Priority</span>
            <span>Assignee</span>
            <span>Due</span>
          </div>
          <ul className="divide-y divide-border/70">
            {filtered.map((t) => {
              const prio = priorityMeta(t.priority);
              const due = dueLabel(t.due_date, t.status === "done");
              const st = TASK_STATUSES.find((s) => s.value === t.status);
              return (
                <li key={t.id}>
                  <button
                    onClick={() => onOpenTask(t)}
                    className={cn(
                      "flex w-full flex-wrap items-center gap-x-3 gap-y-1.5 px-3 py-2.5 text-left transition-colors hover:bg-subtle focus-visible:bg-subtle focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-primary/30 md:grid md:items-center md:gap-x-2",
                      compact && "px-4 py-2.5",
                      GRID_COLS
                    )}
                  >
                    <div className="min-w-0 w-full md:w-auto">
                      <p className="flex items-center gap-1.5 text-[12.5px] font-medium text-foreground">
                        {showProject && t.project_key && (
                          <span className="shrink-0 rounded-md border border-border bg-surface-2 px-1.5 py-0.5 text-[9.5px] font-semibold tracking-[0.02em] text-muted">{t.project_key}</span>
                        )}
                        <span className="truncate">{t.title}</span>
                        {t.is_blocked && <Link2 className="h-3 w-3 shrink-0 text-warning" aria-label="Blocked" />}
                        {t.is_critical && <Star className="h-3 w-3 shrink-0 text-danger" aria-label="Critical" />}
                        {t.comment_count > 0 && (
                          <span className="inline-flex shrink-0 items-center gap-0.5 text-[10.5px] font-normal text-muted">
                            <MessageSquare className="h-3 w-3" />
                            {t.comment_count}
                          </span>
                        )}
                      </p>
                      {showProject && t.project_name && <p className="mt-0.5 truncate text-[11px] text-muted">{t.project_name}</p>}
                    </div>
                    <span className="inline-flex items-center gap-1.5 text-[11.5px] text-foreground-2">
                      <span className="h-1.5 w-1.5 shrink-0 rounded-full" style={{ backgroundColor: st?.dot || "rgb(var(--muted))" }} />
                      {taskStatusLabel(t.status)}
                    </span>
                    <span>
                      <Badge color={prio.color} bg={prio.bg}>
                        {prio.label}
                      </Badge>
                    </span>
                    <span className="flex min-w-0 items-center gap-1.5 text-[11.5px] text-foreground-2">
                      {t.assignee_name ? (
                        <>
                          <Avatar name={t.assignee_name} color={t.assignee_color} size={20} />
                          <span className="truncate">{t.assignee_name}</span>
                        </>
                      ) : (
                        <span className="text-muted">Unassigned</span>
                      )}
                    </span>
                    <span className={cn("text-[11.5px] tabular-nums", due.tone === "danger" ? "font-medium text-danger" : due.tone === "warning" ? "font-medium text-warning" : "text-muted")}>{due.text}</span>
                  </button>
                </li>
              );
            })}
          </ul>
        </div>
      )}
    </div>
  );
}
