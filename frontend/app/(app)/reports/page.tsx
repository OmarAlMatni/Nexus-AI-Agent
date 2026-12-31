"use client";

import { useState } from "react";
import Link from "next/link";
import { toast } from "sonner";
import { Bar, BarChart, CartesianGrid, Cell, LabelList, Pie, PieChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { BarChart3, CheckCircle2, FolderKanban, ListTodo, RefreshCw, Sparkles, TriangleAlert } from "lucide-react";
import { PageHeader } from "@/components/page-header";
import { FindingCard, RiskBadge, SourceBadge } from "@/components/risk";
import { Button, Card, CardHeader, EmptyState, ErrorState, ProgressBar, Skeleton, StatCard } from "@/components/ui";
import { ApiError, apiFetch } from "@/lib/api";
import { useApi } from "@/lib/hooks";
import { CHART_SERIES, useChartTheme } from "@/lib/theme";
import type { ReportsSummary } from "@/lib/types";
import { cn, formatDate, RISK_META } from "@/lib/utils";

function SectionLabel({ label, hint }: { label: string; hint?: string }) {
  return (
    <div className="mb-2.5 flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
      <h2 className="text-[10.5px] font-semibold uppercase tracking-[0.09em] text-muted">{label}</h2>
      {hint && <span className="text-[11px] text-faint">{hint}</span>}
    </div>
  );
}

export default function ReportsPage() {
  const { data, loading, error, reload } = useApi<ReportsSummary>("/reports/summary");
  const [running, setRunning] = useState(false);
  const chart = useChartTheme();

  async function runMonitoring() {
    setRunning(true);
    try {
      const res = await apiFetch<{ analyzed: number }>("/monitoring/run", { method: "POST" });
      toast.success(`Monitoring checked ${res.analyzed} project${res.analyzed === 1 ? "" : "s"} and refreshed alerts`);
      reload();
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : "Could not run monitoring.");
    } finally {
      setRunning(false);
    }
  }

  if (loading && !data) {
    return (
      <div>
        <PageHeader title="Reports" description="Portfolio status, risk distribution and deterministic findings." />
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
          {[0, 1, 2, 3].map((i) => (
            <Skeleton key={i} className="h-28" />
          ))}
        </div>
        <Skeleton className="mt-5 h-80" />
      </div>
    );
  }
  if (error) return <ErrorState message={error} onRetry={reload} />;
  if (!data) return null;

  const riskData = (["high", "medium", "low"] as const).map((level) => ({
    name: RISK_META[level].label,
    value: data.risk_distribution[level] || 0,
    color: level === "high" ? CHART_SERIES.danger : level === "medium" ? CHART_SERIES.warning : CHART_SERIES.success,
  }));
  const totalRisks = riskData.reduce((sum, r) => sum + r.value, 0);
  const workloadData = data.workload.map((w) => ({
    name: w.name.split(" ")[0],
    in_progress: w.in_progress,
    other: Math.max(0, w.open_tasks - w.in_progress - w.overdue),
    overdue: w.overdue,
  }));

  return (
    <div>
      <PageHeader
        title="Reports"
        description="Portfolio status, risk distribution and findings generated from stored task data."
        actions={
          <>
            <Link href="/ai">
              <Button variant="secondary">
                <Sparkles className="h-4 w-4 text-primary" /> Ask AI for a full report
              </Button>
            </Link>
            <Button onClick={runMonitoring} loading={running}>
              <RefreshCw className="h-4 w-4" /> Run monitoring now
            </Button>
          </>
        }
      />

      <div className="mb-5 flex flex-wrap items-center gap-x-5 gap-y-1.5 rounded-lg border border-border bg-subtle px-3.5 py-2.5 text-[11px] leading-snug text-muted">
        <span><strong className="font-semibold text-foreground-2">Metrics</strong> are counted from stored tasks.</span>
        <span><strong className="font-semibold text-foreground-2">Risk levels</strong> are calculated by the rules engine.</span>
        <span><strong className="font-semibold text-foreground-2">AI</strong> only explains results and recommends next steps.</span>
      </div>

      <SectionLabel label="Measured facts" hint="Counts from current workspace data" />
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <StatCard label="Projects" value={data.totals.projects} hint={`${data.totals.open} open tasks`} icon={<FolderKanban className="h-4 w-4" />} tone="primary" />
        <StatCard label="Completion" value={`${data.totals.completion_percentage}%`} hint={`${data.totals.completed} of ${data.totals.tasks} tasks done`} icon={<CheckCircle2 className="h-4 w-4" />} tone="success" />
        <StatCard label="Overdue tasks" value={data.totals.overdue} hint={data.totals.overdue > 0 ? "Past due date" : "Nothing past due"} icon={<TriangleAlert className="h-4 w-4" />} tone={data.totals.overdue ? "danger" : "success"} />
        <StatCard label="Blocked tasks" value={data.totals.blocked} hint={data.totals.blocked > 0 ? "Need unblocking" : "Nothing blocked"} icon={<ListTodo className="h-4 w-4" />} tone={data.totals.blocked ? "warning" : "success"} />
      </div>

      <div className="mt-6">
        <SectionLabel label="Rule-based calculations" hint="Deterministic outputs, no LLM involved" />
        <div className="grid grid-cols-1 gap-4 xl:grid-cols-3">
          <Card className="flex flex-col">
            <CardHeader title="Risk distribution" description="Active projects by calculated risk level" />
            <div className="flex flex-1 flex-col px-4 pb-4 pt-3">
              {totalRisks === 0 ? (
                <EmptyState title="No projects" className="border-0" />
              ) : (
                <>
                  <div className="relative">
                    <ResponsiveContainer width="100%" height={210}>
                      <PieChart>
                        <Pie data={riskData} dataKey="value" nameKey="name" innerRadius={58} outerRadius={86} paddingAngle={2} stroke="none" startAngle={90} endAngle={-270}>
                          {riskData.map((r) => (
                            <Cell key={r.name} fill={r.color} />
                          ))}
                        </Pie>
                        <Tooltip contentStyle={chart.tooltip} formatter={(v: number, n: string) => [`${v} project(s)`, n]} />
                      </PieChart>
                    </ResponsiveContainer>
                    <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center" aria-hidden="true">
                      <span className="text-[24px] font-semibold leading-none tracking-[-0.03em] text-foreground tabular-nums">{totalRisks}</span>
                      <span className="mt-1 text-[10.5px] font-medium uppercase tracking-[0.07em] text-muted">{totalRisks === 1 ? "Project" : "Projects"}</span>
                    </div>
                  </div>
                  <ul className="mt-3 divide-y divide-border/70 border-t border-border/70">
                    {riskData.map((r) => (
                      <li key={r.name} className="flex items-center justify-between gap-2 py-2 text-[11.5px]">
                        <span className="flex items-center gap-2 text-foreground-2">
                          <span className="h-2 w-2 rounded-full" style={{ backgroundColor: r.color }} />
                          {r.name}
                        </span>
                        <span className="font-semibold tabular-nums text-foreground">{r.value}</span>
                      </li>
                    ))}
                  </ul>
                </>
              )}
            </div>
          </Card>

          <Card className="xl:col-span-2">
            <CardHeader title="Completion by project" description="Completed tasks divided by total tasks in each project" />
            <div className="px-3 pb-4 pt-3">
              {data.projects.length === 0 ? (
                <EmptyState title="No projects" className="m-3 border-0" />
              ) : (
                <ResponsiveContainer width="100%" height={286}>
                  <BarChart data={data.projects} layout="vertical" margin={{ left: 4, right: 44, top: 4, bottom: 4 }}>
                    <CartesianGrid stroke={chart.grid} strokeDasharray="3 3" horizontal={false} />
                    <XAxis type="number" domain={[0, 100]} tickFormatter={(v) => `${v}%`} tick={{ fill: chart.tick, fontSize: 11 }} axisLine={false} tickLine={false} />
                    <YAxis type="category" dataKey="name" width={136} tick={{ fill: chart.label, fontSize: 12 }} axisLine={false} tickLine={false} />
                    <Tooltip contentStyle={chart.tooltip} cursor={chart.cursor} formatter={(v: number, _n, item: any) => [`${v}% (${item.payload.completed_tasks}/${item.payload.total_tasks} tasks)`, "Completion"]} />
                    <Bar dataKey="completion_percentage" radius={[0, 6, 6, 0]} barSize={16} background={{ fill: chart.track, radius: 6 }}>
                      {data.projects.map((p) => (
                        <Cell key={p.project_id} fill={p.color} />
                      ))}
                      <LabelList dataKey="completion_percentage" position="right" formatter={(v: number) => `${v}%`} fill={chart.tick} fontSize={11} />
                    </Bar>
                  </BarChart>
                </ResponsiveContainer>
              )}
            </div>
          </Card>
        </div>
      </div>

      <div className="mt-5 grid grid-cols-1 gap-4 xl:grid-cols-[minmax(0,1.75fr)_minmax(0,1fr)]">
        <Card>
          <CardHeader title="Projects" description="Open a project's health assessment for its full breakdown" />
          <div className="overflow-x-auto focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-primary/35" tabIndex={0} role="region" aria-label="Project risk table">
            <table className="w-full min-w-[640px] text-left">
              <thead>
                <tr className="border-b border-border bg-subtle/60 text-[10.5px] uppercase tracking-[0.07em] text-muted">
                  <th className="px-3 py-2.5 font-semibold">Project</th>
                  <th className="px-3 py-2.5 font-semibold">Progress</th>
                  <th className="px-3 py-2.5 text-right font-semibold">Tasks</th>
                  <th className="px-3 py-2.5 text-right font-semibold">Overdue</th>
                  <th className="px-3 py-2.5 font-semibold">Deadline</th>
                  <th className="px-3 py-2.5 font-semibold">Risk</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border/70">
                {data.projects.map((p) => (
                  <tr key={p.project_id} className="transition-colors hover:bg-surface-2/60">
                    <td className="px-3 py-3">
                      <Link href={`/projects/${p.project_id}?tab=health`} className="flex items-center gap-2 text-[12.5px] font-medium text-foreground hover:text-primary">
                        <span className="h-2.5 w-2.5 shrink-0 rounded-full" style={{ backgroundColor: p.color }} />
                        <span className="truncate">{p.name}</span>
                      </Link>
                    </td>
                    <td className="px-3 py-3">
                      <div className="flex items-center gap-2">
                        <ProgressBar value={p.completion_percentage} color={p.color} className="w-20" />
                        <span className="w-9 text-right text-[11.5px] font-medium tabular-nums text-foreground-2">{p.completion_percentage}%</span>
                      </div>
                    </td>
                    <td className="px-3 py-3 text-right text-xs tabular-nums text-muted">
                      {p.completed_tasks}/{p.total_tasks}
                    </td>
                    <td className={cn("px-3 py-3 text-right text-xs tabular-nums", p.overdue_tasks > 0 ? "font-semibold text-danger" : "text-muted")}>{p.overdue_tasks}</td>
                    <td className="whitespace-nowrap px-3 py-3 text-xs text-muted">
                      {p.due_date ? formatDate(p.due_date) : "—"}
                      {p.days_until_due !== null && <span className={cn("ml-1", p.days_until_due < 0 ? "font-medium text-danger" : "")}>({p.days_until_due < 0 ? `${Math.abs(p.days_until_due)}d late` : `${p.days_until_due}d`})</span>}
                    </td>
                    <td className="px-3 py-3">
                      <span title={typeof p.risk_score === "number" ? `Calculated risk score ${Math.round(p.risk_score)}/100` : undefined}>
                        <RiskBadge level={p.risk_level} />
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>

        <Card className="flex flex-col">
          <CardHeader title="Workload" description="Open tasks per member by state" />
          <div className="flex flex-1 flex-col px-3 pb-4 pt-3">
            <ResponsiveContainer width="100%" height={252}>
              <BarChart data={workloadData} margin={{ left: -16, right: 12, top: 4, bottom: 0 }}>
                <CartesianGrid stroke={chart.grid} strokeDasharray="3 3" vertical={false} />
                <XAxis dataKey="name" tick={{ fill: chart.tick, fontSize: 11 }} axisLine={false} tickLine={false} />
                <YAxis allowDecimals={false} tick={{ fill: chart.tick, fontSize: 11 }} axisLine={false} tickLine={false} />
                <Tooltip contentStyle={chart.tooltip} cursor={chart.cursor} />
                <Bar dataKey="in_progress" name="In progress" stackId="a" fill={CHART_SERIES.warning} barSize={20} />
                <Bar dataKey="other" name="Other open" stackId="a" fill={CHART_SERIES.primary} />
                <Bar dataKey="overdue" name="Overdue" stackId="a" fill={CHART_SERIES.danger} radius={[5, 5, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
            <div className="mt-auto flex flex-wrap items-center gap-x-3.5 gap-y-1.5 border-t border-border/70 px-1 pt-3 text-[10.5px] text-muted">
              <span className="inline-flex items-center gap-1.5"><span className="h-2 w-2 rounded-sm" style={{ backgroundColor: CHART_SERIES.warning }} /> In progress</span>
              <span className="inline-flex items-center gap-1.5"><span className="h-2 w-2 rounded-sm" style={{ backgroundColor: CHART_SERIES.primary }} /> Other open</span>
              <span className="inline-flex items-center gap-1.5"><span className="h-2 w-2 rounded-sm" style={{ backgroundColor: CHART_SERIES.danger }} /> Overdue</span>
            </div>
          </div>
        </Card>
      </div>

      <div className="mt-6">
        <SectionLabel label="Risk findings" hint="Deterministic checks with recommended next steps" />
        <Card>
          <CardHeader
            title={`Findings (${data.findings.length})`}
            description="Sorted by severity across all active projects. Open a finding's project to act on it."
            action={
              <div className="flex items-center gap-2">
                <SourceBadge source="rules" short />
                <BarChart3 className="h-4 w-4 text-muted" />
              </div>
            }
          />
          <div className="p-4">
            {data.findings.length === 0 ? (
              <EmptyState icon={<CheckCircle2 className="h-5 w-5 text-success" />} title="No findings" description="No risk findings across your projects right now." className="border-0" />
            ) : (
              <div className="grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-3">
                {data.findings.map((f, i) => (
                  <FindingCard key={i} finding={f} projectName={f.project_name} projectColor={f.project_color} projectId={f.project_id} />
                ))}
              </div>
            )}
          </div>
        </Card>
      </div>

      <p className="mt-4 text-[11.5px] leading-relaxed text-muted">{data.method_note} Generated {new Date(data.generated_at).toLocaleString("en-US")}.</p>
    </div>
  );
}
