import { Avatar, EmptyState } from "@/components/ui";
import type { ActivityItem } from "@/lib/types";
import { timeAgo } from "@/lib/utils";

export function ActivityFeed({ items, compact = false }: { items: ActivityItem[]; compact?: boolean }) {
  if (!items || items.length === 0) {
    return <EmptyState title="No activity yet" description="Project and task changes, AI proposals and approval decisions appear here." />;
  }
  return (
    <ul className={compact ? "divide-y divide-border/60" : "space-y-1"}>
      {items.map((item) => (
        <li key={item.id} className="flex items-start gap-3 rounded-xl px-2.5 py-2.5 transition-colors hover:bg-surface-2/60">
          <Avatar name={item.actor_name || "Nexus AI"} color={item.actor_color || "rgb(var(--primary))"} size={compact ? 26 : 30} />
          <div className="min-w-0 flex-1">
            <p className="text-sm leading-snug text-foreground/90">{item.summary}</p>
            <p className="mt-0.5 text-[11px] text-muted">
              {timeAgo(item.created_at)} · {item.action}
            </p>
          </div>
        </li>
      ))}
    </ul>
  );
}
