"use client";

import { useEffect, useId, useMemo, useRef, useState } from "react";
import {
  AlertTriangle,
  Brain,
  Check,
  ChevronDown,
  Circle,
  Copy,
  FileText,
  Info,
  ShieldAlert,
  ShieldCheck,
  Wrench,
  XCircle,
} from "lucide-react";
import { Badge, Button } from "@/components/ui";
import {
  AI_SUMMARY_LABEL,
  MISSING_TEXT,
  SCOPE_NOTE,
  TOOL_LABELS,
  buildEvidenceView,
  copyJson,
  modeMeta,
  type EvidenceStep,
  type FinalModel,
  type PlanningModel,
  type ResolutionModel,
  type RiskStepModel,
  type RunEvidenceModel,
  type ToolStepModel,
} from "@/lib/evidence";
import type { AgentRun } from "@/lib/types";
import { cn } from "@/lib/utils";

async function copyText(text: string): Promise<boolean> {
  try {
    if (typeof navigator !== "undefined" && navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    /* fall through to legacy copy */
  }
  try {
    if (typeof document === "undefined") return false;
    const area = document.createElement("textarea");
    area.value = text;
    area.setAttribute("readonly", "");
    area.style.position = "fixed";
    area.style.opacity = "0";
    document.body.appendChild(area);
    area.select();
    const ok = document.execCommand("copy");
    document.body.removeChild(area);
    return ok;
  } catch {
    return false;
  }
}

function useCopy() {
  const [state, setState] = useState<"idle" | "copied" | "failed">("idle");
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(
    () => () => {
      if (timer.current) clearTimeout(timer.current);
    },
    []
  );
  const copy = async (text: string) => {
    const ok = await copyText(text);
    setState(ok ? "copied" : "failed");
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => setState("idle"), 1600);
  };
  return { state, copy };
}

function CopyButton({ text, label = "Copy JSON", compact = false }: { text: string; label?: string; compact?: boolean }) {
  const { state, copy } = useCopy();
  const textLabel = state === "copied" ? "Copied" : state === "failed" ? "Copy failed" : label;
  return (
    <button
      type="button"
      onClick={() => void copy(text)}
      className={cn(
        "inline-flex shrink-0 items-center gap-1 rounded-md border border-border bg-surface font-medium text-muted transition-colors hover:border-border-strong hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/35",
        compact ? "h-5 px-1.5 text-[10px]" : "h-6 px-2 text-[10.5px]",
        state === "copied" && "border-success/40 text-success",
        state === "failed" && "border-danger/40 text-danger"
      )}
      aria-label={`${label}${compact ? "" : ` (${label})`}`}
      title={label}
    >
      {state === "copied" ? <Check className="h-3 w-3" /> : state === "failed" ? <XCircle className="h-3 w-3" /> : <Copy className="h-3 w-3" />}
      <span aria-live="polite">{textLabel}</span>
    </button>
  );
}

function MissingNote({ children }: { children?: React.ReactNode }) {
  return (
    <p className="rounded-md border border-dashed border-border bg-surface px-2 py-1.5 text-[11px] italic text-muted">
      {children ?? MISSING_TEXT}
    </p>
  );
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <span className="flex min-w-0 flex-wrap gap-x-1.5 gap-y-0.5">
      <span className="text-muted">{label}:</span>
      <span className="min-w-0 break-words">{children}</span>
    </span>
  );
}

function JsonPanel({ value, label }: { value: unknown; label?: string }) {
  return (
    <div className="min-w-0">
      {label && <p className="mb-1 text-[10.5px] font-semibold uppercase tracking-wide text-muted">{label}</p>}
      <pre className="max-h-56 max-w-full overflow-auto whitespace-pre-wrap break-all rounded-md border border-border bg-surface p-2 font-mono text-[10.5px] leading-relaxed text-foreground-2">
        {copyJson(value)}
      </pre>
    </div>
  );
}

function ScopeNote() {
  return (
    <p className="flex items-start gap-1.5 rounded-md border border-border bg-surface px-2 py-1.5 text-[10.5px] leading-relaxed text-muted">
      <Info className="mt-0.5 h-3 w-3 shrink-0" />
      <span>{SCOPE_NOTE}</span>
    </p>
  );
}

function ViolationList({ violations, recorded }: { violations: string[]; recorded: boolean }) {
  if (violations.length > 0) {
    return (
      <ul className="flex flex-col gap-0.5">
        {violations.map((violation, index) => (
          <li key={index} className="flex items-start gap-1.5 break-words text-[11px] text-warning">
            <AlertTriangle className="mt-0.5 h-3 w-3 shrink-0" />
            <span className="min-w-0">{violation}</span>
          </li>
        ))}
      </ul>
    );
  }
  return <MissingNote>{recorded ? "No violations were recorded." : MISSING_TEXT}</MissingNote>;
}

function PlanningBody({ planning }: { planning: PlanningModel }) {
  if (planning.missing) return <MissingNote />;
  return (
    <div className="flex min-w-0 flex-col gap-1.5">
      <div className="flex flex-wrap gap-x-3 gap-y-1">
        <Field label="Source">{planning.source ?? MISSING_TEXT}</Field>
        {planning.reason && <Field label="Reason">{planning.reason}</Field>}
      </div>
      {planning.fallbackReason && <Field label="Fallback reason">{planning.fallbackReason}</Field>}
      <Field label="Tools">
        {planning.tools.length > 0 ? planning.tools.map((t) => TOOL_LABELS[t] || t).join(", ") : "None"}
      </Field>
      {planning.unapplied.length > 0 && <Field label="Unapplied references">{planning.unapplied.join(", ")}</Field>}
      <div className="min-w-0">
        <p className="mb-1 text-[10.5px] font-semibold uppercase tracking-wide text-muted">
          Pre-resolution plan — as the model asked
        </p>
        {planning.callsRecorded ? <JsonPanel value={planning.calls} /> : <MissingNote />}
      </div>
    </div>
  );
}

function ResolutionBody({ resolution }: { resolution: ResolutionModel }) {
  if (resolution.missing) {
    return (
      <div className="flex min-w-0 flex-col gap-1.5">
        <MissingNote />
        <ScopeNote />
      </div>
    );
  }
  const failed = resolution.status === "error";
  return (
    <div className="flex min-w-0 flex-col gap-1.5">
      <div className="flex flex-wrap items-center gap-1.5">
        <span className="text-muted">Status:</span>
        <Badge
          color={failed ? "rgb(var(--danger))" : "rgb(var(--success))"}
          bg={failed ? "rgb(var(--danger) / 0.14)" : "rgb(var(--success) / 0.14)"}
          dot
        >
          {failed ? "Resolution failed" : resolution.status === "ok" ? "Resolved" : resolution.status || MISSING_TEXT}
        </Badge>
      </div>
      {resolution.message && (
        <div
          className={cn(
            "break-words rounded-md border px-2 py-1.5 text-[11px] leading-relaxed",
            failed ? "border-danger/30 bg-danger/10 text-danger" : "border-border bg-surface text-foreground-2"
          )}
        >
          {resolution.message}
        </div>
      )}
      {resolution.unresolved.length > 0 && (
        <div className="min-w-0">
          <p className="mb-1 text-[10.5px] font-semibold uppercase tracking-wide text-muted">Unresolved names</p>
          <ul className="list-disc space-y-0.5 pl-4">
            {resolution.unresolved.map((name, index) => (
              <li key={index} className="break-words text-[11px] text-foreground-2">
                {name}
              </li>
            ))}
          </ul>
        </div>
      )}
      <div className="min-w-0">
        <p className="mb-1 text-[10.5px] font-semibold uppercase tracking-wide text-muted">Resolved calls — names to ids</p>
        {resolution.resolvedCalls.length > 0 ? (
          <JsonPanel value={resolution.resolvedCalls} />
        ) : (
          <p className="text-[11px] text-muted">{failed ? "No calls were resolved." : "No tool calls to resolve."}</p>
        )}
      </div>
      <ScopeNote />
    </div>
  );
}

function ToolBody({ tool, summary }: { tool: ToolStepModel; summary: string }) {
  if (!tool.tool) return <p className="text-muted">{summary}</p>;
  return (
    <div className="flex min-w-0 flex-col gap-1.5">
      <div className="flex flex-wrap items-center gap-1.5">
        <Badge
          color={tool.ok ? "rgb(var(--success))" : "rgb(var(--danger))"}
          bg={tool.ok ? "rgb(var(--success) / 0.14)" : "rgb(var(--danger) / 0.14)"}
          dot
        >
          {tool.ok ? "OK" : "Error"}
        </Badge>
        {tool.durationMs !== null && <span className="text-muted">{tool.durationMs} ms</span>}
        <span className="break-all font-mono text-[10.5px] text-muted">{tool.tool}</span>
      </div>
      {!tool.ok && (
        <div className="break-words rounded-md border border-danger/30 bg-danger/10 px-2 py-1.5 text-[11px] text-danger">
          {tool.error || "The tool failed."}
        </div>
      )}
      {tool.ok && tool.isEmpty && (
        <div className="rounded-md border border-warning/30 bg-warning/10 px-2 py-1.5 text-[11px] text-warning">
          This tool returned no data.
        </div>
      )}
      {tool.summary && <Field label="Result summary">{tool.summary}</Field>}
      {tool.counts.length > 0 && <Field label="Result counts">{tool.counts.join(" · ")}</Field>}
      <JsonPanel label="Resolved arguments used" value={tool.arguments} />
      {!tool.resultRecorded ? (
        <div className="min-w-0">
          <p className="mb-1 text-[10.5px] font-semibold uppercase tracking-wide text-muted">Raw result JSON</p>
          <MissingNote />
        </div>
      ) : (
        <details className="group/raw min-w-0 rounded-md border border-border bg-surface">
          <summary className="flex cursor-pointer list-none items-center gap-1 px-2 py-1.5 text-[11px] font-medium text-muted">
            <ChevronDown className="h-3 w-3 shrink-0 transition-transform group-open/raw:rotate-180" />
            Raw result JSON
          </summary>
          <div className="min-w-0 border-t border-border p-2">
            {tool.dataRecorded ? (
              <pre className="max-h-56 max-w-full overflow-auto whitespace-pre-wrap break-all font-mono text-[10.5px] leading-relaxed text-foreground-2">
                {copyJson(tool.data)}
              </pre>
            ) : (
              <MissingNote />
            )}
          </div>
        </details>
      )}
    </div>
  );
}

function RiskBody({ risk }: { risk: RiskStepModel }) {
  if (risk.state === "not_needed") return <MissingNote>Risk analysis was not needed for this request.</MissingNote>;
  if (risk.state === "missing") return <MissingNote />;
  const levelColor =
    risk.riskLevel === "high" ? "rgb(var(--danger))" : risk.riskLevel === "medium" ? "rgb(var(--warning))" : "rgb(var(--success))";
  const levelBg =
    risk.riskLevel === "high"
      ? "rgb(var(--danger) / 0.14)"
      : risk.riskLevel === "medium"
        ? "rgb(var(--warning) / 0.14)"
        : "rgb(var(--success) / 0.14)";
  return (
    <div className="flex min-w-0 flex-col gap-1.5">
      <div className="flex flex-wrap items-center gap-1.5">
        {risk.riskLevel && (
          <Badge color={levelColor} bg={levelBg} dot>
            {risk.riskLevel} risk
          </Badge>
        )}
        <Field label="Deterministic score">{risk.score ?? MISSING_TEXT}</Field>
        <Field label="Source">{risk.source ?? MISSING_TEXT}</Field>
        {risk.aiLabel && (
          <Badge color="rgb(var(--info))" bg="rgb(var(--info) / 0.14)" dot>
            {AI_SUMMARY_LABEL}
          </Badge>
        )}
      </div>
      {risk.findings.length > 0 ? (
        <ul className="flex flex-col gap-1">
          {risk.findings.map((finding, index) => (
            <li key={index} className="break-words text-[11px] leading-relaxed text-muted">
              <span className="font-medium text-foreground-2">{finding.title}</span>
              {finding.recommended_next_step ? <span> — {finding.recommended_next_step}</span> : null}
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-[11px] text-muted">No findings were recorded.</p>
      )}
    </div>
  );
}

function FinalBody({ model }: { model: FinalModel }) {
  const { final } = { final: model };
  if (final.missing && !final.groundingRecorded) return <MissingNote />;
  return (
    <div className="flex min-w-0 flex-col gap-1.5">
      <div className="flex flex-wrap items-center gap-1.5">
        <span className="text-muted">Grounding:</span>
        {final.groundingRecorded ? (
          <Badge color={final.groundingMeta.color} bg={final.groundingMeta.bg} dot>
            {final.groundingLabel}
          </Badge>
        ) : (
          <span className="italic text-muted">{MISSING_TEXT}</span>
        )}
        <Badge color={modeMeta(final.modeKey).color} bg={modeMeta(final.modeKey).bg}>
          {final.modeLabel}
        </Badge>
        <Field label="Latency">{final.latencyLabel}</Field>
      </div>
      {final.groundingRecorded && final.groundingKey === "fallback" && (
        <div className="min-w-0">
          <p className="mb-1 text-[10.5px] font-semibold uppercase tracking-wide text-muted">Grounding violations</p>
          <ViolationList violations={final.violations} recorded={final.violationsRecorded} />
        </div>
      )}
    </div>
  );
}

function StepBody({ step }: { step: EvidenceStep }) {
  if (step.kind === "planning" && step.planning) return <PlanningBody planning={step.planning} />;
  if (step.kind === "resolution" && step.resolution) return <ResolutionBody resolution={step.resolution} />;
  if (step.kind === "tool" && step.tool) return <ToolBody tool={step.tool} summary={step.summary} />;
  if (step.kind === "risk" && step.risk) return <RiskBody risk={step.risk} />;
  if (step.kind === "final" && step.final) return <FinalBody model={step.final} />;
  return <MissingNote />;
}

function StepIcon({ step }: { step: EvidenceStep }) {
  const className = cn(
    "h-3.5 w-3.5 shrink-0",
    step.status === "failed"
      ? "text-danger"
      : step.status === "empty"
        ? "text-warning"
        : step.status === "missing" || step.status === "skipped"
          ? "text-muted/60"
          : step.kind === "risk"
            ? "text-warning"
            : step.kind === "final"
              ? "text-success"
              : "text-primary"
  );
  if (step.status === "failed") return <XCircle className={className} />;
  if (step.status === "missing" || step.status === "skipped") return <Circle className={className} />;
  if (step.kind === "planning") return <Brain className={className} />;
  if (step.kind === "resolution") return <ShieldCheck className={className} />;
  if (step.kind === "tool") return <Wrench className={className} />;
  if (step.kind === "risk") return <ShieldAlert className={className} />;
  return <FileText className={className} />;
}

function StepCard({ step }: { step: EvidenceStep }) {
  const [open, setOpen] = useState(false);
  const panelId = useId();
  const { state, copy } = useCopy();
  const copyLabel = state === "copied" ? "Copied" : state === "failed" ? "Copy failed" : "Copy JSON";
  return (
    <div
      className={cn(
        "min-w-0 rounded-lg border bg-subtle",
        step.flagged ? (step.status === "failed" ? "border-danger/40" : "border-warning/40") : "border-border"
      )}
    >
      <div className="flex items-start gap-1.5 px-2 py-1.5">
        <button
          type="button"
          onClick={() => setOpen((value) => !value)}
          aria-expanded={open}
          aria-controls={panelId}
          className="flex min-w-0 flex-1 items-start gap-1.5 rounded text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/35"
        >
          <ChevronDown
            className={cn("mt-0.5 h-3.5 w-3.5 shrink-0 text-muted transition-transform duration-200", open && "rotate-180")}
          />
          <span className="mt-0.5 shrink-0">
            <StepIcon step={step} />
          </span>
          <span className="min-w-0 flex-1">
            <span className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5">
              <span
                className={cn(
                  "text-[11.5px] font-medium",
                  step.status === "missing" || step.status === "skipped"
                    ? "text-muted"
                    : step.status === "failed"
                      ? "text-danger"
                      : "text-foreground-2"
                )}
              >
                {step.label}
              </span>
              {step.subtitle && <span className="text-[10.5px] text-muted">{step.subtitle}</span>}
              {step.kind === "tool" && step.tool && !step.tool.ok && (
                <span className="rounded bg-danger/12 px-1 text-[10px] font-medium text-danger">failed</span>
              )}
              {step.kind === "tool" && step.tool && step.tool.ok && step.tool.isEmpty && step.tool.resultRecorded && (
                <span className="rounded bg-warning/15 px-1 text-[10px] font-medium text-warning">empty</span>
              )}
              {step.status === "missing" && <span className="text-[10px] italic text-muted">not recorded</span>}
            </span>
            {step.summary && (
              <span className="mt-0.5 block break-words text-[11px] leading-relaxed text-muted">{step.summary}</span>
            )}
          </span>
        </button>
        <button
          type="button"
          onClick={() => void copy(copyJson(step.payload))}
          aria-label={`Copy JSON for ${step.label}`}
          className={cn(
            "inline-flex h-5 shrink-0 items-center gap-1 rounded-md border border-border bg-surface px-1.5 text-[10px] font-medium text-muted transition-colors hover:border-border-strong hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/35",
            state === "copied" && "border-success/40 text-success",
            state === "failed" && "border-danger/40 text-danger"
          )}
        >
          {state === "copied" ? <Check className="h-3 w-3" /> : state === "failed" ? <XCircle className="h-3 w-3" /> : <Copy className="h-3 w-3" />}
          <span aria-live="polite">{copyLabel}</span>
        </button>
      </div>
      <div
        id={panelId}
        className={cn(
          "grid transition-all duration-200 ease-out",
          open ? "grid-rows-[1fr] opacity-100" : "grid-rows-[0fr] opacity-0"
        )}
        aria-hidden={!open}
        inert={!open}
      >
        <div className="min-h-0 overflow-hidden">
          <div className="min-w-0 border-t border-border px-2.5 py-2 text-[11px] leading-relaxed text-foreground-2">
            <StepBody step={step} />
          </div>
        </div>
      </div>
    </div>
  );
}

/** Clean run header for the chat thread: exactly two chips and View evidence. */
export function RunHeader({
  run,
  controlsId,
  open,
  onOpenEvidence,
}: {
  run: AgentRun;
  controlsId: string;
  open: boolean;
  onOpenEvidence: () => void;
}) {
  const view = useMemo(() => buildEvidenceView(run, false), [run]);
  const { chips, fallbackNote } = view.thread;
  const [noteOpen, setNoteOpen] = useState(false);
  const noteId = useId();
  return (
    <div className="min-w-0" data-testid="run-header">
      <div className="flex flex-wrap items-center gap-1.5">
        {chips.map((chip) =>
          chip.expandable ? (
            <button
              key={chip.kind}
              type="button"
              onClick={() => setNoteOpen((value) => !value)}
              aria-expanded={noteOpen}
              aria-controls={noteId}
              title="Show what this means"
              className="inline-flex items-center gap-0.5 rounded-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/35"
            >
              <Badge color={chip.color} bg={chip.bg} dot>
                {chip.label}
              </Badge>
              <ChevronDown className={cn("h-3 w-3 text-muted transition-transform duration-200", noteOpen && "rotate-180")} />
            </button>
          ) : (
            <Badge key={chip.kind} color={chip.color} bg={chip.bg} dot>
              {chip.label}
            </Badge>
          )
        )}
        <button
          type="button"
          onClick={onOpenEvidence}
          aria-expanded={open}
          aria-controls={controlsId}
          className="ml-auto inline-flex h-6 shrink-0 items-center gap-1 rounded-md border border-border bg-surface px-2 text-[10.5px] font-medium text-muted transition-colors hover:border-border-strong hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/35"
        >
          <FileText className="h-3 w-3" /> View evidence
        </button>
      </div>
      {fallbackNote && (
        <div
          id={noteId}
          className={cn(
            "grid transition-all duration-200 ease-out",
            noteOpen ? "mt-1.5 grid-rows-[1fr] opacity-100" : "grid-rows-[0fr] opacity-0"
          )}
          aria-hidden={!noteOpen}
          inert={!noteOpen}
        >
          <div className="min-h-0 overflow-hidden">
            <p className="break-words rounded-md border border-warning/30 bg-warning/10 px-2 py-1.5 text-[11px] leading-relaxed text-warning">
              {fallbackNote}
            </p>
          </div>
        </div>
      )}
    </div>
  );
}

/** One source line for the answer, derived from the shared status map. */
export function RunSourceLine({ run }: { run: AgentRun }) {
  const view = useMemo(() => buildEvidenceView(run, false), [run]);
  const grounding = run.grounding;
  const Icon = grounding === "fallback" ? AlertTriangle : grounding === "passed" ? ShieldCheck : Info;
  return (
    <p className="flex items-start gap-1.5 px-0.5 text-[11px] leading-snug text-muted" data-testid="run-source-line">
      <Icon
        className={cn(
          "mt-0.5 h-3 w-3 shrink-0",
          grounding === "fallback" ? "text-warning" : grounding === "passed" ? "text-success" : "text-muted"
        )}
      />
      <span className="min-w-0 break-words">{view.thread.sourceLine}</span>
    </p>
  );
}

/** Full 2A-3 technical inspector. Rendered only inside the drawer when the setting is ON. */
export function RunTechnical({ model }: { model: RunEvidenceModel }) {
  const { header } = model;
  const { state, copy } = useCopy();
  const fullLabel = state === "copied" ? "Copied" : state === "failed" ? "Copy failed" : "Copy full evidence";
  return (
    <section
      className="mt-5 min-w-0 border-t border-border pt-4"
      aria-labelledby="technical-evidence-heading"
      data-testid="evidence-technical"
    >
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <h3 id="technical-evidence-heading" className="text-[12.5px] font-semibold tracking-[-0.015em] text-foreground">
            Technical evidence
          </h3>
          <p className="mt-0.5 text-[11px] leading-relaxed text-muted">
            Stored run details: pre-resolution plan, resolved arguments and raw results.
          </p>
        </div>
        <Button
          variant="secondary"
          size="sm"
          onClick={() => void copy(copyJson(model.fullPayload))}
          className="h-6 shrink-0 px-2 text-[10.5px]"
        >
          {state === "copied" ? <Check className="h-3 w-3" /> : state === "failed" ? <XCircle className="h-3 w-3" /> : <Copy className="h-3 w-3" />}
          <span aria-live="polite">{fullLabel}</span>
        </Button>
      </div>
      <div className="mt-2 flex flex-wrap items-center gap-1.5">
        <Badge color="rgb(var(--muted))" bg="rgb(var(--muted) / 0.12)">
          {header.promptLabel}
        </Badge>
        <Badge color="rgb(var(--muted))" bg="rgb(var(--muted) / 0.12)">
          {header.latencyLabel}
        </Badge>
        {header.tokenLabel && (
          <Badge color="rgb(var(--muted))" bg="rgb(var(--muted) / 0.12)">
            {header.tokenLabel}
          </Badge>
        )}
      </div>
      <div className="mt-2 flex min-w-0 flex-col gap-1">
        {model.steps.map((step) => (
          <StepCard key={step.id} step={step} />
        ))}
      </div>
    </section>
  );
}
