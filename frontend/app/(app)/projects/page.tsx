"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import { toast } from "sonner";
import { Archive, ArchiveRestore, CalendarDays, FolderKanban, MoreHorizontal, Pencil, Plus, Sparkles, Users } from "lucide-react";
import { PageHeader } from "@/components/page-header";
import { ProjectDialog } from "@/components/project-dialog";
import { Avatar, Badge, Button, Card, Dropdown, EmptyState, ErrorState, ProgressBar, Skeleton } from "@/components/ui";
import { RiskBadge } from "@/components/risk";
import { ApiError, apiFetch } from "@/lib/api";
import { useApi } from "@/lib/hooks";
import type { Project } from "@/lib/types";
import { cn, daysUntil, formatDate, priorityMeta, projectStatusMeta } from "@/lib/utils";

type Filter = "all" | "active" | "archived";

export default function ProjectsPage() {
  const { data: projects, loading, error, reload, setData } = useApi<Project[]>("/projects?include_archived=true");
  const [dialogOpen, setDialogOpen] = useState(false);
  const [editing, setEditing] = useState<Project | null>(null);
  const [filter, setFilter] = useState<Filter>("active");
  const [busyId, setBusyId] = useState<string | null>(null);

  const visible = useMemo(() => {
    const list = projects || [];
    if (filter === "active") return list.filter((p) => p.status !== "archived");
    if (filter === "archived") return list.filter((p) => p.status === "archived");
    return list;
  }, [projects, filter]);

  const counts = useMemo(() => {
    const list = projects || [];
    return {
      active: list.filter((p) => p.status !== "archived").length,
      archived: list.filter((p) => p.status === "archived").length,
      all: list.length,
    };
  }, [projects]);

  async function archive(project: Project) {
    setBusyId(project.id);
    try {
      const updated = await apiFetch<Project>(`/projects/${project.id}`, { method: "DELETE" });
      setData((projects || []).map((p) => (p.id === updated.id ? updated : p)));
      toast.success(`“${project.name}” archived`);
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : "Could not archive the project.");
    } finally {
      setBusyId(null);
    }
  }

  async function restore(project: Project) {
    setBusyId(project.id);
    try {
      const updated = await apiFetch<Project>(`/projects/${project.id}/restore`, { method: "POST" });
      setData((projects || []).map((p) => (p.id === updated.id ? updated : p)));
      toast.success(`“${project.name}” restored`);
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : "Could not restore the project.");
    } finally {
      setBusyId(null);
    }
  }

  function openCreate() {
    setEditing(null);
    setDialogOpen(true);
  }

  function openEdit(project: Project) {
    setEditing(project);
    setDialogOpen(true);
  }

  return (
    <div>
      <PageHeader
        title="Projects"
        description="Plan, track and archive projects. Every project has its own board, health checks and activity."
        actions={
          <Button onClick={openCreate}>
            <Plus className="h-4 w-4" /> New project
          </Button>
        }
      />

      <div className="mb-4 flex flex-wrap items-center gap-2">
        {(["active", "archived", "all"] as Filter[]).map((f) => (
          <button
            key={f}
            onClick={() => setFilter(f)}
            className={cn(
              "inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-medium transition-all duration-150 active:scale-[0.98]",
              filter === f ? "border-primary/40 bg-primary/10 text-primary shadow-sm" : "border-border bg-surface text-muted hover:bg-surface-2 hover:text-foreground"
            )}
          >
            {f === "active" ? "Active" : f === "archived" ? "Archived" : "All"}
            <span className={cn("rounded px-1.5 py-0.5 text-[10px]", filter === f ? "bg-primary/15" : "bg-surface-2")}>{counts[f]}</span>
          </button>
        ))}
      </div>

      {loading && !projects ? (
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3">
          {[0, 1, 2].map((i) => (
            <Skeleton key={i} className="h-60" />
          ))}
        </div>
      ) : error ? (
        <ErrorState message={error} onRetry={reload} />
      ) : visible.length === 0 ? (
        <EmptyState
          icon={<FolderKanban className="h-5 w-5" />}
          title={filter === "archived" ? "No archived projects" : "No projects yet"}
          description={filter === "archived" ? "Archived projects appear here. You can restore them at any time." : "Create your first project to start adding tasks and tracking progress."}
          action={
            filter !== "archived" ? (
              <Button onClick={openCreate}>
                <Plus className="h-4 w-4" /> New project
              </Button>
            ) : undefined
          }
          className="py-16"
        />
      ) : (
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3">
          {visible.map((p) => {
            const statusMeta = projectStatusMeta(p.status);
            const prio = priorityMeta(p.priority);
            const due = daysUntil(p.due_date);
            return (
              <Card key={p.id} className={cn("group flex flex-col transition-all duration-200 hover:-translate-y-0.5 hover:border-primary/40 hover:shadow-pop", p.status === "archived" && "opacity-80")}>
                <div className="flex items-start gap-3 p-4 pb-3">
                  <span className="mt-0.5 flex h-10 w-10 shrink-0 items-center justify-center rounded-xl text-sm font-bold text-white shadow-sm ring-1 ring-inset ring-white/20" style={{ backgroundColor: p.color }}>
                    {p.key.slice(0, 3)}
                  </span>
                  <div className="min-w-0 flex-1">
                    <Link href={`/projects/${p.id}`} className="block truncate text-[15px] font-semibold text-foreground transition group-hover:text-primary">
                      {p.name}
                    </Link>
                    <div className="mt-1 flex flex-wrap items-center gap-1.5">
                      <Badge color={statusMeta.color} bg={statusMeta.bg} dot>
                        {statusMeta.label}
                      </Badge>
                      <Badge color={prio.color} bg={prio.bg}>
                        {prio.label}
                      </Badge>
                    </div>
                  </div>
                  <Dropdown
                    align="right"
                    width="w-48"
                    trigger={
                      <span className="rounded-lg p-1.5 text-muted hover:bg-surface-2 hover:text-foreground">
                        <MoreHorizontal className="h-4 w-4" />
                      </span>
                    }
                    items={
                      p.status === "archived"
                        ? [
                            { label: "Restore project", icon: <ArchiveRestore className="h-4 w-4" />, onClick: () => restore(p), disabled: busyId === p.id },
                          ]
                        : [
                            { label: "Edit project", icon: <Pencil className="h-4 w-4" />, onClick: () => openEdit(p) },
                            { label: "Archive project", icon: <Archive className="h-4 w-4" />, danger: true, onClick: () => archive(p), disabled: busyId === p.id },
                          ]
                    }
                  />
                </div>
                <div className="min-h-[40px] flex-1 px-4">
                  <p className="line-clamp-2 text-xs leading-relaxed text-muted">{p.description || "No description."}</p>
                </div>
                <div className="px-4 pt-3">
                  <div className="mb-1.5 flex items-center justify-between text-xs">
                    <span className="text-muted">
                      {p.completed_tasks}/{p.total_tasks} tasks · {p.progress}%
                    </span>
                    {p.overdue_tasks > 0 && <span className="font-medium text-danger">{p.overdue_tasks} overdue</span>}
                  </div>
                  <ProgressBar value={p.progress} color={p.color} />
                </div>
                <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-border px-4 py-3">
                  <div className="flex items-center gap-1.5 text-xs text-muted">
                    <CalendarDays className="h-3.5 w-3.5" />
                    {p.due_date ? (
                      <span className={cn(p.status !== "archived" && due !== null && due < 0 && p.progress < 100 && "text-danger")}>
                        {formatDate(p.due_date, { withYear: true })}
                        {p.status !== "archived" && due !== null && due >= 0 ? ` · ${due}d left` : ""}
                      </span>
                    ) : (
                      "No deadline"
                    )}
                  </div>
                  <div className="flex items-center gap-1">
                    {p.members.slice(0, 3).map((m) => (
                      <Avatar key={m.user_id} name={m.full_name} color={m.avatar_color} size={22} className="-ml-1 ring-2 ring-surface first:ml-0" />
                    ))}
                    {p.members.length > 3 && (
                      <span className="ml-1 inline-flex items-center gap-0.5 text-[11px] text-muted">
                        <Users className="h-3 w-3" />+{p.members.length - 3}
                      </span>
                    )}
                  </div>
                </div>
                <div className="flex items-center justify-between gap-2 border-t border-border bg-background/25 px-4 py-2.5">
                  {p.status === "archived" ? <Badge>Archived</Badge> : <RiskBadge level={p.risk_level} />}
                  <Link href={`/projects/${p.id}`}>
                    <Button variant="ghost" size="sm">
                      Open <Sparkles className="h-3.5 w-3.5" />
                    </Button>
                  </Link>
                </div>
              </Card>
            );
          })}
        </div>
      )}

      <ProjectDialog
        open={dialogOpen}
        onClose={() => setDialogOpen(false)}
        project={editing}
        onSaved={(saved, created) => {
          if (created) setData([saved, ...(projects || [])]);
          else setData((projects || []).map((p) => (p.id === saved.id ? saved : p)));
        }}
      />
    </div>
  );
}
