import type { AgentRun, HealthFinding } from "./types.ts";
import { groundingSourceLine, statusMeta, type StatusMeta } from "./status.ts";

export const MISSING_TEXT = "Not recorded for this run";
export const SCOPE_NOTE = "Workspace and user scope is injected from the session, never from the model.";
export const AI_SUMMARY_LABEL = "AI summary from computed data";

export const TOOL_LABELS: Record<string, string> = {
  get_project_status: "Project status",
  get_project_tasks: "Project tasks",
  get_overdue_tasks: "Overdue tasks",
  get_blocked_tasks: "Blocked tasks",
  get_team_workload: "Team workload",
  get_upcoming_deadlines: "Upcoming deadlines",
  suggest_priorities: "Priority suggestions",
  generate_project_report: "Project report data",
  create_task: "Create task proposal",
  update_task: "Update task proposal",
};

export const MODE_META: Record<string, StatusMeta> = {
  llm: { label: "AI planner", color: "rgb(var(--primary))", bg: "rgb(var(--primary) / 0.14)" },
  offline_fallback: { label: "Basic planner — AI unavailable", color: "rgb(var(--warning))", bg: "rgb(var(--warning) / 0.14)" },
  offline: { label: "Offline mode", color: "rgb(var(--muted))", bg: "rgb(var(--muted) / 0.14)" },
};

export function modeMeta(mode?: string | null): StatusMeta {
  if (typeof mode === "string" && MODE_META[mode]) return MODE_META[mode];
  return {
    label: mode ? `Mode: ${mode}` : MISSING_TEXT,
    color: "rgb(var(--muted))",
    bg: "rgb(var(--muted) / 0.14)",
  };
}

export function modeLabel(mode?: string | null): string {
  return modeMeta(mode).label;
}

export function latencyMs(run?: { started_at?: string | null; finished_at?: string | null } | null): number | null {
  if (!run?.started_at || !run?.finished_at) return null;
  const start = new Date(run.started_at).getTime();
  const end = new Date(run.finished_at).getTime();
  if (!Number.isFinite(start) || !Number.isFinite(end) || end < start) return null;
  return end - start;
}

export function formatDuration(ms: number): string {
  if (ms < 1000) return `${Math.max(0, Math.round(ms))} ms`;
  if (ms < 60_000) return `${(ms / 1000).toFixed(1)} s`;
  const minutes = Math.floor(ms / 60_000);
  const seconds = Math.round((ms % 60_000) / 1000);
  return `${minutes}m ${seconds}s`;
}

function firstNumber(...values: unknown[]): number | null {
  for (const value of values) {
    if (typeof value === "number" && Number.isFinite(value)) return value;
  }
  return null;
}

/** Token chip text. Returns null when the run has no stored token usage. */
export function tokenLabel(usage?: Record<string, unknown> | null): string | null {
  if (!usage || typeof usage !== "object") return null;
  const total = firstNumber(usage.total_tokens, usage.total);
  const input = firstNumber(usage.input_tokens, usage.prompt_tokens, usage.input);
  const output = firstNumber(usage.output_tokens, usage.completion_tokens, usage.output);
  if (total !== null) {
    if (input !== null && output !== null) return `Tokens: ${total} (in ${input} / out ${output})`;
    return `Tokens: ${total}`;
  }
  if (input !== null || output !== null) return `Tokens: in ${input ?? 0} / out ${output ?? 0}`;
  const numbers = Object.values(usage).filter((v): v is number => typeof v === "number" && Number.isFinite(v));
  if (numbers.length > 0) return `Tokens: ${numbers.reduce((a, b) => a + b, 0)}`;
  return null;
}

function isRecord(value: unknown): value is Record<string, any> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function hasRecords(node: unknown): boolean {
  if (Array.isArray(node)) return node.length > 0;
  if (isRecord(node)) return Object.values(node).some((v) => hasRecords(v));
  if (typeof node === "boolean" || node === null || node === undefined || typeof node === "string") return false;
  return node !== 0;
}

function resultCounts(data: unknown): string[] {
  if (!isRecord(data)) return [];
  const counts: string[] = [];
  for (const [key, value] of Object.entries(data)) {
    if (Array.isArray(value)) counts.push(`${key.replace(/_/g, " ")}: ${value.length}`);
  }
  if (counts.length === 0) {
    for (const [key, value] of Object.entries(data)) {
      if (typeof value === "number" && /count|total/i.test(key)) counts.push(`${key.replace(/_/g, " ")}: ${value}`);
    }
  }
  return counts;
}

export interface PlanningModel {
  missing: boolean;
  source: string | null;
  reason: string | null;
  fallbackReason: string | null;
  tools: string[];
  callsRecorded: boolean;
  calls: { name: string; arguments: Record<string, any> }[] | null;
  unapplied: string[];
  rawPlan: Record<string, any> | null;
}

export interface ResolutionModel {
  missing: boolean;
  status: string | null;
  message: string | null;
  unresolved: string[];
  resolvedCalls: { name: string; arguments: Record<string, any> }[];
}

export interface ToolStepModel {
  id: string;
  tool: string;
  label: string;
  arguments: Record<string, any>;
  ok: boolean;
  error: string | null;
  summary: string;
  durationMs: number | null;
  counts: string[];
  data: unknown;
  dataRecorded: boolean;
  resultRecorded: boolean;
  isEmpty: boolean;
  flagged: boolean;
  legacy: boolean;
  rawCall: Record<string, any> | null;
  rawResult: Record<string, any> | null;
  rawEvent: Record<string, any> | null;
}

export interface RiskStepModel {
  state: "recorded" | "not_needed" | "missing";
  missing: boolean;
  needed: boolean | null;
  score: number | null;
  riskLevel: string | null;
  source: string | null;
  aiLabel: boolean;
  findings: HealthFinding[];
}

export interface FinalModel {
  missing: boolean;
  groundingRecorded: boolean;
  groundingKey: string;
  groundingLabel: string;
  groundingMeta: StatusMeta;
  violations: string[];
  violationsRecorded: boolean;
  modeKey: string | null;
  modeLabel: string;
  latencyMs: number | null;
  latencyLabel: string;
}

export interface HeaderModel {
  modeKey: string | null;
  mode: StatusMeta;
  fallbackReason: string | null;
  groundingKey: string | null;
  grounding: StatusMeta;
  groundingLabel: string;
  violations: string[];
  violationsRecorded: boolean;
  promptVersion: string | null;
  promptLabel: string;
  latencyMs: number | null;
  latencyLabel: string;
  tokenLabel: string | null;
}

export type EvidenceStepKind = "planning" | "resolution" | "tool" | "risk" | "final";

export interface EvidenceStep {
  id: string;
  kind: EvidenceStepKind;
  label: string;
  subtitle?: string;
  summary: string;
  status: "done" | "failed" | "skipped" | "empty" | "missing";
  flagged: boolean;
  missing: boolean;
  payload: unknown;
  planning?: PlanningModel;
  resolution?: ResolutionModel;
  tool?: ToolStepModel;
  risk?: RiskStepModel;
  final?: FinalModel;
}

export interface RunEvidenceModel {
  runId: string | null;
  header: HeaderModel;
  planning: PlanningModel;
  resolution: ResolutionModel;
  toolSteps: ToolStepModel[];
  risk: RiskStepModel;
  final: FinalModel;
  steps: EvidenceStep[];
  fullPayload: Record<string, unknown>;
}

export function copyJson(value: unknown): string {
  return JSON.stringify(value ?? null, null, 2);
}

type RunInput = Partial<AgentRun> & Record<string, any>;

export function fullEvidencePayload(run?: RunInput | null): Record<string, unknown> {
  const r: RunInput = isRecord(run) ? run : {};
  return {
    run_id: r.id ?? null,
    conversation_id: r.conversation_id ?? null,
    prompt_version: r.prompt_version ?? null,
    mode: r.mode ?? null,
    grounding: r.grounding ?? null,
    grounding_violations: Array.isArray(r.grounding_violations) ? r.grounding_violations : null,
    started_at: r.started_at ?? null,
    finished_at: r.finished_at ?? null,
    latency_ms: latencyMs(r),
    token_usage: isRecord(r.token_usage) ? r.token_usage : null,
    plan: isRecord(r.plan) ? r.plan : null,
    tool_calls: Array.isArray(r.tool_calls) ? r.tool_calls : null,
    tool_results: Array.isArray(r.tool_results) ? r.tool_results : null,
    risk_findings: Array.isArray(r.risk_findings) ? r.risk_findings : null,
    events: Array.isArray(r.events) ? r.events : null,
    final_response: r.final_response ?? null,
    error: r.error ?? null,
  };
}

export function buildRunEvidence(run?: RunInput | null): RunEvidenceModel {
  const r: RunInput = isRecord(run) ? run : {};
  const runId = typeof r.id === "string" ? r.id : null;
  const plan: Record<string, any> = isRecord(r.plan) ? r.plan : {};
  const events: Record<string, any>[] = Array.isArray(r.events) ? r.events.filter(isRecord) : [];

  // ---------------------------------------------------------------- planning
  const rawCalls = Array.isArray(plan.calls) ? plan.calls : null;
  const calls = rawCalls
    ? rawCalls.filter(isRecord).map((c) => ({
        name: String(c.name ?? ""),
        arguments: isRecord(c.arguments) ? c.arguments : {},
      }))
    : null;
  const tools = Array.isArray(plan.tools)
    ? plan.tools.map(String)
    : calls
      ? calls.map((c) => c.name)
      : [];
  const hasPlan = Object.keys(plan).length > 0;
  const planning: PlanningModel = {
    missing: !hasPlan,
    source: typeof plan.source === "string" ? plan.source : null,
    reason: typeof plan.reason === "string" ? plan.reason : null,
    fallbackReason: typeof plan.fallback_reason === "string" && plan.fallback_reason ? plan.fallback_reason : null,
    tools,
    callsRecorded: calls !== null,
    calls,
    unapplied: Array.isArray(plan.unapplied_references) ? plan.unapplied_references.map(String) : [],
    rawPlan: hasPlan ? plan : null,
  };

  // ---------------------------------------------------------------- resolution
  const rawResolution = isRecord(plan.resolution) ? plan.resolution : null;
  const resolution: ResolutionModel = {
    missing: rawResolution === null,
    status: rawResolution && typeof rawResolution.status === "string" ? rawResolution.status : null,
    message: rawResolution && typeof rawResolution.message === "string" && rawResolution.message ? rawResolution.message : null,
    unresolved: rawResolution && Array.isArray(rawResolution.unresolved) ? rawResolution.unresolved.map(String) : [],
    resolvedCalls:
      rawResolution && Array.isArray(rawResolution.resolved_calls)
        ? rawResolution.resolved_calls.filter(isRecord).map((c) => ({
            name: String(c.name ?? ""),
            arguments: isRecord(c.arguments) ? c.arguments : {},
          }))
        : [],
  };

  // ---------------------------------------------------------------- tool steps
  const callRecords: Record<string, any>[] = Array.isArray(r.tool_calls) ? r.tool_calls.filter(isRecord) : [];
  const resultRecords: Record<string, any>[] = Array.isArray(r.tool_results) ? r.tool_results.filter(isRecord) : [];
  let toolSteps: ToolStepModel[] = [];
  let toolDataRecorded = callRecords.length > 0 || resultRecords.length > 0;

  if (toolDataRecorded) {
    const length = Math.max(callRecords.length, resultRecords.length);
    toolSteps = Array.from({ length }, (_, index) => {
      const call = callRecords[index] ?? null;
      const result = resultRecords[index] ?? null;
      return buildToolStep({
        index,
        tool: String(call?.tool ?? result?.tool ?? "unknown"),
        arguments: isRecord(result?.arguments) ? result.arguments : isRecord(call?.arguments) ? call.arguments : {},
        ok: typeof call?.ok === "boolean" ? call.ok : typeof result?.ok === "boolean" ? result.ok : true,
        error: typeof call?.error === "string" ? call.error : typeof result?.error === "string" ? result.error : null,
        summary: typeof result?.summary === "string" ? result.summary : "",
        durationMs: typeof call?.duration_ms === "number" ? call.duration_ms : null,
        data: result ? result.data : null,
        dataRecorded: result !== null && "data" in result,
        resultRecorded: result !== null,
        rawCall: call,
        rawResult: result,
        rawEvent: null,
        legacy: false,
      });
    });
  } else {
    // Legacy fallback: very old runs may only carry tool events.
    const callEvents = events.filter((e) => e.type === "tool_call");
    const resultEvents = events.filter((e) => e.type === "tool_result");
    if (callEvents.length > 0 || resultEvents.length > 0) {
      toolDataRecorded = true;
      const length = Math.max(callEvents.length, resultEvents.length);
      toolSteps = Array.from({ length }, (_, index) => {
        const callEvent = callEvents[index] ?? null;
        const resultEvent = resultEvents[index] ?? null;
        return buildToolStep({
          index,
          tool: String(callEvent?.tool ?? resultEvent?.tool ?? "unknown"),
          arguments: isRecord(callEvent?.arguments) ? callEvent.arguments : {},
          ok: typeof resultEvent?.ok === "boolean" ? resultEvent.ok : true,
          error: typeof resultEvent?.error === "string" ? resultEvent.error : null,
          summary: typeof resultEvent?.summary === "string" ? resultEvent.summary : "",
          durationMs: typeof resultEvent?.duration_ms === "number" ? resultEvent.duration_ms : null,
          data: resultEvent ? resultEvent.data ?? null : null,
          dataRecorded: resultEvent !== null && resultEvent.data !== undefined && resultEvent.data !== null,
          resultRecorded: resultEvent !== null,
          rawCall: null,
          rawResult: null,
          rawEvent: resultEvent ? { call: callEvent, result: resultEvent } : callEvent ? { call: callEvent } : null,
          legacy: true,
        });
      });
    }
  }

  // ---------------------------------------------------------------- risk
  const findingsEvents = events.filter((e) => e.type === "findings");
  const findingsEvent = findingsEvents.length > 0 ? findingsEvents[findingsEvents.length - 1] : null;
  const riskFindingsRaw = Array.isArray(r.risk_findings) ? r.risk_findings.filter(isRecord) : [];
  const eventFindings = findingsEvent && Array.isArray(findingsEvent.findings) ? findingsEvent.findings.filter(isRecord) : [];
  const findings = (riskFindingsRaw.length > 0 ? riskFindingsRaw : eventFindings) as unknown as HealthFinding[];
  const score = typeof findingsEvent?.score === "number" ? findingsEvent.score : null;
  const riskLevel = typeof findingsEvent?.risk_level === "string" ? findingsEvent.risk_level : null;
  const riskSource = typeof findingsEvent?.source === "string" ? findingsEvent.source : null;
  const needed = typeof plan.needs_risk_analysis === "boolean" ? plan.needs_risk_analysis : null;
  const riskRecorded = findingsEvent !== null || riskFindingsRaw.length > 0 || score !== null;
  const risk: RiskStepModel = {
    state: riskRecorded ? "recorded" : needed === false ? "not_needed" : "missing",
    missing: !riskRecorded && needed !== false,
    needed,
    score,
    riskLevel,
    source: riskSource,
    aiLabel: riskSource === "ai",
    findings,
  };

  // ---------------------------------------------------------------- final + header
  const rawLatency = latencyMs(r);
  const groundingRecorded = typeof r.grounding === "string" && r.grounding.length > 0;
  const groundingKey = groundingRecorded ? String(r.grounding) : "offline";
  const groundingMeta = statusMeta(groundingKey);
  const violationsRecorded = Array.isArray(r.grounding_violations);
  const violations = violationsRecorded ? (r.grounding_violations as unknown[]).map(String) : [];
  const latencyText = rawLatency === null ? MISSING_TEXT : formatDuration(rawLatency);
  const final: FinalModel = {
    missing: !groundingRecorded && !r.final_response && !r.finished_at,
    groundingRecorded,
    groundingKey,
    groundingLabel: groundingRecorded ? groundingMeta.label : MISSING_TEXT,
    groundingMeta,
    violations,
    violationsRecorded,
    modeKey: typeof r.mode === "string" ? r.mode : null,
    modeLabel: modeLabel(r.mode),
    latencyMs: rawLatency,
    latencyLabel: latencyText,
  };
  const header: HeaderModel = {
    modeKey: typeof r.mode === "string" ? r.mode : null,
    mode: modeMeta(r.mode),
    fallbackReason: planning.fallbackReason,
    groundingKey: groundingRecorded ? groundingKey : null,
    grounding: groundingMeta,
    groundingLabel: final.groundingLabel,
    violations,
    violationsRecorded,
    promptVersion: typeof r.prompt_version === "string" && r.prompt_version ? r.prompt_version : null,
    promptLabel:
      typeof r.prompt_version === "string" && r.prompt_version ? `Prompt ${r.prompt_version}` : `Prompt: ${MISSING_TEXT}`,
    latencyMs: rawLatency,
    latencyLabel: `Latency: ${latencyText}`,
    tokenLabel: tokenLabel(isRecord(r.token_usage) ? r.token_usage : null),
  };

  // ---------------------------------------------------------------- steps
  const steps: EvidenceStep[] = [];
  steps.push({
    id: "planning",
    kind: "planning",
    label: "Planning",
    subtitle: "as the model asked",
    summary: planning.missing
      ? MISSING_TEXT
      : planning.callsRecorded
        ? planning.calls && planning.calls.length > 0
          ? `${planning.calls.length} planned call${planning.calls.length === 1 ? "" : "s"}: ${planning.calls.map((c) => TOOL_LABELS[c.name] || c.name).join(", ")}`
          : "No data tools planned"
        : `Pre-resolution calls: ${MISSING_TEXT}`,
    status: planning.missing ? "missing" : "done",
    flagged: false,
    missing: planning.missing,
    planning,
    payload: planning.missing
      ? { run_id: runId, section: "planning", recorded: false }
      : {
          run_id: runId,
          section: "planning",
          recorded: true,
          source: planning.source,
          reason: planning.reason,
          fallback_reason: planning.fallbackReason,
          calls_recorded: planning.callsRecorded,
          plan: planning.rawPlan,
        },
  });

  steps.push({
    id: "resolution",
    kind: "resolution",
    label: "Resolution",
    subtitle: "as code verified",
    summary: resolution.missing
      ? MISSING_TEXT
      : resolution.status === "error"
        ? resolution.message || "Could not resolve tool arguments"
        : resolution.resolvedCalls.length > 0
          ? `${resolution.resolvedCalls.length} tool call${resolution.resolvedCalls.length === 1 ? "" : "s"} resolved`
          : "No tool calls to resolve",
    status: resolution.missing ? "missing" : resolution.status === "error" ? "failed" : "done",
    flagged: !resolution.missing && resolution.status === "error",
    missing: resolution.missing,
    resolution,
    payload: {
      run_id: runId,
      section: "resolution",
      recorded: !resolution.missing,
      resolution: rawResolution,
      scope_note: SCOPE_NOTE,
    },
  });

  if (toolSteps.length === 0) {
    const planned = planning.tools.length > 0;
    const unresolvedMissing = noToolDataMissingToolData(toolDataRecorded, planned, resolution);
    const emptyTool: ToolStepModel = {
      id: "tools",
      tool: "",
      label: "Data tools",
      arguments: {},
      ok: true,
      error: null,
      summary: "",
      durationMs: null,
      counts: [],
      data: null,
      dataRecorded: false,
      resultRecorded: false,
      isEmpty: false,
      flagged: false,
      legacy: false,
      rawCall: null,
      rawResult: null,
      rawEvent: null,
    };
    steps.push({
      id: "tools",
      kind: "tool",
      label: "Data tools",
      summary: unresolvedMissing
        ? MISSING_TEXT
        : resolution.status === "error"
          ? "No data tools ran because resolution failed."
          : "No data tools ran.",
      status: unresolvedMissing ? "missing" : "skipped",
      flagged: false,
      missing: unresolvedMissing,
      tool: emptyTool,
      payload: {
        run_id: runId,
        section: "tools",
        recorded: !unresolvedMissing,
        calls: Array.isArray(r.tool_calls) ? r.tool_calls : null,
        results: Array.isArray(r.tool_results) ? r.tool_results : null,
      },
    });
  }

  for (const tool of toolSteps) {
    steps.push({
      id: tool.id,
      kind: "tool",
      label: tool.label,
      subtitle: tool.legacy ? "from stored events" : "resolved arguments used",
      summary: !tool.resultRecorded
        ? `Result: ${MISSING_TEXT}`
        : !tool.ok
          ? `Error: ${tool.error || "tool failed"}`
          : tool.isEmpty
            ? `${tool.summary || "No data returned"} · empty result`
            : `${tool.summary || "OK"}${tool.counts.length > 0 ? ` · ${tool.counts.join(" · ")}` : ""}`,
      status: !tool.ok ? "failed" : !tool.resultRecorded ? "missing" : tool.isEmpty ? "empty" : "done",
      flagged: tool.flagged,
      missing: !tool.resultRecorded,
      tool,
      payload: {
        run_id: runId,
        section: "tool",
        tool: tool.tool,
        recorded: tool.resultRecorded,
        resolved_arguments: tool.arguments,
        call: tool.rawCall,
        result: tool.rawResult,
        event: tool.rawEvent,
      },
    });
  }

  steps.push({
    id: "risk",
    kind: "risk",
    label: "Risk analysis",
    summary:
      risk.state === "recorded"
        ? `${risk.riskLevel ?? "unknown"} risk · score ${risk.score ?? "—"} · ${risk.findings.length} finding${risk.findings.length === 1 ? "" : "s"}`
        : risk.state === "not_needed"
          ? "Not needed for this request"
          : MISSING_TEXT,
    status: risk.state === "recorded" ? "done" : risk.state === "not_needed" ? "skipped" : "missing",
    flagged: risk.aiLabel,
    missing: risk.missing,
    risk,
    payload: {
      run_id: runId,
      section: "risk",
      recorded: risk.state === "recorded",
      needed,
      risk_level: risk.riskLevel,
      score: risk.score,
      source: risk.source,
      findings: risk.findings,
    },
  });

  steps.push({
    id: "final",
    kind: "final",
    label: "Final response",
    summary: final.missing
      ? MISSING_TEXT
      : `${final.groundingLabel} · ${final.modeLabel} · Latency: ${final.latencyLabel}`,
    status: final.missing ? "missing" : "done",
    flagged: final.groundingRecorded && final.groundingKey === "fallback",
    missing: final.missing,
    final,
    payload: {
      run_id: runId,
      section: "final",
      recorded: !final.missing,
      grounding: r.grounding ?? null,
      grounding_violations: violationsRecorded ? violations : null,
      mode: r.mode ?? null,
      prompt_version: r.prompt_version ?? null,
      latency_ms: rawLatency,
      final_response: r.final_response ?? null,
      error: r.error ?? null,
    },
  });

  return {
    runId,
    header,
    planning,
    resolution,
    toolSteps,
    risk,
    final,
    steps,
    fullPayload: fullEvidencePayload(r),
  };
}

function noToolDataMissingToolData(toolDataRecorded: boolean, planned: boolean, resolution: ResolutionModel): boolean {
  if (toolDataRecorded) return false;
  if (resolution.status === "error") return false;
  if (resolution.status === "ok" && resolution.resolvedCalls.length === 0) return false;
  return planned;
}

function buildToolStep(input: {
  index: number;
  tool: string;
  arguments: Record<string, any>;
  ok: boolean;
  error: string | null;
  summary: string;
  durationMs: number | null;
  data: unknown;
  dataRecorded: boolean;
  resultRecorded: boolean;
  rawCall: Record<string, any> | null;
  rawResult: Record<string, any> | null;
  rawEvent: Record<string, any> | null;
  legacy: boolean;
}): ToolStepModel {
  const isEmpty = input.dataRecorded ? !hasRecords(input.data) : false;
  const flagged = !input.ok || isEmpty || !input.resultRecorded;
  return {
    id: `tool-${input.index}`,
    tool: input.tool,
    label: TOOL_LABELS[input.tool] || input.tool,
    arguments: input.arguments,
    ok: input.ok,
    error: input.error,
    summary: input.summary,
    durationMs: input.durationMs,
    counts: resultCounts(input.data),
    data: input.data,
    dataRecorded: input.dataRecorded,
    resultRecorded: input.resultRecorded,
    isEmpty,
    flagged,
    legacy: input.legacy,
    rawCall: input.rawCall,
    rawResult: input.rawResult,
    rawEvent: input.rawEvent,
  };
}

/* ------------------------------------------------------------------ plain summary
 * The plain summary is composed only from stored run fields. It never calls a model,
 * never shows raw JSON and never shows record ids (UUIDs).
 */

export interface EvidencePlainSummary {
  asked: string;
  verified: string;
  ran: string;
  verdict: string;
}

const UUID_SOURCE = "[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}";
const UUID_PATTERN = new RegExp(UUID_SOURCE, "i");

export function stripRecordIds(text: string): string {
  return text.replace(new RegExp(UUID_SOURCE, "gi"), "selected record");
}

function looksLikeRecordId(key: string, value: unknown): boolean {
  if (/(^|_)id$/i.test(key)) return true;
  return typeof value === "string" && UUID_PATTERN.test(value);
}

function valueWords(value: unknown): string | null {
  if (value === null || value === undefined) return null;
  if (typeof value === "boolean") return value ? "yes" : "no";
  if (typeof value === "number") return Number.isFinite(value) ? String(value) : null;
  if (typeof value === "string") {
    const text = stripRecordIds(value.trim());
    return text ? `“${text}”` : null;
  }
  if (Array.isArray(value)) {
    const parts = value.map(valueWords).filter((part): part is string => Boolean(part));
    return parts.length > 0 ? parts.join(", ") : null;
  }
  return null;
}

function filterWords(key: string, value: unknown): string | null {
  if (looksLikeRecordId(key, value)) return null;
  const words = valueWords(value);
  if (!words) return null;
  const label =
    key === "project_name" ? "project" : key === "assignee_name" ? "assignee" : key.replace(/_/g, " ");
  return `${label} ${words}`;
}

function callWords(call: { name: string; arguments: Record<string, any> }): string {
  const tool = TOOL_LABELS[call.name] || call.name || "Unnamed tool";
  const filters = Object.entries(call.arguments || {})
    .map(([key, value]) => filterWords(key, value))
    .filter((part): part is string => Boolean(part));
  if (filters.length === 0) return `${tool} with no filters`;
  return `${tool} with ${filters.join(", ")}`;
}

function askedText(planning: PlanningModel): string {
  if (planning.missing) return MISSING_TEXT;
  if (!planning.callsRecorded) return MISSING_TEXT;
  if (!planning.calls || planning.calls.length === 0) return "No data tools were requested.";
  return `${planning.calls.map(callWords).join("; ")}.`;
}

function verifiedText(resolution: ResolutionModel): string {
  if (resolution.missing) return MISSING_TEXT;
  if (resolution.status === "error") {
    const message = resolution.message ? stripRecordIds(resolution.message) : "";
    if (message) return `Refused. ${message}`;
    if (resolution.unresolved.length > 0) {
      return `Refused. Could not match ${resolution.unresolved.map(stripRecordIds).join(", ")}.`;
    }
    return "Refused. The lookup arguments could not be verified.";
  }
  if (resolution.resolvedCalls.length === 0) return "Nothing to resolve for this request.";
  const labels = Array.from(
    new Set(resolution.resolvedCalls.map((call) => TOOL_LABELS[call.name] || call.name || "Unnamed tool"))
  );
  const count = resolution.resolvedCalls.length;
  return `Resolved ${count} ${count === 1 ? "lookup" : "lookups"} and matched the names to workspace records: ${labels.join(", ")}.`;
}

function ranText(model: RunEvidenceModel): string {
  if (model.toolSteps.length === 0) {
    if (model.resolution.status === "error") return "No tools ran because the lookup was refused.";
    const toolsStep = model.steps.find((step) => step.id === "tools");
    if (toolsStep?.status === "missing") return MISSING_TEXT;
    return "No data tools ran.";
  }
  const parts = model.toolSteps.map((tool) => {
    const label = tool.label || TOOL_LABELS[tool.tool] || tool.tool || "A tool";
    if (tool.legacy || !tool.resultRecorded) return `${label}: ${MISSING_TEXT}.`;
    if (!tool.ok) return `${label} failed: ${stripRecordIds(tool.error || "the tool failed")}.`;
    if (tool.isEmpty) return `${label} returned no data.`;
    if (tool.counts.length > 0) return `${label} ran: ${tool.counts.join(", ")}.`;
    return `${label} returned a result.`;
  });
  const prefix = model.toolSteps.length === 1 ? "1 tool ran. " : `${model.toolSteps.length} tools ran. `;
  return prefix + parts.join(" ");
}

function verdictText(model: RunEvidenceModel): string {
  if (!model.final.groundingRecorded) return MISSING_TEXT;
  const line = groundingSourceLine(model.final.groundingKey, model.toolSteps.length);
  if (model.final.groundingKey === "passed") return `${line}. The answer matched the tool results.`;
  return `${line}.`;
}

export function buildPlainSummary(model: RunEvidenceModel): EvidencePlainSummary {
  return {
    asked: askedText(model.planning),
    verified: verifiedText(model.resolution),
    ran: ranText(model),
    verdict: verdictText(model),
  };
}

/* ------------------------------------------------------------------ view model
 * One place decides what the clean thread shows and what the drawer shows.
 * The thread never receives step payloads. Technical sections exist only when
 * the per-user setting is ON.
 */

export const GROUNDING_FALLBACK_NOTE =
  "This answer was simplified because some claims could not be checked against your board data. Open the evidence panel for details.";

export interface EvidenceChipView {
  kind: "mode" | "grounding";
  label: string;
  color: string;
  bg: string;
  expandable: boolean;
}

export interface EvidenceThreadView {
  chips: EvidenceChipView[];
  sourceLine: string;
  fallbackNote: string | null;
}

export interface EvidenceTechnicalView {
  header: HeaderModel;
  steps: EvidenceStep[];
  fullPayload: Record<string, unknown>;
}

export interface EvidenceView {
  thread: EvidenceThreadView;
  summary: EvidencePlainSummary;
  technical: EvidenceTechnicalView | null;
}

export function buildEvidenceView(run?: RunInput | null, technical = false): EvidenceView {
  const model = buildRunEvidence(run);
  const { header, final, toolSteps } = model;
  const modeChip: EvidenceChipView = {
    kind: "mode",
    label: header.mode.label,
    color: header.mode.color,
    bg: header.mode.bg,
    expandable: false,
  };
  const groundingChip: EvidenceChipView = {
    kind: "grounding",
    label: header.groundingLabel,
    color: header.grounding.color,
    bg: header.grounding.bg,
    expandable: header.groundingKey === "fallback",
  };
  return {
    thread: {
      chips: [modeChip, groundingChip],
      sourceLine: groundingSourceLine(final.groundingRecorded ? final.groundingKey : null, toolSteps.length),
      fallbackNote: header.groundingKey === "fallback" ? GROUNDING_FALLBACK_NOTE : null,
    },
    summary: buildPlainSummary(model),
    technical: technical
      ? { header, steps: model.steps, fullPayload: model.fullPayload }
      : null,
  };
}
