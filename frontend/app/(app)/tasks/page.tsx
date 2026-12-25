"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import { CalendarCheck2, CheckCircle2, CircleAlert, ListTodo, Sparkles } from "lucide-react";
import { PageHeader } from "@/components/page-header";
import { TaskDialog } from "@/components/task-dialog";
import { TaskList } from "@/components/task-list";
import { Button, Card, CardHeader, EmptyState, ErrorState, Skeleton, StatCard } from "@/components/ui";
import { apiFetch } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { useApi } from "@/lib/hooks";
import type { Task, WorkspaceMember } from "@/lib/types";
import { daysUntil } from "@/lib/utils";

export default function MyTasksPage() {
  const { user } = useAuth();
  const { data: tasks, loading, error, reload } = useApi<Task[]>("/tasks?include_done=true");
  const { data: members } = useApi<WorkspaceMember[]>("/workspaces/members");
  const [dialogOpen, setDialogOpen] = useState(false);
  const [selected, setSelected] = useState<Task | null>(null);
  const [dialogTasks, setDialogTasks] = useState<Task[]>([]);

  const groups = useMemo(() => {
    const list = tasks || [];
    const open = list.filter((t) => t.status !== "done");
    return {
      overdue: open.filter((t) => t.due_date && daysUntil(t.due_date)! < 0),
      today: open.filter((t) => t.due_date && daysUntil(t.due_date) === 0),
      week: open.filter((t) => t.due_date && daysUntil(t.due_date)! > 0 && daysUntil(t.due_date)! <= 7),
      later: open.filter((t) => t.due_date && daysUntil(t.due_date)! > 7),
      none: open.filter((t) => !t.due_date),
      done: list.filter((t) => t.status === "done"),
    };
  }, [tasks]);

  const memberOptions = (members || []).map((m) => ({ user_id: m.user_id, full_name: m.full_name, avatar_color: m.avatar_color }));

  async function openTask(task: Task) {
    setSelected(task);
    setDialogOpen(true);
    try {
      setDialogTasks(await apiFetch<Task[]>(`/projects/${task.project_id}/tasks`));
    } catch {
      setDialogTasks([task]);
    }
  }

  if (loading && !tasks) {
    return (
      <div>
        <PageHeader title="My Tasks" description="Tasks assigned to you across all projects." />
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
          {[0, 1, 2, 3].map((i) => (
            <Skeleton key={i} className="h-28" />
          ))}
        </div>
        <Skeleton className="mt-5 h-72" />
      </div>
    );
  }
  if (error) return <ErrorState message={error} onRetry={reload} />;

  const sections: { key: keyof typeof groups; title: string; description: string; empty: string }[] = [
    { key: "overdue", title: "Overdue", description: "Past the due date", empty: "Nothing overdue. " },
    { key: "today", title: "Due today", description: "", empty: "Nothing due today." },
    { key: "week", title: "Next 7 days", description: "Due this week", empty: "Nothing due in the next 7 days." },
    { key: "later", title: "Later", description: "Due after this week", empty: "No later deadlines." },
    { key: "none", title: "No due date", description: "Schedule these tasks", empty: "No unscheduled tasks." },
    { key: "done", title: "Completed", description: "Finished tasks", empty: "No completed tasks yet." },
  ];

  return (
    <div>
      <PageHeader
        title="My Tasks"
        description={`Tasks assigned to ${user?.full_name || "you"} across all projects. Click a task to edit it, comment or change its status.`}
        actions={
          <Link href="/ai">
            <Button variant="secondary">
              <Sparkles className="h-4 w-4 text-primary" /> Ask AI to prioritize
            </Button>
          </Link>
        }
      />

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <StatCard label="My open tasks" value={groups.overdue.length + groups.today.length + groups.week.length + groups.later.length + groups.none.length} icon={<ListTodo className="h-4 w-4" />} tone="primary" />
        <StatCard label="Overdue" value={groups.overdue.length} icon={<CircleAlert className="h-4 w-4" />} tone={groups.overdue.length ? "danger" : "success"} />
        <StatCard label="Due in 7 days" value={groups.today.length + groups.week.length} icon={<CalendarCheck2 className="h-4 w-4" />} tone="warning" />
        <StatCard label="Completed" value={groups.done.length} icon={<CheckCircle2 className="h-4 w-4" />} tone="success" />
      </div>

      {tasks && tasks.length === 0 ? (
        <EmptyState
          className="mt-5 py-16"
          icon={<ListTodo className="h-5 w-5" />}
          title="No tasks are assigned to you"
          description="Open a project board and assign a task to yourself, or ask the AI assistant to create and assign one."
          action={
            <Link href="/projects">
              <Button variant="secondary">Go to projects</Button>
            </Link>
          }
        />
      ) : (
        <div className="mt-5 space-y-4">
          {sections.map((s) => {
            const items = groups[s.key];
            if (items.length === 0 && (s.key === "overdue" || s.key === "today" || s.key === "done")) return null;
            return (
              <Card key={s.key}>
                <CardHeader
                  title={
                    <span className="flex items-center gap-2">
                      {s.title}
                      <span className="rounded-md bg-surface-2 px-1.5 py-0.5 text-[11px] font-medium text-muted">{items.length}</span>
                    </span>
                  }
                  description={s.description || undefined}
                />
                <div className="p-4">
                  {items.length === 0 ? (
                    <p className="text-xs text-muted">{s.empty}</p>
                  ) : (
                    <TaskList tasks={items} onOpenTask={openTask} showProject />
                  )}
                </div>
              </Card>
            );
          })}
        </div>
      )}

      {selected && (
        <TaskDialog
          open={dialogOpen}
          onClose={() => setDialogOpen(false)}
          projectId={selected.project_id}
          projectTasks={dialogTasks}
          members={memberOptions}
          task={selected}
          onSaved={() => reload()}
          onDeleted={() => reload()}
        />
      )}
    </div>
  );
}
