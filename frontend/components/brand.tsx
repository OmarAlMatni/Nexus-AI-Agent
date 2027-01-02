"use client";

import { cn } from "@/lib/utils";

export function Logo({ size = 28, className }: { size?: number; className?: string }) {
  return (
    <span
      className={cn("inline-flex shrink-0 items-center justify-center overflow-hidden rounded-[24%] bg-[#030A25] shadow-sm shadow-black/20 ring-1 ring-black/10 dark:ring-white/10", className)}
      style={{ width: size, height: size }}
      aria-hidden="true"
    >
      <img src="/nexus-logo.png" alt="" width={size} height={size} className="h-full w-full object-cover" draggable={false} />
    </span>
  );
}
