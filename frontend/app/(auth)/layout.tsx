"use client";

import { useEffect } from "react";
import { useRouter } from "next/navigation";
import { CheckCircle2, Database, ShieldCheck, Sparkles } from "lucide-react";
import { Logo } from "@/components/brand";
import { ThemeToggle } from "@/components/theme-toggle";
import { getToken } from "@/lib/api";

const HIGHLIGHTS = [
  { icon: Database, title: "Answers from real workspace data", text: "Projects, tasks, deadlines and workload — read from your database, not guessed." },
  { icon: ShieldCheck, title: "Human approval for every change", text: "The agent prepares proposals. Nothing changes until you approve it." },
  { icon: CheckCircle2, title: "Clear risk signals", text: "Rule-based health checks and progress tracking across every active project." },
];

export default function AuthLayout({ children }: { children: React.ReactNode }) {
  const router = useRouter();
  useEffect(() => {
    if (getToken()) router.replace("/dashboard");
  }, [router]);
  return (
    <div className="relative min-h-screen lg:grid lg:grid-cols-[1.05fr_minmax(0,1fr)]">
      {/* Brand panel */}
      <aside className="relative hidden overflow-hidden bg-[#070A12] text-white lg:flex lg:flex-col lg:justify-between lg:p-12">
        <div className="pointer-events-none absolute inset-0 bg-[radial-gradient(900px_520px_at_10%_0%,rgba(124,146,255,0.22),transparent_62%),radial-gradient(700px_420px_at_95%_100%,rgba(72,194,148,0.10),transparent_60%)]" />
        <div className="pointer-events-none absolute inset-0 opacity-[0.05] [background-image:linear-gradient(to_right,#fff_1px,transparent_1px),linear-gradient(to_bottom,#fff_1px,transparent_1px)] [background-size:48px_48px]" />

        <div className="relative flex items-center gap-2.5">
          <Logo size={34} className="shadow-none ring-white/15" />
          <span className="text-lg font-semibold tracking-[-0.02em]">Nexus</span>
        </div>

        <div className="relative max-w-lg">
          <span className="inline-flex items-center gap-1.5 rounded-full border border-white/15 bg-white/5 px-3 py-1 text-[11px] font-medium text-white/80">
            <Sparkles className="h-3 w-3 text-[#9FB0FF]" /> AI project intelligence
          </span>
          <h2 className="mt-5 text-[38px] font-semibold leading-[1.08] tracking-[-0.035em] text-white">The calm way to run complex projects.</h2>
          <p className="mt-4 max-w-md text-sm leading-relaxed text-white/70">
            Plan work, track risks and let an AI project manager read your real workspace data. Every change waits for your approval.
          </p>
          <ul className="mt-9 space-y-3">
            {HIGHLIGHTS.map((item) => {
              const Icon = item.icon;
              return (
                <li key={item.title} className="flex gap-3.5 rounded-xl border border-white/[0.08] bg-white/[0.04] px-4 py-3.5">
                  <span className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-white/[0.07] text-white/85">
                    <Icon className="h-4 w-4" />
                  </span>
                  <div>
                    <p className="text-[13px] font-medium text-white/95">{item.title}</p>
                    <p className="mt-0.5 text-xs leading-relaxed text-white/60">{item.text}</p>
                  </div>
                </li>
              );
            })}
          </ul>
        </div>

        <p className="relative text-xs text-white/50">AI project intelligence and management. Your data stays in your workspace.</p>
      </aside>

      {/* Form side */}
      <main className="relative flex min-h-screen flex-col items-center justify-center px-4 py-12 sm:px-8">
        <div className="absolute right-4 top-4 sm:right-6 sm:top-6">
          <ThemeToggle />
        </div>
        <div className="w-full max-w-[420px]">
          <div className="mb-7 flex items-center justify-center gap-2.5 lg:hidden">
            <Logo size={34} />
            <span className="text-lg font-semibold tracking-[-0.02em]">Nexus</span>
          </div>
          {children}
          <p className="mt-6 text-center text-xs text-muted">AI project intelligence and management. Your data stays in your workspace.</p>
        </div>
      </main>
    </div>
  );
}
