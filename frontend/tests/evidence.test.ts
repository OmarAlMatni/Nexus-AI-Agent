import test from "node:test";
import assert from "node:assert/strict";
import { STATUS_META, groundingSourceLine, statusMeta } from "../lib/status.ts";
import { dialogKeyAction } from "../lib/dialog-focus.ts";
import {
  readTechnicalEvidence,
  technicalEvidenceKey,
  writeTechnicalEvidence,
  type PreferenceStorage,
} from "../lib/preferences.ts";
import {
  AI_SUMMARY_LABEL,
  MISSING_TEXT,
  SCOPE_NOTE,
  buildEvidenceView,
  buildPlainSummary,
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

const UUID_RE = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i;

function memoryStorage(): PreferenceStorage & { map: Map<string, string> } {
  const map = new Map<string, string>();
  return {
    map,
    getItem: (key: string) => map.get(key) ?? null,
    setItem: (key: string, value: string) => {
      map.set(key, value);
    },
    removeItem: (key: string) => {
      map.delete(key);
    },
  };
}

test("source line comes from the shared status map with a tool count", () => {
  assert.equal(STATUS_META.passed.sourceLine, "Checked against your board");
  assert.equal(STATUS_META.fallback.sourceLine, "Simplified answer — some claims could not be verified");
  assert.equal(STATUS_META.offline.sourceLine, "Built from your board data");
  assert.equal(groundingSourceLine("passed", 1), "Checked against your board · 1 tool");
  assert.equal(groundingSourceLine("passed", 3), "Checked against your board · 3 tools");
  assert.equal(groundingSourceLine("passed", 0), "Checked against your board · 0 tools");
  assert.equal(groundingSourceLine("fallback", 2), "Simplified answer — some claims could not be verified");
  assert.equal(groundingSourceLine("offline", 2), "Built from your board data");
  assert.equal(groundingSourceLine(null, 2), "Built from your board data");
});

test("default thread view is clean: two chips, one source line and no JSON or record ids", () => {
  const view = buildEvidenceView(BASE_RUN, false);
  assert.equal(view.thread.chips.length, 2);
  assert.deepEqual(view.thread.chips.map((c) => c.kind), ["mode", "grounding"]);
  assert.equal(view.thread.chips[0].label, "AI planner");
  assert.equal(view.thread.chips[1].label, "Grounding passed");
  assert.equal(view.thread.sourceLine, "Checked against your board · 1 tool");
  assert.equal(view.thread.fallbackNote, null);
  assert.equal(view.technical, null);

  const threadText = [
    view.thread.sourceLine,
    view.thread.fallbackNote ?? "",
    ...view.thread.chips.map((c) => `${c.kind}:${c.label}:${c.color}:${c.bg}:${c.expandable}`),
  ].join(" ");
  assert.ok(!threadText.includes("{"));
  assert.ok(!threadText.includes("resolved_calls"));
  assert.ok(!threadText.includes("proj-1"));
  assert.ok(!threadText.includes("user-sam"));

  const summaryText = Object.values(view.summary).join(" ");
  assert.ok(!summaryText.includes("{"));
  assert.ok(!UUID_RE.test(summaryText));
  assert.equal(view.summary.asked, "Overdue tasks with project “Mobile App v2”, assignee “Sam Chen”.");
  assert.match(view.summary.verified, /^Resolved 1 lookup and matched the names to workspace records: Overdue tasks\.$/);
  assert.equal(view.summary.ran, "1 tool ran. Overdue tasks ran: overdue tasks: 1.");
  assert.match(view.summary.verdict, /^Checked against your board · 1 tool\. The answer matched the tool results\.$/);
  assert.deepEqual(buildPlainSummary(buildRunEvidence(BASE_RUN)), view.summary);
});

test("technical setting ON reveals the full inspector view, OFF keeps it hidden", () => {
  const off = buildEvidenceView(BASE_RUN, false);
  const on = buildEvidenceView(BASE_RUN, true);
  assert.equal(off.technical, null);
  assert.ok(on.technical);
  assert.deepEqual(on.summary, off.summary);
  assert.ok(on.technical.steps.some((s) => s.id === "planning"));
  assert.ok(on.technical.steps.some((s) => s.id === "resolution"));
  assert.ok(on.technical.steps.some((s) => s.id === "tool-0"));
  assert.equal(on.technical.header.promptLabel, "Prompt 2026-12-30.2");
  assert.equal(on.technical.header.latencyLabel, "Latency: 850 ms");
  assert.equal(on.technical.header.tokenLabel, "Tokens: 120 (in 100 / out 20)");
  assert.ok(Array.isArray(on.technical.fullPayload.tool_results));

  const planning = on.technical.steps.find((s) => s.id === "planning");
  assert.equal((planning?.payload as any).plan.calls[0].arguments.project_name, "Mobile App v2");
  const resolution = on.technical.steps.find((s) => s.id === "resolution");
  assert.equal((resolution?.payload as any).resolution.resolved_calls[0].arguments.project_id, "proj-1");
  const tool = on.technical.steps.find((s) => s.id === "tool-0");
  assert.equal((tool?.payload as any).result.data.count, 1);
  assert.equal((tool?.payload as any).resolved_arguments.assignee_id, "user-sam");
});

test("fallback chip stays visible with setting OFF in every mode and expands to plain language", () => {
  const violations = [
    "number 7 is not in the evidence",
    "quoted text “Ghost task” is not a member, project or task in the evidence",
  ];
  const run = { ...BASE_RUN, grounding: "fallback", grounding_violations: violations };
  for (const mode of ["llm", "offline_fallback", "offline"]) {
    const view = buildEvidenceView({ ...run, mode }, false);
    assert.equal(view.thread.chips.length, 2);
    assert.equal(view.thread.chips[1].kind, "grounding");
    assert.equal(view.thread.chips[1].label, "Grounding fallback");
    assert.equal(view.thread.chips[1].color, "rgb(var(--warning))");
    assert.equal(view.thread.chips[1].expandable, true);
    assert.equal(view.thread.sourceLine, "Simplified answer — some claims could not be verified");
    assert.ok(view.thread.fallbackNote);
    assert.match(view.thread.fallbackNote ?? "", /simplified/i);
    assert.equal(view.technical, null);
    assert.equal(view.summary.verdict, "Simplified answer — some claims could not be verified.");
    const visible = JSON.stringify(view.thread) + Object.values(view.summary).join(" ");
    for (const violation of violations) assert.ok(!visible.includes(violation));
    assert.ok(!visible.includes("number 7"));
  }
});

test("legacy run shows not-recorded messaging in both modes without crashing", () => {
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
  for (const technical of [false, true]) {
    const view = buildEvidenceView(legacy, technical);
    assert.equal(view.thread.chips.length, 2);
    assert.equal(view.summary.asked, MISSING_TEXT);
    assert.equal(view.summary.verified, MISSING_TEXT);
    assert.match(view.summary.ran, /Not recorded for this run/);
    const summaryText = Object.values(view.summary).join(" ");
    assert.ok(!summaryText.includes("undefined"));
    assert.ok(!summaryText.includes("null"));
    if (technical) {
      assert.ok(view.technical);
      assert.equal(view.technical.header.promptLabel, `Prompt: ${MISSING_TEXT}`);
      assert.doesNotThrow(() => JSON.parse(JSON.stringify(view.technical?.fullPayload)));
    } else {
      assert.equal(view.technical, null);
    }
  }
  const emptyOff = buildEvidenceView({ id: "empty" }, false);
  assert.equal(emptyOff.summary.asked, MISSING_TEXT);
  assert.equal(emptyOff.summary.verdict, MISSING_TEXT);
  assert.equal(emptyOff.technical, null);
  const emptyOn = buildEvidenceView({ id: "empty" }, true);
  assert.ok(emptyOn.technical && emptyOn.technical.steps.length >= 4);
});

test("refused lookup summary names candidates in words and hides record ids", () => {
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
  const view = buildEvidenceView(run, false);
  assert.match(view.summary.verified, /^Refused\./);
  assert.match(view.summary.verified, /Available projects: Mobile App v2, Website/);
  assert.equal(view.summary.ran, "No tools ran because the lookup was refused.");
  assert.match(view.summary.asked, /Project status with project “Phoenix”/);
  assert.ok(!UUID_RE.test(Object.values(view.summary).join(" ")));

  const uuid = "9b2f0c1a-1111-4222-8333-444455556666";
  const withId = buildEvidenceView(
    {
      ...run,
      plan: {
        ...run.plan,
        calls: [{ name: "get_project_status", arguments: { project_name: "Phoenix", project_id: uuid } }],
        resolution: {
          status: "error",
          message: `Project “Phoenix” (${uuid}) was not found. Available projects: Mobile App v2, Website.`,
          unresolved: ["project “Phoenix”"],
          resolved_calls: [],
        },
      },
    },
    false
  );
  assert.ok(!UUID_RE.test(Object.values(withId.summary).join(" ")));
  assert.ok(!Object.values(withId.summary).join(" ").includes(uuid));
});

test("technical evidence setting defaults OFF and is stored per user", () => {
  const storage = memoryStorage();
  assert.notEqual(technicalEvidenceKey("user-a"), technicalEvidenceKey("user-b"));
  assert.equal(readTechnicalEvidence("user-a", storage), false);
  assert.equal(readTechnicalEvidence("user-b", storage), false);
  assert.equal(readTechnicalEvidence(null, storage), false);

  writeTechnicalEvidence("user-a", true, storage);
  assert.equal(readTechnicalEvidence("user-a", storage), true);
  assert.equal(readTechnicalEvidence("user-b", storage), false);

  writeTechnicalEvidence("user-b", true, storage);
  writeTechnicalEvidence("user-a", false, storage);
  assert.equal(readTechnicalEvidence("user-a", storage), false);
  assert.equal(readTechnicalEvidence("user-b", storage), true);
  assert.ok(storage.map.has(technicalEvidenceKey("user-b")));
  assert.ok(!storage.map.has(technicalEvidenceKey("user-a")));
});

test("drawer keyboard rules close on Esc and trap Tab at both ends", () => {
  assert.deepEqual(dialogKeyAction({ key: "Escape" }, 0, 3), { type: "close" });
  assert.deepEqual(dialogKeyAction({ key: "Escape" }, 2, 3), { type: "close" });
  assert.deepEqual(dialogKeyAction({ key: "Tab" }, 2, 3), { type: "focus", index: 0 });
  assert.deepEqual(dialogKeyAction({ key: "Tab", shiftKey: true }, 0, 3), { type: "focus", index: 2 });
  assert.equal(dialogKeyAction({ key: "Tab" }, 0, 3), null);
  assert.equal(dialogKeyAction({ key: "Tab" }, 1, 3), null);
  assert.equal(dialogKeyAction({ key: "Tab", shiftKey: true }, 1, 3), null);
  assert.equal(dialogKeyAction({ key: "Tab", shiftKey: true }, 2, 3), null);
  assert.deepEqual(dialogKeyAction({ key: "Tab" }, -1, 3), { type: "focus", index: 0 });
  assert.deepEqual(dialogKeyAction({ key: "Tab", shiftKey: true }, -1, 3), { type: "focus", index: 2 });
  assert.equal(dialogKeyAction({ key: "Tab" }, 0, 0), null);
  assert.equal(dialogKeyAction({ key: "Enter" }, 0, 3), null);
});
