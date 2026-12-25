"use client";

import { createContext, useCallback, useContext, useEffect, useMemo, useState } from "react";
import { apiFetch, getToken, getWorkspaceId, setSession } from "./api";
import type { User, Workspace } from "./types";

interface AuthContextValue {
  user: User | null;
  workspaces: Workspace[];
  activeWorkspace: Workspace | null;
  loading: boolean;
  login: (email: string, password: string) => Promise<void>;
  signup: (input: { email: string; password: string; full_name: string; workspace_name: string }) => Promise<void>;
  logout: () => void;
  setActiveWorkspace: (id: string) => void;
  refreshMe: () => Promise<void>;
  setWorkspaces: (ws: Workspace[]) => void;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [workspaces, setWorkspaces] = useState<Workspace[]>([]);
  const [activeId, setActiveId] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  const applySession = useCallback((u: User, ws: Workspace[], preferred?: string | null) => {
    setUser(u);
    setWorkspaces(ws);
    const stored = preferred ?? getWorkspaceId();
    const active = ws.find((w) => w.id === stored)?.id || ws[0]?.id || null;
    setActiveId(active);
    setSession(getToken(), active);
  }, []);

  const refreshMe = useCallback(async () => {
    const token = getToken();
    if (!token) {
      setUser(null);
      setWorkspaces([]);
      setActiveId(null);
      setLoading(false);
      return;
    }
    try {
      const me = await apiFetch<{ user: User; workspaces: Workspace[]; active_workspace_id: string | null }>("/auth/me");
      applySession(me.user, me.workspaces, getWorkspaceId() || me.active_workspace_id);
    } catch {
      setSession(null, null);
      setUser(null);
      setWorkspaces([]);
      setActiveId(null);
    } finally {
      setLoading(false);
    }
  }, [applySession]);

  useEffect(() => {
    void refreshMe();
  }, [refreshMe]);

  const login = useCallback(
    async (email: string, password: string) => {
      const res = await apiFetch<{ access_token: string; user: User; workspaces: Workspace[] }>("/auth/login", {
        method: "POST",
        body: { email, password },
        auth: false,
      });
      setSession(res.access_token, null);
      applySession(res.user, res.workspaces, res.workspaces[0]?.id);
    },
    [applySession]
  );

  const signup = useCallback(
    async (input: { email: string; password: string; full_name: string; workspace_name: string }) => {
      const res = await apiFetch<{ access_token: string; user: User; workspaces: Workspace[] }>("/auth/signup", {
        method: "POST",
        body: input,
        auth: false,
      });
      setSession(res.access_token, null);
      applySession(res.user, res.workspaces, res.workspaces[0]?.id);
    },
    [applySession]
  );

  const logout = useCallback(() => {
    setSession(null, null);
    setUser(null);
    setWorkspaces([]);
    setActiveId(null);
    if (typeof window !== "undefined") window.location.href = "/login";
  }, []);

  const setActiveWorkspace = useCallback(
    (id: string) => {
      if (!workspaces.some((w) => w.id === id)) return;
      setActiveId(id);
      setSession(getToken(), id);
    },
    [workspaces]
  );

  const value = useMemo<AuthContextValue>(
    () => ({
      user,
      workspaces,
      activeWorkspace: workspaces.find((w) => w.id === activeId) || null,
      loading,
      login,
      signup,
      logout,
      setActiveWorkspace,
      refreshMe,
      setWorkspaces,
    }),
    [user, workspaces, activeId, loading, login, signup, logout, setActiveWorkspace, refreshMe]
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error("useAuth must be used inside AuthProvider");
  return ctx;
}
