"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import { toast } from "sonner";
import {
  AlertTriangle,
  Bot,
  Brain,
  CheckCircle2,
  ChevronDown,
  Circle,
  Clock,
  Info,
  ListChecks,
  Loader2,
  PanelRight,
  Plus,
  Send,
  ShieldAlert,
  Sparkles,
  Trash2,
  Wrench,
  X,
  XCircle,
} from "lucide-react";
import { EvidenceDrawer } from "@/components/evidence-drawer";
import { PageHeader } from "@/components/page-header";
import { ProposalCard } from "@/components/proposal-card";
import { RunHeader, RunSourceLine } from "@/components/run-evidence";
import { SourceBadge } from "@/components/risk";
import { Badge, Button, Card, EmptyState, Select, Skeleton, Textarea } from "@/components/ui";
import { ApiError, apiFetch, streamChat } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { useApi } from "@/lib/hooks";
import { readTechnicalEvidence } from "@/lib/preferences";
import { notifyProposalsChanged, useProposalRefresh } from "@/lib/proposals";
import type { AgentConfig, AgentEvent, AgentMessage, AgentRun, Conversation, ConversationDetail, HealthFinding, Project, Proposal } from "@/lib/types";
import { cn, formatDate, timeAgo } from "@/lib/utils";

interface LiveStep {
  id: string;
  kind: "node" | "plan" | "tool" | "findings" | "proposal" | "status";
  label: string;
  detail?: string;
  status: "running" | "done" | "failed" | "skipped";
}

interface LiveState {
  steps: LiveStep[];
  findings: HealthFinding[];
  riskLevel?: string;
  findingsSource?: string;
  warnings: string[];
  mode?: string;
  model?: string | null;
  awaitingApproval: boolean;
}

interface UiMessage extends AgentMessage {
  streaming?: boolean;
}

const TOOL_LABELS: Record<string, string> = {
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

const NODE_LABELS: Record<string, string> = {
  classify_intent: "Understanding your request",
  retrieve_context: "Gathering workspace context",
  plan_execution: "Planning the steps",
  resolve_arguments: "Resolving tool arguments",
  execute_tools: "Executing tools",
  validate_results: "Checking tool results",
  risk_analysis: "Assessing project risk",
  propose_actions: "Preparing change proposals",
  execute_actions: "Executing approved action",
  final_response: "Writing the response",
};

function timelineFromEvents(events: AgentEvent[]): LiveStep[] {
  const steps: LiveStep[] = [];
  let counter = 0;
  for (const e of events) {
    if (e.type === "node") {
      steps.push({ id: `n${counter++}`, kind: "node", label: e.label || NODE_LABELS[e.node] || e.node, status: e.skipped ? "skipped" : "done", detail: e.skipped ? "Not needed" : undefined });
    } else if (e.type === "plan") {
      const tools = (e.tools || []).map((t: string) => TOOL_LABELS[t] || t);
      steps.push({ id: `p${counter++}`, kind: "plan", label: tools.length ? `Plan: ${tools.join(", ")}` : "Plan: no data tools needed", status: "done" });
    } else if (e.type === "tool_result") {
      steps.push({ id: `t${counter++}`, kind: "tool", label: TOOL_LABELS[e.tool] || e.tool, detail: e.ok ? e.summary : `Error: ${e.error}`, status: e.ok ? "done" : "failed" });
    } else if (e.type === "findings") {
      steps.push({ id: `f${counter++}`, kind: "findings", label: `Risk analysis: ${e.risk_level} risk (${(e.findings || []).length} finding${(e.findings || []).length === 1 ? "" : "s"})`, status: "done" });
    } else if (e.type === "proposal") {
      steps.push({ id: `pr${counter++}`, kind: "proposal", label: `Proposal ready: ${e.proposal?.proposed_values?.title || e.proposal?.tool_name}`, detail: "Waiting for your approval", status: "done" });
    } else if (e.type === "proposal_error") {
      steps.push({ id: `pe${counter++}`, kind: "proposal", label: "Could not prepare proposal", detail: e.message, status: "failed" });
    } else if (e.type === "execution") {
      steps.push({ id: `ex${counter++}`, kind: "proposal", label: e.status === "executed" ? "Approved action executed" : e.status === "rejected" ? "Proposal rejected" : "Execution failed", detail: e.message, status: e.status === "executed" ? "done" : e.status === "rejected" ? "skipped" : "failed" });
    } else if (e.type === "warning" || e.type === "error") {
      steps.push({ id: `w${counter++}`, kind: "status", label: e.type === "warning" ? "Fallback used" : "Error", detail: e.message, status: "failed" });
    }
  }
  return steps;
}

function StepIcon({ status, kind }: { status: LiveStep["status"]; kind: LiveStep["kind"] }) {
  if (status === "running") return <Loader2 className="h-3.5 w-3.5 animate-spin text-primary" />;
  if (status === "failed") return <XCircle className="h-3.5 w-3.5 text-danger" />;
  if (status === "skipped") return <Circle className="h-3.5 w-3.5 text-muted/50" />;
  if (kind === "node") return <CheckCircle2 className="h-3.5 w-3.5 text-success" />;
  if (kind === "findings") return <ShieldAlert className="h-3.5 w-3.5 text-warning" />;
  if (kind === "proposal") return <ListChecks className="h-3.5 w-3.5 text-primary" />;
  if (kind === "plan") return <Brain className="h-3.5 w-3.5 text-primary" />;
  return <CheckCircle2 className="h-3.5 w-3.5 text-success" />;
}

function Timeline({ steps, live = true }: { steps: LiveStep[]; live?: boolean }) {
  if (steps.length === 0) return null;
  const running = steps.some((s) => s.status === "running");
  const toolCount = steps.filter((s) => s.kind === "tool").length;
  return (
    <details open={live} className="group/tl rounded-lg border border-border bg-subtle">
      <summary className="flex cursor-pointer list-none items-center justify-between gap-2 px-2.5 py-[7px] text-[11.5px] font-medium text-foreground-2">
        <span className="flex items-center gap-1.5">
          {running ? <Loader2 className="h-3 w-3 animate-spin text-primary" /> : <ListChecks className="h-3 w-3 text-muted" />}
          Agent activity · {steps.length} step{steps.length === 1 ? "" : "s"}
          {toolCount > 0 && ` · ${toolCount} tool${toolCount === 1 ? "" : "s"}`}
        </span>
        <ChevronDown className="h-3 w-3 text-muted transition group-open/tl:rotate-180" />
      </summary>
      <ol className="flex flex-col gap-[5px] border-t border-border px-2.5 py-[7px]">
        {steps.map((s) => (
          <li key={s.id} className="flex items-start gap-[7px] text-[11.5px] text-foreground-2">
            <span className="mt-0.5 shrink-0">
              <StepIcon status={s.status} kind={s.kind} />
            </span>
            <span className="min-w-0">
              <span className={cn("font-medium", s.status === "skipped" ? "text-muted" : s.status === "failed" ? "text-danger" : "text-foreground-2")}>{s.label}</span>
              {s.detail && <span className="block break-words text-[11px] leading-relaxed text-muted">{s.detail}</span>}
            </span>
          </li>
        ))}
      </ol>
    </details>
  );
}

function FindingsBlock({ findings, riskLevel, source }: { findings: HealthFinding[]; riskLevel?: string; source?: string }) {
  if (!findings || findings.length === 0) return null;
  const levelColor =
    riskLevel === "high" ? "rgb(var(--danger))" : riskLevel === "medium" ? "rgb(var(--warning))" : "rgb(var(--success))";
  const levelBg =
    riskLevel === "high"
      ? "rgb(var(--danger) / 0.12)"
      : riskLevel === "medium"
        ? "rgb(var(--warning) / 0.12)"
        : "rgb(var(--success) / 0.12)";
  return (
    <div className="overflow-hidden rounded-xl border border-border bg-surface shadow-card">
      <div className="flex flex-wrap items-center gap-2 border-b border-border bg-subtle px-3.5 py-2.5">
        <span className="flex items-center gap-1.5 text-[11.5px] font-semibold tracking-[-0.01em] text-foreground">
          <ShieldAlert className="h-3.5 w-3.5 text-warning" /> Risk findings
        </span>
        {riskLevel && (
          <Badge color={levelColor} bg={levelBg} dot>
            {riskLevel} risk
          </Badge>
        )}
        {source && <SourceBadge source={source} />}
      </div>
      <ul className="flex flex-col gap-0 px-3.5 py-1">
        {findings.map((f, i) => (
          <li key={i} className="flex gap-2.5 border-b border-border/70 py-2 text-[11.5px] leading-relaxed last:border-b-0">
            <span className="mt-[7px] h-1.5 w-1.5 shrink-0 rounded-full bg-warning" />
            <span className="min-w-0 text-muted">
              <span className="font-semibold text-foreground-2">{f.title}</span>
              <span> — {f.recommended_next_step}</span>
            </span>
          </li>
        ))}
      </ul>
    </div>
  );
}

function Markdown({ content }: { content: string }) {
  return (
    <div className="md">
      <ReactMarkdown
        remarkPlugins={[remarkGfm]}
        components={{
          a: ({ href, children }) => (
            <a href={href} target="_blank" rel="noreferrer noopener">
              {children}
            </a>
          ),
        }}
      >
        {content}
      </ReactMarkdown>
    </div>
  );
}

export default function AiPage() {
  const { user } = useAuth();
  const { data: config } = useApi<AgentConfig>("/ai/config");
  const { data: projects } = useApi<Project[]>("/projects?include_archived=false");
  const { data: conversations, reload: reloadConversations } = useApi<Conversation[]>("/ai/conversations", []);
  const { data: proposalsData, reload: reloadProposals, setData: setProposalsData } = useApi<Proposal[]>("/ai/proposals?limit=60", []);
  useProposalRefresh(reloadProposals);

  const [conversationId, setConversationId] = useState<string | null>(null);
  const [messages, setMessages] = useState<UiMessage[]>([]);
  const [runs, setRuns] = useState<AgentRun[]>([]);
  const [loadingConversation, setLoadingConversation] = useState(false);
  const [conversationProjectId, setConversationProjectId] = useState<string | null>(null);
  const [newChatProjectId, setNewChatProjectId] = useState<string | null>(null);
  const [input, setInput] = useState("");
  const [streaming, setStreaming] = useState(false);
  const [live, setLive] = useState<LiveState | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [convList, setConvList] = useState<Conversation[]>([]);
  const [sideOpen, setSideOpen] = useState(false);
  const [technicalEvidence, setTechnicalEvidence] = useState(false);
  const [evidenceRunId, setEvidenceRunId] = useState<string | null>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const abortRef = useRef<AbortController | null>(null);
  const skipLoadRef = useRef<string | null>(null);
  const streamConvIdRef = useRef<string | null>(null);
  const initializedRef = useRef(false);

  useEffect(() => {
    if (conversations) setConvList(conversations);
  }, [conversations]);

  useEffect(() => {
    setTechnicalEvidence(user?.id ? readTechnicalEvidence(user.id) : false);
  }, [user?.id]);

  const proposals = proposalsData || [];
  const proposalMap = useMemo(() => {
    const map: Record<string, Proposal> = {};
    for (const p of proposals) map[p.id] = p;
    return map;
  }, [proposals]);
  const runMap = useMemo(() => {
    const map: Record<string, AgentRun> = {};
    for (const r of runs) map[r.id] = r;
    return map;
  }, [runs]);

  const loadConversation = useCallback(async (id: string) => {
    setLoadingConversation(true);
    setError(null);
    setEvidenceRunId(null);
    try {
      const detail = await apiFetch<ConversationDetail>(`/ai/conversations/${id}`);
      setConversationId(id);
      setMessages(detail.messages);
      setRuns(Array.isArray(detail.runs) ? detail.runs : []);
      setConversationProjectId(detail.conversation.project_id);
      setLive(null);
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : "Could not load the conversation.");
      setConversationId(null);
      setMessages([]);
      setRuns([]);
    } finally {
      setLoadingConversation(false);
    }
  }, []);

  // Initial selection: ?project= starts a new chat for that project, otherwise open the latest conversation
  useEffect(() => {
    if (initializedRef.current) return;
    if (!conversations) return;
    initializedRef.current = true;
    const params = new URLSearchParams(window.location.search);
    const projectParam = params.get("project");
    if (projectParam) {
      setNewChatProjectId(projectParam);
      setConversationId(null);
      return;
    }
    if (conversations.length > 0) void loadConversation(conversations[0].id);
  }, [conversations, loadConversation]);

  // Reload when the user switches conversation via the URL-less selector
  const selectConversation = useCallback(
    (id: string) => {
      if (skipLoadRef.current === id) {
        skipLoadRef.current = null;
        return;
      }
      void loadConversation(id);
    },
    [loadConversation]
  );

  useEffect(() => {
    const el = scrollRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [messages, live]);

  function startNewChat(projectId?: string | null) {
    setConversationId(null);
    setMessages([]);
    setRuns([]);
    setLive(null);
    setError(null);
    setEvidenceRunId(null);
    setInput("");
    setConversationProjectId(null);
    setNewChatProjectId(projectId ?? null);
  }

  async function changeContext(projectId: string) {
    const value = projectId || null;
    if (!conversationId) {
      setNewChatProjectId(value);
      return;
    }
    try {
      await apiFetch(`/ai/conversations/${conversationId}/context`, { method: "PATCH", body: { project_id: value } });
      setConversationProjectId(value);
      setConvList((list) => list.map((c) => (c.id === conversationId ? { ...c, project_id: value, project_name: projects?.find((p) => p.id === value)?.name || null } : c)));
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : "Could not change the project context.");
    }
  }

  async function deleteConversation(id: string) {
    try {
      await apiFetch(`/ai/conversations/${id}`, { method: "DELETE" });
      setConvList((list) => list.filter((c) => c.id !== id));
      if (conversationId === id) startNewChat();
      toast.success("Conversation deleted");
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : "Could not delete the conversation.");
    }
  }

  // Append a card event to the streaming assistant message, so it renders before the saved thread reloads.
  const appendToStreamingMessage = useCallback((event: AgentEvent) => {
    setMessages((prev) => {
      const next = [...prev];
      for (let i = next.length - 1; i >= 0; i--) {
        if (next[i].role === "assistant" && next[i].streaming) {
          next[i] = { ...next[i], events: [...(next[i].events || []), event] };
          break;
        }
      }
      return next;
    });
  }, []);

  const handleEvent = useCallback(
    (evt: { type: string; [key: string]: any }) => {
      // Copy card events into the streaming assistant message so the proposal, findings
      // or warning block shows as soon as its event arrives, not only after the saved thread reloads.
      if (evt.type === "findings" || evt.type === "proposal" || evt.type === "proposal_error" || evt.type === "warning" || evt.type === "error") {
        appendToStreamingMessage(evt);
      }
      if (evt.type === "meta") {
        streamConvIdRef.current = evt.conversation_id;
        if (!conversationId) {
          skipLoadRef.current = evt.conversation_id;
          setConversationId(evt.conversation_id);
          setConversationProjectId(evt.project_id || newChatProjectId);
          setConvList((list) => {
            if (list.some((c) => c.id === evt.conversation_id)) return list;
            return [
              { id: evt.conversation_id, title: evt.title || "New conversation", project_id: evt.project_id || null, project_name: null, created_at: new Date().toISOString(), updated_at: new Date().toISOString(), last_message: null, pending_proposals: 0 },
              ...list,
            ];
          });
        }
        setLive((l) => ({ ...(l || { steps: [], findings: [], warnings: [], awaitingApproval: false }), mode: evt.mode, model: evt.model }));
      } else if (evt.type === "node") {
        setLive((l) => {
          const base = l || { steps: [], findings: [], warnings: [], awaitingApproval: false };
          const steps = base.steps.map((s) => (s.status === "running" ? { ...s, status: "done" as const } : s));
          steps.push({ id: `node-${evt.node}-${steps.length}`, kind: "node", label: evt.label || NODE_LABELS[evt.node] || evt.node, status: evt.skipped ? "skipped" : "done", detail: evt.skipped ? "Not needed for this request" : undefined });
          return { ...base, steps };
        });
      } else if (evt.type === "plan") {
        setLive((l) => {
          const base = l || { steps: [], findings: [], warnings: [], awaitingApproval: false };
          const tools = (evt.tools || []).map((t: string) => TOOL_LABELS[t] || t);
          return { ...base, steps: [...base.steps, { id: `plan-${base.steps.length}`, kind: "plan" as const, label: tools.length ? `Plan: ${tools.join(", ")}` : "Plan: no data tools needed", status: "done" as const }] };
        });
      } else if (evt.type === "tool_call") {
        setLive((l) => {
          const base = l || { steps: [], findings: [], warnings: [], awaitingApproval: false };
          return { ...base, steps: [...base.steps, { id: `tool-${evt.tool}-${base.steps.length}`, kind: "tool" as const, label: TOOL_LABELS[evt.tool] || evt.tool, detail: "Running…", status: "running" as const }] };
        });
      } else if (evt.type === "tool_result") {
        setLive((l) => {
          const base = l || { steps: [], findings: [], warnings: [], awaitingApproval: false };
          const steps = [...base.steps];
          for (let i = steps.length - 1; i >= 0; i--) {
            if (steps[i].kind === "tool" && steps[i].status === "running") {
              steps[i] = { ...steps[i], status: evt.ok ? "done" : "failed", detail: evt.ok ? evt.summary : `Error: ${evt.error}` };
              break;
            }
          }
          return { ...base, steps };
        });
      } else if (evt.type === "findings") {
        setLive((l) => {
          const base = l || { steps: [], findings: [], warnings: [], awaitingApproval: false };
          return {
            ...base,
            findings: evt.findings || [],
            riskLevel: evt.risk_level,
            findingsSource: evt.source,
            steps: [...base.steps, { id: `find-${base.steps.length}`, kind: "findings" as const, label: `Risk analysis: ${evt.risk_level} risk · ${(evt.findings || []).length} finding${(evt.findings || []).length === 1 ? "" : "s"}`, status: "done" as const }],
          };
        });
      } else if (evt.type === "proposal") {
        const p: Proposal = evt.proposal;
        setProposalsData((prev) => {
          const list = prev || [];
          return list.some((x) => x.id === p.id) ? list : [p, ...list];
        });
        notifyProposalsChanged();
        setLive((l) => {
          const base = l || { steps: [], findings: [], warnings: [], awaitingApproval: false };
          return { ...base, steps: [...base.steps, { id: `prop-${base.steps.length}`, kind: "proposal" as const, label: `Proposal ready: ${p.proposed_values?.title || p.tool_name}`, detail: "Nothing changes until you approve", status: "done" as const }] };
        });
      } else if (evt.type === "proposal_error" || evt.type === "warning" || evt.type === "error") {
        setLive((l) => {
          const base = l || { steps: [], findings: [], warnings: [], awaitingApproval: false };
          return { ...base, warnings: [...base.warnings, evt.message], steps: [...base.steps, { id: `warn-${base.steps.length}`, kind: "status" as const, label: evt.type === "proposal_error" ? "Could not prepare proposal" : evt.type === "warning" ? "Fallback used" : "Error", detail: evt.message, status: "failed" as const }] };
        });
      } else if (evt.type === "token") {
        setMessages((prev) => {
          const next = [...prev];
          for (let i = next.length - 1; i >= 0; i--) {
            if (next[i].role === "assistant" && next[i].streaming) {
              next[i] = { ...next[i], content: next[i].content + evt.text };
              break;
            }
          }
          return next;
        });
      } else if (evt.type === "status") {
        setLive((l) => ({ ...(l || { steps: [], findings: [], warnings: [], awaitingApproval: false }), awaitingApproval: evt.status === "awaiting_approval" }));
      } else if (evt.type === "done") {
        setMessages((prev) => prev.map((m) => (m.streaming ? { ...m, content: evt.text || m.content, run_id: evt.run_id, streaming: false } : m)));
      }
    },
    [conversationId, newChatProjectId, setProposalsData, appendToStreamingMessage]
  );

  const send = useCallback(
    async (text: string) => {
      const message = text.trim();
      if (!message || streaming) return;
      setInput("");
      setError(null);
      setStreaming(true);
      const controller = new AbortController();
      abortRef.current = controller;
      const now = new Date().toISOString();
      const assistantId = `tmp-assistant-${Date.now()}`;
      setLive({ steps: [], findings: [], warnings: [], awaitingApproval: false });
      setMessages((prev) => [
        ...prev,
        { id: `tmp-user-${Date.now()}`, role: "user", content: message, events: [], run_id: null, created_at: now },
        { id: assistantId, role: "assistant", content: "", events: [], run_id: null, created_at: now, streaming: true },
      ]);
      const activeConvId = conversationId;
      streamConvIdRef.current = activeConvId;
      try {
        await streamChat(
          { message, conversation_id: activeConvId || undefined, project_id: !activeConvId && newChatProjectId ? newChatProjectId : undefined },
          handleEvent,
          controller.signal
        );
        // Reload persisted messages (with events and ids) after the stream finishes.
        // streamConvIdRef holds the conversation id, including the one from the "meta" event for a new chat.
        const finalId = streamConvIdRef.current;
        if (finalId) {
          try {
            const detail = await apiFetch<ConversationDetail>(`/ai/conversations/${finalId}`);
            setMessages(detail.messages);
            setRuns(Array.isArray(detail.runs) ? detail.runs : []);
            setConversationId(finalId);
            setConversationProjectId(detail.conversation.project_id);
          } catch {
            /* keep streamed messages */
          }
        }
        reloadConversations();
        reloadProposals();
      } catch (err) {
        const msg = err instanceof ApiError ? err.message : "The message could not be sent.";
        if ((err as Error).name !== "AbortError") {
          setError(msg);
          toast.error(msg);
          setMessages((prev) => prev.map((m) => (m.streaming ? { ...m, streaming: false, content: m.content || `**Request failed.** ${msg}` } : m)));
        }
      } finally {
        streamConvIdRef.current = null;
        skipLoadRef.current = null;
        setStreaming(false);
        setLive(null);
        abortRef.current = null;
      }
    },
    [conversationId, newChatProjectId, streaming, handleEvent, reloadConversations, reloadProposals]
  );

  async function onProposalDecided(decided?: Proposal | null) {
    if (decided) {
      setProposalsData((prev) => (prev || []).map((p) => (p.id === decided.id ? decided : p)));
    }
    reloadConversations();
    const id = conversationId || skipLoadRef.current;
    if (id) {
      try {
        const detail = await apiFetch<ConversationDetail>(`/ai/conversations/${id}`);
        setMessages(detail.messages);
        setRuns(Array.isArray(detail.runs) ? detail.runs : []);
      } catch {
        /* ignore */
      }
    }
  }

  const currentContextProject = conversationId ? conversationProjectId : newChatProjectId;
  const projectOptions = projects || [];
  const pendingInThread = proposals.filter((p) => p.status === "pending" && p.conversation_id === (conversationId || "") );
  const activeConversation = convList.find((c) => c.id === conversationId);
  const online = config?.llm_enabled;
  const evidenceRun = evidenceRunId ? runMap[evidenceRunId] || null : null;

  return (
    <div>
      <PageHeader
        title="AI Assistant"
        description="Answers from your real projects, tasks and team data. Nothing changes until you approve a proposal."
        actions={
          <>
            {config && (
              <Badge color={online ? "rgb(var(--success))" : "rgb(var(--warning))"} bg={online ? "rgb(var(--success) / 0.12)" : "rgb(var(--warning) / 0.12)"} dot>
                {online ? `LLM mode · ${config.model}` : "Offline rule-based mode"}
              </Badge>
            )}
            <Button variant="secondary" onClick={() => startNewChat(newChatProjectId)}>
              <Plus className="h-3.5 w-3.5" /> New conversation
            </Button>
          </>
        }
      />

      <div className={cn("grid grid-cols-1 gap-3.5 xl:grid-cols-[196px_minmax(0,1fr)]", sideOpen && "xl:grid-cols-[196px_minmax(0,1fr)_270px]")}>
        {/* Conversations */}
        <Card className="flex max-h-[196px] flex-col overflow-hidden xl:max-h-[calc(100vh-164px)]">
          <div className="flex items-center justify-between border-b border-border px-3 py-2.5">
            <span className="text-[11px] font-semibold uppercase tracking-[0.07em] text-muted">History</span>
            <button onClick={() => startNewChat()} title="New conversation" aria-label="New conversation" className="inline-flex h-6 items-center gap-1 rounded-md border border-border bg-surface px-1.5 text-[10.5px] font-medium text-foreground-2 transition hover:border-border-strong hover:bg-surface-2">
              <Plus className="h-3 w-3" /> New
            </button>
          </div>
          <div className="flex-1 space-y-0.5 overflow-y-auto p-1.5">
            {convList.length === 0 ? (
              <p className="px-2 py-4 text-[11px] leading-relaxed text-muted">No conversations yet. Ask your first question.</p>
            ) : (
              convList.map((c) => (
                <div key={c.id} className={cn("group relative flex items-start gap-1 rounded-lg pr-1 transition", c.id === conversationId ? "bg-primary-muted" : "hover:bg-surface-2")}>
                  {c.id === conversationId && <span className="absolute inset-y-2 left-0 w-[2px] rounded-full bg-primary" aria-hidden="true" />}
                  <button onClick={() => selectConversation(c.id)} className="min-w-0 flex-1 px-2 py-2 text-left">
                    <p className={cn("line-clamp-2 text-[11.5px] leading-snug", c.id === conversationId ? "font-semibold text-primary" : "font-medium text-foreground-2")}>{c.title}</p>
                    <p className="mt-1 flex flex-wrap items-center gap-1.5 text-[10px] text-muted">
                      <span>{timeAgo(c.updated_at)}</span>
                      {c.pending_proposals > 0 && <span className="rounded bg-warning/15 px-1 font-semibold text-warning">{c.pending_proposals} pending</span>}
                    </p>
                  </button>
                  <button
                    onClick={() => deleteConversation(c.id)}
                    className="mt-1.5 hidden rounded p-1 text-muted hover:bg-danger/10 hover:text-danger group-hover:block"
                    title="Delete conversation"
                    aria-label={`Delete conversation ${c.title}`}
                  >
                    <Trash2 className="h-3 w-3" />
                  </button>
                </div>
              ))
            )}
          </div>
        </Card>

        {/* Chat */}
        <Card className="flex min-h-[600px] min-w-0 flex-col overflow-hidden xl:h-[calc(100vh-164px)]">
          <div className="flex flex-wrap items-center justify-between gap-2.5 border-b border-border bg-surface px-4 py-3">
            <div className="min-w-0 flex-1">
              <p className="truncate text-[13px] font-semibold tracking-[-0.015em]">{activeConversation?.title || "New conversation"}</p>
              <p className="mt-0.5 flex items-center gap-1.5 text-[11px] text-muted">
                <span className="h-1.5 w-1.5 rounded-full bg-success" aria-hidden="true" />
                {currentContextProject ? `Context: ${projectOptions.find((p) => p.id === currentContextProject)?.name || activeConversation?.project_name || "Project"}` : "Context: auto (nearest deadline project)"}
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-1.5">
              <Select id="context-select" value={currentContextProject || ""} onChange={(e) => void changeContext(e.target.value)} className="h-8 w-40 text-[11.5px] sm:w-48" aria-label="Project context">
                <option value="">Auto-select project</option>
                {projectOptions.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </Select>
              <button
                type="button"
                onClick={() => setSideOpen((v) => !v)}
                aria-expanded={sideOpen}
                aria-controls="ai-support-panel"
                className={cn(
                  "hidden h-8 items-center gap-1.5 rounded-lg border px-2.5 text-[11.5px] font-medium transition-colors xl:inline-flex",
                  sideOpen ? "border-primary/40 bg-primary-muted text-primary" : "border-border bg-surface text-muted hover:border-border-strong hover:text-foreground"
                )}
                title={sideOpen ? "Hide guidance panel" : "Show guidance and approvals"}
              >
                <PanelRight className="h-3.5 w-3.5" />
                Guidance
                {pendingInThread.length > 0 && (
                  <span className="inline-flex h-4 min-w-4 items-center justify-center rounded bg-warning/15 px-1 text-[9.5px] font-semibold text-warning">{pendingInThread.length}</span>
                )}
              </button>
            </div>
          </div>

          <div ref={scrollRef} className="flex flex-1 flex-col gap-4 overflow-y-auto bg-background/30 px-4 py-5">
            {loadingConversation ? (
              <div className="space-y-4">
                <Skeleton className="ml-auto h-12 w-2/3" />
                <Skeleton className="h-40 w-full" />
              </div>
            ) : messages.length === 0 ? (
              <div className="flex h-full flex-col items-center justify-center py-8 text-center">
                <div className="mb-3 flex h-11 w-11 items-center justify-center rounded-xl border border-primary/20 bg-primary-muted text-primary shadow-card">
                  <Sparkles className="h-5 w-5" />
                </div>
                <h2 className="text-[16px] font-semibold tracking-[-0.02em]">Ask Nexus about your workspace</h2>
                <p className="mt-1.5 max-w-md text-[12.5px] leading-relaxed text-muted">
                  Answers come from your real projects, tasks and team data. I can analyze progress and risks, suggest priorities and prepare task changes — but I never change data without your approval.
                </p>
                <p className="mt-5 text-[10.5px] font-semibold uppercase tracking-[0.08em] text-faint">Suggested questions{currentContextProject ? " · current project" : ""}</p>
                <div className="mt-2.5 grid w-full max-w-xl grid-cols-1 gap-2 sm:grid-cols-2">
                  {(config?.suggested_questions || []).slice(0, 6).map((q) => (
                    <button key={q} onClick={() => void send(q)} className="group flex items-start gap-2 rounded-lg border border-border bg-surface px-3 py-2.5 text-left text-xs leading-snug text-foreground-2 shadow-card transition hover:border-primary/35 hover:bg-surface-2 hover:text-foreground">
                      <Sparkles className="mt-0.5 h-3 w-3 shrink-0 text-primary/70 transition group-hover:text-primary" />
                      <span className="min-w-0">{q}</span>
                    </button>
                  ))}
                </div>
                {!online && (
                  <div className="mt-5 flex max-w-lg items-start gap-2 rounded-lg border border-warning/30 bg-warning/10 px-3 py-2.5 text-left text-[11px] leading-relaxed text-warning">
                    <Info className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                    <span>No Gemini key is set on the backend. The agent runs in offline mode: real database tools and the rule-based risk engine answer your questions. Set GEMINI_API_KEY to enable the LLM.</span>
                  </div>
                )}
              </div>
            ) : (
              messages.map((m, idx) => {
                const isLastAssistant = m.role === "assistant" && idx === messages.length - 1;
                if (m.role === "user") {
                  return (
                    <div key={m.id} className="flex justify-end">
                      <div className="max-w-[78%] rounded-[10px] rounded-br-[4px] bg-primary px-3 py-2 text-[12.5px] leading-relaxed text-on-accent shadow-sm shadow-black/[0.04]">
                        <p className="whitespace-pre-wrap">{m.content}</p>
                      </div>
                    </div>
                  );
                }
                const steps = timelineFromEvents(m.events || []);
                const run = m.run_id ? runMap[m.run_id] : undefined;
                const proposalIds = Array.from(new Set((m.events || []).filter((e) => e.type === "proposal" && e.proposal?.id).map((e) => e.proposal.id as string)));
                const findingEvents = (m.events || []).filter((e) => e.type === "findings");
                const lastFindings = findingEvents.length ? findingEvents[findingEvents.length - 1] : null;
                return (
                  <div key={m.id} className="flex gap-2">
                    <div className="mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-md bg-primary-muted text-primary">
                      <Bot className="h-3.5 w-3.5" />
                    </div>
                    <div className="flex min-w-0 flex-1 flex-col gap-2.5">
                      {m.streaming && live && <Timeline steps={live.steps} live />}
                      {!m.streaming && run && (
                        <RunHeader
                          run={run}
                          controlsId="evidence-drawer"
                          open={evidenceRunId === run.id}
                          onOpenEvidence={() => setEvidenceRunId(run.id)}
                        />
                      )}
                      {!m.streaming && !run && steps.length > 0 && <Timeline steps={steps} live={false} />}

                      {m.content ? (
                        <div className="rounded-xl border border-border bg-surface px-4 py-3.5 shadow-card">
                          {!m.streaming && run && (
                            <p className="mb-2 text-[10.5px] font-semibold uppercase tracking-[0.08em] text-faint">Nexus answer</p>
                          )}
                          <Markdown content={m.content} />
                          {m.streaming && <span className="ml-0.5 inline-block h-4 w-1.5 animate-pulse-dot rounded-sm bg-primary align-middle" />}
                        </div>
                      ) : m.streaming ? (
                        <p className="flex items-center gap-2 px-1 text-xs text-muted">
                          <Loader2 className="h-3.5 w-3.5 animate-spin" /> Working on it…
                        </p>
                      ) : null}

                      {!m.streaming && run && <RunSourceLine run={run} />}

                      {m.streaming && live && live.findings.length > 0 && <FindingsBlock findings={live.findings} riskLevel={live.riskLevel} source={live.findingsSource} />}
                      {!m.streaming && lastFindings && !(m.content || "").includes("Risk findings") && lastFindings.findings?.length > 0 && (
                        <FindingsBlock findings={lastFindings.findings} riskLevel={lastFindings.risk_level} source={lastFindings.source} />
                      )}

                      {proposalIds.map((pid) => {
                        const proposal = proposalMap[pid] || (m.events || []).find((e) => e.type === "proposal" && e.proposal?.id === pid)?.proposal;
                        if (!proposal) return null;
                        return <ProposalCard key={pid} proposal={proposal} onDecided={onProposalDecided} />;
                      })}

                      {!m.streaming && m.created_at && (
                        <p className="px-0.5 text-[10.5px] text-faint">
                          {timeAgo(m.created_at)}
                          {isLastAssistant && live?.mode ? ` · ${live.mode}` : ""}
                        </p>
                      )}
                    </div>
                  </div>
                );
              })
            )}

            {error && (
              <div role="alert" className="flex items-start gap-2 rounded-xl border border-danger/30 bg-danger/10 px-3 py-2.5 text-xs text-danger">
                <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                <span>{error}</span>
              </div>
            )}
          </div>

          {pendingInThread.length > 0 && !streaming && (
            <div className="border-t border-border bg-subtle px-3 pt-2.5">
              <div className="flex items-center gap-1.5 rounded-md bg-warning/15 px-2.5 py-1.5 text-[11.5px] text-warning">
                <Clock className="h-3 w-3 shrink-0" /> {pendingInThread.length} proposal{pendingInThread.length === 1 ? "" : "s"} wait{pendingInThread.length === 1 ? "s" : ""} for your approval. Nothing changes until you click Approve.
              </div>
            </div>
          )}

          <form
            onSubmit={(e) => {
              e.preventDefault();
              void send(input);
            }}
            className={cn("bg-surface px-3.5 pb-3.5 pt-3", pendingInThread.length === 0 && "border-t border-border")}
          >
            <div className="flex items-end gap-2 rounded-xl border border-border-strong bg-surface p-1.5 shadow-card transition focus-within:border-primary focus-within:ring-2 focus-within:ring-primary/15">
              <Textarea
                value={input}
                onChange={(e) => setInput(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && !e.shiftKey) {
                    e.preventDefault();
                    void send(input);
                  }
                }}
                placeholder="Ask about your projects, or ask the agent to create or update a task…"
                className="max-h-40 min-h-[40px] flex-1 border-0 bg-transparent px-2 py-1.5 text-xs shadow-none focus:ring-0"
                rows={1}
                maxLength={4000}
                disabled={streaming}
                aria-label="Message to the AI project manager"
              />
              <Button type="submit" loading={streaming} disabled={!input.trim() || streaming} className="h-9 shrink-0 px-3.5">
                {!streaming && <Send className="h-3.5 w-3.5" />} Send
              </Button>
            </div>
            <p className="mt-2 flex flex-wrap items-center justify-between gap-1 text-[10.5px] text-muted">
              <span>Enter to send · Shift+Enter for a new line</span>
              <span>Changes run only after your approval</span>
            </p>
          </form>
        </Card>

        {/* Supporting panel — collapsible */}
        {sideOpen && (
        <div id="ai-support-panel" className="hidden max-h-[calc(100vh-164px)] flex-col gap-3 overflow-y-auto xl:flex">
          <div className="flex items-center justify-between px-0.5">
            <span className="text-[10.5px] font-semibold uppercase tracking-[0.08em] text-faint">Conversation tools</span>
            <button type="button" onClick={() => setSideOpen(false)} className="rounded-md p-1 text-muted transition hover:bg-surface-2 hover:text-foreground" aria-label="Hide guidance panel">
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
          <Card className="px-3 py-3">
            <h3 className="flex items-center gap-1.5 text-[12.5px] font-semibold tracking-[-0.015em]">
              <Sparkles className="h-3.5 w-3.5 text-primary" /> Suggested questions
            </h3>
            <div className="mt-2.5 flex flex-col gap-1.5">
              {(config?.suggested_questions || []).map((q) => (
                <button
                  key={q}
                  disabled={streaming}
                  onClick={() => void send(q)}
                  className="block w-full rounded-lg border border-border bg-subtle px-2.5 py-[7px] text-left text-[11.5px] leading-snug text-foreground-2 transition hover:border-border-strong hover:bg-surface-2 disabled:opacity-50"
                >
                  {q}
                </button>
              ))}
            </div>
          </Card>

          <Card>
            <div className="flex items-center justify-between gap-2 border-b border-border px-3 py-2.5">
              <h3 className="flex items-center gap-1.5 text-[13px] font-semibold tracking-[-0.01em]">
                <ShieldAlert className="h-3.5 w-3.5 text-warning" /> Pending approvals
              </h3>
              {proposals.filter((p) => p.status === "pending").length > 0 && (
                <Badge color="rgb(var(--warning))" bg="rgb(var(--warning) / 0.12)">
                  {proposals.filter((p) => p.status === "pending").length}
                </Badge>
              )}
            </div>
            <div className="px-3 py-2.5">
              {proposals.filter((p) => p.status === "pending").length === 0 ? (
                <p className="text-xs text-muted">No proposals are waiting for approval.</p>
              ) : (
                <ul className="flex flex-col gap-2">
                  {proposals
                    .filter((p) => p.status === "pending")
                    .slice(0, 4)
                    .map((p) => (
                      <li key={p.id} className="rounded-md border border-border bg-subtle px-2.5 py-2 text-xs">
                        <p className="font-medium text-foreground">{p.action_type === "create_task" ? "Create" : "Update"} “{p.proposed_values?.title || "task"}”</p>
                        <p className="mt-0.5 text-[11px] text-muted">
                          {p.project_name || "Project"} · expires {formatDate(p.expires_at)}
                        </p>
                        <button
                          onClick={() => {
                            if (p.conversation_id && p.conversation_id !== conversationId) void loadConversation(p.conversation_id);
                            else if (conversationId) document.querySelector("[data-proposal-status='pending']")?.scrollIntoView({ behavior: "smooth", block: "center" });
                          }}
                          className="mt-1.5 text-[11.5px] font-medium text-primary hover:underline"
                        >
                          Open in conversation →
                        </button>
                      </li>
                    ))}
                </ul>
              )}
            </div>
          </Card>

          <Card>
            <div className="border-b border-border px-3 py-2.5">
              <h3 className="flex items-center gap-1.5 text-[12.5px] font-semibold tracking-[-0.015em]">
                <Brain className="h-3.5 w-3.5 text-primary" /> How the agent works
              </h3>
            </div>
            <ol className="flex flex-col gap-2 px-3 pb-3 pt-2.5">
              {[
                "Understands your request and gathers workspace context",
                "Runs read-only tools on real project data",
                "Computes risk findings from task data",
                "Prepares a proposal for any change",
                "Waits for approval, then executes and logs the result",
              ].map((step, i) => (
                <li key={i} className="flex gap-2 text-[11px] leading-snug text-muted">
                  <span className="mt-px flex h-4 w-4 shrink-0 items-center justify-center rounded-full bg-primary-muted text-[9.5px] font-semibold text-primary">{i + 1}</span>
                  {step}
                </li>
              ))}
            </ol>
          </Card>
        </div>
        )}
      </div>

      <EvidenceDrawer
        id="evidence-drawer"
        open={Boolean(evidenceRun)}
        run={evidenceRun}
        technical={technicalEvidence}
        onClose={() => setEvidenceRunId(null)}
      />
    </div>
  );
}
