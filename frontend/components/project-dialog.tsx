"use client";

import { useEffect, useState } from "react";
import { toast } from "sonner";
import { Button, Dialog, Field, Input, Select, Textarea } from "@/components/ui";
import { ApiError, apiFetch } from "@/lib/api";
import { useApi } from "@/lib/hooks";
import type { Project, WorkspaceMember } from "@/lib/types";
import { cn, PROJECT_COLORS, PROJECT_STATUSES, TASK_PRIORITIES } from "@/lib/utils";

interface ProjectDialogProps {
  open: boolean;
  onClose: () => void;
  project?: Project | null;
  onSaved: (project: Project, created: boolean) => void;
}

const empty = {
  name: "",
  key: "",
  description: "",
  status: "active",
  priority: "medium",
  color: PROJECT_COLORS[0],
  start_date: "",
  due_date: "",
  member_ids: [] as string[],
};

export function ProjectDialog({ open, onClose, project, onSaved }: ProjectDialogProps) {
  const { data: members } = useApi<WorkspaceMember[]>("/workspaces/members", [open]);
  const [form, setForm] = useState(empty);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!open) return;
    setErrors({});
    setFormError(null);
    if (project) {
      setForm({
        name: project.name,
        key: project.key,
        description: project.description || "",
        status: project.status,
        priority: project.priority,
        color: project.color,
        start_date: project.start_date || "",
        due_date: project.due_date || "",
        member_ids: project.members.map((m) => m.user_id),
      });
    } else {
      setForm(empty);
    }
  }, [open, project]);

  function toggleMember(id: string) {
    setForm((f) => ({ ...f, member_ids: f.member_ids.includes(id) ? f.member_ids.filter((m) => m !== id) : [...f.member_ids, id] }));
  }

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    const next: Record<string, string> = {};
    if (form.name.trim().length < 2) next.name = "Name must have at least 2 characters.";
    if (!project && form.key.trim() && form.key.trim().length < 2) next.key = "Key must have at least 2 characters.";
    if (form.start_date && form.due_date && form.due_date < form.start_date) next.due_date = "Due date must be on or after the start date.";
    setErrors(next);
    if (Object.keys(next).length) return;
    setSaving(true);
    setFormError(null);
    try {
      let saved: Project;
      if (project) {
        saved = await apiFetch<Project>(`/projects/${project.id}`, {
          method: "PATCH",
          body: {
            name: form.name.trim(),
            description: form.description.trim() || null,
            status: form.status,
            priority: form.priority,
            color: form.color,
            start_date: form.start_date || null,
            due_date: form.due_date || null,
          },
        });
        toast.success("Project updated");
        onSaved(saved, false);
      } else {
        saved = await apiFetch<Project>("/projects", {
          method: "POST",
          body: {
            name: form.name.trim(),
            key: form.key.trim() || null,
            description: form.description.trim() || null,
            status: form.status,
            priority: form.priority,
            color: form.color,
            start_date: form.start_date || null,
            due_date: form.due_date || null,
            member_ids: form.member_ids,
          },
        });
        toast.success("Project created");
        onSaved(saved, true);
      }
      onClose();
    } catch (err) {
      setFormError(err instanceof ApiError ? err.message : "Could not save the project.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <Dialog
      open={open}
      onClose={onClose}
      title={project ? "Edit project" : "New project"}
      description={project ? "Update the project details, dates and status." : "Create a project, then add tasks on its board."}
      size="lg"
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" form="project-form" loading={saving}>
            {project ? "Save changes" : "Create project"}
          </Button>
        </>
      }
    >
      <form id="project-form" onSubmit={onSubmit} className="space-y-4" noValidate>
        {formError && (
          <div role="alert" className="rounded-lg border border-danger/30 bg-danger/10 px-3 py-2 text-sm text-danger">
            {formError}
          </div>
        )}
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-[1fr_140px]">
          <Field label="Project name" htmlFor="project-name" error={errors.name}>
            <Input id="project-name" value={form.name} onChange={(e) => setForm((f) => ({ ...f, name: e.target.value }))} placeholder="Website Redesign" maxLength={140} autoFocus />
          </Field>
          <Field label="Key" htmlFor="project-key" error={errors.key} hint={project ? "Fixed after creation" : "Short code, e.g. WEB"}>
            <Input id="project-key" value={form.key} onChange={(e) => setForm((f) => ({ ...f, key: e.target.value.toUpperCase() }))} placeholder="WEB" maxLength={10} disabled={!!project} />
          </Field>
        </div>
        <Field label="Description" htmlFor="project-desc">
          <Textarea id="project-desc" value={form.description} onChange={(e) => setForm((f) => ({ ...f, description: e.target.value }))} placeholder="Goal, scope and context for the team and the AI assistant." maxLength={4000} />
        </Field>
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <Field label="Status" htmlFor="project-status">
            <Select id="project-status" value={form.status} onChange={(e) => setForm((f) => ({ ...f, status: e.target.value }))}>
              {PROJECT_STATUSES.filter((s) => s.value !== "archived").map((s) => (
                <option key={s.value} value={s.value}>
                  {s.label}
                </option>
              ))}
            </Select>
          </Field>
          <Field label="Priority" htmlFor="project-priority">
            <Select id="project-priority" value={form.priority} onChange={(e) => setForm((f) => ({ ...f, priority: e.target.value }))}>
              {TASK_PRIORITIES.map((p) => (
                <option key={p.value} value={p.value}>
                  {p.label}
                </option>
              ))}
            </Select>
          </Field>
          <Field label="Start date" htmlFor="project-start">
            <Input id="project-start" type="date" value={form.start_date} onChange={(e) => setForm((f) => ({ ...f, start_date: e.target.value }))} />
          </Field>
          <Field label="Deadline" htmlFor="project-due" error={errors.due_date}>
            <Input id="project-due" type="date" value={form.due_date} onChange={(e) => setForm((f) => ({ ...f, due_date: e.target.value }))} />
          </Field>
        </div>
        <Field label="Color">
          <div className="flex flex-wrap gap-2">
            {PROJECT_COLORS.map((c) => (
              <button
                key={c}
                type="button"
                onClick={() => setForm((f) => ({ ...f, color: c }))}
                className={cn("h-7 w-7 rounded-full transition", form.color === c ? "ring-2 ring-white ring-offset-2 ring-offset-surface" : "opacity-70 hover:opacity-100")}
                style={{ backgroundColor: c }}
                aria-label={`Color ${c}`}
                aria-pressed={form.color === c}
              />
            ))}
          </div>
        </Field>
        {!project && (
          <Field label="Members" hint="Workspace members who work on this project. You are added automatically.">
            {!members || members.length === 0 ? (
              <p className="text-xs text-muted">Loading workspace members…</p>
            ) : (
              <div className="grid grid-cols-1 gap-1 rounded-xl border border-border bg-surface-2/40 p-2 sm:grid-cols-2">
                {members.map((m) => (
                  <label key={m.user_id} className="flex cursor-pointer items-center gap-2.5 rounded-md px-2 py-1.5 text-sm hover:bg-surface-2">
                    <input type="checkbox" checked={form.member_ids.includes(m.user_id)} onChange={() => toggleMember(m.user_id)} className="h-3.5 w-3.5 accent-primary" />
                    <span className="min-w-0 flex-1 truncate">{m.full_name}</span>
                    <span className="shrink-0 text-[11px] text-muted">{m.role}</span>
                  </label>
                ))}
              </div>
            )}
          </Field>
        )}
      </form>
    </Dialog>
  );
}
