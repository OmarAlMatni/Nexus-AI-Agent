"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Button, Card, Field, Input } from "@/components/ui";
import { ApiError } from "@/lib/api";
import { useAuth } from "@/lib/auth";

export default function SignupPage() {
  const { signup } = useAuth();
  const router = useRouter();
  const [form, setForm] = useState({ full_name: "", email: "", password: "", workspace_name: "" });
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [submitting, setSubmitting] = useState(false);

  function update(key: keyof typeof form, value: string) {
    setForm((f) => ({ ...f, [key]: value }));
  }

  function validate() {
    const next: Record<string, string> = {};
    if (form.full_name.trim().length < 2) next.full_name = "Enter your full name.";
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(form.email.trim())) next.email = "Enter a valid email address.";
    if (form.password.length < 8) next.password = "Use at least 8 characters.";
    if (form.workspace_name.trim().length < 2) next.workspace_name = "Give your workspace a name.";
    setErrors(next);
    return Object.keys(next).length === 0;
  }

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!validate()) return;
    setSubmitting(true);
    try {
      await signup({
        full_name: form.full_name.trim(),
        email: form.email.trim(),
        password: form.password,
        workspace_name: form.workspace_name.trim(),
      });
      toast.success("Account created. Welcome to Nexus.");
      router.replace("/dashboard");
    } catch (err) {
      setErrors({ form: err instanceof ApiError ? err.message : "Could not create the account. Try again." });
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <Card className="p-6 sm:p-8">
      <h1 className="text-[22px] font-semibold leading-tight tracking-[-0.025em]">Create your workspace</h1>
      <p className="mt-1.5 text-[13px] text-muted">Start managing projects with an AI project manager.</p>
      <form onSubmit={onSubmit} className="mt-6 space-y-4" noValidate>
        <Field label="Full name" htmlFor="name" error={errors.full_name}>
          <Input id="name" autoComplete="name" placeholder="Dana Morgan" value={form.full_name} onChange={(e) => update("full_name", e.target.value)} />
        </Field>
        <Field label="Work email" htmlFor="email" error={errors.email}>
          <Input id="email" type="email" autoComplete="email" placeholder="you@company.com" value={form.email} onChange={(e) => update("email", e.target.value)} />
        </Field>
        <Field label="Password" htmlFor="password" error={errors.password} hint="At least 8 characters.">
          <Input id="password" type="password" autoComplete="new-password" placeholder="••••••••" value={form.password} onChange={(e) => update("password", e.target.value)} />
        </Field>
        <Field label="Workspace name" htmlFor="workspace" error={errors.workspace_name}>
          <Input id="workspace" placeholder="Acme Product Team" value={form.workspace_name} onChange={(e) => update("workspace_name", e.target.value)} />
        </Field>
        {errors.form && (
          <div role="alert" className="rounded-lg border border-danger/30 bg-danger/10 px-3 py-2 text-sm text-danger">
            {errors.form}
          </div>
        )}
        <Button type="submit" loading={submitting} className="w-full">
          Create account
        </Button>
      </form>
      <p className="mt-5 text-center text-sm text-muted">
        Already have an account?{" "}
        <Link href="/login" className="font-medium text-primary hover:underline">
          Sign in
        </Link>
      </p>
    </Card>
  );
}
