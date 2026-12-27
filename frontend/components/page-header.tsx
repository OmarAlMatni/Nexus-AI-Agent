import Link from "next/link";
import { ChevronLeft } from "lucide-react";

export function PageHeader({
  title,
  description,
  actions,
  backHref,
  backLabel,
  eyebrow,
}: {
  title: React.ReactNode;
  description?: React.ReactNode;
  actions?: React.ReactNode;
  backHref?: string;
  backLabel?: string;
  eyebrow?: React.ReactNode;
}) {
  return (
    <div className="mb-5">
      {backHref && (
        <Link href={backHref} className="mb-2.5 inline-flex items-center gap-1 text-xs font-medium text-muted transition hover:text-foreground">
          <ChevronLeft className="h-3.5 w-3.5" /> {backLabel || "Back"}
        </Link>
      )}
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="min-w-0">
          {eyebrow && <div className="mb-2 flex flex-wrap items-center gap-1.5">{eyebrow}</div>}
          <h1 className="text-[21px] font-semibold leading-tight tracking-[-0.025em] text-foreground">{title}</h1>
          {description && <p className="mt-1 max-w-2xl text-[12.5px] leading-relaxed text-muted">{description}</p>}
        </div>
        {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
      </div>
    </div>
  );
}
