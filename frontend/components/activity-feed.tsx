import { Avatar, EmptyState } from "@/components/ui";
import type { ActivityItem } from "@/lib/types";
import { timeAgo } from "@/lib/utils";

export function ActivityFeed({ items, compact = false }: { items: ActivityItem[]; compact?: boolean }) {
  if (!items || items.length === 0) {
    return <EmptyState title="No activity yet" description="Project and task changes, AI proposals and approval decisions appear here." />;
  }
  if (compact) {
    return (
      <ul>
        {items.map((item) => (
          <li key={item.id} className="flex items-start gap-2.5 border-b border-surface-3 py-[7px] text-xs text-foreground-2 last:border-b-0">
            <Avatar name={item.actor_name || "Nexus AI"} color={item.actor_color || "rgb(var(--primary))"} size={20} />
            <span className="min-w-0 flex-1 leading-snug">{item.summary}</span>
            <span className="shrink-0 whitespace-nowrap pl-3 text-[11px] text-faint" title={item.action}>
              {timeAgo(item.created_at)}
            </span>
          </li>
        ))}
      </ul>
    );
  }
  return (
    <ul className="space-y-0.5">
      {items.map((item) => (
        <li key={item.id} className="flex items-start gap-2.5 rounded-lg px-2 py-2 transition-colors hover:bg-surface-2/60">
          <Avatar name={item.actor_name || "Nexus AI"} color={item.actor_color || "rgb(var(--primary))"} size={24} />
          <div className="min-w-0 flex-1">
            <p className="text-[12.5px] leading-snug text-foreground-2">{item.summary}</p>
            <p className="mt-0.5 text-[11px] text-muted">
              {timeAgo(item.created_at)} · {item.action}
            </p>
          </div>
        </li>
      ))}
    </ul>
  );
}
