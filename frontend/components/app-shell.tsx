"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { toast } from "sonner";
import {
  BarChart3,
  Bell,
  Building2,
  CircleCheckBig,
  FolderKanban,
  History,
  LayoutDashboard,
  LogOut,
  Menu,
  Plus,
  Settings,
  Sparkles,
  X,
} from "lucide-react";
import { Logo } from "@/components/brand";
import { ThemeToggle } from "@/components/theme-toggle";
import { Avatar, Button, ChevronTrigger, Dialog, Dropdown, Field, Input, Textarea } from "@/components/ui";
import { apiFetch, ApiError } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { useApi } from "@/lib/hooks";
import { NOTIFICATIONS_CHANGED_EVENT, useReadNotifications } from "@/lib/notifications";
import { usePendingProposals } from "@/lib/proposals";
import { cn } from "@/lib/utils";
import type { NotificationItem, Workspace } from "@/lib/types";

const NAV = [
  { href: "/dashboard", label: "Overview", icon: LayoutDashboard },
  { href: "/projects", label: "Projects", icon: FolderKanban },
  { href: "/tasks", label: "My Tasks", icon: CircleCheckBig },
  { href: "/ai", label: "AI Assistant", icon: Sparkles },
  { href: "/reports", label: "Reports", icon: BarChart3 },
  { href: "/activity", label: "Activity", icon: History },
  { href: "/settings", label: "Settings", icon: Settings },
];

const CRUMBS: Record<string, string> = {
  dashboard: "Overview",
  projects: "Projects",
  tasks: "My Tasks",
  ai: "AI Assistant",
  reports: "Reports",
  activity: "Activity",
  notifications: "Notifications",
  settings: "Settings",
};

function breadcrumbs(pathname: string): { label: string; last: boolean }[] {
  const parts = (pathname || "").split("/").filter(Boolean);
  if (parts.length === 0) return [];
  const first = CRUMBS[parts[0]] || parts[0];
  if (parts[0] === "projects" && parts.length > 1) {
    return [
      { label: "Projects", last: false },
      { label: "Project", last: true },
    ];
  }
  if (parts.length === 1) return [{ label: first, last: true }];
  return [
    { label: first, last: false },
    { label: parts[1].replace(/[-_]/g, " ").replace(/^\w/, (c) => c.toUpperCase()), last: true },
  ];
}

export function AppShell({ children }: { children: React.ReactNode }) {
  const { user, workspaces, activeWorkspace, setActiveWorkspace, refreshMe, logout } = useAuth();
  const pathname = usePathname();
  const [mobileOpen, setMobileOpen] = useState(false);
  const [createOpen, setCreateOpen] = useState(false);
  const [wsName, setWsName] = useState("");
  const [wsDescription, setWsDescription] = useState("");
  const [wsError, setWsError] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const { count: pendingCount } = usePendingProposals();
  const notificationsFeed = useApi<NotificationItem[]>("/notifications", [pathname]);
  const { isRead } = useReadNotifications(user?.id);
  const unreadCount = (notificationsFeed.data || []).filter((n) => !isRead(n.id)).length;

  useEffect(() => {
    const refresh = () => notificationsFeed.reload();
    window.addEventListener(NOTIFICATIONS_CHANGED_EVENT, refresh);
    return () => window.removeEventListener(NOTIFICATIONS_CHANGED_EVENT, refresh);
  }, [notificationsFeed.reload]);

  async function createWorkspace(e: React.FormEvent) {
    e.preventDefault();
    if (wsName.trim().length < 2) {
      setWsError("Workspace name must have at least 2 characters.");
      return;
    }
    setCreating(true);
    setWsError(null);
    try {
      const created = await apiFetch<Workspace>("/workspaces", {
        method: "POST",
        body: { name: wsName.trim(), description: wsDescription.trim() || null },
      });
      await refreshMe();
      setActiveWorkspace(created.id);
      toast.success(`Workspace “${created.name}” created`);
      setCreateOpen(false);
      setWsName("");
      setWsDescription("");
    } catch (err) {
      setWsError(err instanceof ApiError ? err.message : "Could not create the workspace.");
    } finally {
      setCreating(false);
    }
  }

  function isActive(href: string) {
    return pathname === href || pathname.startsWith(`${href}/`);
  }

  const crumbs = breadcrumbs(pathname || "");

  const sidebar = (
    <div className="flex h-full flex-col">
      <div className="flex items-center justify-between px-4 pb-4 pt-5">
        <Link href="/dashboard" className="flex items-center gap-2.5" onClick={() => setMobileOpen(false)}>
          <Logo size={30} />
          <span className="leading-none">
            <span className="block text-[15px] font-semibold tracking-[-0.02em] text-foreground">Nexus</span>
            <span className="mt-1 block text-[10.5px] text-muted">AI Project Intelligence</span>
          </span>
        </Link>
        <button className="rounded-md p-1.5 text-muted hover:bg-surface-2 lg:hidden" onClick={() => setMobileOpen(false)} aria-label="Close navigation">
          <X className="h-4 w-4" />
        </button>
      </div>

      <div className="px-2.5 pb-4">
        <Dropdown
          width="w-64"
          trigger={
            <span className="flex w-full items-center gap-2 rounded-lg border border-border bg-surface px-2.5 py-2 text-left shadow-card transition-colors hover:border-border-strong">
              <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-md border border-border bg-surface-2 text-[11px] font-semibold text-foreground-2">
                {(activeWorkspace?.name || "N").slice(0, 1).toUpperCase()}
              </span>
              <ChevronTrigger>
                <span className="block truncate text-xs font-medium text-foreground">{activeWorkspace?.name || "Workspace"}</span>
                <span className="block truncate text-[10.5px] text-muted">
                  {workspaces.length} workspace{workspaces.length === 1 ? "" : "s"}
                </span>
              </ChevronTrigger>
            </span>
          }
          items={[
            ...workspaces.map((w) => ({
              label: w.name,
              sublabel: w.slug,
              active: w.id === activeWorkspace?.id,
              icon: <Building2 className="h-4 w-4" />,
              onClick: () => {
                setActiveWorkspace(w.id);
                toast.success(`Switched to ${w.name}`);
              },
            })),
            {
              label: "Create workspace",
              icon: <Plus className="h-4 w-4" />,
              onClick: () => setCreateOpen(true),
            },
          ]}
        />
      </div>

      <p className="px-4 pb-2 pt-1 text-[10.5px] font-semibold uppercase tracking-[0.09em] text-muted">Workspace</p>
      <nav className="flex flex-1 flex-col gap-0.5 overflow-y-auto px-2" aria-label="Main navigation">
        {NAV.map((item) => {
          const Icon = item.icon;
          const active = isActive(item.href);
          return (
            <Link
              key={item.href}
              href={item.href}
              onClick={() => setMobileOpen(false)}
              aria-current={active ? "page" : undefined}
              className={cn(
                "relative flex items-center gap-2.5 rounded-lg px-2.5 py-2 text-[13px] font-medium transition-colors",
                active ? "bg-primary-muted font-semibold text-primary" : "text-muted hover:bg-surface-2 hover:text-foreground"
              )}
            >
              {active && <span className="absolute inset-y-1.5 left-0 w-[2px] rounded-full bg-primary" aria-hidden="true" />}
              <Icon className="h-[15px] w-[15px] shrink-0" strokeWidth={1.7} />
              <span className="flex-1">{item.label}</span>
              {item.href === "/ai" && pendingCount > 0 && (
                <span
                  className="ml-auto inline-flex h-4 min-w-4 items-center justify-center rounded bg-warning/15 px-1 text-[10px] font-semibold leading-none text-warning"
                  title={`${pendingCount} pending approval${pendingCount === 1 ? "" : "s"}`}
                >
                  {pendingCount}
                </span>
              )}
            </Link>
          );
        })}
      </nav>

      <div className="border-t border-border px-3 py-3">
        <div className="flex items-center gap-1.5">
          <div className="min-w-0 flex-1">
            <Dropdown
              align="left"
              width="w-64"
              trigger={
                <span className="flex w-full items-center gap-2 rounded-lg px-1.5 py-1.5 text-left transition-colors hover:bg-surface-2">
                  <Avatar name={user?.full_name} color={user?.avatar_color} size={28} />
                  <span className="min-w-0 flex-1 text-left">
                    <span className="block truncate text-xs font-medium text-foreground">{user?.full_name}</span>
                    <span className="block truncate text-[10.5px] text-muted">{user?.email}</span>
                  </span>
                </span>
              }
              header={
                <div className="flex items-center gap-2.5">
                  <Avatar name={user?.full_name} color={user?.avatar_color} size={34} />
                  <div className="min-w-0">
                    <p className="truncate text-[13px] font-medium">{user?.full_name}</p>
                    <p className="truncate text-xs text-muted">{user?.email}</p>
                  </div>
                </div>
              }
              items={[
                { label: "Workspace settings", icon: <Settings className="h-4 w-4" />, onClick: () => (window.location.href = "/settings") },
                { label: "Sign out", icon: <LogOut className="h-4 w-4" />, danger: true, onClick: logout },
              ]}
            />
          </div>
          <button
            type="button"
            onClick={logout}
            className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-border bg-surface text-muted transition-colors duration-150 hover:border-border-strong hover:bg-surface-2 hover:text-danger"
            aria-label="Sign out"
            title="Sign out"
          >
            <LogOut className="h-[15px] w-[15px]" />
          </button>
        </div>
      </div>
    </div>
  );

  return (
    <div className="min-h-screen">
      {/* Desktop sidebar */}
      <aside className="fixed inset-y-0 left-0 z-30 hidden w-[240px] border-r border-border bg-subtle lg:block">{sidebar}</aside>

      {/* Mobile drawer */}
      {mobileOpen && (
        <div className="fixed inset-0 z-50 lg:hidden">
          <div className="absolute inset-0 bg-black/45" onClick={() => setMobileOpen(false)} />
          <aside className="absolute inset-y-0 left-0 w-64 max-w-[85vw] animate-fade-in border-r border-border bg-subtle">{sidebar}</aside>
        </div>
      )}

      {/* Top bar */}
      <header className="fixed inset-x-0 top-0 z-20 flex h-14 items-center gap-2.5 border-b border-border bg-background/85 px-4 backdrop-blur-md sm:px-6 lg:left-[240px] lg:px-8">
        <button onClick={() => setMobileOpen(true)} className="rounded-md p-1.5 text-muted hover:bg-surface-2 hover:text-foreground lg:hidden" aria-label="Open navigation">
          <Menu className="h-[18px] w-[18px]" />
        </button>
        <Link href="/dashboard" className="flex items-center gap-2 lg:hidden">
          <Logo size={24} />
          <span className="text-[15px] font-semibold tracking-[-0.02em]">Nexus</span>
        </Link>
        <nav aria-label="Breadcrumb" className="hidden min-w-0 items-center gap-1.5 text-xs text-muted lg:flex">
          {crumbs.map((c, i) => (
            <span key={i} className="flex min-w-0 items-center gap-1.5">
              {i > 0 && <span aria-hidden="true" className="text-muted">/</span>}
              <span className={cn("truncate", c.last ? "font-medium text-foreground" : "text-muted")}>{c.label}</span>
            </span>
          ))}
        </nav>
        <span className="ml-auto flex items-center gap-2">
          <ThemeToggle />
          <Link
            href="/notifications"
            aria-label={`Notifications, ${unreadCount} unread, ${pendingCount} pending approvals`}
            title={pendingCount > 0 ? `Notifications · ${pendingCount} pending approval${pendingCount === 1 ? "" : "s"}` : "Notifications"}
            className="relative inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-border bg-surface text-muted transition-colors duration-150 hover:border-border-strong hover:bg-surface-2 hover:text-foreground"
          >
            <Bell className="h-[15px] w-[15px]" />
            {unreadCount > 0 && (
              <span className="absolute -right-1.5 -top-1.5 flex h-[15px] min-w-[15px] items-center justify-center rounded-full border-2 border-background bg-danger px-0.5 text-[9px] font-semibold leading-none text-on-accent">
                {unreadCount > 9 ? "9+" : unreadCount}
              </span>
            )}
            {pendingCount > 0 && (
              <span
                className="absolute -bottom-1.5 -left-1.5 flex h-[15px] min-w-[15px] items-center justify-center rounded-full border-2 border-background bg-warning px-0.5 text-[9px] font-semibold leading-none text-on-accent"
                title={`${pendingCount} pending approval${pendingCount === 1 ? "" : "s"}`}
              >
                {pendingCount > 9 ? "9+" : pendingCount}
              </span>
            )}
          </Link>
          <Avatar name={user?.full_name} color={user?.avatar_color} size={28} />
        </span>
      </header>

      <div className="pt-14 lg:pl-[240px]">
        <main className="mx-auto w-full max-w-[1360px] px-4 pb-12 pt-8 sm:px-6 lg:px-8">{children}</main>
      </div>

      <Dialog
        open={createOpen}
        onClose={() => setCreateOpen(false)}
        title="Create workspace"
        description="A separate space for projects, tasks and AI conversations."
        footer={
          <>
            <Button variant="ghost" onClick={() => setCreateOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" form="create-workspace-form" loading={creating}>
              Create workspace
            </Button>
          </>
        }
      >
        <form id="create-workspace-form" onSubmit={createWorkspace} className="space-y-4">
          <Field label="Name" htmlFor="ws-name" error={wsError}>
            <Input id="ws-name" value={wsName} onChange={(e) => setWsName(e.target.value)} placeholder="Product Team" maxLength={120} />
          </Field>
          <Field label="Description" htmlFor="ws-desc" hint="Optional">
            <Textarea id="ws-desc" value={wsDescription} onChange={(e) => setWsDescription(e.target.value)} placeholder="What does this workspace manage?" maxLength={500} />
          </Field>
        </form>
      </Dialog>
    </div>
  );
}
