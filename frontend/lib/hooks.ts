"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { ApiError, apiFetch } from "./api";
import { useAuth } from "./auth";

/** Fetch data from the API for the active workspace. Reloads when the workspace changes or reload() is called. */
export function useApi<T>(path: string | null, deps: unknown[] = []) {
  const { activeWorkspace, loading: authLoading } = useAuth();
  const [data, setData] = useState<T | null>(null);
  const [loading, setLoading] = useState<boolean>(true);
  const [error, setError] = useState<string | null>(null);
  const [tick, setTick] = useState(0);
  const depsKey = JSON.stringify(deps);

  useEffect(() => {
    if (!path || authLoading || !activeWorkspace) {
      if (!authLoading) setLoading(false);
      return;
    }
    let cancelled = false;
    const controller = new AbortController();
    setLoading(true);
    setError(null);
    apiFetch<T>(path, { signal: controller.signal })
      .then((result) => {
        if (!cancelled) {
          setData(result);
          setLoading(false);
        }
      })
      .catch((err: unknown) => {
        if (cancelled) return;
        if ((err as Error).name === "AbortError") return;
        setError(err instanceof ApiError ? err.message : "Could not load data.");
        setLoading(false);
      });
    return () => {
      cancelled = true;
      controller.abort();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [path, activeWorkspace?.id, authLoading, tick, depsKey]);

  const reload = useCallback(() => setTick((t) => t + 1), []);
  return { data, loading, error, reload, setData };
}

/** Small async-action helper with pending and error state. */
export function useAction() {
  const [pending, setPending] = useState<string | null>(null);
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  const run = useCallback(async <T,>(key: string, fn: () => Promise<T>): Promise<T | undefined> => {
    setPending(key);
    try {
      return await fn();
    } finally {
      if (mounted.current) setPending(null);
    }
  }, []);
  return { pending, run, isPending: (key?: string) => (key ? pending === key : pending !== null) };
}
