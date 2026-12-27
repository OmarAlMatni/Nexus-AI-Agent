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

export function FindingCard({ finding, projectName, projectColor }: { finding: HealthFinding & { project_name?: string; project_color?: string }; projectName?: string; projectColor?: string }) {
  const sev = severityMeta(finding.severity);
  return (
    <Card className="p-3.5">
      <div className="flex flex-wrap items-center gap-2">
        <Badge color={sev.color} bg={sev.bg}>
          {sev.label}
        </Badge>
        {projectName && (
          <span className="inline-flex items-center gap-1.5 rounded-md bg-surface-2 px-1.5 py-0.5 text-[11px] font-medium text-muted">
            <span className="h-1.5 w-1.5 rounded-full" style={{ backgroundColor: projectColor || "rgb(var(--primary))" }} />
            {projectName}
          </span>
        )}
      </div>
      <h4 className="mt-2.5 text-[12.5px] font-semibold tracking-[-0.005em] text-foreground">{finding.title}</h4>
      {finding.evidence?.length > 0 && (
        <ul className="mt-2 space-y-1 text-[11.5px] leading-relaxed text-muted">
          {finding.evidence.map((ev, i) => (
            <li key={i} className="flex gap-2">
              <span className="mt-[7px] h-[3px] w-[3px] shrink-0 rounded-full bg-faint" />
              <span>{ev}</span>
            </li>
          ))}
        </ul>
      )}
      <p className="mt-2.5 rounded-md bg-surface-2 px-2 py-1.5 text-[11.5px] leading-relaxed text-foreground-2">
        <span className="font-semibold text-foreground">Next step: </span>
        {finding.recommended_next_step}
      </p>
    </Card>
  );
}
