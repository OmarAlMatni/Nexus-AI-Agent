import test from "node:test";
import assert from "node:assert/strict";
import { STATUS_META, statusMeta } from "../lib/status.ts";
import {
  AI_SUMMARY_LABEL,
  MISSING_TEXT,
  SCOPE_NOTE,
  buildRunEvidence,
  copyJson,
  fullEvidencePayload,
  latencyMs,
  modeLabel,
  modeMeta,
  tokenLabel,
} from "../lib/evidence.ts";

const BASE_RUN = {
  id: "run-1",
  conversation_id: "conv-1",
  project_id: "proj-1",
  status: "completed",
  intent: "information",
  mode: "llm",
  grounding: "passed",
  grounding_violations: [],
  prompt_version: "2026-12-30.2",
  model: "gemini-flash",
  plan: {
    tools: ["get_overdue_tasks"],
    calls: [{ name: "get_overdue_tasks", arguments: { project_name: "Mobile App v2", assignee_name: "Sam Chen" } }],
    needs_risk_analysis: false,
    source: "llm",
    reason: "LLM selected tools from the request and context.",
    fallback_reason: null,
    unapplied_references: [],
    resolution: {
      status: "ok",
      message: "",
      unresolved: [],
      resolved_calls: [
        {
          name: "get_overdue_tasks",
          arguments: { project_id: "proj-1", assignee_id: "user-sam", limit: 25 },
        },
      ],
    },
  },
  tool_calls: [
    {
      tool: "get_overdue_tasks",
      arguments: { project_id: "proj-1", assignee_id: "user-sam", limit: 25 },
      ok: true,
      error: null,
      duration_ms: 12,
    },
  ],
  tool_results: [
    {
      tool: "get_overdue_tasks",
      arguments: { project_id: "proj-1", assignee_id: "user-sam", limit: 25 },
      ok: true,
      data: { scope: "project", overdue_tasks: [{ title: "Set up push notification service" }], count: 1 },
      error: null,
      summary: "1 overdue task(s) found",
    },
  ],
  risk_findings: [],
  events: [],
  token_usage: { input_tokens: 100, output_tokens: 20, total_tokens: 120 },
  final_response: "One task is overdue.",
  error: null,
  started_at: "2026-12-30T10:00:00.000Z",
  finished_at: "2026-12-30T10:00:00.850Z",
};

test("mode labels render every stored mode value", () => {
  assert.equal(modeLabel("llm"), "AI planner");
  assert.equal(modeLabel("offline_fallback"), "Basic planner — AI unavailable");
  assert.equal(modeLabel("offline"), "Offline mode");
  assert.equal(modeMeta("offline_fallback").color, "rgb(var(--warning))");
  assert.equal(modeMeta("llm").color, "rgb(var(--primary))");
  assert.equal(modeMeta("offline").color, "rgb(var(--muted))");
  assert.equal(modeLabel(null), MISSING_TEXT);
});

test("grounding labels and colours render every grounding value from the shared map", () => {
  assert.equal(statusMeta("passed").label, STATUS_META.passed.label);
  assert.equal(statusMeta("passed").color, "rgb(var(--success))");
  assert.equal(statusMeta("fallback").label, STATUS_META.fallback.label);
  assert.equal(statusMeta("fallback").color, "rgb(var(--warning))");
  assert.equal(statusMeta("offline").label, STATUS_META.offline.label);
  assert.equal(statusMeta("offline").color, "rgb(var(--muted))");
  // Proposal badges read the same single map.
  assert.equal(STATUS_META.pending.label, "Pending approval");
  assert.equal(statusMeta("pending").bg, STATUS_META.pending.bg);
  assert.equal(statusMeta("executed").label, "Executed");
});

test("fresh llm run evidence shows pre-resolution plan, resolved ids, tool count and final verdict", () => {
  const model = buildRunEvidence(BASE_RUN);
  assert.equal(model.header.mode.label, "AI planner");
  assert.equal(model.header.groundingLabel, "Grounding passed");
  assert.equal(model.header.promptLabel, "Prompt 2026-12-30.2");
  assert.equal(model.header.latencyMs, 850);
  assert.equal(model.header.latencyLabel, "Latency: 850 ms");
  assert.equal(model.header.tokenLabel, "Tokens: 120 (in 100 / out 20)");

  // Planning keeps the model's pre-resolution arguments.
  assert.equal(model.planning.callsRecorded, true);
  assert.deepEqual(model.planning.calls?.[0].arguments, { project_name: "Mobile App v2", assignee_name: "Sam Chen" });
  const planningStep = model.steps.find((s) => s.id === "planning");
  assert.ok(planningStep);
  assert.equal(planningStep?.subtitle, "as the model asked");

  // Resolution shows the ids verified by code.
  assert.equal(model.resolution.status, "ok");
  assert.deepEqual(model.resolution.resolvedCalls[0].arguments, {
    project_id: "proj-1",
    assignee_id: "user-sam",
    limit: 25,
  });
  const resolutionStep = model.steps.find((s) => s.id === "resolution");
  assert.equal(resolutionStep?.subtitle, "as code verified");

  // Tool step shows count 1 and resolved arguments.
  assert.equal(model.toolSteps.length, 1);
  assert.equal(model.toolSteps[0].arguments.assignee_id, "user-sam");
  assert.deepEqual(model.toolSteps[0].counts, ["overdue tasks: 1"]);
  assert.equal(model.toolSteps[0].flagged, false);

  // Final step carries verdict, mode and latency.
  assert.equal(model.final.groundingKey, "passed");
  assert.equal(model.final.modeLabel, "AI planner");
  assert.equal(model.final.latencyLabel, "850 ms");
});

test("resolution error keeps unresolved names and candidate message; no tool claims success", () => {
  const run = {
    ...BASE_RUN,
    plan: {
      ...BASE_RUN.plan,
      calls: [{ name: "get_project_status", arguments: { project_name: "Phoenix" } }],
      resolution: {
        status: "error",
        message: "Project “Phoenix” was not found in this workspace. Available projects: Mobile App v2, Website.",
        unresolved: ["project “Phoenix”"],
        resolved_calls: [],
      },
    },
    tool_calls: [],
    tool_results: [],
  };
  const model = buildRunEvidence(run);
  assert.equal(model.resolution.status, "error");
  assert.deepEqual(model.resolution.unresolved, ["project “Phoenix”"]);
  assert.match(model.resolution.message ?? "", /Available projects: Mobile App v2, Website/);
  const resolutionStep = model.steps.find((s) => s.id === "resolution");
  assert.equal(resolutionStep?.status, "failed");
  assert.equal(model.toolSteps.length, 0);
  const toolsStep = model.steps.find((s) => s.id === "tools");
  assert.equal(toolsStep?.status, "skipped");
  assert.match(toolsStep?.summary ?? "", /No data tools ran because resolution failed/);
  assert.ok(!model.steps.some((s) => s.status === "done" && s.kind === "tool"));
});

test("legacy run without calls, resolution, violations or risk renders not-recorded without crashing", () => {
  const legacy = {
    id: "legacy-run",
    conversation_id: "conv-old",
    mode: "llm",
    grounding: "passed",
    plan: { tools: ["get_project_status"] },
    tool_calls: undefined,
    tool_results: undefined,
    events: [{ type: "tool_call", tool: "get_project_status", arguments: {} }],
    risk_findings: undefined,
    started_at: "2026-12-20T09:00:00.000Z",
    finished_at: null,
    prompt_version: null,
  };
  const model = buildRunEvidence(legacy);
  assert.equal(model.planning.callsRecorded, false);
  assert.deepEqual(model.planning.tools, ["get_project_status"]);
  const planningStep = model.steps.find((s) => s.id === "planning");
  assert.match(planningStep?.summary ?? "", /Not recorded for this run/);
  assert.equal(model.resolution.missing, true);
  const resolutionStep = model.steps.find((s) => s.id === "resolution");
  assert.equal(resolutionStep?.summary, MISSING_TEXT);
  assert.equal(model.final.missing, false);
  assert.equal(model.header.promptLabel, `Prompt: ${MISSING_TEXT}`);
  assert.equal(model.header.latencyLabel, `Latency: ${MISSING_TEXT}`);
  assert.equal(model.header.violationsRecorded, false);
  assert.equal(model.final.violationsRecorded, false);
  // Legacy tool event is read instead of inventing a result.
  assert.equal(model.toolSteps.length, 1);
  assert.equal(model.toolSteps[0].legacy, true);
  assert.equal(model.toolSteps[0].resultRecorded, false);
  assert.equal(model.toolSteps[0].flagged, true);
  assert.equal(model.risk.state, "missing");
  const json = copyJson(model.fullPayload);
  assert.doesNotThrow(() => JSON.parse(json));
});

test("empty legacy run does not crash", () => {
  const model = buildRunEvidence({ id: "empty" });
  assert.equal(model.header.mode.label, MISSING_TEXT);
  assert.equal(model.header.groundingKey, null);
  assert.equal(model.final.missing, true);
  assert.equal(model.risk.state, "missing");
  assert.ok(model.steps.length >= 4);
});

test("fallback chip expands to the stored grounding violations", () => {
  const violations = ["number 7 is not in the evidence", "quoted text “Ghost task” is not a member, project or task in the evidence"];
  const run = { ...BASE_RUN, grounding: "fallback", grounding_violations: violations };
  const model = buildRunEvidence(run);
  assert.equal(model.header.groundingKey, "fallback");
  assert.equal(model.header.groundingLabel, "Grounding fallback");
  assert.equal(model.header.grounding.color, "rgb(var(--warning))");
  assert.deepEqual(model.header.violations, violations);
  assert.equal(model.header.violationsRecorded, true);
  assert.equal(model.final.groundingKey, "fallback");
  assert.deepEqual(model.final.violations, violations);
  const finalStep = model.steps.find((s) => s.id === "final");
  assert.equal(finalStep?.flagged, true);
  assert.deepEqual((finalStep?.payload as any).grounding_violations, violations);
});

test("basic planner fallback exposes fallback_reason and offline mode has offline grounding", () => {
  const run = {
    ...BASE_RUN,
    mode: "offline_fallback",
    grounding: "offline",
    grounding_violations: [],
    plan: {
      ...BASE_RUN.plan,
      source: "offline",
      fallback_reason: "AI provider error during planning (503). Used rule-based logic.",
    },
  };
  const model = buildRunEvidence(run);
  assert.equal(model.header.mode.label, "Basic planner — AI unavailable");
  assert.equal(model.header.fallbackReason, "AI provider error during planning (503). Used rule-based logic.");
  assert.equal(model.header.groundingLabel, "Grounding offline");
  assert.equal(model.header.groundingKey, "offline");

  const offline = buildRunEvidence({ ...run, mode: "offline", grounding: "offline" });
  assert.equal(offline.header.mode.label, "Offline mode");
  assert.equal(offline.header.groundingLabel, "Grounding offline");
});

test("risk step shows deterministic score and keeps the AI summary label", () => {
  const run = {
    ...BASE_RUN,
    plan: { ...BASE_RUN.plan, needs_risk_analysis: true },
    risk_findings: [
      {
        category: "schedule",
        severity: "high",
        title: "Tasks are overdue",
        evidence: ["2 tasks overdue"],
        affected_task_ids: [],
        recommended_next_step: "Reassign overdue work",
      },
    ],
    events: [
      {
        type: "findings",
        risk_level: "high",
        score: 72.5,
        source: "ai",
        findings: [],
      },
    ],
  };
  const model = buildRunEvidence(run);
  assert.equal(model.risk.state, "recorded");
  assert.equal(model.risk.score, 72.5);
  assert.equal(model.risk.riskLevel, "high");
  assert.equal(model.risk.aiLabel, true);
  assert.equal(AI_SUMMARY_LABEL, "AI summary from computed data");
  assert.equal(model.risk.findings.length, 1);
});

test("copy payloads preserve exact pre-resolution plan and full run evidence", () => {
  const model = buildRunEvidence(BASE_RUN);
  const planning = model.steps.find((s) => s.id === "planning");
  const parsedPlanning = JSON.parse(copyJson(planning?.payload));
  assert.equal(parsedPlanning.section, "planning");
  assert.deepEqual(parsedPlanning.plan.calls[0].arguments, {
    project_name: "Mobile App v2",
    assignee_name: "Sam Chen",
  });

  const tool = model.steps.find((s) => s.id === "tool-0");
  const parsedTool = JSON.parse(copyJson(tool?.payload));
  assert.equal(parsedTool.section, "tool");
  assert.equal(parsedTool.resolved_arguments.assignee_id, "user-sam");
  assert.equal(parsedTool.result.data.count, 1);

  const resolution = model.steps.find((s) => s.id === "resolution");
  const parsedResolution = JSON.parse(copyJson(resolution?.payload));
  assert.equal(parsedResolution.scope_note, SCOPE_NOTE);
  assert.match(parsedResolution.scope_note, /never from the model/);
  assert.equal(parsedResolution.resolution.resolved_calls[0].arguments.project_id, "proj-1");

  const full = JSON.parse(copyJson(fullEvidencePayload(BASE_RUN)));
  assert.equal(full.run_id, "run-1");
  assert.equal(full.prompt_version, "2026-12-30.2");
  assert.equal(full.mode, "llm");
  assert.equal(full.grounding, "passed");
  assert.equal(full.latency_ms, 850);
  assert.deepEqual(full.token_usage, { input_tokens: 100, output_tokens: 20, total_tokens: 120 });
  assert.equal(full.plan.resolution.status, "ok");
  assert.equal(full.tool_results[0].data.count, 1);
  assert.equal(full.final_response, "One task is overdue.");
});

test("latency and token helpers handle missing data honestly", () => {
  assert.equal(latencyMs({ started_at: null, finished_at: null }), null);
  assert.equal(latencyMs({ started_at: "2026-12-30T10:00:01Z", finished_at: "2026-12-30T10:00:00Z" }), null);
  assert.equal(latencyMs({ started_at: "2026-12-30T10:00:00Z", finished_at: "2026-12-30T10:00:02Z" }), 2000);
  assert.equal(tokenLabel({}), null);
  assert.equal(tokenLabel({ total_tokens: 42 }), "Tokens: 42");
  assert.equal(tokenLabel(null), null);
});
