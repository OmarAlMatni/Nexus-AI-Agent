"use client";

import Link from "next/link";
import { AlertTriangle, ArrowRight, CalendarClock, CheckCircle2, ChevronRight, FolderKanban, ShieldCheck, Sparkles, TrendingUp } from "lucide-react";
import { ActivityFeed } from "@/components/activity-feed";
import { PageHeader } from "@/components/page-header";
import { SourceBadge } from "@/components/risk";
import { Avatar, Badge, Card, CardHeader, EmptyState, ErrorState, ProgressBar, Skeleton, StatCard } from "@/components/ui";
import { useApi } from "@/lib/hooks";
import { useAuth } from "@/lib/auth";
import { RISK_META, capacityMeta, cn, priorityMeta, severityMeta } from "@/lib/utils";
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
        <Skeleton className="mt-4 h-64" />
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
  const summaryInsights = data.insights.filter((i) => i.category === "summary");
  const findings = data.insights.filter((i) => i.category !== "summary");
  const highRisk = findings.filter((f) => f.severity === "high" || f.severity === "critical").length;

  return (
    <div>
      <PageHeader
        title={`${greeting()}, ${user?.full_name?.split(" ")[0] || "there"}`}
        description="Portfolio health, workload and intelligence calculated from your workspace data."
        actions={
          <>
            <Link href="/ai">
              <span className="inline-flex h-8 items-center gap-1.5 whitespace-nowrap rounded-lg border border-border-strong bg-surface px-3 text-[12.5px] font-medium text-foreground shadow-sm shadow-black/[0.04] transition-colors hover:bg-surface-2">
                <Sparkles className="h-3.5 w-3.5 text-primary" /> Ask Nexus
              </span>
            </Link>
            <Link href="/projects">
              <span className="inline-flex h-8 items-center gap-1.5 whitespace-nowrap rounded-lg bg-primary px-3.5 text-[12.5px] font-semibold text-on-accent shadow-sm shadow-black/[0.04] transition-colors hover:bg-primary-hover">
                <FolderKanban className="h-3.5 w-3.5" /> Projects
              </span>
            </Link>
          </>
        }
      />

      <div className="mb-4 grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <StatCard label="Active projects" value={t.active_projects} hint={`${t.total_projects} in workspace`} icon={<FolderKanban className="h-4 w-4" />} tone="primary" />
        <StatCard label="Completed tasks" value={t.completed_tasks} hint={`+${t.tasks_completed_this_week} in the last 7 days`} icon={<CheckCircle2 className="h-4 w-4" />} tone="success" />
        <StatCard
          label="Overdue tasks"
          value={t.overdue_tasks}
          hint={t.overdue_tasks > 0 ? `${t.overdue_tasks} need attention` : "Nothing past due"}
          icon={<AlertTriangle className="h-4 w-4" />}
          tone={t.overdue_tasks > 0 ? "danger" : "success"}
        />
        <Card className="px-4 py-4">
          <div className="flex items-center justify-between gap-3">
            <p className="text-[11.5px] font-semibold tracking-[0.01em] text-muted">Project completion</p>
            <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-surface-2 text-muted">
              <TrendingUp className="h-3.5 w-3.5" />
            </span>
          </div>
          <p className="mt-2.5 text-[27px] font-semibold leading-none tracking-[-0.035em] text-foreground tabular-nums">{t.completion_percentage}%</p>
          <ProgressBar value={t.completion_percentage} className="mt-2.5 h-[5px]" />
          <p className="mt-2 text-[11.5px] leading-snug text-muted">
            {t.completed_tasks} of {t.total_tasks} tasks · {t.in_progress_tasks} in progress
          </p>
        </Card>
      </div>

      {/* Nexus Intelligence — featured operational intelligence */}
      <Card className="mb-4 overflow-hidden">
        <div className="flex flex-wrap items-start justify-between gap-3 border-b border-border bg-subtle px-4 py-4 sm:px-5">
          <div className="flex min-w-0 items-start gap-3">
            <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-primary/25 bg-surface text-primary shadow-card">
              <Sparkles className="h-4 w-4" />
            </span>
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="text-[15px] font-semibold tracking-[-0.02em] text-foreground">Nexus Intelligence</h2>
                {highRisk > 0 && (
                  <Badge color="rgb(var(--danger))" bg="rgb(var(--danger) / 0.12)" dot>
                    {highRisk} high-risk {highRisk === 1 ? "signal" : "signals"}
                  </Badge>
                )}
              </div>
              <p className="mt-0.5 max-w-2xl text-[11.5px] leading-relaxed text-muted">
                Deterministic findings come from the rules engine. AI writes only the plain-language summary from those computed results.
              </p>
            </div>
          </div>
          <Link href="/reports" className="inline-flex h-7 items-center gap-1 rounded-md border border-border bg-surface px-2.5 text-[11.5px] font-medium text-foreground-2 shadow-card transition hover:border-border-strong hover:bg-surface-2">
            Full report <ArrowRight className="h-3 w-3" />
          </Link>
        </div>

        <div className={cn("grid grid-cols-1 gap-0", summaryInsights.length > 0 && "lg:grid-cols-[minmax(0,0.85fr)_minmax(0,1.15fr)]")}>
          {summaryInsights.length > 0 && (
            <div className="flex flex-col gap-3 border-b border-border bg-subtle/70 px-4 py-4 sm:px-5 lg:border-b-0 lg:border-r">
              <div className="flex flex-wrap items-center gap-2">
                <span className="inline-flex items-center gap-1.5 text-[10.5px] font-semibold uppercase tracking-[0.08em] text-primary">
                  <Sparkles className="h-3.5 w-3.5" /> AI-generated explanation
                </span>
                <SourceBadge source={data.ai_generated ? "ai" : "rules"} short />
              </div>
              {summaryInsights.map((insight, idx) => {
                return (
                  <div key={idx}>
                    <p className="text-[13px] font-semibold leading-relaxed tracking-[-0.005em] text-foreground">{insight.title}</p>
                    {insight.evidence && insight.evidence.length > 0 && (
                      <ul className="mt-2 space-y-1.5">
                        {insight.evidence.map((ev, i) => (
                          <li key={i} className="flex gap-2 text-[12px] leading-relaxed text-foreground-2">
                            <span className="mt-[8px] h-[3px] w-[3px] shrink-0 rounded-full bg-primary/70" />
                            <span>{ev}</span>
                          </li>
                        ))}
                      </ul>
                    )}
                    {insight.recommended_next_step && (
                      <p className="mt-3 rounded-lg border border-primary/20 bg-surface px-3 py-2 text-[11.5px] leading-relaxed text-foreground-2 shadow-card">
                        <span className="font-semibold text-foreground">Recommended next step: </span>
                        {insight.recommended_next_step}
                      </p>
                    )}
                  </div>
                );
              })}
              <div className="mt-auto flex flex-wrap items-center gap-2 pt-1">
                <Link href="/ai" className="inline-flex items-center gap-1 text-[11.5px] font-medium text-primary hover:underline">
                  Ask a follow-up <ArrowRight className="h-3 w-3" />
                </Link>
                <span className="text-[10.5px] text-faint">· Summaries never change workspace data</span>
              </div>
            </div>
          )}

          <div className="px-4 py-4 sm:px-5">
            <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-[10.5px] font-semibold uppercase tracking-[0.08em] text-muted">Deterministic project findings</span>
                <SourceBadge source="rules" short />
              </div>
              {findings.length > 0 && <span className="text-[11px] tabular-nums text-muted">{findings.length} {findings.length === 1 ? "finding" : "findings"}</span>}
            </div>

            {findings.length === 0 ? (
              <EmptyState
                title="No risks detected"
                description="The rules engine found no overdue, blocked or at-risk items across active projects."
                icon={<ShieldCheck className="h-5 w-5 text-success" />}
                className="border-0 bg-transparent py-6"
              />
            ) : (
              <div className={cn("grid grid-cols-1 gap-2.5", summaryInsights.length === 0 && "md:grid-cols-2")}>
                {findings.map((insight, idx) => {
                  const sev = severityMeta(insight.severity);
                  return (
                    <div
                      key={idx}
                      className={cn(
                        "rounded-lg border border-border bg-subtle/50 p-3 transition-colors hover:border-border-strong",
                        (insight.severity === "high" || insight.severity === "critical") && "border-l-[3px] border-l-danger",
                        insight.severity === "medium" && "border-l-[3px] border-l-warning"
                      )}
                    >
                      <div className="flex flex-wrap items-center gap-1.5">
                        <Badge color={sev.color} bg={sev.bg} dot>
                          {sev.label}
                        </Badge>
                        {insight.project_name && (
                          <Link href={`/projects/${insight.project_id}?tab=health`} className="inline-flex min-w-0 items-center gap-1.5 rounded-md bg-surface px-1.5 py-0.5 text-[10.5px] font-medium text-muted transition hover:text-foreground">
                            <span className="h-1.5 w-1.5 shrink-0 rounded-full" style={{ backgroundColor: insight.project_color || "rgb(var(--primary))" }} />
                            <span className="truncate">{insight.project_name}</span>
                            <ChevronRight className="h-3 w-3 shrink-0" />
                          </Link>
                        )}
                      </div>
                      <p className="mt-2 text-[12.5px] font-semibold leading-snug tracking-[-0.005em] text-foreground">{insight.title}</p>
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
                        <p className="mt-2 rounded-md border border-border/70 bg-surface px-2.5 py-1.5 text-[11.5px] leading-relaxed text-foreground-2">
                          <span className="font-semibold text-foreground">Next step: </span>
                          {insight.recommended_next_step}
                        </p>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      </Card>

      <div className="mb-4 grid grid-cols-1 gap-4 lg:grid-cols-2">
        <Card>
          <CardHeader
            title="Project progress"
            description="Completion and risk level of active projects"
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
              data.projects.map((p) => {
                const risk = p.risk_level ? RISK_META[p.risk_level] : null;
                return (
                  <div
                    key={p.project_id}
                    className="flex items-center gap-2.5 border-b border-border/70 py-2.5 first:pt-0 last:border-b-0 last:pb-0"
                    title={`${p.name}: ${p.progress}% (${p.completed}/${p.total} tasks)${risk ? ` · ${risk.label} risk` : ""}`}
                  >
                    <span className="h-2 w-2 shrink-0 rounded-sm" style={{ backgroundColor: p.color }} />
                    <div className="w-[124px] shrink-0 sm:w-[150px]">
                      <Link href={`/projects/${p.project_id}`} className="block truncate text-[12.5px] font-medium text-foreground-2 hover:text-foreground">
                        {p.name}
                      </Link>
                      {risk && (
                        <span className="mt-0.5 flex items-center gap-1 text-[10.5px] font-medium" style={{ color: risk.color }}>
                          <span className="h-1 w-1 rounded-full" style={{ backgroundColor: risk.color }} />
                          {risk.label} risk
                        </span>
                      )}
                    </div>
                    <ProgressBar value={p.progress} color={p.color} className="h-1.5 flex-1" />
                    <span className="w-9 shrink-0 text-right text-xs font-semibold tabular-nums text-foreground">{p.progress}%</span>
                  </div>
                );
              })
            )}
          </div>
        </Card>

        <Card>
          <CardHeader
            title="Team workload"
            description="Open tasks per member — in progress, other open and overdue"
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
                const other = Math.max(0, w.open_tasks - w.in_progress - w.overdue);
                const total = Math.max(1, w.in_progress + other + w.overdue);
                return (
                  <div
                    key={w.user_id}
                    className="flex items-center gap-2.5 border-b border-border/70 py-2.5 first:pt-0 last:border-b-0 last:pb-0"
                    title={`${w.in_progress} in progress · ${other} other open · ${w.overdue} overdue`}
                  >
                    <Avatar name={w.name} color={w.color} size={22} />
                    <span className="min-w-0 flex-1 truncate text-[12.5px] font-medium text-foreground-2">{w.name}</span>
                    <div className="hidden h-1.5 w-20 shrink-0 gap-px overflow-hidden rounded-full bg-surface-3 md:flex" aria-hidden="true">
                      {w.in_progress > 0 && <span className="bg-primary" style={{ width: `${(w.in_progress / total) * 100}%` }} />}
                      {other > 0 && <span className="bg-muted/45" style={{ width: `${(other / total) * 100}%` }} />}
                      {w.overdue > 0 && <span className="bg-danger" style={{ width: `${(w.overdue / total) * 100}%` }} />}
                    </div>
                    <span className="w-12 shrink-0 text-right text-[11.5px] tabular-nums text-muted">{w.open_tasks} open</span>
                    <Badge
                      color={cap.color}
                      bg={
                        w.capacity_state === "overloaded"
                          ? "rgb(var(--danger) / 0.12)"
                          : w.capacity_state === "high"
                            ? "rgb(var(--warning) / 0.12)"
                            : w.capacity_state === "balanced"
                              ? "rgb(var(--success) / 0.12)"
                              : "rgb(var(--muted) / 0.12)"
                      }
                      className="shrink-0"
                    >
                      {cap.label}
                    </Badge>
                  </div>
                );
              })
            )}
            <div className="mt-3 flex flex-wrap items-center gap-x-3 gap-y-1 border-t border-border/70 pt-2.5 text-[10.5px] text-muted">
              <span className="inline-flex items-center gap-1.5"><span className="h-1.5 w-1.5 rounded-full bg-primary" /> In progress</span>
              <span className="inline-flex items-center gap-1.5"><span className="h-1.5 w-1.5 rounded-full bg-muted/45" /> Other open</span>
              <span className="inline-flex items-center gap-1.5"><span className="h-1.5 w-1.5 rounded-full bg-danger" /> Overdue</span>
            </div>
          </div>
        </Card>
      </div>

      <div className="grid grid-cols-1 gap-4 xl:grid-cols-[minmax(0,1fr)_minmax(0,1.15fr)]">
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
                        className={cn(
                          "flex items-center gap-2.5 border-b border-border/70 py-2.5 first:pt-0 last:border-b-0 last:pb-0",
                          d.is_overdue && "relative"
                        )}
                        title={`${d.project_name} · ${d.is_overdue ? `${Math.abs(d.days_left)}d overdue` : d.days_left === 0 ? "Due today" : d.days_left === 1 ? "Due tomorrow" : `Due in ${d.days_left} days`}`}
                      >
                        <span className={cn("flex w-10 shrink-0 flex-col items-center justify-center rounded-lg border py-1", d.is_overdue ? "border-danger/25 bg-danger/10 text-danger" : "border-border bg-surface text-foreground")}>
                          <span className="block text-[13px] font-semibold leading-none tabular-nums">{valid ? String(date.getDate()).padStart(2, "0") : "—"}</span>
                          <span className={cn("mt-1 block text-[9px] font-semibold uppercase leading-none tracking-[0.06em]", d.is_overdue ? "text-danger" : "text-muted")}>
                            {valid ? date.toLocaleDateString("en-US", { month: "short" }) : ""}
                          </span>
                        </span>
                        <span className="min-w-0 flex-1">
                          <span className="block truncate text-[12.5px] font-medium text-foreground">{d.title}</span>
                          <span className="mt-0.5 flex items-center gap-1.5 truncate text-[11px] text-muted">
                            {d.project_name}
                            {d.assignee_name ? ` · ${d.assignee_name}` : ""}
                            {d.is_overdue ? (
                              <span className="font-medium text-danger"> · {Math.abs(d.days_left)}d late</span>
                            ) : d.days_left === 0 ? (
                              <span className="font-medium text-warning"> · due today</span>
                            ) : d.days_left === 1 ? (
                              " · due tomorrow"
                            ) : (
                              ""
                            )}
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
          <div className="px-4 py-2.5">
            <ActivityFeed items={data.recent_activity} compact />
          </div>
        </Card>
      </div>
    </div>
  );
}
