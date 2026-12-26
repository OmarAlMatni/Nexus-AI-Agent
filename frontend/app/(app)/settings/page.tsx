"use client";

import { useEffect, useState } from "react";
import { toast } from "sonner";
import { Bot, Building2, Check, LogOut, Mail, Save, Shield, User as UserIcon, UserMinus, UserPlus, X } from "lucide-react";
import { PageHeader } from "@/components/page-header";
import { Avatar, Badge, Button, Card, CardHeader, Field, Input, Skeleton, Textarea } from "@/components/ui";
import { ApiError, apiFetch } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { useApi } from "@/lib/hooks";
import { notifyNotificationsChanged } from "@/lib/notifications";
import { usePendingProposals } from "@/lib/proposals";
import type { AgentConfig, Workspace, WorkspaceInvitation, WorkspaceMember } from "@/lib/types";
import { formatDate, timeAgo } from "@/lib/utils";

export default function SettingsPage() {
  const { user, activeWorkspace, refreshMe, logout } = useAuth();
  const { data: members, loading: membersLoading, reload: reloadMembers, setData: setMembers } = useApi<WorkspaceMember[]>("/workspaces/members");
  const { data: invitations, reload: reloadInvitations, setData: setInvitations } = useApi<WorkspaceInvitation[]>("/workspaces/invitations");
  const { data: myInvitations, loading: myInvitationsLoading, reload: reloadMyInvitations } = useApi<WorkspaceInvitation[]>("/workspaces/invitations/me");
  const { data: config } = useApi<AgentConfig>("/ai/config");
  const { count: pendingProposalCount } = usePendingProposals();
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [removingId, setRemovingId] = useState<string | null>(null);
  const [roleChangingId, setRoleChangingId] = useState<string | null>(null);
  const [addEmail, setAddEmail] = useState("");
  const [adding, setAdding] = useState(false);
  const [addError, setAddError] = useState<string | null>(null);
  const [respondingId, setRespondingId] = useState<string | null>(null);

  useEffect(() => {
    setName(activeWorkspace?.name || "");
    setDescription(activeWorkspace?.description || "");
  }, [activeWorkspace]);

  const myRole = members?.find((m) => m.user_id === user?.id)?.role || "member";
  const canEdit = myRole === "owner" || myRole === "admin";

  async function saveWorkspace(e: React.FormEvent) {
    e.preventDefault();
    if (name.trim().length < 2) {
      setError("Workspace name must have at least 2 characters.");
      return;
    }
    setSaving(true);
    setError(null);
    try {
      await apiFetch<Workspace>("/workspaces", { method: "PATCH", body: { name: name.trim(), description: description.trim() || null } });
      await refreshMe();
      toast.success("Workspace settings saved");
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Could not save the workspace.");
    } finally {
      setSaving(false);
    }
  }

  async function addMember(e: React.FormEvent) {
    e.preventDefault();
    const email = addEmail.trim().toLowerCase();
    if (!email) {
      setAddError("Enter the email address of the person to add.");
      return;
    }
    setAdding(true);
    setAddError(null);
    try {
      const inv = await apiFetch<WorkspaceInvitation>("/workspaces/members", { method: "POST", body: { email } });
      setInvitations((prev) => [inv, ...(prev || [])]);
      setAddEmail("");
      toast.success(`Invitation sent to ${inv.email}. Waiting for approval.`);
      reloadInvitations();
    } catch (err) {
      setAddError(err instanceof ApiError ? err.message : "Could not send the invitation.");
    } finally {
      setAdding(false);
    }
  }

  async function respondToInvitation(inv: WorkspaceInvitation, decision: "accept" | "decline") {
    setRespondingId(inv.id);
    try {
      await apiFetch<WorkspaceInvitation>(`/workspaces/invitations/${inv.id}/${decision}`, { method: "POST" });
      if (decision === "accept") {
        await refreshMe();
        toast.success(`You joined ${inv.workspace_name}. Switch to it from the workspace menu.`);
        reloadMembers();
        reloadInvitations();
      } else {
        toast.success("Invitation declined");
      }
      reloadMyInvitations();
      notifyNotificationsChanged();
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : "Could not respond to the invitation.");
    } finally {
      setRespondingId(null);
    }
  }

  async function changeRole(member: WorkspaceMember, role: "admin" | "member") {
    setRoleChangingId(member.user_id);
    try {
      const updated = await apiFetch<WorkspaceMember>(`/workspaces/members/${member.user_id}/role`, { method: "PATCH", body: { role } });
      setMembers((prev) => (prev || []).map((m) => (m.user_id === updated.user_id ? updated : m)));
      toast.success(`${member.full_name} is now ${role === "admin" ? "an admin" : "a member"}`);
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : "Could not change the member role.");
    } finally {
      setRoleChangingId(null);
    }
  }

  async function removeMember(member: WorkspaceMember) {
    setRemovingId(member.user_id);
    try {
      await apiFetch(`/workspaces/members/${member.user_id}`, { method: "DELETE" });
      setMembers((members || []).filter((m) => m.user_id !== member.user_id));
      toast.success(`${member.full_name} removed from the workspace`);
      reloadMembers();
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : "Could not remove the member.");
    } finally {
      setRemovingId(null);
    }
  }

  return (
    <div>
      <PageHeader title="Workspace settings" description="Manage the active workspace, members, your profile and the AI assistant." />

      <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
        {!myInvitationsLoading && myInvitations && myInvitations.length > 0 && (
          <Card className="xl:col-span-2">
            <CardHeader
              title={
                <span className="flex items-center gap-2">
                  <Mail className="h-4 w-4 text-warning" /> Invitations for you
                </span>
              }
              description="These workspaces invite you to join. You become a member only after you accept."
              action={<Badge color="rgb(var(--warning))" bg="rgb(var(--warning) / 0.14)">{myInvitations.length} waiting</Badge>}
            />
            <ul className="divide-y divide-border/60 p-3">
              {myInvitations.map((inv) => (
                <li key={inv.id} className="flex flex-col gap-3 px-2 py-3 sm:flex-row sm:items-center">
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-medium">{inv.workspace_name}</p>
                    <p className="truncate text-[11px] text-muted">
                      {inv.invited_by_name ? `Invited by ${inv.invited_by_name}` : `Invitation for ${inv.email}`} · {timeAgo(inv.created_at)}
                    </p>
                  </div>
                  <div className="flex shrink-0 items-center gap-2">
                    <Button size="sm" onClick={() => respondToInvitation(inv, "accept")} loading={respondingId === inv.id}>
                      <Check className="h-3.5 w-3.5" /> Accept
                    </Button>
                    <Button variant="outline" size="sm" onClick={() => respondToInvitation(inv, "decline")} disabled={respondingId === inv.id}>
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
                <Building2 className="h-4 w-4 text-muted" /> Workspace
              </span>
            }
            description={activeWorkspace ? `${activeWorkspace.slug} · created ${formatDate(activeWorkspace.created_at, { withYear: true })}` : undefined}
            action={<Badge color="rgb(var(--info))" bg="rgb(var(--info) / 0.14)">Your role: {myRole}</Badge>}
          />
          <form onSubmit={saveWorkspace} className="space-y-4 p-5">
            {error && (
              <div role="alert" className="rounded-lg border border-danger/30 bg-danger/10 px-3 py-2 text-sm text-danger">
                {error}
              </div>
            )}
            <Field label="Workspace name" htmlFor="ws-name" error={!canEdit ? "Only owners and admins can change workspace settings." : undefined}>
              <Input id="ws-name" value={name} onChange={(e) => setName(e.target.value)} disabled={!canEdit} maxLength={120} />
            </Field>
            <Field label="Description" htmlFor="ws-desc">
              <Textarea id="ws-desc" value={description} onChange={(e) => setDescription(e.target.value)} disabled={!canEdit} maxLength={500} placeholder="What does this workspace manage?" />
            </Field>
            <Button type="submit" loading={saving} disabled={!canEdit}>
              <Save className="h-4 w-4" /> Save changes
            </Button>
          </form>
        </Card>

        <Card>
          <CardHeader
            title={
              <span className="flex items-center gap-2">
                <UserIcon className="h-4 w-4 text-muted" /> Profile
              </span>
            }
            description="Signed-in account"
          />
          <div className="space-y-4 p-5">
            <div className="flex items-center gap-3">
              <Avatar name={user?.full_name} color={user?.avatar_color} size={44} />
              <div className="min-w-0">
                <p className="truncate text-sm font-semibold">{user?.full_name}</p>
                <p className="truncate text-xs text-muted">{user?.email}</p>
              </div>
            </div>
            <p className="text-xs leading-relaxed text-muted">
              Passwords are stored as bcrypt hashes. API access uses short-lived bearer tokens stored in this browser; API keys never reach the frontend.
            </p>
            <Button variant="outline" onClick={logout}>
              <LogOut className="h-4 w-4" /> Sign out
            </Button>
          </div>
        </Card>

        <Card>
          <CardHeader
            title={
              <span className="flex items-center gap-2">
                <Bot className="h-4 w-4 text-muted" /> AI project manager
              </span>
            }
            description="Agent configuration for this deployment"
          />
          <div className="space-y-3 p-5 text-sm">
            {!config ? (
              <Skeleton className="h-28" />
            ) : (
              <>
                <div className="flex flex-wrap items-center gap-2">
                  <Badge color={config.llm_enabled ? "rgb(var(--success))" : "rgb(var(--warning))"} bg={config.llm_enabled ? "rgb(var(--success) / 0.14)" : "rgb(var(--warning) / 0.14)"} dot>
                    {config.llm_enabled ? `LLM mode · ${config.model}` : "Offline rule-based mode"}
                  </Badge>
                </div>
                <p className="text-xs leading-relaxed text-muted">
                  {config.llm_enabled
                    ? "Gemini is connected. The LangGraph agent uses LLM intent classification, tool planning and response writing. Project facts still come only from tools, and every consequential action needs your approval."
                    : "No Gemini key is configured on the backend, so the agent runs in its documented offline mode: intent, tool selection and answers come from deterministic rules over real database data. Set GEMINI_API_KEY on the backend and restart it to enable the LLM."}
                </p>
                <div className="flex items-center justify-between gap-3 rounded-xl border border-border/80 bg-surface-2/50 px-3.5 py-2.5 text-xs">
                  <span className="text-muted">AI proposals waiting for approval</span>
                  <Badge
                    color={pendingProposalCount > 0 ? "rgb(var(--warning))" : "rgb(var(--muted))"}
                    bg={pendingProposalCount > 0 ? "rgb(var(--warning) / 0.14)" : "rgb(var(--muted) / 0.14)"}
                  >
                    {pendingProposalCount}
                  </Badge>
                </div>
                <div className="rounded-xl border border-border/80 bg-surface-2/50 px-3.5 py-2.5 text-xs">
                  <p className="font-medium text-foreground">Human approval is always required</p>
                  <p className="mt-1 text-muted">create_task and update_task only create proposals. Nothing changes in the database until you approve, and approvals expire automatically after 24 hours.</p>
                </div>
              </>
            )}
          </div>
        </Card>

        <Card>
          <CardHeader
            title={
              <span className="flex items-center gap-2">
                <Shield className="h-4 w-4 text-muted" /> Members ({members?.length || 0})
              </span>
            }
            description="People with access to this workspace. Only the owner can change roles."
          />
          <div className="p-3">
            {canEdit && (
              <form onSubmit={addMember} className="mb-2 rounded-xl border border-border/70 bg-surface-2/40 p-3">
                <label htmlFor="add-member-email" className="text-xs font-medium text-muted">
                  Add member by email
                </label>
                <div className="mt-1.5 flex flex-col gap-2 sm:flex-row">
                  <Input
                    id="add-member-email"
                    type="email"
                    value={addEmail}
                    onChange={(e) => {
                      setAddEmail(e.target.value);
                      if (addError) setAddError(null);
                    }}
                    placeholder="teammate@example.com"
                    autoComplete="off"
                    className="flex-1"
                  />
                  <Button type="submit" variant="secondary" loading={adding}>
                    <UserPlus className="h-4 w-4" /> Add member
                  </Button>
                </div>
                {addError && (
                  <p role="alert" className="mt-2 text-xs text-danger">
                    {addError}
                  </p>
                )}
                <p className="mt-2 text-[11px] text-muted">
                  The person must already have a Nexus account. They become a member only after they accept the invitation.
                </p>
              </form>
            )}
            {invitations && invitations.length > 0 && (
              <div className="mb-2 rounded-xl border border-warning/30 bg-warning/10 p-3">
                <p className="flex items-center gap-1.5 text-xs font-semibold text-warning">
                  <Mail className="h-3.5 w-3.5" /> Waiting for approval ({invitations.length})
                </p>
                <ul className="mt-2 space-y-1.5">
                  {invitations.map((inv) => (
                    <li key={inv.id} className="flex items-center gap-2 px-0.5 text-sm">
                      <span className="min-w-0 flex-1 truncate">{inv.email}</span>
                      <span className="shrink-0 text-[11px] text-muted">invited {timeAgo(inv.created_at)}</span>
                    </li>
                  ))}
                </ul>
              </div>
            )}
            {membersLoading && !members ? (
              <Skeleton className="h-32" />
            ) : (
              <ul className="divide-y divide-border/60">
                {(members || []).map((m) => (
                  <li key={m.user_id} className="flex items-center gap-3 px-2 py-2.5">
                    <Avatar name={m.full_name} color={m.avatar_color} size={30} />
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-sm font-medium">
                        {m.full_name}
                        {m.user_id === user?.id && <span className="ml-1.5 text-xs font-normal text-muted">(you)</span>}
                      </p>
                      <p className="truncate text-[11px] text-muted">
                        {m.email} · {m.open_tasks} open tasks
                      </p>
                    </div>
                    <Badge color={m.role === "owner" ? "rgb(var(--primary))" : "rgb(var(--muted))"} bg={m.role === "owner" ? "rgb(var(--primary) / 0.16)" : "rgb(var(--muted) / 0.14)"}>
                      {m.role}
                    </Badge>
                    {myRole === "owner" && m.role !== "owner" && (
                      <Button
                        variant="outline"
                        size="sm"
                        onClick={() => changeRole(m, m.role === "admin" ? "member" : "admin")}
                        loading={roleChangingId === m.user_id}
                        disabled={removingId === m.user_id || (roleChangingId !== null && roleChangingId !== m.user_id)}
                      >
                        {m.role === "admin" ? "Make member" : "Make admin"}
                      </Button>
                    )}
                    {canEdit && m.role !== "owner" && (
                      <button
                        onClick={() => removeMember(m)}
                        disabled={removingId === m.user_id || roleChangingId === m.user_id}
                        className="rounded-md p-1.5 text-muted transition hover:bg-danger/10 hover:text-danger disabled:opacity-50"
                        title="Remove from workspace"
                        aria-label={`Remove ${m.full_name} from workspace`}
                      >
                        <UserMinus className="h-3.5 w-3.5" />
                      </button>
                    )}
                  </li>
                ))}
              </ul>
            )}
          </div>
        </Card>
      </div>
    </div>
  );
}
