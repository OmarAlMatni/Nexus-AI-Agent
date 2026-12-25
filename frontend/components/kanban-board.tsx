"use client";

import { useState } from "react";
import { DndContext, DragEndEvent, DragOverlay, DragStartEvent, PointerSensor, pointerWithin, useDraggable, useDroppable, useSensor, useSensors } from "@dnd-kit/core";
import { CSS } from "@dnd-kit/utilities";
import { Link2, MessageSquare, Plus, Star } from "lucide-react";
import { Avatar, Badge } from "@/components/ui";
import type { Task, TaskStatus } from "@/lib/types";
import { cn, dueLabel, priorityMeta, TASK_STATUSES } from "@/lib/utils";

function TaskCard({ task, onOpen, overlay = false }: { task: Task; onOpen?: () => void; overlay?: boolean }) {
  const prio = priorityMeta(task.priority);
  const due = dueLabel(task.due_date, task.status === "done");
  return (
    <div
      onClick={onOpen}
      role={onOpen ? "button" : undefined}
      tabIndex={onOpen ? 0 : undefined}
      onKeyDown={(e) => {
        if (onOpen && (e.key === "Enter" || e.key === " ")) {
          e.preventDefault();
          onOpen();
        }
      }}
      className={cn(
        "group cursor-grab rounded-xl border border-border bg-surface p-3 shadow-card transition-all duration-150 hover:-translate-y-0.5 hover:border-primary/40 hover:shadow-pop active:cursor-grabbing",
        overlay && "rotate-2 cursor-grabbing shadow-pop ring-2 ring-primary/40"
      )}
    >
      <div className="flex items-start justify-between gap-2">
        <p className="text-sm font-medium leading-snug text-foreground">{task.title}</p>
        <span className="mt-0.5 shrink-0 rounded-md px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide" style={{ color: prio.color, backgroundColor: prio.bg }}>
          {prio.label}
        </span>
      </div>
      {task.description && <p className="mt-1.5 line-clamp-2 text-xs text-muted">{task.description}</p>}
      <div className="mt-3 flex flex-wrap items-center gap-1.5">
        {task.due_date && (
          <Badge
            color={due.tone === "danger" ? "rgb(var(--danger))" : due.tone === "warning" ? "rgb(var(--warning))" : "rgb(var(--muted))"}
            bg={due.tone === "danger" ? "rgb(var(--danger) / 0.14)" : due.tone === "warning" ? "rgb(var(--warning) / 0.14)" : "rgb(var(--muted) / 0.14)"}
          >
            {due.text}
          </Badge>
        )}
        {task.is_blocked && (
          <Badge color="rgb(var(--warning))" bg="rgb(var(--warning) / 0.14)" title={`Blocked by: ${task.blocked_by.map((b) => b.title).join(", ")}`}>
            <Link2 className="h-3 w-3" /> Blocked
          </Badge>
        )}
        {task.is_critical && (
          <Badge color="rgb(var(--danger))" bg="rgb(var(--danger) / 0.14)">
            <Star className="h-3 w-3" /> Critical
          </Badge>
        )}
        {task.comment_count > 0 && (
          <span className="inline-flex items-center gap-1 text-[11px] text-muted">
            <MessageSquare className="h-3 w-3" /> {task.comment_count}
          </span>
        )}
      </div>
      <div className="mt-2.5 flex items-center justify-between">
        <span className="text-[11px] text-muted">{task.assignee_name || "Unassigned"}</span>
        <Avatar name={task.assignee_name} color={task.assignee_color} size={22} />
      </div>
    </div>
  );
}

function DraggableTask({ task, onOpen }: { task: Task; onOpen: () => void }) {
  const { attributes, listeners, setNodeRef, transform, isDragging } = useDraggable({ id: task.id, data: { status: task.status } });
  const style = transform ? { transform: CSS.Translate.toString(transform) } : undefined;
  return (
    <div ref={setNodeRef} style={style} {...listeners} {...attributes} className={cn("touch-none", isDragging && "opacity-30")}>
      <TaskCard task={task} onOpen={onOpen} />
    </div>
  );
}

function Column({
  status,
  label,
  dot,
  tasks,
  onOpenTask,
  onAddTask,
}: {
  status: TaskStatus;
  label: string;
  dot: string;
  tasks: Task[];
  onOpenTask: (task: Task) => void;
  onAddTask: (status: TaskStatus) => void;
}) {
  const { setNodeRef, isOver } = useDroppable({ id: `col-${status}` });
  return (
    <div className="flex w-[280px] shrink-0 flex-col rounded-2xl border border-border/80 bg-surface-2/40 sm:w-[300px] xl:w-auto xl:min-w-[220px] xl:flex-1">
      <div className="flex items-center justify-between gap-2 border-b border-border/60 px-3 py-2.5">
        <div className="flex items-center gap-2">
          <span className="h-2 w-2 rounded-full" style={{ backgroundColor: dot }} />
          <h3 className="text-xs font-semibold uppercase tracking-wide text-foreground/90">{label}</h3>
          <span className="rounded-md bg-surface-2 px-1.5 py-0.5 text-[11px] text-muted">{tasks.length}</span>
        </div>
        <button onClick={() => onAddTask(status)} className="rounded-md p-1 text-muted transition hover:bg-surface-2 hover:text-foreground" aria-label={`Add task to ${label}`} title={`Add task to ${label}`}>
          <Plus className="h-3.5 w-3.5" />
        </button>
      </div>
      <div ref={setNodeRef} className={cn("flex-1 space-y-2 rounded-b-2xl p-2 transition-colors", isOver && "bg-primary/10 ring-1 ring-inset ring-primary/40")}>
        {tasks.length === 0 ? (
          <div className="flex h-20 items-center justify-center rounded-lg border border-dashed border-border text-[11px] text-muted">Drop tasks here</div>
        ) : (
          tasks
            .slice()
            .sort((a, b) => a.position - b.position)
            .map((t) => <DraggableTask key={t.id} task={t} onOpen={() => onOpenTask(t)} />)
        )}
      </div>
    </div>
  );
}

export function KanbanBoard({
  tasks,
  onOpenTask,
  onAddTask,
  onMoveTask,
}: {
  tasks: Task[];
  onOpenTask: (task: Task) => void;
  onAddTask: (status: TaskStatus) => void;
  onMoveTask: (task: Task, status: TaskStatus) => void;
}) {
  const [activeTask, setActiveTask] = useState<Task | null>(null);
  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 6 } }));

  function onDragStart(event: DragStartEvent) {
    setActiveTask(tasks.find((t) => t.id === event.active.id) || null);
  }

  function onDragEnd(event: DragEndEvent) {
    const task = tasks.find((t) => t.id === event.active.id);
    setActiveTask(null);
    if (!task || !event.over) return;
    const overId = String(event.over.id);
    let target: TaskStatus | null = null;
    if (overId.startsWith("col-")) target = overId.slice(4) as TaskStatus;
    else {
      const overTask = tasks.find((t) => t.id === overId);
      target = overTask?.status || null;
    }
    if (target && target !== task.status) onMoveTask(task, target);
  }

  return (
    <DndContext sensors={sensors} collisionDetection={pointerWithin} onDragStart={onDragStart} onDragEnd={onDragEnd} onDragCancel={() => setActiveTask(null)}>
      <div className="flex gap-3 overflow-x-auto pb-3 xl:overflow-visible">
        {TASK_STATUSES.map((s) => (
          <Column
            key={s.value}
            status={s.value}
            label={s.label}
            dot={s.dot}
            tasks={tasks.filter((t) => t.status === s.value)}
            onOpenTask={onOpenTask}
            onAddTask={onAddTask}
          />
        ))}
      </div>
      <DragOverlay dropAnimation={null}>{activeTask ? <div className="w-[270px]"><TaskCard task={activeTask} overlay /></div> : null}</DragOverlay>
    </DndContext>
  );
}
