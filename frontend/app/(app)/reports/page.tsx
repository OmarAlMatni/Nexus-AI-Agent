"use client";

import { useState } from "react";
import Link from "next/link";
import { toast } from "sonner";
import { Bar, BarChart, CartesianGrid, Cell, Legend, Pie, PieChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { BarChart3, CheckCircle2, FolderKanban, ListTodo, RefreshCw, Sparkles, TriangleAlert } from "lucide-react";
import { PageHeader } from "@/components/page-header";
import { FindingCard, RiskBadge } from "@/components/risk";
import { Button, Card, CardHeader, EmptyState, ErrorState, ProgressBar, Skeleton, StatCard } from "@/components/ui";
import { ApiError, apiFetch } from "@/lib/api";
import { useApi } from "@/lib/hooks";
import { CHART_SERIES, useChartTheme } from "@/lib/theme";
import type { ReportsSummary } from "@/lib/types";
import { cn, formatDate, RISK_META } from "@/lib/utils";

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
        <PageHeader title="Reports" description="Portfolio status, risk distribution and AI findings." />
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
        description="Portfolio status, risk distribution and findings. Generated from stored task data."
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

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <StatCard label="Projects" value={data.totals.projects} hint={`${data.totals.open} open tasks`} icon={<FolderKanban className="h-4 w-4" />} tone="primary" />
        <StatCard label="Completion" value={`${data.totals.completion_percentage}%`} hint={`${data.totals.completed} of ${data.totals.tasks} tasks done`} icon={<CheckCircle2 className="h-4 w-4" />} tone="success" />
        <StatCard label="Overdue tasks" value={data.totals.overdue} icon={<TriangleAlert className="h-4 w-4" />} tone={data.totals.overdue ? "danger" : "success"} />
        <StatCard label="Blocked tasks" value={data.totals.blocked} icon={<ListTodo className="h-4 w-4" />} tone={data.totals.blocked ? "warning" : "success"} />
      </div>

      <div className="mt-5 grid grid-cols-1 gap-4 lg:grid-cols-3">
        <Card>
          <CardHeader title="Risk distribution" description="Rule-based project risk levels" />
          <div className="p-3">
            {totalRisks === 0 ? (
              <EmptyState title="No projects" className="border-0" />
            ) : (
              <ResponsiveContainer width="100%" height={240}>
                <PieChart>
                  <Pie data={riskData} dataKey="value" nameKey="name" innerRadius={55} outerRadius={85} paddingAngle={3} stroke="none">
                    {riskData.map((r) => (
                      <Cell key={r.name} fill={r.color} />
                    ))}
                  </Pie>
                  <Tooltip contentStyle={chart.tooltip} formatter={(v: number, n: string) => [`${v} project(s)`, n]} />
                  <Legend formatter={(value) => <span style={{ color: chart.tick, fontSize: 12 }}>{value}</span>} />
                </PieChart>
              </ResponsiveContainer>
            )}
          </div>
        </Card>
        <Card className="lg:col-span-2">
          <CardHeader title="Completion by project" description="Calculated from tasks in each project" />
          <div className="px-3 pb-4 pt-2">
            {data.projects.length === 0 ? (
              <EmptyState title="No projects" className="m-3 border-0" />
            ) : (
              <ResponsiveContainer width="100%" height={240}>
                <BarChart data={data.projects} layout="vertical" margin={{ left: 8, right: 28, top: 4, bottom: 4 }}>
                  <CartesianGrid stroke={chart.grid} strokeDasharray="3 3" horizontal={false} />
                  <XAxis type="number" domain={[0, 100]} tickFormatter={(v) => `${v}%`} tick={{ fill: chart.tick, fontSize: 11 }} axisLine={false} tickLine={false} />
                  <YAxis type="category" dataKey="name" width={130} tick={{ fill: chart.label, fontSize: 12 }} axisLine={false} tickLine={false} />
                  <Tooltip contentStyle={chart.tooltip} cursor={chart.cursor} formatter={(v: number, _n, item: any) => [`${v}% (${item.payload.completed_tasks}/${item.payload.total_tasks})`, "Completion"]} />
                  <Bar dataKey="completion_percentage" radius={[0, 6, 6, 0]} barSize={16} background={{ fill: chart.track, radius: 6 }}>
                    {data.projects.map((p) => (
                      <Cell key={p.project_id} fill={p.color} />
                    ))}
                  </Bar>
                </BarChart>
              </ResponsiveContainer>
            )}
          </div>
        </Card>
      </div>

      <div className="mt-5 grid grid-cols-1 gap-4 lg:grid-cols-3">
        <Card className="lg:col-span-2">
          <CardHeader title="Projects" description="Click a project to open its health assessment" />
          <div className="overflow-x-auto">
            <table className="w-full min-w-[640px] text-left text-sm">
              <thead>
                <tr className="border-b border-border text-[11px] uppercase tracking-wide text-muted">
                  <th className="px-4 py-2.5 font-semibold">Project</th>
                  <th className="px-4 py-2.5 font-semibold">Progress</th>
                  <th className="px-4 py-2.5 font-semibold">Tasks</th>
                  <th className="px-4 py-2.5 font-semibold">Overdue</th>
                  <th className="px-4 py-2.5 font-semibold">Deadline</th>
                  <th className="px-4 py-2.5 font-semibold">Risk</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border/70">
                {data.projects.map((p) => (
                  <tr key={p.project_id} className="transition hover:bg-surface-2/40">
                    <td className="px-4 py-3">
                      <Link href={`/projects/${p.project_id}?tab=health`} className="flex items-center gap-2 font-medium hover:text-primary">
                        <span className="h-2.5 w-2.5 rounded-full" style={{ backgroundColor: p.color }} />
                        <span className="truncate">{p.name}</span>
                      </Link>
                    </td>
                    <td className="px-4 py-3">
                      <div className="flex items-center gap-2">
                        <ProgressBar value={p.completion_percentage} color={p.color} className="w-24" />
                        <span className="text-xs text-muted">{p.completion_percentage}%</span>
                      </div>
                    </td>
                    <td className="px-4 py-3 text-xs text-muted">
                      {p.completed_tasks}/{p.total_tasks}
                    </td>
                    <td className={cn("px-4 py-3 text-xs", p.overdue_tasks > 0 ? "font-medium text-danger" : "text-muted")}>{p.overdue_tasks}</td>
                    <td className="px-4 py-3 text-xs text-muted">
                      {p.due_date ? formatDate(p.due_date) : "—"}
                      {p.days_until_due !== null && <span className={cn("ml-1", p.days_until_due < 0 ? "text-danger" : "")}>({p.days_until_due < 0 ? `${Math.abs(p.days_until_due)}d late` : `${p.days_until_due}d`})</span>}
                    </td>
                    <td className="px-4 py-3">
                      <RiskBadge level={p.risk_level} score={p.risk_score} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>

        <Card>
          <CardHeader title="Workload" description="Open tasks per member" />
          <div className="p-3">
            <ResponsiveContainer width="100%" height={260}>
              <BarChart data={workloadData} margin={{ left: -20, right: 8, top: 4, bottom: 0 }}>
                <CartesianGrid stroke={chart.grid} strokeDasharray="3 3" vertical={false} />
                <XAxis dataKey="name" tick={{ fill: chart.tick, fontSize: 11 }} axisLine={false} tickLine={false} />
                <YAxis allowDecimals={false} tick={{ fill: chart.tick, fontSize: 11 }} axisLine={false} tickLine={false} />
                <Tooltip contentStyle={chart.tooltip} cursor={chart.cursor} />
                <Bar dataKey="in_progress" name="In progress" stackId="a" fill={CHART_SERIES.warning} barSize={20} />
                <Bar dataKey="other" name="Other open" stackId="a" fill={CHART_SERIES.primary} />
                <Bar dataKey="overdue" name="Overdue" stackId="a" fill={CHART_SERIES.danger} radius={[5, 5, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </Card>
      </div>

      <div className="mt-5">
        <Card>
          <CardHeader title={`Findings (${data.findings.length})`} description="Sorted by severity across all active projects" action={<BarChart3 className="h-4 w-4 text-muted" />} />
          <div className="p-4">
            {data.findings.length === 0 ? (
              <EmptyState icon={<CheckCircle2 className="h-5 w-5 text-success" />} title="No findings" description="No risk findings across your projects right now." className="border-0" />
            ) : (
              <div className="grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-3">
                {data.findings.map((f, i) => (
                  <FindingCard key={i} finding={f} projectName={f.project_name} projectColor={f.project_color} />
                ))}
              </div>
            )}
          </div>
        </Card>
      </div>

      <p className="mt-4 text-xs text-muted">{data.method_note} Generated {new Date(data.generated_at).toLocaleString("en-US")}.</p>
    </div>
  );
}
