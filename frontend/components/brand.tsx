"use client";

import { cn } from "@/lib/utils";

export function Logo({ size = 28, className }: { size?: number; className?: string }) {
  return (
    <span
      className={cn("inline-flex shrink-0 items-center justify-center rounded-lg bg-primary font-bold leading-none tracking-[-0.02em] text-on-accent", className)}
      style={{ width: size, height: size, fontSize: Math.round(size * 0.54) }}
      aria-hidden="true"
    >
      N
    </span>
  );
}
