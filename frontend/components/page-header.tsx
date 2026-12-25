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
    <div className="mb-7">
      {backHref && (
        <Link href={backHref} className="mb-3 inline-flex items-center gap-1 text-xs font-medium text-muted transition hover:text-foreground">
          <ChevronLeft className="h-3.5 w-3.5" /> {backLabel || "Back"}
        </Link>
      )}
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div className="min-w-0">
          {eyebrow && <div className="mb-2 flex flex-wrap items-center gap-2">{eyebrow}</div>}
          <h1 className="text-[22px] font-semibold leading-tight tracking-[-0.02em] text-foreground sm:text-[28px]">{title}</h1>
          {description && <p className="mt-1.5 max-w-2xl text-sm leading-relaxed text-muted">{description}</p>}
        </div>
        {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
      </div>
    </div>
  );
}
