"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Button, Card, Field, Input } from "@/components/ui";
import { ApiError } from "@/lib/api";
import { useAuth } from "@/lib/auth";

export default function LoginPage() {
  const { login } = useAuth();
  const router = useRouter();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [errors, setErrors] = useState<{ email?: string; password?: string; form?: string }>({});
  const [submitting, setSubmitting] = useState(false);

  function validate() {
    const next: { email?: string; password?: string } = {};
    if (!email.trim()) next.email = "Email is required.";
    else if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) next.email = "Enter a valid email address.";
    if (!password) next.password = "Password is required.";
    setErrors(next);
    return Object.keys(next).length === 0;
  }

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!validate()) return;
    setSubmitting(true);
    setErrors({});
    try {
      await login(email.trim(), password);
      toast.success("Welcome back");
      router.replace("/dashboard");
    } catch (err) {
      const message = err instanceof ApiError ? err.message : "Could not sign in. Try again.";
      setErrors({ form: message });
    } finally {
      setSubmitting(false);
    }
  }

  function fillDemo() {
    setEmail("demo@nexus.app");
    setPassword("nexus12345");
    setErrors({});
  }

  return (
    <Card className="p-6 sm:p-8">
      <h1 className="text-[22px] font-semibold leading-tight tracking-[-0.025em]">Sign in to Nexus</h1>
      <p className="mt-1.5 text-[13px] text-muted">Manage projects and ask your AI project manager.</p>
      <form onSubmit={onSubmit} className="mt-6 space-y-4" noValidate>
        <Field label="Email" htmlFor="email" error={errors.email}>
          <Input id="email" type="email" autoComplete="email" placeholder="you@company.com" value={email} onChange={(e) => setEmail(e.target.value)} aria-invalid={!!errors.email} />
        </Field>
        <Field label="Password" htmlFor="password" error={errors.password}>
          <Input id="password" type="password" autoComplete="current-password" placeholder="••••••••" value={password} onChange={(e) => setPassword(e.target.value)} aria-invalid={!!errors.password} />
        </Field>
        {errors.form && (
          <div role="alert" className="rounded-lg border border-danger/30 bg-danger/10 px-3 py-2 text-sm text-danger">
            {errors.form}
          </div>
        )}
        <Button type="submit" loading={submitting} className="w-full">
          Sign in
        </Button>
      </form>
      <div className="mt-5 rounded-xl border border-border bg-surface-2/60 px-3.5 py-3 text-xs text-muted">
        <div className="flex items-center justify-between gap-3">
          <span>
            Demo account: <span className="font-medium text-foreground">demo@nexus.app</span> / <span className="font-medium text-foreground">nexus12345</span>
          </span>
          <button type="button" onClick={fillDemo} className="shrink-0 rounded-md px-2 py-1 text-xs font-semibold text-primary transition hover:bg-primary/10">
            Fill
          </button>
        </div>
      </div>
      <p className="mt-5 text-center text-sm text-muted">
        New to Nexus?{" "}
        <Link href="/signup" className="font-medium text-primary hover:underline">
          Create an account
        </Link>
      </p>
    </Card>
  );
}
