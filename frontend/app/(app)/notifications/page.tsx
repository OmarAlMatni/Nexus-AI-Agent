"use client";

import { useState } from "react";
import Link from "next/link";
import { toast } from "sonner";
import {
  Bell,
  CalendarClock,
  Check,
  CheckCheck,
  CircleCheckBig,
  Clock,
  Mail,
  Sparkles,
  TriangleAlert,
  X,
} from "lucide-react";
import { PageHeader } from "@/components/page-header";
import { Badge, Button, Card, CardHeader, Skeleton } from "@/components/ui";
import { ApiError, apiFetch } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { useApi } from "@/lib/hooks";
import { notifyNotificationsChanged, useReadNotifications } from "@/lib/notifications";
import type { NotificationItem, NotificationType } from "@/lib/types";
import { cn, timeAgo } from "@/lib/utils";

const TYPE_STYLE: Record<NotificationType, { label: string; icon: typeof Bell; color: string; bg: string }> = {
  invitation: { label: "Invitation", icon: Mail, color: "rgb(var(--warning))", bg: "rgb(var(--warning) / 0.14)" },
  alert: { label: "Alert", icon: TriangleAlert, color: "rgb(var(--danger))", bg: "rgb(var(--danger) / 0.14)" },
  task_deadline: { label: "Task deadline", icon: Clock, color: "rgb(var(--warning))", bg: "rgb(var(--warning) / 0.14)" },
  project_deadline: { label: "Project deadline", icon: CalendarClock, color: "rgb(var(--warning))", bg: "rgb(var(--warning) / 0.14)" },
  agent_task: { label: "AI project manager", icon: Sparkles, color: "rgb(var(--primary))", bg: "rgb(var(--primary) / 0.14)" },
  project_completed: { label: "Project completed", icon: CircleCheckBig, color: "rgb(var(--success))", bg: "rgb(var(--success) / 0.14)" },
};

export default function NotificationsPage() {
  const { user, refreshMe } = useAuth();
  const { data: notifications, loading, reload } = useApi<NotificationItem[]>("/notifications");
  const { isRead, markRead, markAllRead } = useReadNotifications(user?.id);
  const [respondingId, setRespondingId] = useState<string | null>(null);

  const items = [...(notifications || [])].sort((a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime());
  const unread = items.filter((n) => !isRead(n.id));
  const invitations = items.filter((n) => n.type === "invitation" && n.invitation_id);
  const otherItems = items.filter((n) => n.type !== "invitation");

  async function respond(inv: NotificationItem, decision: "accept" | "decline") {
    if (!inv.invitation_id) return;
    setRespondingId(inv.id);
    try {
      await apiFetch(`/workspaces/invitations/${inv.invitation_id}/${decision}`, { method: "POST" });
      markRead(inv.id);
      if (decision === "accept") {
        await refreshMe();
        toast.success(`You joined ${inv.workspace_name || "the workspace"}. Switch to it from the workspace menu.`);
      } else {
        toast.success("Invitation declined");
      }
      reload();
      notifyNotificationsChanged();
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : "Could not respond to the invitation.");
    } finally {
      setRespondingId(null);
    }
  }

  return (
    <div>
      <PageHeader
        title="Notifications"
        description="Workspace invitations, project alerts, deadline reminders, AI-assigned tasks and completed projects."
        actions={
          <Button variant="outline" onClick={() => markAllRead(items.map((n) => n.id))} disabled={unread.length === 0}>
            <CheckCheck className="h-4 w-4" /> Mark all as read
          </Button>
        }
      />

      {invitations.length > 0 && (
        <Card className="mb-4">
          <CardHeader
            title={
              <span className="flex items-center gap-2">
                <Mail className="h-4 w-4 text-warning" /> Invitation requests
                <Badge color="rgb(var(--warning))" bg="rgb(var(--warning) / 0.14)">
                  {invitations.length} waiting
                </Badge>
              </span>
            }
            description="Accept a request to join a workspace. Only then can an owner or admin add you to its projects."
          />
          <ul className="divide-y divide-border/60 p-3">
            {invitations.map((inv) => (
              <li
                key={inv.id}
                className={cn(
                  "flex flex-col gap-3 rounded-xl px-2 py-3 sm:flex-row sm:items-center",
                  !isRead(inv.id) && "bg-primary/[0.04]"
                )}
              >
                <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-warning/15 text-warning">
                  <Mail className="h-4 w-4" />
                </span>
                <div className="min-w-0 flex-1">
                  <p className="flex items-center gap-2 truncate text-sm font-medium">
                    {inv.title}
                    {!isRead(inv.id) && <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-primary" aria-label="Unread" />}
                  </p>
                  <p className="text-[11px] text-muted">
                    {inv.message} · {timeAgo(inv.created_at)}
                  </p>
                </div>
                <div className="flex shrink-0 items-center gap-2">
                  <Button size="sm" onClick={() => respond(inv, "accept")} loading={respondingId === inv.id}>
                    <Check className="h-3.5 w-3.5" /> Accept
                  </Button>
                  <Button variant="outline" size="sm" onClick={() => respond(inv, "decline")} disabled={respondingId === inv.id}>
                    <X className="h-3.5 w-3.5" /> Decline
                  </Button>
                </div>
              </li>
            ))}
          </ul>
        </Card>
      )}

      <Card>
        <CardHeader
          title={
            <span className="flex items-center gap-2">
              <Bell className="h-4 w-4 text-muted" /> All notifications
              {unread.length > 0 && (
                <Badge color="rgb(var(--primary))" bg="rgb(var(--primary) / 0.14)">
                  {unread.length} unread
                </Badge>
              )}
            </span>
          }
          description="Alerts and reminders from your active workspace."
        />
        <div className="p-3">
          {loading && !notifications ? (
            <Skeleton className="h-32" />
          ) : otherItems.length === 0 ? (
            <div className="flex flex-col items-center gap-2 px-4 py-10 text-center">
              <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-surface-2 text-muted">
                <Bell className="h-5 w-5" />
              </span>
              <p className="text-sm font-medium">{invitations.length > 0 ? "No project alerts yet" : "You are all caught up"}</p>
              <p className="max-w-sm text-xs text-muted">
                Project alerts, deadline reminders, AI task assignments and completed projects will appear here.
              </p>
            </div>
          ) : (
            <ul className="divide-y divide-border/60">
              {otherItems.map((item) => {
                const meta = TYPE_STYLE[item.type] || TYPE_STYLE.agent_task;
                const Icon = meta.icon;
                const read = isRead(item.id);
                return (
                  <li key={item.id}>
                    <Link
                      href={item.link}
                      onClick={() => markRead(item.id)}
                      className={cn(
                        "flex items-start gap-3 rounded-xl px-2 py-3 transition-colors hover:bg-surface-2/60",
                        !read && "bg-primary/[0.04]"
                      )}
                    >
                      <span
                        className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl"
                        style={{ color: meta.color, backgroundColor: meta.bg }}
                      >
                        <Icon className="h-4 w-4" />
                      </span>
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <p className="text-sm font-medium">{item.title}</p>
                          <Badge color={meta.color} bg={meta.bg}>
                            {meta.label}
                          </Badge>
                          {!read && <span className="h-1.5 w-1.5 rounded-full bg-primary" aria-label="Unread" />}
                        </div>
                        <p className="mt-0.5 text-xs leading-relaxed text-muted">{item.message}</p>
                        <p className="mt-1 text-[11px] text-muted/80">{timeAgo(item.created_at)}</p>
                      </div>
                    </Link>
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      </Card>
    </div>
  );
}
