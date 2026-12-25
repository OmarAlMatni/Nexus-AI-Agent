"use client";

import { useMemo, useState } from "react";
import { History, Search } from "lucide-react";
import { ActivityFeed } from "@/components/activity-feed";
import { PageHeader } from "@/components/page-header";
import { Card, CardHeader, ErrorState, Input, Select, Skeleton } from "@/components/ui";
import { useApi } from "@/lib/hooks";
import type { ActivityItem } from "@/lib/types";

const GROUPS: { value: string; label: string; prefix: string[] }[] = [
  { value: "all", label: "All events", prefix: [] },
  { value: "projects", label: "Projects", prefix: ["project."] },
  { value: "tasks", label: "Tasks & comments", prefix: ["task."] },
  { value: "ai", label: "AI proposals & decisions", prefix: ["agent."] },
  { value: "workspace", label: "Workspace", prefix: ["workspace."] },
];

export default function ActivityPage() {
  const { data, loading, error, reload } = useApi<ActivityItem[]>("/activity?limit=150");
  const [group, setGroup] = useState("all");
  const [search, setSearch] = useState("");

  const filtered = useMemo(() => {
    const list = data || [];
    const prefixes = GROUPS.find((g) => g.value === group)?.prefix || [];
    return list.filter((a) => {
      if (prefixes.length && !prefixes.some((p) => a.action.startsWith(p))) return false;
      if (search.trim() && !a.summary.toLowerCase().includes(search.trim().toLowerCase())) return false;
      return true;
    });
  }, [data, group, search]);

  return (
    <div>
      <PageHeader title="Activity history" description="Audit trail of project changes, task updates, AI proposals and human approval decisions." />
      <Card>
        <CardHeader
          title={`Events (${filtered.length})`}
          action={<History className="h-4 w-4 text-muted" />}
        />
        <div className="flex flex-col gap-2 border-b border-border/80 bg-surface-2/30 px-4 py-3 sm:flex-row">
          <div className="relative flex-1">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted" />
            <Input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search activity…" className="pl-8" aria-label="Search activity" />
          </div>
          <Select value={group} onChange={(e) => setGroup(e.target.value)} className="sm:w-56" aria-label="Filter event group">
            {GROUPS.map((g) => (
              <option key={g.value} value={g.value}>
                {g.label}
              </option>
            ))}
          </Select>
        </div>
        <div className="p-3 sm:p-4">
          {loading && !data ? (
            <div className="space-y-3">
              {[0, 1, 2, 3, 4].map((i) => (
                <Skeleton key={i} className="h-12" />
              ))}
            </div>
          ) : error ? (
            <ErrorState message={error} onRetry={reload} />
          ) : (
            <ActivityFeed items={filtered} />
          )}
        </div>
      </Card>
    </div>
  );
}
