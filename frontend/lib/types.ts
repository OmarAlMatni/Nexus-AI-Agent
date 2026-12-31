export type TaskStatus = "backlog" | "todo" | "in_progress" | "in_review" | "done";
export type TaskPriority = "low" | "medium" | "high" | "urgent";
export type ProjectStatus = "planning" | "active" | "on_hold" | "completed" | "archived";
export type RiskLevel = "low" | "medium" | "high";

export interface User {
  id: string;
  email: string;
  full_name: string;
  avatar_color: string;
  preferences?: Record<string, unknown>;
}

export interface Workspace {
  id: string;
  name: string;
  slug: string;
  description: string | null;
  created_at: string;
}

export interface WorkspaceMember {
  user_id: string;
  email: string;
  full_name: string;
  avatar_color: string;
  role: string;
  open_tasks: number;
}

export interface WorkspaceInvitation {
  id: string;
  workspace_id: string;
  workspace_name: string;
  email: string;
  role: string;
  status: "pending" | "accepted" | "declined";
  invited_by_name: string | null;
  created_at: string;
  responded_at: string | null;
}

export type NotificationType = "invitation" | "alert" | "task_deadline" | "project_deadline" | "agent_task" | "project_completed";

export interface NotificationItem {
  id: string;
  type: NotificationType;
  title: string;
  message: string;
  link: string;
  severity: string;
  created_at: string;
  workspace_name: string | null;
  invitation_id: string | null;
  workspace_id: string | null;
  project_id: string | null;
  task_id: string | null;
}

export interface ProjectMember {
  user_id: string;
  full_name: string;
  email: string;
  avatar_color: string;
  open_tasks: number;
}

export interface Project {
  id: string;
  workspace_id: string;
  name: string;
  key: string;
  description: string | null;
  status: ProjectStatus;
  priority: TaskPriority;
  color: string;
  start_date: string | null;
  due_date: string | null;
  archived_at: string | null;
  created_by: string;
  created_at: string;
  updated_at: string;
  total_tasks: number;
  completed_tasks: number;
  overdue_tasks: number;
  progress: number;
  risk_level: RiskLevel | null;
  members: ProjectMember[];
}

export interface DependencyTask {
  id: string;
  title: string;
  status: TaskStatus;
  priority: TaskPriority;
  assignee_name: string | null;
}

export interface Task {
  id: string;
  workspace_id: string;
  project_id: string;
  project_name: string | null;
  project_key: string | null;
  project_color: string | null;
  title: string;
  description: string | null;
  status: TaskStatus;
  priority: TaskPriority;
  assignee_id: string | null;
  assignee_name: string | null;
  assignee_color: string | null;
  reporter_id: string | null;
  due_date: string | null;
  position: number;
  is_critical: boolean;
  completed_at: string | null;
  created_at: string;
  updated_at: string;
  is_overdue: boolean;
  is_blocked: boolean;
  blocked_by: DependencyTask[];
  depends_on: DependencyTask[];
  comment_count: number;
}

export interface Comment {
  id: string;
  task_id: string;
  author_id: string;
  author_name: string;
  author_color: string;
  body: string;
  created_at: string;
  updated_at: string;
}

export interface TaskDetail extends Task {
  comments: Comment[];
}

export interface DashboardTotals {
  active_projects: number;
  total_projects: number;
  total_tasks: number;
  completed_tasks: number;
  overdue_tasks: number;
  in_progress_tasks: number;
  unassigned_tasks: number;
  completion_percentage: number;
  tasks_completed_this_week: number;
}

export interface ProjectProgressPoint {
  project_id: string;
  name: string;
  color: string;
  total: number;
  completed: number;
  progress: number;
  risk_level: RiskLevel | null;
}

export interface UpcomingDeadline {
  task_id: string;
  title: string;
  project_id: string;
  project_name: string;
  project_color: string;
  due_date: string;
  days_left: number;
  priority: TaskPriority;
  assignee_name: string | null;
  is_overdue: boolean;
}

export interface WorkloadPoint {
  user_id: string;
  name: string;
  color: string;
  open_tasks: number;
  in_progress: number;
  overdue: number;
  completed: number;
  capacity_state: string;
}

export interface ActivityItem {
  id: string;
  action: string;
  entity_type: string;
  entity_id: string | null;
  actor_name: string | null;
  actor_color: string | null;
  summary: string;
  created_at: string;
  metadata: Record<string, unknown>;
}

export interface Insight {
  category: string;
  severity: string;
  title: string;
  evidence?: string[];
  recommended_next_step?: string;
  project_id?: string;
  project_name?: string;
  project_color?: string;
  risk_level?: string;
  ai_generated?: boolean;
}

export interface DashboardData {
  totals: DashboardTotals;
  projects: ProjectProgressPoint[];
  upcoming_deadlines: UpcomingDeadline[];
  workload: WorkloadPoint[];
  recent_activity: ActivityItem[];
  insights: Insight[];
  insights_source: string;
  ai_generated: boolean;
}

export interface HealthFinding {
  category: string;
  severity: string;
  title: string;
  evidence: string[];
  affected_task_ids: string[];
  recommended_next_step: string;
}

export interface Health {
  project_id: string;
  risk_level: RiskLevel;
  score: number;
  metrics: Record<string, any>;
  findings: HealthFinding[];
  summary: string | null;
  source: string;
  ai_generated: boolean;
  generated_at: string | null;
}

export interface RiskHistoryEntry {
  id: string;
  risk_level: RiskLevel;
  score: number;
  summary: string | null;
  source: string;
  findings: HealthFinding[];
  metrics: Record<string, any>;
  created_at: string;
}

export interface Alert {
  id: string;
  project_id: string;
  category: string;
  severity: string;
  message: string;
  evidence: string[];
  status: string;
  last_seen_at: string;
  created_at: string;
}

export type ProposalStatus = "pending" | "approved" | "executed" | "rejected" | "failed" | "expired" | "stale";

export interface Proposal {
  id: string;
  workspace_id: string;
  project_id: string | null;
  project_name: string | null;
  run_id: string | null;
  conversation_id: string | null;
  action_type: string;
  tool_name: string;
  arguments: Record<string, any>;
  current_values: Record<string, any>;
  proposed_values: Record<string, any>;
  explanation: string;
  status: ProposalStatus;
  expires_at: string;
  decided_by: string | null;
  decided_at: string | null;
  executed_at: string | null;
  result: Record<string, any> | null;
  error: string | null;
  created_at: string;
  updated_at: string;
}

export interface AgentEvent {
  type: string;
  [key: string]: any;
}

export interface Conversation {
  id: string;
  title: string;
  project_id: string | null;
  project_name: string | null;
  created_at: string;
  updated_at: string;
  last_message: string | null;
  pending_proposals: number;
}

export interface AgentMessage {
  id: string;
  role: "user" | "assistant" | "system";
  content: string;
  events: AgentEvent[];
  run_id: string | null;
  created_at: string;
}

export interface AgentRun {
  id: string;
  conversation_id: string;
  project_id: string | null;
  status: string;
  intent: string | null;
  mode: string;
  grounding?: string;
  grounding_violations?: string[];
  prompt_version?: string | null;
  model: string | null;
  plan: Record<string, any>;
  tool_calls: Record<string, any>[];
  tool_results: Record<string, any>[];
  risk_findings: HealthFinding[];
  events: AgentEvent[];
  token_usage?: Record<string, any> | null;
  final_response: string | null;
  error: string | null;
  started_at: string;
  finished_at: string | null;
}

export interface ConversationDetail {
  conversation: Conversation;
  messages: AgentMessage[];
  runs: AgentRun[];
  proposals: Proposal[];
}

export interface AgentConfig {
  llm_enabled: boolean;
  mode: string;
  model: string | null;
  suggested_questions: string[];
}

export interface ReportsSummary {
  generated_at: string;
  totals: {
    tasks: number;
    completed: number;
    overdue: number;
    blocked: number;
    open: number;
    projects: number;
    completion_percentage: number;
  };
  risk_distribution: Record<string, number>;
  projects: {
    project_id: string;
    name: string;
    key: string;
    color: string;
    status: string;
    due_date: string | null;
    days_until_due: number | null;
    total_tasks: number;
    completed_tasks: number;
    overdue_tasks: number;
    blocked_tasks: number;
    completion_percentage: number;
    risk_level: RiskLevel;
    risk_score: number;
    summary: string;
  }[];
  findings: (HealthFinding & { project_id: string; project_name: string; project_color: string })[];
  workload: WorkloadPoint[];
  method_note: string;
}
