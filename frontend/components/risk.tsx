import { ShieldCheck, ShieldAlert, Shield } from "lucide-react";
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

export function SourceBadge({ source }: { source: string }) {
  const isAi = source === "ai" || source === "llm";
  return (
    <Badge
      color={isAi ? "rgb(var(--info))" : "rgb(var(--muted))"}
      bg={isAi ? "rgb(var(--info) / 0.14)" : "rgb(var(--muted) / 0.14)"}
      title={isAi ? "Summary written by the LLM from computed data" : "Deterministic rules output, no LLM"}
    >
      {isAi ? "AI summary from computed data" : "Calculated by rules engine"}
    </Badge>
  );
}

export function FindingCard({ finding, projectName, projectColor }: { finding: HealthFinding & { project_name?: string; project_color?: string }; projectName?: string; projectColor?: string }) {
  const sev = severityMeta(finding.severity);
  return (
    <Card className="p-4">
      <div className="flex flex-wrap items-center gap-2">
        <Badge color={sev.color} bg={sev.bg}>
          {sev.label}
        </Badge>
        {projectName && (
          <span className="inline-flex items-center gap-1.5 text-xs text-muted">
            <span className="h-2 w-2 rounded-full" style={{ backgroundColor: projectColor || "rgb(var(--primary))" }} />
            {projectName}
          </span>
        )}
      </div>
      <h4 className="mt-2.5 text-sm font-semibold tracking-[-0.01em] text-foreground">{finding.title}</h4>
      {finding.evidence?.length > 0 && (
        <ul className="mt-2 space-y-1 text-xs leading-relaxed text-muted">
          {finding.evidence.map((ev, i) => (
            <li key={i} className="flex gap-2">
              <span className="mt-1.5 h-1 w-1 shrink-0 rounded-full bg-muted" />
              <span>{ev}</span>
            </li>
          ))}
        </ul>
      )}
      <p className="mt-3 rounded-lg border border-border/80 bg-surface-2/50 px-3 py-2 text-xs leading-relaxed text-foreground/90">
        <span className="font-semibold text-foreground">Next step: </span>
        {finding.recommended_next_step}
      </p>
    </Card>
  );
}
