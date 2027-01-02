import Link from "next/link";
import { ArrowUpRight, ListTodo, ShieldAlert, ShieldCheck, Shield } from "lucide-react";
import type { HealthFinding, RiskLevel } from "@/lib/types";
import { Badge, Card } from "@/components/ui";
import { RISK_META, severityMeta } from "@/lib/utils";

export function RiskBadge({ level, score }: { level?: RiskLevel | null; score?: number }) {
  if (!level) return <Badge>No assessment</Badge>;
  const meta = RISK_META[level];
  const Icon = level === "high" ? ShieldAlert : level === "medium" ? Shield : ShieldCheck;
  return (
    <Badge color={meta.color} bg={meta.bg} dot>
      <Icon className="h-3 w-3" />
      {meta.label}
      {typeof score === "number" ? ` · ${Math.round(score)}/100` : ""}
    </Badge>
  );
}

export function SourceBadge({ source, short = false }: { source: string; short?: boolean }) {
  const isAi = source === "ai" || source === "llm";
  const full = isAi ? "AI summary from computed data" : "Calculated by rules engine";
  return (
    <Badge
      color={isAi ? "rgb(var(--info))" : "rgb(var(--muted))"}
      bg={isAi ? "rgb(var(--info) / 0.12)" : "rgb(var(--surface-2))"}
      title={isAi ? "Summary written by the LLM from computed data" : "Deterministic rules output, no LLM"}
    >
      {short ? (isAi ? "AI summary" : "Rules engine") : full}
    </Badge>
  );
}

export function FindingCard({
  finding,
  projectName,
  projectColor,
  projectId,
}: {
  finding: HealthFinding & { project_name?: string; project_color?: string; project_id?: string };
  projectName?: string;
  projectColor?: string;
  projectId?: string;
}) {
  const sev = severityMeta(finding.severity);
  const targetProject = projectId || finding.project_id;
  return (
    <Card className="flex flex-col p-3.5 transition-colors hover:border-border-strong">
      <div className="flex flex-wrap items-center gap-2">
        <Badge color={sev.color} bg={sev.bg}>
          {sev.label}
        </Badge>
        {projectName && (
          <span className="inline-flex min-w-0 items-center gap-1.5 rounded-md bg-surface-2 px-2 py-0.5 text-[10.5px] font-medium text-muted">
            <span className="h-1.5 w-1.5 shrink-0 rounded-full" style={{ backgroundColor: projectColor || "rgb(var(--primary))" }} />
            <span className="truncate">{projectName}</span>
          </span>
        )}
      </div>
      <h4 className="mt-2.5 text-[12.5px] font-semibold leading-snug tracking-[-0.01em] text-foreground">{finding.title}</h4>
      {finding.evidence?.length > 0 && (
        <ul className="mt-2 flex-1 space-y-1 text-[11.5px] leading-relaxed text-muted">
          {finding.evidence.map((ev, i) => (
            <li key={i} className="flex gap-2">
              <span className="mt-[7px] h-[3px] w-[3px] shrink-0 rounded-full bg-muted/50" />
              <span className="min-w-0 break-words">{ev}</span>
            </li>
          ))}
        </ul>
      )}
      <p className="mt-2.5 rounded-md border border-border/70 bg-surface-2 px-2.5 py-2 text-[11.5px] leading-relaxed text-foreground-2">
        <span className="font-semibold text-foreground">Next step: </span>
        {finding.recommended_next_step}
      </p>
      {targetProject && (
        <div className="mt-3 flex flex-wrap items-center gap-3 border-t border-border/70 pt-2.5 text-[11px] font-medium">
          <Link href={`/projects/${targetProject}?tab=health`} className="inline-flex items-center gap-1 text-primary hover:underline">
            Open project health <ArrowUpRight className="h-3 w-3" />
          </Link>
          <Link href={`/projects/${targetProject}?tab=list`} className="inline-flex items-center gap-1 text-muted hover:text-foreground">
            <ListTodo className="h-3 w-3" /> View tasks
          </Link>
        </div>
      )}
    </Card>
  );
}
