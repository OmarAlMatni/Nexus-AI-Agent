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
import { readTechnicalEvidence, writeTechnicalEvidence } from "@/lib/preferences";
import { usePendingProposals } from "@/lib/proposals";
import type { AgentConfig, Workspace, WorkspaceInvitation, WorkspaceMember } from "@/lib/types";
import { cn, formatDate, timeAgo } from "@/lib/utils";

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
  const [technicalEvidence, setTechnicalEvidence] = useState(false);

  useEffect(() => {
    setName(activeWorkspace?.name || "");
    setDescription(activeWorkspace?.description || "");
  }, [activeWorkspace]);

  useEffect(() => {
    setTechnicalEvidence(user?.id ? readTechnicalEvidence(user.id) : false);
  }, [user?.id]);

  function toggleTechnicalEvidence() {
    if (!user?.id) return;
    const next = !technicalEvidence;
    setTechnicalEvidence(next);
    writeTechnicalEvidence(user.id, next);
  }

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

      <nav aria-label="Settings sections" className="mb-5 flex flex-wrap items-center gap-1.5">
        {[
          { href: "#workspace-profile", label: "Workspace & profile" },
          { href: "#ai-assistant", label: "AI assistant" },
          { href: "#members-access", label: "Members & access" },
        ].map((item) => (
          <a
            key={item.href}
            href={item.href}
            className="inline-flex h-7 items-center rounded-lg border border-border bg-surface px-2.5 text-[11.5px] font-medium text-muted shadow-card transition-colors hover:border-border-strong hover:text-foreground"
          >
            {item.label}
          </a>
        ))}
      </nav>

      <div className="grid grid-cols-1 gap-x-4 gap-y-5 xl:grid-cols-2">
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

        <div id="workspace-profile" className="flex scroll-mt-20 flex-wrap items-baseline justify-between gap-2 border-b border-border pb-2 xl:col-span-2">
          <h2 className="text-[13px] font-semibold tracking-[-0.015em] text-foreground">Workspace & profile</h2>
          <p className="text-[11px] text-muted">Organization identity and your signed-in account</p>
        </div>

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

        <div id="ai-assistant" className="flex scroll-mt-20 flex-wrap items-baseline justify-between gap-2 border-b border-border pb-2 pt-1 xl:col-span-2">
          <h2 className="text-[13px] font-semibold tracking-[-0.015em] text-foreground">AI assistant</h2>
          <p className="text-[11px] text-muted">Agent mode, model connection and approval safety rules</p>
        </div>

        <Card className="xl:col-span-2">
          <CardHeader
            title={
              <span className="flex items-center gap-2">
                <Bot className="h-4 w-4 text-muted" /> AI project manager
              </span>
            }
            description="Agent configuration for this deployment"
          />
          <div className="p-5 text-sm">
            {!config ? (
              <Skeleton className="h-28" />
            ) : (
              <div className="grid grid-cols-1 gap-4 lg:grid-cols-[minmax(0,1fr)_340px]">
                <div className="space-y-3">
                  <div className="flex flex-wrap items-center gap-2">
                    <Badge color={config.llm_enabled ? "rgb(var(--success))" : "rgb(var(--warning))"} bg={config.llm_enabled ? "rgb(var(--success) / 0.14)" : "rgb(var(--warning) / 0.14)"} dot>
                      {config.llm_enabled ? `LLM mode · ${config.model}` : "Offline rule-based mode"}
                    </Badge>
                  </div>
                  <p className="max-w-2xl text-xs leading-relaxed text-muted">
                    {config.llm_enabled
                      ? "Gemini is connected. The LangGraph agent uses LLM intent classification, tool planning and response writing. Project facts still come only from tools, and every consequential action needs your approval."
                      : "No Gemini key is configured on the backend, so the agent runs in its documented offline mode: intent, tool selection and answers come from deterministic rules over real database data. Set GEMINI_API_KEY on the backend and restart it to enable the LLM."}
                  </p>
                </div>
                <div className="space-y-2.5 text-xs">
                  <div className="flex items-start justify-between gap-3 rounded-lg border border-border bg-subtle px-3.5 py-3">
                    <div className="min-w-0">
                      <p id="technical-evidence-label" className="font-semibold text-foreground">
                        Technical evidence
                      </p>
                      <p id="technical-evidence-hint" className="mt-1 leading-relaxed text-muted">
                        Show the full evidence inspector in the AI assistant: pre-resolution plan, resolved arguments and raw tool results. Off by default. Saved for your account on this browser.
                      </p>
                    </div>
                    <button
                      type="button"
                      role="switch"
                      aria-checked={technicalEvidence}
                      aria-labelledby="technical-evidence-label"
                      aria-describedby="technical-evidence-hint"
                      onClick={toggleTechnicalEvidence}
                      className={cn(
                        "relative mt-0.5 inline-flex h-5 w-9 shrink-0 items-center rounded-full border border-transparent transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/35 focus-visible:ring-offset-2 focus-visible:ring-offset-background",
                        technicalEvidence ? "bg-primary" : "bg-surface-3"
                      )}
                    >
                      <span
                        aria-hidden="true"
                        className={cn(
                          "inline-block h-4 w-4 rounded-full bg-white shadow-sm transition-transform",
                          technicalEvidence ? "translate-x-[18px]" : "translate-x-0.5"
                        )}
                      />
                    </button>
                  </div>
                  <div className="flex items-center justify-between gap-3 rounded-lg border border-border bg-subtle px-3.5 py-3">
                    <span className="text-muted">AI proposals waiting for approval</span>
                    <Badge
                      color={pendingProposalCount > 0 ? "rgb(var(--warning))" : "rgb(var(--muted))"}
                      bg={pendingProposalCount > 0 ? "rgb(var(--warning) / 0.14)" : "rgb(var(--muted) / 0.14)"}
                    >
                      {pendingProposalCount}
                    </Badge>
                  </div>
                  <div className="rounded-lg border border-border bg-subtle px-3.5 py-3">
                    <p className="font-semibold text-foreground">Human approval is always required</p>
                    <p className="mt-1 leading-relaxed text-muted">create_task and update_task only create proposals. Nothing changes in the database until you approve, and approvals expire automatically after 24 hours.</p>
                  </div>
                </div>
              </div>
            )}
          </div>
        </Card>

        <div id="members-access" className="flex scroll-mt-20 flex-wrap items-baseline justify-between gap-2 border-b border-border pb-2 pt-1 xl:col-span-2">
          <h2 className="text-[13px] font-semibold tracking-[-0.015em] text-foreground">Members & access</h2>
          <p className="text-[11px] text-muted">Invite people, review pending invitations and manage roles</p>
        </div>

        <Card className="xl:col-span-2">
          <CardHeader
            title={
              <span className="flex items-center gap-2">
                <Shield className="h-4 w-4 text-muted" /> Members ({members?.length || 0})
              </span>
            }
            description="People with access to this workspace. Only the owner can change roles."
          />
          <div className="p-4">
            {canEdit && (
              <form onSubmit={addMember} className="mb-3 rounded-lg border border-border bg-subtle p-3.5">
                <label htmlFor="add-member-email" className="text-[12px] font-semibold text-foreground-2">
                  Invite a member by email
                </label>
                <div className="mt-2 flex flex-col gap-2 sm:flex-row">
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
                    <UserPlus className="h-4 w-4" /> Send invitation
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
              <div className="mb-3 rounded-lg border border-warning/30 bg-warning/10 p-3.5">
                <p className="flex items-center gap-1.5 text-xs font-semibold text-warning">
                  <Mail className="h-3.5 w-3.5" /> Pending invitations ({invitations.length})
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
              <ul className="divide-y divide-border/70 rounded-lg border border-border">
                {(members || []).map((m) => (
                  <li key={m.user_id} className="flex flex-wrap items-center gap-x-3 gap-y-2 px-3.5 py-3">
                    <Avatar name={m.full_name} color={m.avatar_color} size={32} />
                    <div className="min-w-0 flex-1 basis-40">
                      <p className="truncate text-[13px] font-medium text-foreground">
                        {m.full_name}
                        {m.user_id === user?.id && <span className="ml-1.5 text-[11px] font-normal text-muted">(you)</span>}
                      </p>
                      <p className="truncate text-[11.5px] text-muted">
                        {m.email} · {m.open_tasks} open {m.open_tasks === 1 ? "task" : "tasks"}
                      </p>
                    </div>
                    <Badge
                      color={m.role === "owner" ? "rgb(var(--primary))" : m.role === "admin" ? "rgb(var(--info))" : "rgb(var(--muted))"}
                      bg={m.role === "owner" ? "rgb(var(--primary) / 0.14)" : m.role === "admin" ? "rgb(var(--info) / 0.14)" : "rgb(var(--muted) / 0.12)"}
                      className="capitalize"
                    >
                      {m.role}
                    </Badge>
                    <div className="flex shrink-0 items-center gap-1.5">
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
                        <Button
                          variant="ghost"
                          size="sm"
                          onClick={() => removeMember(m)}
                          disabled={removingId === m.user_id || roleChangingId === m.user_id}
                          loading={removingId === m.user_id}
                          className="text-muted hover:bg-danger/10 hover:text-danger"
                          title="Remove from workspace"
                          aria-label={`Remove ${m.full_name} from workspace`}
                        >
                          {removingId !== m.user_id && <UserMinus className="h-3.5 w-3.5" />} Remove
                        </Button>
                      )}
                    </div>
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
