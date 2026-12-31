"use client";

import { useEffect, useId, useMemo, useRef } from "react";
import { FileText, X } from "lucide-react";
import { RunTechnical } from "@/components/run-evidence";
import { dialogKeyAction, focusableElements } from "@/lib/dialog-focus";
import { buildPlainSummary, buildRunEvidence } from "@/lib/evidence";
import type { AgentRun } from "@/lib/types";

function SummaryRow({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="border-b border-border/70 py-2 first:pt-0 last:border-b-0 last:pb-0">
      <p className="text-[10.5px] font-semibold uppercase tracking-[0.07em] text-muted">{label}</p>
      <p className="mt-1 break-words text-[12px] leading-relaxed text-foreground-2">{children}</p>
    </div>
  );
}

/**
 * Side panel with a deterministic plain summary first. The full technical
 * inspector shows only when the per-user Technical evidence setting is ON.
 * Focus is trapped inside, Esc closes, and focus returns to the trigger.
 */
export function EvidenceDrawer({
  id = "evidence-drawer",
  open,
  onClose,
  run,
  technical,
}: {
  id?: string;
  open: boolean;
  onClose: () => void;
  run: AgentRun | null;
  technical: boolean;
}) {
  const panelRef = useRef<HTMLElement>(null);
  const closeRef = useRef(onClose);
  const titleId = useId();
  const summaryHeadingId = useId();

  useEffect(() => {
    closeRef.current = onClose;
  }, [onClose]);

  const model = useMemo(() => (run ? buildRunEvidence(run) : null), [run]);
  const summary = useMemo(() => (model ? buildPlainSummary(model) : null), [model]);

  useEffect(() => {
    if (!open) return;
    const panel = panelRef.current;
    if (!panel) return;
    const previouslyFocused = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const initial = focusableElements(panel);
    (initial[0] || panel).focus();

    const onKeyDown = (event: KeyboardEvent) => {
      const items = focusableElements(panel);
      const currentIndex = items.indexOf(document.activeElement as HTMLElement);
      const action = dialogKeyAction(event, currentIndex, items.length);
      if (!action) return;
      event.preventDefault();
      if (action.type === "close") {
        closeRef.current();
        return;
      }
      items[action.index]?.focus();
    };

    document.addEventListener("keydown", onKeyDown);
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.removeEventListener("keydown", onKeyDown);
      document.body.style.overflow = previousOverflow;
      if (previouslyFocused && document.contains(previouslyFocused)) previouslyFocused.focus();
    };
  }, [open]);

  if (!open || !run || !model || !summary) return null;

  return (
    <div className="fixed inset-0 z-50" data-testid="evidence-drawer-root">
      <div
        className="absolute inset-0 bg-black/45"
        onClick={() => closeRef.current()}
        aria-hidden="true"
        data-testid="evidence-drawer-backdrop"
      />
      <aside
        ref={panelRef}
        id={id}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        tabIndex={-1}
        data-testid="evidence-drawer"
        className="absolute inset-y-0 right-0 flex h-full w-full max-w-full flex-col border-l border-border bg-surface shadow-pop focus:outline-none md:w-[560px]"
      >
        <div className="flex items-start justify-between gap-3 border-b border-border px-4 py-3.5">
          <div className="min-w-0">
            <h2 id={titleId} className="flex items-center gap-1.5 text-[14px] font-semibold tracking-[-0.015em] text-foreground">
              <FileText className="h-4 w-4 shrink-0 text-primary" /> Evidence for this answer
            </h2>
            <p className="mt-0.5 text-[11px] leading-relaxed text-muted">
              How Nexus checked this answer. The summary comes from stored run data only.
            </p>
          </div>
          <button
            type="button"
            onClick={() => closeRef.current()}
            className="shrink-0 rounded-md p-1.5 text-muted transition hover:bg-surface-2 hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/35"
            aria-label="Close evidence panel"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto overflow-x-hidden px-4 py-4">
          <section
            aria-labelledby={summaryHeadingId}
            data-testid="evidence-plain-summary"
            className="min-w-0 rounded-lg border border-border bg-subtle px-3.5 py-3"
          >
            <h3 id={summaryHeadingId} className="mb-1.5 text-[10.5px] font-semibold uppercase tracking-[0.07em] text-muted">
              Plain summary
            </h3>
            <SummaryRow label="What was asked">{summary.asked}</SummaryRow>
            <SummaryRow label="What code verified">{summary.verified}</SummaryRow>
            <SummaryRow label="What ran">{summary.ran}</SummaryRow>
            <SummaryRow label="Verdict">{summary.verdict}</SummaryRow>
          </section>

          {technical && <RunTechnical model={model} />}
        </div>
      </aside>
    </div>
  );
}
