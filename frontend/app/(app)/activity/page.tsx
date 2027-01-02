"use client";

import { useMemo, useState } from "react";
import { History, Search, X } from "lucide-react";
import { ActivityFeed } from "@/components/activity-feed";
import { PageHeader } from "@/components/page-header";
import { Button, Card, CardHeader, ErrorState, Input, Skeleton } from "@/components/ui";
import { useApi } from "@/lib/hooks";
import type { ActivityItem } from "@/lib/types";
import { cn } from "@/lib/utils";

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

  const list = useMemo(() => data || [], [data]);

  const counts = useMemo(() => {
    const result: Record<string, number> = {};
    for (const g of GROUPS) {
      result[g.value] = g.prefix.length ? list.filter((a) => g.prefix.some((p) => a.action.startsWith(p))).length : list.length;
    }
    return result;
  }, [list]);

  const filtered = useMemo(() => {
    const prefixes = GROUPS.find((g) => g.value === group)?.prefix || [];
    const query = search.trim().toLowerCase();
    return list.filter((a) => {
      if (prefixes.length && !prefixes.some((p) => a.action.startsWith(p))) return false;
      if (query && !a.summary.toLowerCase().includes(query) && !a.action.toLowerCase().includes(query) && !(a.actor_name || "").toLowerCase().includes(query)) return false;
      return true;
    });
  }, [list, group, search]);

  const hasFilters = group !== "all" || search.trim() !== "";

  return (
    <div>
      <PageHeader
        title="Activity history"
        description="Audit trail of project changes, task updates, AI proposals and human approval decisions."
      />
      <Card>
        <CardHeader
          title={`Events (${filtered.length})`}
          description={hasFilters ? `Filtered from ${list.length} recorded events` : "Newest events first"}
          action={<History className="h-4 w-4 text-muted" />}
        />
        <div className="flex flex-col gap-3 border-b border-border bg-subtle/70 px-4 py-3.5">
          <div className="flex flex-col gap-2 sm:flex-row">
            <div className="relative flex-1">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted" />
              <Input
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search by event, action or actor…"
                className="pl-8"
                aria-label="Search activity"
              />
            </div>
            {hasFilters && (
              <Button
                variant="ghost"
                onClick={() => {
                  setSearch("");
                  setGroup("all");
                }}
                className="shrink-0"
              >
                <X className="h-3.5 w-3.5" /> Clear
              </Button>
            )}
          </div>
          <div className="-mx-1 flex items-center gap-1 overflow-x-auto px-1 pb-0.5" role="group" aria-label="Filter activity by area">
            {GROUPS.map((g) => (
              <button
                key={g.value}
                aria-pressed={group === g.value}
                onClick={() => setGroup(g.value)}
                className={cn(
                  "inline-flex h-7 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-lg border px-2.5 text-[11.5px] font-medium transition-colors",
                  group === g.value
                    ? "border-primary/35 bg-primary-muted text-primary"
                    : "border-border bg-surface text-muted hover:bg-surface-2 hover:text-foreground"
                )}
              >
                {g.label}
                <span className={cn("rounded px-1 py-px text-[10px] tabular-nums", group === g.value ? "bg-primary/15 font-semibold text-foreground" : "bg-surface-2")}>{counts[g.value]}</span>
              </button>
            ))}
          </div>
        </div>
        <div className="p-4 sm:p-5">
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
