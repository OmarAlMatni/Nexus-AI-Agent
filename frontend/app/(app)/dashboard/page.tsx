"use client";

import Link from "next/link";
import { Bar, BarChart, CartesianGrid, Cell, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { AlertTriangle, ArrowRight, CalendarClock, CheckCircle2, ChevronRight, CircleDot, FolderKanban, ListTodo, Sparkles, TrendingUp } from "lucide-react";
import { ActivityFeed } from "@/components/activity-feed";
import { PageHeader } from "@/components/page-header";
import { Avatar, Badge, Button, Card, CardHeader, EmptyState, ErrorState, ProgressBar, Skeleton, StatCard } from "@/components/ui";
import { useApi } from "@/lib/hooks";
import { useAuth } from "@/lib/auth";
import { CHART_SERIES, useChartTheme } from "@/lib/theme";
import type { DashboardData } from "@/lib/types";
import { cn, dueLabel, formatDate, priorityMeta, severityMeta, timeAgo } from "@/lib/utils";

function greeting() {
  const h = new Date().getHours();
  if (h < 12) return "Good morning";
  if (h < 18) return "Good afternoon";
  return "Good evening";
}

export default function DashboardPage() {
  const { user } = useAuth();
  const { data, loading, error, reload } = useApi<DashboardData>("/dashboard");
  const chart = useChartTheme();

  if (loading && !data) {
    return (
      <div>
        <PageHeader title="Overview" description="Portfolio health, workload and AI insights from your workspace data." />
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
          {[0, 1, 2, 3].map((i) => (
            <Skeleton key={i} className="h-28" />
          ))}
        </div>
        <div className="mt-5 grid grid-cols-1 gap-4 lg:grid-cols-2">
          <Skeleton className="h-72" />
          <Skeleton className="h-72" />
        </div>
      </div>
    );
  }
  if (error) return <ErrorState message={error} onRetry={reload} />;
  if (!data) return null;

  const t = data.totals;
  const workloadData = data.workload.map((w) => ({
    name: w.name.split(" ")[0],
    fullName: w.name,
    in_progress: w.in_progress,
    other: Math.max(0, w.open_tasks - w.in_progress - w.overdue),
    overdue: w.overdue,
    open: w.open_tasks,
    capacity: w.capacity_state,
    color: w.color,
  }));
  const maxOpen = Math.max(1, ...workloadData.map((w) => w.open));

  return (
    <div>
      <PageHeader
        title={`${greeting()}, ${user?.full_name?.split(" ")[0] || "there"}`}
        description="Portfolio health, workload and AI insights calculated from your workspace data."
        actions={
          <>
            <Link href="/ai">
              <Button variant="secondary">
                <Sparkles className="h-4 w-4 text-primary" /> Ask the AI project manager
              </Button>
            </Link>
            <Link href="/projects">
              <Button>
                <FolderKanban className="h-4 w-4" /> Projects
              </Button>
            </Link>
          </>
        }
      />

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <StatCard label="Active projects" value={t.active_projects} hint={`${t.total_projects} in workspace`} icon={<FolderKanban className="h-4 w-4" />} tone="primary" />
        <StatCard label="Completed tasks" value={t.completed_tasks} hint={`+${t.tasks_completed_this_week} in the last 7 days`} icon={<CheckCircle2 className="h-4 w-4" />} tone="success" />
        <StatCard
          label="Overdue tasks"
          value={t.overdue_tasks}
          hint={t.overdue_tasks > 0 ? `${t.overdue_tasks} need attention` : "Nothing past due"}
          icon={<AlertTriangle className="h-4 w-4" />}
          tone={t.overdue_tasks > 0 ? "danger" : "success"}
        />
        <Card className="p-4 transition-colors hover:border-primary/30">
          <div className="flex items-start justify-between gap-3">
            <div className="min-w-0 flex-1">
              <p className="text-[11px] font-semibold uppercase tracking-wider text-muted">Project completion</p>
              <p className="mt-2 text-[26px] font-semibold leading-none tracking-tight tabular-nums">{t.completion_percentage}%</p>
              <ProgressBar value={t.completion_percentage} className="mt-2.5" />
              <p className="mt-2 text-xs text-muted">
                {t.completed_tasks} of {t.total_tasks} tasks · {t.in_progress_tasks} in progress
              </p>
            </div>
            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-primary/10 text-primary ring-1 ring-inset ring-black/[0.04] dark:ring-white/[0.06]">
              <TrendingUp className="h-4 w-4" />
            </div>
          </div>
        </Card>
      </div>

      <div className="mt-5 grid grid-cols-1 gap-4 lg:grid-cols-2">
        <Card>
          <CardHeader title="Project progress" description="Completion of active projects" />
          <div className="px-3 pb-4 pt-2">
            {data.projects.length === 0 ? (
              <EmptyState title="No active projects" description="Create a project to see progress here." className="m-3 border-0" />
            ) : (
              <ResponsiveContainer width="100%" height={Math.max(200, data.projects.length * 52 + 30)}>
                <BarChart data={data.projects} layout="vertical" margin={{ left: 8, right: 24, top: 4, bottom: 4 }}>
                  <CartesianGrid stroke={chart.grid} strokeDasharray="3 3" horizontal={false} />
                  <XAxis type="number" domain={[0, 100]} tickFormatter={(v) => `${v}%`} tick={{ fill: chart.tick, fontSize: 11 }} axisLine={false} tickLine={false} />
                  <YAxis type="category" dataKey="name" width={130} tick={{ fill: chart.label, fontSize: 12 }} axisLine={false} tickLine={false} />
                  <Tooltip contentStyle={chart.tooltip} cursor={chart.cursor} formatter={(value: number, _n, item: any) => [`${value}% (${item.payload.completed}/${item.payload.total} tasks)`, "Progress"]} />
                  <Bar dataKey="progress" radius={[0, 6, 6, 0]} barSize={16} background={{ fill: chart.track, radius: 6 }}>
                    {data.projects.map((p) => (
                      <Cell key={p.project_id} fill={p.color} />
                    ))}
                  </Bar>
                </BarChart>
              </ResponsiveContainer>
            )}
          </div>
        </Card>

        <Card>
          <CardHeader title="Team workload" description="Open tasks per member (in progress · other open · overdue)" />
          <div className="px-3 pb-2 pt-2">
            {workloadData.length === 0 ? (
              <EmptyState title="No members yet" className="m-3 border-0" />
            ) : (
              <ResponsiveContainer width="100%" height={220}>
                <BarChart data={workloadData} margin={{ left: -18, right: 8, top: 4, bottom: 0 }}>
                  <CartesianGrid stroke={chart.grid} strokeDasharray="3 3" vertical={false} />
                  <XAxis dataKey="name" tick={{ fill: chart.tick, fontSize: 11 }} axisLine={false} tickLine={false} />
                  <YAxis allowDecimals={false} tick={{ fill: chart.tick, fontSize: 11 }} axisLine={false} tickLine={false} domain={[0, maxOpen]} />
                  <Tooltip contentStyle={chart.tooltip} cursor={chart.cursor} />
                  <Bar dataKey="in_progress" name="In progress" stackId="a" fill={CHART_SERIES.warning} radius={[0, 0, 0, 0]} barSize={22} />
                  <Bar dataKey="other" name="Other open" stackId="a" fill={CHART_SERIES.primary} />
                  <Bar dataKey="overdue" name="Overdue" stackId="a" fill={CHART_SERIES.danger} radius={[5, 5, 0, 0]} />
                </BarChart>
              </ResponsiveContainer>
            )}
          </div>
          {data.workload.length > 0 && (
            <ul className="grid grid-cols-1 gap-1 border-t border-border px-4 py-3 sm:grid-cols-2">
              {data.workload.map((w) => (
                <li key={w.user_id} className="flex items-center gap-2 rounded-lg px-1.5 py-1.5 text-xs transition-colors hover:bg-surface-2/50">
                  <Avatar name={w.name} color={w.color} size={22} />
                  <span className="min-w-0 flex-1 truncate text-foreground/90">{w.name}</span>
                  <span className="text-muted">{w.open_tasks} open</span>
                  <span className="text-muted">·</span>
                  <span className={cn("capitalize", w.capacity_state === "overloaded" ? "text-danger" : w.capacity_state === "high" ? "text-warning" : w.capacity_state === "idle" ? "text-muted" : "text-success")}>
                    {w.capacity_state}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </Card>
      </div>

      <div className="mt-5 grid grid-cols-1 gap-4 xl:grid-cols-3">
        <Card className="xl:col-span-2">
          <CardHeader
            title={
              <span className="flex items-center gap-2">
                <Sparkles className="h-4 w-4 text-primary" /> Project insights
              </span>
            }
            description="Rule-based findings across active projects. Risk levels are calculated, not predictions."
            action={
              <Badge color={data.ai_generated ? "rgb(var(--info))" : "rgb(var(--muted))"} bg={data.ai_generated ? "rgb(var(--info) / 0.14)" : "rgb(var(--muted) / 0.14)"}>
                {data.ai_generated ? "AI summary from computed data" : "Calculated by rules engine"}
              </Badge>
            }
          />
          <div className="space-y-2.5 p-4">
            {data.insights.length === 0 ? (
              <EmptyState title="No risks detected" description="The rules engine found no overdue, blocked or at-risk items across active projects." icon={<CheckCircle2 className="h-5 w-5 text-success" />} className="border-0" />
            ) : (
              data.insights.map((insight, idx) => {
                const sev = severityMeta(insight.severity);
                const isSummary = insight.category === "summary";
                return (
                  <div key={idx} className={cn("rounded-lg border px-3.5 py-3", isSummary ? "border-primary/30 bg-primary/5" : "border-border bg-background/30")}>
                    <div className="flex flex-wrap items-center gap-2">
                      <Badge color={sev.color} bg={sev.bg}>
                        {sev.label}
                      </Badge>
                      {!isSummary && insight.project_name && (
                        <Link href={`/projects/${insight.project_id}?tab=health`} className="inline-flex items-center gap-1.5 text-xs font-medium text-foreground/80 hover:text-primary">
                          <span className="h-2 w-2 rounded-full" style={{ backgroundColor: insight.project_color || "rgb(var(--primary))" }} />
                          {insight.project_name}
                          <ChevronRight className="h-3 w-3" />
                        </Link>
                      )}
                    </div>
                    <p className="mt-1.5 text-sm leading-relaxed text-foreground/90">{insight.title}</p>
                    {insight.evidence && insight.evidence.length > 0 && (
                      <ul className="mt-1.5 space-y-0.5 text-xs text-muted">
                        {insight.evidence.map((ev, i) => (
                          <li key={i}>• {ev}</li>
                        ))}
                      </ul>
                    )}
                    {insight.recommended_next_step && (
                      <p className="mt-2 text-xs text-foreground/80">
                        <span className="font-semibold">Next step: </span>
                        {insight.recommended_next_step}
                      </p>
                    )}
                  </div>
                );
              })
            )}
          </div>
        </Card>

        <Card>
          <CardHeader
            title="Upcoming deadlines"
            description="Overdue and next 7 days"
            action={
              <Link href="/tasks" className="text-xs font-medium text-primary hover:underline">
                My tasks
              </Link>
            }
          />
          <div className="p-3">
            {data.upcoming_deadlines.length === 0 ? (
              <EmptyState title="No upcoming deadlines" description="Nothing is due in the next 7 days." icon={<CalendarClock className="h-5 w-5" />} className="border-0" />
            ) : (
              <ul className="space-y-1">
                {data.upcoming_deadlines.map((d) => {
                  const label = dueLabel(d.due_date);
                  return (
                    <li key={d.task_id}>
                      <Link href={`/projects/${d.project_id}`} className="flex items-start gap-2.5 rounded-lg px-2 py-2 transition hover:bg-surface-2/50">
                        <span className="mt-1.5 h-2 w-2 shrink-0 rounded-full" style={{ backgroundColor: d.project_color }} />
                        <div className="min-w-0 flex-1">
                          <p className="truncate text-sm text-foreground/90">{d.title}</p>
                          <p className="mt-0.5 flex flex-wrap items-center gap-1.5 text-[11px] text-muted">
                            <span className="truncate">{d.project_name}</span>
                            <span>·</span>
                            <span style={{ color: priorityMeta(d.priority).color }}>{priorityMeta(d.priority).label}</span>
                            {d.assignee_name && (
                              <>
                                <span>·</span>
                                <span>{d.assignee_name}</span>
                              </>
                            )}
                          </p>
                        </div>
                        <span className={cn("mt-0.5 shrink-0 rounded-md px-1.5 py-0.5 text-[11px] font-medium", label.tone === "danger" ? "bg-danger/15 text-danger" : label.tone === "warning" ? "bg-warning/15 text-warning" : "bg-surface-2 text-muted")}>
                          {d.is_overdue ? `${d.days_left}d overdue` : d.days_left === 0 ? "Today" : d.days_left === 1 ? "Tomorrow" : formatDate(d.due_date)}
                        </span>
                      </Link>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>
        </Card>
      </div>

      <div className="mt-5">
        <Card>
          <CardHeader
            title="Recent activity"
            description="Project, task and AI actions in this workspace"
            action={
              <Link href="/activity" className="inline-flex items-center gap-1 text-xs font-medium text-primary hover:underline">
                View all <ArrowRight className="h-3 w-3" />
              </Link>
            }
          />
          <div className="p-2 sm:p-3">
            <ActivityFeed items={data.recent_activity} compact />
          </div>
        </Card>
      </div>
    </div>
  );
}
