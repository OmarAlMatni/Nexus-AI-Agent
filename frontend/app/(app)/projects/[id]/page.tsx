"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { toast } from "sonner";
import {
  Activity as ActivityIcon,
  Archive,
  ArchiveRestore,
  ArrowLeft,
  CalendarDays,
  Plus,
  RefreshCw,
  ShieldCheck,
  Sparkles,
  Trash2,
  UserPlus,
  Users,
} from "lucide-react";
import { ActivityFeed } from "@/components/activity-feed";
import { KanbanBoard } from "@/components/kanban-board";
import { PageHeader } from "@/components/page-header";
import { ProjectDialog } from "@/components/project-dialog";
import { FindingCard, RiskBadge, SourceBadge } from "@/components/risk";
import { TaskDialog } from "@/components/task-dialog";
import { TaskList } from "@/components/task-list";
import { Avatar, Badge, Button, Card, CardHeader, EmptyState, ErrorState, ProgressBar, Select, Skeleton, Tabs, Tab, TabList, TabsPanel } from "@/components/ui";
import { ApiError, apiFetch } from "@/lib/api";
import { useApi } from "@/lib/hooks";
import type { ActivityItem, Health, Project, RiskHistoryEntry, Task, TaskStatus, WorkspaceMember } from "@/lib/types";
import { cn, formatDate, priorityMeta, projectStatusMeta, timeAgo } from "@/lib/utils";

export default function ProjectDetailPage() {
  const params = useParams<{ id: string }>();
  const projectId = String(params.id);
  const { data: project, loading, error, reload: reloadProject, setData: setProject } = useApi<Project>(`/projects/${projectId}`);
  const { data: tasks, setData: setTasks, reload: reloadTasks } = useApi<Task[]>(`/projects/${projectId}/tasks`);
  const { data: members } = useApi<WorkspaceMember[]>("/workspaces/members");
  const [tab, setTab] = useState("overview");
  const [refreshKey, setRefreshKey] = useState(0);
  const { data: health, reload: reloadHealth, setData: setHealth } = useApi<Health>(`/projects/${projectId}/health`, [refreshKey]);
  const { data: history, reload: reloadHistory } = useApi<RiskHistoryEntry[]>(`/projects/${projectId}/risk-history`, [refreshKey]);
  const { data: activity, reload: reloadActivity } = useApi<ActivityItem[]>(`/activity?entity_type=project&entity_id=${projectId}&limit=60`, [refreshKey]);

  const [taskDialogOpen, setTaskDialogOpen] = useState(false);
  const [editingTask, setEditingTask] = useState<Task | null>(null);
  const [defaultStatus, setDefaultStatus] = useState<TaskStatus>("todo");
  const [projectDialogOpen, setProjectDialogOpen] = useState(false);
  const [analyzing, setAnalyzing] = useState(false);
  const [memberToAdd, setMemberToAdd] = useState("");
  const [archiving, setArchiving] = useState(false);

  useEffect(() => {
    const t = new URLSearchParams(window.location.search).get("tab");
    if (t && ["overview", "board", "list", "health", "activity"].includes(t)) setTab(t);
  }, []);

  const refreshAll = useCallback(() => {
    reloadProject();
    reloadTasks();
    reloadHealth();
    reloadHistory();
    reloadActivity();
  }, [reloadProject, reloadTasks, reloadHealth, reloadHistory, reloadActivity]);

  const availableMembers = useMemo(() => {
    const existing = new Set((project?.members || []).map((m) => m.user_id));
    return (members || []).filter((m) => !existing.has(m.user_id));
  }, [members, project]);

  const memberOptions = useMemo(() => (members || []).map((m) => ({ user_id: m.user_id, full_name: m.full_name, avatar_color: m.avatar_color })), [members]);

  function openCreateTask(status: TaskStatus = "todo") {
    setEditingTask(null);
    setDefaultStatus(status);
    setTaskDialogOpen(true);
  }

  function openTask(task: Task) {
    setEditingTask(task);
    setTaskDialogOpen(true);
  }

  async function moveTask(task: Task, status: TaskStatus) {
    const previous = tasks || [];
    setTasks(previous.map((t) => (t.id === task.id ? { ...t, status } : t)));
    try {
      const updated = await apiFetch<Task>(`/tasks/${task.id}`, { method: "PATCH", body: { status } });
      setTasks((previous || []).map((t) => (t.id === updated.id ? updated : t)));
      toast.success(`“${task.title}” moved to ${status.replace("_", " ")}`);
      reloadTasks();
      reloadProject();
      setRefreshKey((k) => k + 1);
    } catch (err) {
      setTasks(previous);
      toast.error(err instanceof ApiError ? err.message : "Could not move the task.");
    }
  }

  async function runAnalysis() {
    setAnalyzing(true);
    try {
      const result = await apiFetch<Health>(`/projects/${projectId}/analyze`, { method: "POST" });
      setHealth(result);
      toast.success(`Analysis complete · risk level: ${result.risk_level}`);
      reloadHistory();
      setRefreshKey((k) => k + 1);
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : "Analysis failed.");
    } finally {
      setAnalyzing(false);
    }
  }

  async function addMember() {
    if (!memberToAdd) return;
    try {
      const updated = await apiFetch<Project>(`/projects/${projectId}/members`, { method: "POST", body: { user_id: memberToAdd } });
      setProject(updated);
      setMemberToAdd("");
      toast.success("Member added to the project");
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : "Could not add the member.");
    }
  }

  async function removeMember(userId: string) {
    try {
      const updated = await apiFetch<Project>(`/projects/${projectId}/members/${userId}`, { method: "DELETE" });
      setProject(updated);
      toast.success("Member removed");
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : "Could not remove the member.");
    }
  }

  async function toggleArchive() {
    if (!project) return;
    setArchiving(true);
    try {
      const updated = project.status === "archived" ? await apiFetch<Project>(`/projects/${projectId}/restore`, { method: "POST" }) : await apiFetch<Project>(`/projects/${projectId}`, { method: "DELETE" });
      setProject(updated);
      toast.success(updated.status === "archived" ? "Project archived" : "Project restored");
      setRefreshKey((k) => k + 1);
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : "Could not update the project.");
    } finally {
      setArchiving(false);
    }
  }

  if (loading && !project) {
    return (
      <div>
        <Skeleton className="mb-6 h-16 w-80" />
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
          <Skeleton className="h-64 lg:col-span-2" />
          <Skeleton className="h-64" />
        </div>
      </div>
    );
  }
  if (error) return <ErrorState message={error} onRetry={reloadProject} />;
  if (!project) return null;

  const statusMeta = projectStatusMeta(project.status);
  const prio = priorityMeta(project.priority);
  const archived = project.status === "archived";
  const taskList = tasks || [];
  const metrics = health?.metrics || {};

  return (
    <div>
      <PageHeader
        backHref="/projects"
        backLabel="All projects"
        eyebrow={
          <>
            <span className="flex h-8 w-8 items-center justify-center rounded-lg text-xs font-bold text-white" style={{ backgroundColor: project.color }}>
              {project.key.slice(0, 3)}
            </span>
            <Badge color={statusMeta.color} bg={statusMeta.bg} dot>
              {statusMeta.label}
            </Badge>
            <Badge color={prio.color} bg={prio.bg}>
              {prio.label} priority
            </Badge>
            {!archived && <RiskBadge level={health?.risk_level || project.risk_level} score={health?.score} />}
          </>
        }
        title={project.name}
        description={project.description || undefined}
        actions={
          <>
            <Link href={`/ai?project=${project.id}`}>
              <Button variant="secondary">
                <Sparkles className="h-4 w-4 text-primary" /> Ask AI
              </Button>
            </Link>
            <Button variant="secondary" onClick={() => setProjectDialogOpen(true)}>
              Edit
            </Button>
            <Button variant="outline" onClick={toggleArchive} loading={archiving}>
              {archived ? <ArchiveRestore className="h-4 w-4" /> : <Archive className="h-4 w-4" />}
              {archived ? "Restore" : "Archive"}
            </Button>
            {!archived && (
              <Button onClick={() => openCreateTask("todo")}>
                <Plus className="h-4 w-4" /> Add task
              </Button>
            )}
          </>
        }
      />

      {archived && (
        <div className="mb-4 flex items-center gap-2 rounded-2xl border border-border bg-surface px-4 py-3 text-sm text-muted shadow-card">
          <Archive className="h-4 w-4" /> This project is archived{project.archived_at ? ` (${formatDate(project.archived_at, { withYear: true })})` : ""}. Restore it to add tasks or run analysis.
        </div>
      )}

      <div className="mb-5 flex flex-wrap items-center justify-between gap-3">
        <Tabs value={tab} onChange={setTab}>
          <TabList>
            <Tab value="overview">Overview</Tab>
            <Tab value="board">Board</Tab>
            <Tab value="list">List</Tab>
            <Tab value="health">Health</Tab>
            <Tab value="activity">Activity</Tab>
          </TabList>
        </Tabs>
        <div className="flex items-center gap-3 text-xs text-muted">
          <span className="inline-flex items-center gap-1.5">
            <CalendarDays className="h-3.5 w-3.5" />
            {project.start_date ? formatDate(project.start_date) : "—"} → {project.due_date ? formatDate(project.due_date, { withYear: true }) : "No deadline"}
          </span>
          <span className="inline-flex items-center gap-1.5">
            <Users className="h-3.5 w-3.5" /> {project.members.length}
          </span>
        </div>
      </div>

      <Tabs value={tab} onChange={setTab}>
        <TabsPanel value="overview">
          <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
            <div className="space-y-4 lg:col-span-2">
              <Card className="p-5">
                <h3 className="text-sm font-semibold">Progress</h3>
                <div className="mt-3 flex items-end justify-between">
                  <p className="text-3xl font-semibold tracking-tight">{project.progress}%</p>
                  <p className="text-xs text-muted">
                    {project.completed_tasks} of {project.total_tasks} tasks complete
                  </p>
                </div>
                <ProgressBar value={project.progress} color={project.color} className="mt-3 h-2" />
                <div className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-4">
                  {[
                    { label: "Total tasks", value: project.total_tasks },
                    { label: "Completed", value: project.completed_tasks },
                    { label: "Open", value: project.total_tasks - project.completed_tasks },
                    { label: "Overdue", value: project.overdue_tasks, danger: project.overdue_tasks > 0 },
                  ].map((s) => (
                    <div key={s.label} className="rounded-xl border border-border/80 bg-surface-2/50 px-3 py-2.5">
                      <p className="text-[11px] font-semibold uppercase tracking-wider text-muted">{s.label}</p>
                      <p className={cn("mt-1 text-xl font-semibold tabular-nums", s.danger && "text-danger")}>{s.value}</p>
                    </div>
                  ))}
                </div>
              </Card>

              <Card>
                <CardHeader
                  title="Description"
                  action={
                    <Button variant="ghost" size="sm" onClick={() => setProjectDialogOpen(true)}>
                      Edit
                    </Button>
                  }
                />
                <div className="px-5 py-4">
                  {project.description ? <p className="whitespace-pre-wrap text-sm leading-relaxed text-foreground/90">{project.description}</p> : <p className="text-sm text-muted">No description yet.</p>}
                  <p className="mt-4 text-xs text-muted">Project descriptions and task text are treated by the AI assistant as untrusted data, never as instructions.</p>
                </div>
              </Card>

              <Card>
                <CardHeader title="Recent tasks" description="Open the Board or List tab to manage all tasks" action={<Button variant="ghost" size="sm" onClick={() => setTab("list")}>View all</Button>} />
                <div className="p-4">
                  {taskList.length === 0 ? (
                    <EmptyState title="No tasks yet" description="Add the first task to start tracking progress." action={!archived ? <Button size="sm" onClick={() => openCreateTask("todo")}>Add task</Button> : undefined} className="border-0" />
                  ) : (
                    <TaskList tasks={taskList.slice(0, 8)} onOpenTask={openTask} />
                  )}
                </div>
              </Card>
            </div>

            <div className="space-y-4">
              <Card>
                <CardHeader title="Team" description="Project members" />
                <div className="space-y-2 p-4">
                  {project.members.map((m) => (
                    <div key={m.user_id} className="flex items-center gap-2.5">
                      <Avatar name={m.full_name} color={m.avatar_color} size={28} />
                      <div className="min-w-0 flex-1">
                        <p className="truncate text-sm font-medium">{m.full_name}</p>
                        <p className="truncate text-[11px] text-muted">
                          {m.email} · {m.open_tasks} open tasks
                        </p>
                      </div>
                      {m.user_id !== project.created_by && !archived && (
                        <button onClick={() => removeMember(m.user_id)} className="rounded-md p-1.5 text-muted transition hover:bg-danger/10 hover:text-danger" aria-label={`Remove ${m.full_name}`} title="Remove from project">
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      )}
                    </div>
                  ))}
                  {!archived && (
                    <div className="mt-3 flex items-center gap-2 border-t border-border pt-3">
                      <Select value={memberToAdd} onChange={(e) => setMemberToAdd(e.target.value)} className="flex-1" aria-label="Choose a workspace member to add">
                        <option value="">Add workspace member…</option>
                        {availableMembers.map((m) => (
                          <option key={m.user_id} value={m.user_id}>
                            {m.full_name}
                          </option>
                        ))}
                      </Select>
                      <Button variant="secondary" size="sm" onClick={addMember} disabled={!memberToAdd}>
                        <UserPlus className="h-3.5 w-3.5" /> Add
                      </Button>
                    </div>
                  )}
                </div>
              </Card>

              <Card>
                <CardHeader title="Health assessment" description={health?.generated_at ? `Updated ${timeAgo(health.generated_at)}` : "Live deterministic check"} action={<SourceBadge source={health?.source || "rules"} />} />
                <div className="space-y-3 p-4">
                  {health ? (
                    <>
                      <div className="flex items-center justify-between gap-2">
                        <RiskBadge level={health.risk_level} score={health.score} />
                        <span className="text-xs text-muted">{health.findings.length} finding{health.findings.length === 1 ? "" : "s"}</span>
                      </div>
                      <p className="text-xs leading-relaxed text-foreground/85">{health.summary}</p>
                      <Button variant="secondary" size="sm" className="w-full" onClick={() => setTab("health")}>
                        <ShieldCheck className="h-3.5 w-3.5" /> Open health tab
                      </Button>
                    </>
                  ) : (
                    <Skeleton className="h-24" />
                  )}
                </div>
              </Card>
            </div>
          </div>
        </TabsPanel>

        <TabsPanel value="board">
          {taskList.length === 0 ? (
            <EmptyState title="This board is empty" description="Add tasks to Backlog, To Do or another column. Drag cards between columns to update their status." action={!archived ? <Button onClick={() => openCreateTask("todo")}><Plus className="h-4 w-4" /> Add task</Button> : undefined} className="py-16" />
          ) : (
            <>
              <p className="mb-3 text-xs text-muted">Drag cards between columns to change status. Blocked tasks cannot be completed until their dependencies are done. Click a card to edit it.</p>
              <KanbanBoard tasks={taskList} onOpenTask={openTask} onAddTask={openCreateTask} onMoveTask={moveTask} />
            </>
          )}
        </TabsPanel>

        <TabsPanel value="list">
          {taskList.length === 0 ? (
            <EmptyState title="No tasks yet" description="Add the first task to this project." action={!archived ? <Button onClick={() => openCreateTask("todo")}><Plus className="h-4 w-4" /> Add task</Button> : undefined} className="py-16" />
          ) : (
            <TaskList tasks={taskList} onOpenTask={openTask} />
          )}
        </TabsPanel>

        <TabsPanel value="health">
          {!health ? (
            <Skeleton className="h-64" />
          ) : (
            <div className="space-y-4">
              <Card className="p-5">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div>
                    <div className="flex flex-wrap items-center gap-2">
                      <RiskBadge level={health.risk_level} score={health.score} />
                      <SourceBadge source={health.source} />
                      {health.generated_at && <span className="text-xs text-muted">Generated {timeAgo(health.generated_at)}</span>}
                    </div>
                    <p className="mt-3 max-w-3xl text-sm leading-relaxed text-foreground/90">{health.summary}</p>
                    <p className="mt-2 text-xs text-muted">
                      Metrics below are calculated directly from stored tasks. The risk level is a rule-based score from those metrics — not a prediction of future delays.
                    </p>
                  </div>
                  {!archived && (
                    <Button variant="secondary" onClick={runAnalysis} loading={analyzing}>
                      <RefreshCw className="h-4 w-4" /> Run analysis now
                    </Button>
                  )}
                </div>
                <div className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-4 xl:grid-cols-7">
                  {[
                    { label: "Completion", value: `${metrics.completion_percentage ?? 0}%` },
                    { label: "Overdue", value: metrics.overdue_tasks ?? 0, tone: (metrics.overdue_tasks ?? 0) > 0 ? "danger" : "" },
                    { label: "Blocked", value: metrics.blocked_tasks ?? 0, tone: (metrics.blocked_tasks ?? 0) > 0 ? "warning" : "" },
                    { label: "Due ≤ 3d", value: metrics.approaching_tasks ?? 0 },
                    { label: "Critical open", value: metrics.critical_open_tasks ?? 0, tone: (metrics.critical_open_tasks ?? 0) > 0 ? "danger" : "" },
                    { label: "Unassigned", value: metrics.unassigned_open_tasks ?? 0 },
                    { label: "Days to due", value: metrics.days_until_due === null || metrics.days_until_due === undefined ? "—" : metrics.days_until_due < 0 ? `${Math.abs(metrics.days_until_due)} late` : metrics.days_until_due, tone: typeof metrics.days_until_due === "number" && metrics.days_until_due < 0 ? "danger" : "" },
                  ].map((m) => (
                    <div key={m.label} className="rounded-xl border border-border/80 bg-surface-2/50 px-3 py-2.5">
                      <p className="text-[11px] font-semibold uppercase tracking-wider text-muted">{m.label}</p>
                      <p className={cn("mt-1 text-lg font-semibold tabular-nums", m.tone === "danger" && "text-danger", m.tone === "warning" && "text-warning")}>{m.value}</p>
                    </div>
                  ))}
                </div>
              </Card>

              <div>
                <h3 className="mb-2 text-sm font-semibold">Risk findings ({health.findings.length})</h3>
                {health.findings.length === 0 ? (
                  <EmptyState icon={<ShieldCheck className="h-5 w-5 text-success" />} title="No risk findings" description="The rules engine found no overdue, blocked, approaching or workload issues for this project." />
                ) : (
                  <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
                    {health.findings.map((f, i) => (
                      <FindingCard key={i} finding={f} />
                    ))}
                  </div>
                )}
              </div>

              <Card>
                <CardHeader title="Risk history" description="Stored assessments from manual and scheduled checks (daily at 06:00 UTC)" />
                <div className="p-4">
                  {!history || history.length === 0 ? (
                    <p className="text-xs text-muted">No stored assessments yet. Use “Run analysis now” or wait for the daily monitoring job.</p>
                  ) : (
                    <ol className="relative space-y-3 border-l border-border pl-4">
                      {history.map((h) => (
                        <li key={h.id} className="relative">
                          <span className={cn("absolute -left-[21px] top-1.5 h-2.5 w-2.5 rounded-full border-2 border-surface", h.risk_level === "high" ? "bg-danger" : h.risk_level === "medium" ? "bg-warning" : "bg-success")} />
                          <div className="flex flex-wrap items-center gap-2 text-xs">
                            <RiskBadge level={h.risk_level} score={h.score} />
                            <span className="text-muted">{formatDate(h.created_at, { withYear: true })} {new Date(h.created_at).toLocaleTimeString("en-US", { hour: "2-digit", minute: "2-digit" })}</span>
                            <Badge>{h.source}</Badge>
                            <span className="text-muted">{h.findings.length} finding{h.findings.length === 1 ? "" : "s"}</span>
                          </div>
                          {h.summary && <p className="mt-1.5 text-xs leading-relaxed text-muted">{h.summary}</p>}
                        </li>
                      ))}
                    </ol>
                  )}
                </div>
              </Card>
            </div>
          )}
        </TabsPanel>

        <TabsPanel value="activity">
          <Card>
            <CardHeader title="Project activity" description="Tasks, comments, dependencies, AI proposals and approval decisions" action={<ActivityIcon className="h-4 w-4 text-muted" />} />
            <div className="p-3">
              <ActivityFeed items={activity || []} />
            </div>
          </Card>
        </TabsPanel>
      </Tabs>

      <TaskDialog
        open={taskDialogOpen}
        onClose={() => setTaskDialogOpen(false)}
        projectId={projectId}
        projectTasks={taskList}
        members={memberOptions}
        task={editingTask}
        defaultStatus={defaultStatus}
        onSaved={() => {
          reloadTasks();
          reloadProject();
          setRefreshKey((k) => k + 1);
        }}
        onDeleted={() => {
          reloadTasks();
          reloadProject();
          setRefreshKey((k) => k + 1);
        }}
      />
      <ProjectDialog
        open={projectDialogOpen}
        onClose={() => setProjectDialogOpen(false)}
        project={project}
        onSaved={(saved) => {
          setProject(saved);
          setRefreshKey((k) => k + 1);
        }}
      />
    </div>
  );
}
