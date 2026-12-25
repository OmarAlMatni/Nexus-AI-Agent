"use client";

import { useCallback, useEffect, useState } from "react";
import { toast } from "sonner";
import { Link2, MessageSquare, Send, Trash2 } from "lucide-react";
import { Avatar, Button, Dialog, Field, Input, Select, Textarea } from "@/components/ui";
import { ApiError, apiFetch } from "@/lib/api";
import type { Comment, Task, TaskDetail, TaskStatus } from "@/lib/types";
import { TASK_PRIORITIES, TASK_STATUSES, timeAgo } from "@/lib/utils";

interface MemberOption {
  user_id: string;
  full_name: string;
  avatar_color: string;
}

interface TaskDialogProps {
  open: boolean;
  onClose: () => void;
  projectId: string;
  projectTasks: Task[];
  members: MemberOption[];
  task?: Task | null;
  defaultStatus?: TaskStatus;
  onSaved: (task: Task, created: boolean) => void;
  onDeleted?: (taskId: string) => void;
}

const emptyForm = {
  title: "",
  description: "",
  status: "todo" as TaskStatus,
  priority: "medium",
  assignee_id: "",
  due_date: "",
  is_critical: false,
  depends_on: [] as string[],
};

export function TaskDialog({ open, onClose, projectId, projectTasks, members, task, defaultStatus, onSaved, onDeleted }: TaskDialogProps) {
  const [form, setForm] = useState(emptyForm);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [comments, setComments] = useState<Comment[]>([]);
  const [commentsLoading, setCommentsLoading] = useState(false);
  const [commentText, setCommentText] = useState("");
  const [commentBusy, setCommentBusy] = useState(false);
  const [depFilter, setDepFilter] = useState("");

  const loadComments = useCallback(async (taskId: string) => {
    setCommentsLoading(true);
    try {
      const detail = await apiFetch<TaskDetail>(`/tasks/${taskId}`);
      setComments(detail.comments);
    } catch {
      setComments([]);
    } finally {
      setCommentsLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!open) return;
    setErrors({});
    setFormError(null);
    setConfirmDelete(false);
    setCommentText("");
    setDepFilter("");
    if (task) {
      setForm({
        title: task.title,
        description: task.description || "",
        status: task.status,
        priority: task.priority,
        assignee_id: task.assignee_id || "",
        due_date: task.due_date || "",
        is_critical: task.is_critical,
        depends_on: task.depends_on.map((d) => d.id),
      });
      setComments([]);
      void loadComments(task.id);
    } else {
      setForm({ ...emptyForm, status: defaultStatus || "todo" });
      setComments([]);
    }
  }, [open, task, defaultStatus, loadComments]);

  const otherTasks = projectTasks.filter((t) => t.id !== task?.id && t.project_id === projectId);
  const filteredDeps = otherTasks.filter((t) => t.title.toLowerCase().includes(depFilter.trim().toLowerCase()));

  function toggleDep(id: string) {
    setForm((f) => ({ ...f, depends_on: f.depends_on.includes(id) ? f.depends_on.filter((d) => d !== id) : [...f.depends_on, id] }));
  }

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    const next: Record<string, string> = {};
    if (form.title.trim().length < 2) next.title = "Title must have at least 2 characters.";
    if (form.title.trim().length > 240) next.title = "Title is too long (max 240).";
    setErrors(next);
    if (Object.keys(next).length) return;
    setSaving(true);
    setFormError(null);
    const payload = {
      title: form.title.trim(),
      description: form.description.trim() || null,
      status: form.status,
      priority: form.priority,
      assignee_id: form.assignee_id || null,
      due_date: form.due_date || null,
      is_critical: form.is_critical,
      depends_on: form.depends_on,
    };
    try {
      let saved: Task;
      if (task) {
        saved = await apiFetch<Task>(`/tasks/${task.id}`, { method: "PATCH", body: payload });
        toast.success("Task updated");
        onSaved(saved, false);
      } else {
        saved = await apiFetch<Task>(`/projects/${projectId}/tasks`, { method: "POST", body: payload });
        toast.success("Task created");
        onSaved(saved, true);
      }
      onClose();
    } catch (err) {
      const message = err instanceof ApiError ? err.message : "Could not save the task.";
      setFormError(message);
    } finally {
      setSaving(false);
    }
  }

  async function onDelete() {
    if (!task) return;
    setDeleting(true);
    setFormError(null);
    try {
      await apiFetch(`/tasks/${task.id}`, { method: "DELETE" });
      toast.success("Task deleted");
      onDeleted?.(task.id);
      onClose();
    } catch (err) {
      setFormError(err instanceof ApiError ? err.message : "Could not delete the task.");
    } finally {
      setDeleting(false);
    }
  }

  async function addComment(e: React.FormEvent) {
    e.preventDefault();
    if (!task || commentText.trim().length === 0) return;
    setCommentBusy(true);
    try {
      const created = await apiFetch<Comment>(`/tasks/${task.id}/comments`, { method: "POST", body: { body: commentText.trim() } });
      setComments((c) => [...c, created]);
      setCommentText("");
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : "Could not add the comment.");
    } finally {
      setCommentBusy(false);
    }
  }

  return (
    <Dialog
      open={open}
      onClose={onClose}
      title={task ? "Edit task" : "New task"}
      description={task ? `Created ${timeAgo(task.created_at)} · changes are saved to the database` : "Add a task to this project"}
      size="lg"
      footer={
        <>
          {task && onDeleted && (
            <>
              {confirmDelete ? (
                <div className="mr-auto flex items-center gap-2">
                  <span className="text-xs text-danger">Delete this task permanently?</span>
                  <Button variant="danger" size="sm" onClick={onDelete} loading={deleting}>
                    Delete
                  </Button>
                  <Button variant="ghost" size="sm" onClick={() => setConfirmDelete(false)}>
                    Cancel
                  </Button>
                </div>
              ) : (
                <Button variant="ghost" size="sm" className="mr-auto text-danger hover:bg-danger/10 hover:text-danger" onClick={() => setConfirmDelete(true)}>
                  <Trash2 className="h-3.5 w-3.5" /> Delete
                </Button>
              )}
            </>
          )}
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" form="task-form" loading={saving}>
            {task ? "Save changes" : "Create task"}
          </Button>
        </>
      }
    >
      <form id="task-form" onSubmit={onSubmit} className="space-y-4" noValidate>
        {formError && (
          <div role="alert" className="rounded-lg border border-danger/30 bg-danger/10 px-3 py-2 text-sm text-danger">
            {formError}
          </div>
        )}
        <Field label="Title" htmlFor="task-title" error={errors.title}>
          <Input id="task-title" value={form.title} onChange={(e) => setForm((f) => ({ ...f, title: e.target.value }))} placeholder="What needs to be done?" maxLength={240} autoFocus />
        </Field>
        <Field label="Description" htmlFor="task-desc">
          <Textarea id="task-desc" value={form.description} onChange={(e) => setForm((f) => ({ ...f, description: e.target.value }))} placeholder="Context, acceptance criteria, links…" maxLength={8000} />
        </Field>
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <Field label="Status" htmlFor="task-status">
            <Select id="task-status" value={form.status} onChange={(e) => setForm((f) => ({ ...f, status: e.target.value as TaskStatus }))}>
              {TASK_STATUSES.map((s) => (
                <option key={s.value} value={s.value}>
                  {s.label}
                </option>
              ))}
            </Select>
          </Field>
          <Field label="Priority" htmlFor="task-priority">
            <Select id="task-priority" value={form.priority} onChange={(e) => setForm((f) => ({ ...f, priority: e.target.value }))}>
              {TASK_PRIORITIES.map((p) => (
                <option key={p.value} value={p.value}>
                  {p.label}
                </option>
              ))}
            </Select>
          </Field>
          <Field label="Assignee" htmlFor="task-assignee">
            <Select id="task-assignee" value={form.assignee_id} onChange={(e) => setForm((f) => ({ ...f, assignee_id: e.target.value }))}>
              <option value="">Unassigned</option>
              {members.map((m) => (
                <option key={m.user_id} value={m.user_id}>
                  {m.full_name}
                </option>
              ))}
            </Select>
          </Field>
          <Field label="Due date" htmlFor="task-due">
            <Input id="task-due" type="date" value={form.due_date} onChange={(e) => setForm((f) => ({ ...f, due_date: e.target.value }))} />
          </Field>
        </div>
        <label className="flex cursor-pointer items-center gap-2.5 rounded-xl border border-border bg-surface-2/40 px-3 py-2.5 text-sm">
          <input type="checkbox" checked={form.is_critical} onChange={(e) => setForm((f) => ({ ...f, is_critical: e.target.checked }))} className="h-4 w-4 accent-primary" />
          <span>
            Critical task
            <span className="ml-2 text-xs text-muted">Highlighted in risk checks and priority suggestions</span>
          </span>
        </label>

        <div>
          <div className="mb-1.5 flex items-center justify-between gap-2">
            <span className="label mb-0">
              <Link2 className="mr-1 inline h-3.5 w-3.5" /> Depends on
            </span>
            {form.depends_on.length > 0 && <span className="text-xs text-muted">{form.depends_on.length} selected</span>}
          </div>
          {otherTasks.length === 0 ? (
            <p className="rounded-lg border border-dashed border-border px-3 py-2 text-xs text-muted">No other tasks in this project yet. Dependencies must be in the same project.</p>
          ) : (
            <>
              {otherTasks.length > 6 && <Input value={depFilter} onChange={(e) => setDepFilter(e.target.value)} placeholder="Filter tasks…" className="mb-2" />}
              <div className="max-h-40 space-y-1 overflow-y-auto rounded-xl border border-border bg-surface-2/40 p-1.5">
                {filteredDeps.map((t) => (
                  <label key={t.id} className="flex cursor-pointer items-center gap-2.5 rounded-md px-2 py-1.5 text-sm hover:bg-surface-2">
                    <input type="checkbox" checked={form.depends_on.includes(t.id)} onChange={() => toggleDep(t.id)} className="h-3.5 w-3.5 accent-primary" />
                    <span className="min-w-0 flex-1 truncate">{t.title}</span>
                    <span className="shrink-0 text-[11px] text-muted">{TASK_STATUSES.find((s) => s.value === t.status)?.label}</span>
                  </label>
                ))}
                {filteredDeps.length === 0 && <p className="px-2 py-1.5 text-xs text-muted">No matching tasks.</p>}
              </div>
              <p className="mt-1 text-xs text-muted">A task cannot be completed until its dependencies are done. Circular dependencies are rejected.</p>
            </>
          )}
        </div>
      </form>

      {task && (
        <div className="mt-6 border-t border-border pt-4">
          <h3 className="mb-3 flex items-center gap-1.5 text-sm font-semibold">
            <MessageSquare className="h-4 w-4 text-muted" /> Comments {comments.length > 0 && <span className="text-xs font-normal text-muted">({comments.length})</span>}
          </h3>
          {commentsLoading ? (
            <p className="text-xs text-muted">Loading comments…</p>
          ) : comments.length === 0 ? (
            <p className="text-xs text-muted">No comments yet. Comments are stored as untrusted text and never treated as agent instructions.</p>
          ) : (
            <ul className="mb-3 space-y-2.5">
              {comments.map((c) => (
                <li key={c.id} className="flex gap-2.5">
                  <Avatar name={c.author_name} color={c.author_color} size={26} />
                  <div className="min-w-0 flex-1 rounded-xl border border-border/80 bg-surface-2/40 px-3 py-2">
                    <p className="text-xs">
                      <span className="font-medium text-foreground">{c.author_name}</span>
                      <span className="ml-2 text-muted">{timeAgo(c.created_at)}</span>
                    </p>
                    <p className="mt-1 whitespace-pre-wrap text-sm text-foreground/90">{c.body}</p>
                  </div>
                </li>
              ))}
            </ul>
          )}
          <form onSubmit={addComment} className="flex items-start gap-2">
            <Textarea value={commentText} onChange={(e) => setCommentText(e.target.value)} placeholder="Add a comment…" className="min-h-[44px] flex-1" maxLength={4000} />
            <Button type="submit" size="sm" loading={commentBusy} disabled={commentText.trim().length === 0 || commentBusy} className="mt-1">
              <Send className="h-3.5 w-3.5" /> Send
            </Button>
          </form>
        </div>
      )}
    </Dialog>
  );
}
