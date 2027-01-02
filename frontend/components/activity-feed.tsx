import { Building2, FolderKanban, ListTodo, Sparkles } from "lucide-react";
import { Avatar, EmptyState } from "@/components/ui";
import type { ActivityItem } from "@/lib/types";
import { timeAgo } from "@/lib/utils";

function eventMeta(action: string) {
  if (action.startsWith("project.")) return { icon: FolderKanban, color: "rgb(var(--primary))", bg: "rgb(var(--primary) / 0.12)" };
  if (action.startsWith("task.")) return { icon: ListTodo, color: "rgb(var(--info))", bg: "rgb(var(--info) / 0.12)" };
  if (action.startsWith("agent.")) return { icon: Sparkles, color: "rgb(var(--warning))", bg: "rgb(var(--warning) / 0.14)" };
  if (action.startsWith("workspace.")) return { icon: Building2, color: "rgb(var(--muted))", bg: "rgb(var(--muted) / 0.12)" };
  return { icon: FolderKanban, color: "rgb(var(--muted))", bg: "rgb(var(--muted) / 0.12)" };
}

function dayKey(date: Date) {
  return `${date.getFullYear()}-${date.getMonth()}-${date.getDate()}`;
}

function dayLabel(date: Date) {
  const now = new Date();
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const target = new Date(date.getFullYear(), date.getMonth(), date.getDate());
  const diff = Math.round((today.getTime() - target.getTime()) / 86400000);
  if (diff === 0) return "Today";
  if (diff === 1) return "Yesterday";
  return target.toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric", year: target.getFullYear() !== today.getFullYear() ? "numeric" : undefined });
}

function humanizeAction(action: string) {
  return action.replace(/[._]/g, " ");
}

export function ActivityFeed({ items, compact = false }: { items: ActivityItem[]; compact?: boolean }) {
  if (!items || items.length === 0) {
    return <EmptyState title="No activity yet" description="Project and task changes, AI proposals and approval decisions appear here." />;
  }
  if (compact) {
    return (
      <ul>
        {items.map((item) => (
          <li key={item.id} className="flex items-start gap-2.5 border-b border-border/70 py-2 text-xs text-foreground-2 last:border-b-0">
            <Avatar name={item.actor_name || "Nexus AI"} color={item.actor_color || "rgb(var(--primary))"} size={20} />
            <span className="min-w-0 flex-1 leading-snug">{item.summary}</span>
            <span className="shrink-0 whitespace-nowrap pl-3 text-[11px] text-muted" title={item.action}>
              {timeAgo(item.created_at)}
            </span>
          </li>
        ))}
      </ul>
    );
  }

  const groups: { key: string; label: string; items: ActivityItem[] }[] = [];
  for (const item of items) {
    const date = new Date(item.created_at);
    const key = dayKey(date);
    let group = groups.find((g) => g.key === key);
    if (!group) {
      group = { key, label: dayLabel(date), items: [] };
      groups.push(group);
    }
    group.items.push(item);
  }

  return (
    <div className="space-y-5">
      {groups.map((group) => (
        <section key={group.key}>
          <div className="mb-2 flex items-center gap-2">
            <h3 className="text-[10.5px] font-semibold uppercase tracking-[0.08em] text-muted">{group.label}</h3>
            <span className="text-[11px] tabular-nums text-muted">{group.items.length}</span>
          </div>
          <ol className="ml-2.5 space-y-0 border-l border-border pl-5">
            {group.items.map((item) => {
              const meta = eventMeta(item.action);
              const Icon = meta.icon;
              return (
                <li key={item.id} className="group relative pb-4 pl-0.5 last:pb-0">
                  <span
                    className="absolute -left-[31px] top-0.5 flex h-[22px] w-[22px] items-center justify-center rounded-full border border-border bg-surface shadow-card"
                    style={{ color: meta.color }}
                    aria-hidden="true"
                  >
                    <Icon className="h-3 w-3" />
                  </span>
                  <div className="rounded-lg border border-transparent px-2.5 py-1.5 transition-colors group-hover:border-border group-hover:bg-subtle">
                    <p className="text-[12.5px] leading-relaxed text-foreground-2">{item.summary}</p>
                    <div className="mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-[10.5px] text-muted">
                      <span className="inline-flex items-center gap-1.5">
                        <Avatar name={item.actor_name || "Nexus AI"} color={item.actor_color || "rgb(var(--primary))"} size={16} />
                        <span className="font-medium text-foreground-2">{item.actor_name || "Nexus AI"}</span>
                        <span aria-hidden="true">·</span>
                        <span>{timeAgo(item.created_at)}</span>
                      </span>
                      <span aria-hidden="true" className="hidden sm:inline">·</span>
                      <span className="rounded bg-surface-2 px-1.5 py-px font-mono text-[9.5px] capitalize text-muted" title={item.action}>
                        {humanizeAction(item.action)}
                      </span>
                    </div>
                  </div>
                </li>
              );
            })}
          </ol>
        </section>
      ))}
    </div>
  );
}
