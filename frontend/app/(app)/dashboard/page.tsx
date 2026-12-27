"use client";

import Link from "next/link";
import { AlertTriangle, ArrowRight, CalendarClock, CheckCircle2, ChevronRight, FolderKanban, Sparkles, TrendingUp } from "lucide-react";
import { ActivityFeed } from "@/components/activity-feed";
import { PageHeader } from "@/components/page-header";
import { SourceBadge } from "@/components/risk";
import { Avatar, Badge, Card, CardHeader, EmptyState, ErrorState, ProgressBar, Skeleton, StatCard } from "@/components/ui";
import { useApi } from "@/lib/hooks";
import { useAuth } from "@/lib/auth";
import { capacityMeta, cn, priorityMeta, severityMeta } from "@/lib/utils";
import type { DashboardData } from "@/lib/types";

function greeting() {
  const h = new Date().getHours();
  if (h < 12) return "Good morning";
  if (h < 18) return "Good afternoon";
  return "Good evening";
}

export default function DashboardPage() {
  const { user } = useAuth();
  const { data, loading, error, reload } = useApi<DashboardData>("/dashboard");

  if (loading && !data) {
    return (
      <div>
        <PageHeader title="Overview" description="Portfolio health, workload and AI insights from your workspace data." />
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">
          {[0, 1, 2, 3].map((i) => (
            <Skeleton key={i} className="h-[104px]" />
          ))}
        </div>
        <div className="mt-4 grid grid-cols-1 gap-4 lg:grid-cols-2">
          <Skeleton className="h-64" />
          <Skeleton className="h-64" />
        </div>
      </div>
    );
  }
  if (error) return <ErrorState message={error} onRetry={reload} />;
  if (!data) return null;

  const t = data.totals;

  return (
    <div>
      <PageHeader
        title={`${greeting()}, ${user?.full_name?.split(" ")[0] || "there"}`}
        description="Portfolio health, workload and AI insights calculated from your workspace data."
        actions={
          <>
            <Link href="/ai">
              <span className="inline-flex h-8 items-center gap-1.5 whitespace-nowrap rounded-lg border border-border-strong bg-surface px-3 text-[12.5px] font-medium text-foreground shadow-sm shadow-black/[0.04] transition-colors hover:bg-surface-2">
                <Sparkles className="h-3.5 w-3.5 text-primary" /> Ask the AI project manager
              </span>
            </Link>
            <Link href="/projects">
              <span className="inline-flex h-8 items-center gap-1.5 whitespace-nowrap rounded-lg bg-primary px-3 text-[12.5px] font-medium text-on-accent shadow-sm shadow-black/[0.04] transition-colors hover:bg-primary-hover">
                <FolderKanban className="h-3.5 w-3.5" /> Projects
              </span>
            </Link>
          </>
        }
      />

      <div className="mb-5 grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <StatCard label="Active projects" value={t.active_projects} hint={`${t.total_projects} in workspace`} icon={<FolderKanban className="h-4 w-4" />} tone="primary" />
        <StatCard label="Completed tasks" value={t.completed_tasks} hint={`+${t.tasks_completed_this_week} in the last 7 days`} icon={<CheckCircle2 className="h-4 w-4" />} tone="success" />
        <StatCard
          label="Overdue tasks"
          value={t.overdue_tasks}
          hint={t.overdue_tasks > 0 ? `${t.overdue_tasks} need attention` : "Nothing past due"}
          icon={<AlertTriangle className="h-4 w-4" />}
          tone={t.overdue_tasks > 0 ? "danger" : "success"}
        />
        <Card className="px-4 py-3.5">
          <div className="flex items-center justify-between gap-3">
            <p className="text-[11.5px] font-medium text-muted">Project completion</p>
            <span className="flex h-[26px] w-[26px] shrink-0 items-center justify-center rounded-md bg-surface-2 text-muted">
              <TrendingUp className="h-3.5 w-3.5" />
            </span>
          </div>
          <p className="mt-2 text-[28px] font-semibold leading-none tracking-[-0.03em] text-foreground tabular-nums">{t.completion_percentage}%</p>
          <ProgressBar value={t.completion_percentage} className="mt-2.5 h-[5px]" />
          <p className="mt-2 text-[11px] text-muted">
            {t.completed_tasks} of {t.total_tasks} tasks · {t.in_progress_tasks} in progress
          </p>
        </Card>
      </div>

      <div className="mb-4 grid grid-cols-1 gap-4 lg:grid-cols-2">
        <Card>
          <CardHeader
            title="Project progress"
            description="Completion of active projects"
            action={
              <Link href="/projects" className="inline-flex items-center gap-1 text-xs font-medium text-primary hover:underline">
                All projects <ArrowRight className="h-3 w-3" />
              </Link>
            }
          />
          <div className="px-4 py-3.5">
            {data.projects.length === 0 ? (
              <EmptyState title="No active projects" description="Create a project to see progress here." className="border-0" />
            ) : (
              data.projects.map((p) => (
                <div
                  key={p.project_id}
                  className="flex items-center gap-2.5 border-b border-surface-3 py-2 first:pt-0 last:border-b-0 last:pb-0"
                  title={`${p.name}: ${p.progress}% (${p.completed}/${p.total} tasks)`}
                >
                  <span className="h-2 w-2 shrink-0 rounded-sm" style={{ backgroundColor: p.color }} />
                  <Link href={`/projects/${p.project_id}`} className="w-[148px] shrink-0 truncate text-[12.5px] font-medium text-foreground-2 hover:text-foreground">
                    {p.name}
                  </Link>
                  <ProgressBar value={p.progress} color={p.color} className="h-1.5 flex-1" />
                  <span className="w-9 shrink-0 text-right text-xs font-semibold tabular-nums text-foreground">{p.progress}%</span>
                </div>
              ))
            )}
          </div>
        </Card>

        <Card>
          <CardHeader
            title="Team workload"
            description="Open tasks per member · in progress · other open · overdue"
            action={
              <Link href="/tasks" className="inline-flex items-center gap-1 text-xs font-medium text-primary hover:underline">
                My tasks <ArrowRight className="h-3 w-3" />
              </Link>
            }
          />
          <div className="px-4 py-3.5">
            {data.workload.length === 0 ? (
              <EmptyState title="No members yet" className="border-0" />
            ) : (
              data.workload.map((w) => {
                const cap = capacityMeta(w.capacity_state);
                return (
                  <div
                    key={w.user_id}
                    className="flex items-center gap-2.5 border-b border-surface-3 py-2 first:pt-0 last:border-b-0 last:pb-0"
                    title={`${w.in_progress} in progress · ${Math.max(0, w.open_tasks - w.in_progress - w.overdue)} other open · ${w.overdue} overdue`}
                  >
                    <Avatar name={w.name} color={w.color} size={20} />
                    <span className="min-w-0 flex-1 truncate text-[12.5px] font-medium text-foreground-2">{w.name}</span>
                    <span className="w-12 shrink-0 text-right text-[11.5px] tabular-nums text-muted">{w.open_tasks} open</span>
                    <span className="w-[68px] shrink-0 text-right text-[11px] font-medium" style={{ color: cap.color }}>
                      {cap.label}
                    </span>
                  </div>
                );
              })
            )}
          </div>
        </Card>
      </div>

      <div className="mb-4 grid grid-cols-1 gap-4 xl:grid-cols-[minmax(0,1.62fr)_minmax(0,1fr)]">
        <Card>
          <CardHeader
            title="Project insights"
            description="Rule-based findings across active projects. Risk levels are calculated, not predictions."
            action={<SourceBadge source={data.ai_generated ? "ai" : "rules"} />}
          />
          <div className="px-4 py-3.5">
            {data.insights.length === 0 ? (
              <EmptyState title="No risks detected" description="The rules engine found no overdue, blocked or at-risk items across active projects." icon={<CheckCircle2 className="h-5 w-5 text-success" />} className="border-0" />
            ) : (
              data.insights.map((insight, idx) => {
                const sev = severityMeta(insight.severity);
                const isSummary = insight.category === "summary";
                return (
                  <div
                    key={idx}
                    className={cn(
                      isSummary
                        ? "rounded-lg border border-primary/25 bg-primary-muted/60 p-3"
                        : "border-b border-surface-3 py-3 first:pt-0 last:border-b-0 last:pb-0"
                    )}
                  >
                    <div className="flex flex-wrap items-center gap-2">
                      <Badge color={sev.color} bg={sev.bg}>
                        {sev.label}
                      </Badge>
                      {!isSummary && insight.project_name && (
                        <Link href={`/projects/${insight.project_id}?tab=health`} className="inline-flex items-center gap-1.5 rounded-md bg-surface-2 px-1.5 py-0.5 text-[11px] font-medium text-muted hover:text-foreground">
                          <span className="h-1.5 w-1.5 rounded-full" style={{ backgroundColor: insight.project_color || "rgb(var(--primary))" }} />
                          {insight.project_name}
                          <ChevronRight className="h-3 w-3" />
                        </Link>
                      )}
                    </div>
                    <p className="mt-1.5 text-[12.5px] font-semibold tracking-[-0.005em] text-foreground">{insight.title}</p>
                    {insight.evidence && insight.evidence.length > 0 && (
                      <ul className="mt-1.5 space-y-1">
                        {insight.evidence.map((ev, i) => (
                          <li key={i} className="flex gap-2 text-[11.5px] leading-relaxed text-muted">
                            <span className="mt-[7px] h-[3px] w-[3px] shrink-0 rounded-full bg-faint" />
                            <span>{ev}</span>
                          </li>
                        ))}
                      </ul>
                    )}
                    {insight.recommended_next_step && (
                      <p className="mt-2 rounded-md bg-surface-2 px-2 py-1.5 text-[11.5px] leading-relaxed text-foreground-2">
                        <span className="font-semibold text-foreground">Next step: </span>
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
              <Link href="/tasks" className="inline-flex items-center gap-1 text-xs font-medium text-primary hover:underline">
                My tasks <ArrowRight className="h-3 w-3" />
              </Link>
            }
          />
          <div className="px-4 py-3.5">
            {data.upcoming_deadlines.length === 0 ? (
              <EmptyState title="No upcoming deadlines" description="Nothing is due in the next 7 days." icon={<CalendarClock className="h-5 w-5" />} className="border-0" />
            ) : (
              <ul>
                {data.upcoming_deadlines.map((d) => {
                  const date = new Date(`${(d.due_date || "").slice(0, 10)}T00:00:00`);
                  const valid = !Number.isNaN(date.getTime());
                  const prio = priorityMeta(d.priority);
                  return (
                    <li key={d.task_id}>
                      <Link
                        href={`/projects/${d.project_id}`}
                        className="flex items-center gap-2.5 border-b border-surface-3 py-2 first:pt-0 last:border-b-0 last:pb-0"
                        title={`${d.project_name} · ${d.is_overdue ? `${Math.abs(d.days_left)}d overdue` : d.days_left === 0 ? "Due today" : d.days_left === 1 ? "Due tomorrow" : `Due in ${d.days_left} days`}`}
                      >
                        <span className={cn("w-9 shrink-0 text-center", d.is_overdue && "text-danger")}>
                          <span className="block text-[13px] font-semibold leading-none tabular-nums">{valid ? String(date.getDate()).padStart(2, "0") : "—"}</span>
                          <span className={cn("mt-1 block text-[9.5px] font-semibold uppercase leading-none tracking-[0.06em]", d.is_overdue ? "text-danger" : "text-muted")}>
                            {valid ? date.toLocaleDateString("en-US", { month: "short" }) : ""}
                          </span>
                        </span>
                        <span className="min-w-0 flex-1">
                          <span className="block truncate text-[12.5px] font-medium text-foreground">{d.title}</span>
                          <span className="mt-0.5 block truncate text-[11px] text-muted">
                            {d.project_name}
                            {d.assignee_name ? ` · ${d.assignee_name}` : ""}
                            {d.is_overdue ? ` · ${Math.abs(d.days_left)}d late` : d.days_left === 0 ? " · due today" : d.days_left === 1 ? " · due tomorrow" : ""}
                          </span>
                        </span>
                        <Badge color={prio.color} bg={prio.bg} className="shrink-0">
                          {prio.label}
                        </Badge>
                      </Link>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>
        </Card>
      </div>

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
        <div className="px-4 py-2">
          <ActivityFeed items={data.recent_activity} compact />
        </div>
      </Card>
    </div>
  );
}
