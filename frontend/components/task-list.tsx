"use client";

import { useMemo, useState } from "react";
import { Link2, MessageSquare, Search, Star } from "lucide-react";
import { Avatar, Badge, EmptyState, Input, Select } from "@/components/ui";
import type { Task } from "@/lib/types";
import { cn, dueLabel, priorityMeta, TASK_PRIORITIES, TASK_STATUSES, taskStatusLabel } from "@/lib/utils";

export function TaskList({ tasks, onOpenTask, showProject = false }: { tasks: Task[]; onOpenTask: (task: Task) => void; showProject?: boolean }) {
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

  return (
    <div>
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

      {filtered.length === 0 ? (
        <EmptyState title="No tasks match these filters" description="Try another search or clear the filters." />
      ) : (
        <div className="overflow-hidden rounded-2xl border border-border bg-surface shadow-card">
          <div className="hidden grid-cols-[1fr_130px_110px_150px_110px] gap-2 border-b border-border/80 bg-surface-2/50 px-4 py-2.5 text-[11px] font-semibold uppercase tracking-wider text-muted md:grid">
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
              return (
                <li key={t.id}>
                  <button onClick={() => onOpenTask(t)} className="grid w-full grid-cols-1 gap-1.5 px-4 py-3 text-left transition-colors hover:bg-surface-2/60 md:grid-cols-[1fr_130px_110px_150px_110px] md:items-center md:gap-2">
                    <div className="min-w-0">
                      <p className="flex items-center gap-1.5 truncate text-sm font-medium text-foreground">
                        {showProject && t.project_key && (
                          <span className="shrink-0 rounded-md bg-surface-2 px-1.5 py-0.5 text-[10px] font-semibold text-muted">{t.project_key}</span>
                        )}
                        <span className="truncate">{t.title}</span>
                        {t.is_blocked && <Link2 className="h-3.5 w-3.5 shrink-0 text-warning" aria-label="Blocked" />}
                        {t.is_critical && <Star className="h-3.5 w-3.5 shrink-0 text-danger" aria-label="Critical" />}
                        {t.comment_count > 0 && (
                          <span className="inline-flex shrink-0 items-center gap-0.5 text-[11px] text-muted">
                            <MessageSquare className="h-3 w-3" />
                            {t.comment_count}
                          </span>
                        )}
                      </p>
                      {showProject && t.project_name && <p className="mt-0.5 truncate text-[11px] text-muted">{t.project_name}</p>}
                    </div>
                    <span className="text-xs text-muted md:text-foreground/80">{taskStatusLabel(t.status)}</span>
                    <span>
                      <Badge color={prio.color} bg={prio.bg}>
                        {prio.label}
                      </Badge>
                    </span>
                    <span className="flex items-center gap-2 text-xs text-muted">
                      {t.assignee_name ? (
                        <>
                          <Avatar name={t.assignee_name} color={t.assignee_color} size={22} />
                          <span className="truncate">{t.assignee_name}</span>
                        </>
                      ) : (
                        "Unassigned"
                      )}
                    </span>
                    <span className={cn("text-xs", due.tone === "danger" ? "text-danger" : due.tone === "warning" ? "text-warning" : "text-muted")}>{due.text}</span>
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
