"use client";

import { useEffect } from "react";
import { useRouter } from "next/navigation";
import { AppShell } from "@/components/app-shell";
import { Logo } from "@/components/brand";
import { Spinner } from "@/components/ui";
import { useAuth } from "@/lib/auth";

export default function AppLayout({ children }: { children: React.ReactNode }) {
  const { user, loading } = useAuth();
  const router = useRouter();

  useEffect(() => {
    if (!loading && !user) router.replace("/login");
  }, [loading, user, router]);

  if (loading || !user) {
    return (
      <div className="flex min-h-screen flex-col items-center justify-center gap-4">
        <Logo size={42} className="animate-pulse-dot" />
        <div className="flex items-center gap-2 text-sm text-muted">
          <Spinner /> Loading your workspace…
        </div>
      </div>
    );
  }

  return <AppShell>{children}</AppShell>;
}
