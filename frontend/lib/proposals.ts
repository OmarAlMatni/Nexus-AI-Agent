"use client";

import { useEffect, useSyncExternalStore } from "react";
import { apiFetch, getWorkspaceId } from "./api";
import { useAuth } from "./auth";
import type { Proposal, ProposalStatus } from "./types";

export const PROPOSALS_CHANGED_EVENT = "nexus-proposals-changed";

export interface ProposalStatusMeta {
  label: string;
  color: string;
  bg: string;
}

/** Single source of truth for proposal status labels and colors. */
export const PROPOSAL_STATUS_META: Record<ProposalStatus, ProposalStatusMeta> = {
  pending: { label: "Pending approval", color: "rgb(var(--warning))", bg: "rgb(var(--warning) / 0.14)" },
  approved: { label: "Approved", color: "rgb(var(--blue))", bg: "rgb(var(--blue) / 0.12)" },
  executed: { label: "Executed", color: "rgb(var(--success))", bg: "rgb(var(--success) / 0.14)" },
  rejected: { label: "Rejected", color: "rgb(var(--muted))", bg: "rgb(var(--muted) / 0.14)" },
  expired: { label: "Expired", color: "rgb(var(--muted))", bg: "rgb(var(--muted) / 0.14)" },
  stale: { label: "Stale", color: "rgb(var(--danger))", bg: "rgb(var(--danger) / 0.14)" },
  failed: { label: "Failed", color: "rgb(var(--danger))", bg: "rgb(var(--danger) / 0.14)" },
};

export function proposalStatusMeta(status: string): ProposalStatusMeta {
  return PROPOSAL_STATUS_META[status as ProposalStatus] || PROPOSAL_STATUS_META.pending;
}

/** Map a 409 decision conflict message from the server to the terminal proposal status. */
export function statusFromConflict(message: string): ProposalStatus | null {
  const text = message.toLowerCase();
  if (text.includes("expired")) return "expired";
  if (text.includes("stale") || text.includes("re-propose")) return "stale";
  if (text.includes("failed")) return "failed";
  if (text.includes("already executed")) return "executed";
  if (text.includes("was rejected")) return "rejected";
  return null;
}

let proposalsChannel: BroadcastChannel | null = null;

function getProposalsChannel(): BroadcastChannel | null {
  if (typeof window === "undefined" || typeof BroadcastChannel === "undefined") return null;
  if (!proposalsChannel) proposalsChannel = new BroadcastChannel("nexus-proposals");
  return proposalsChannel;
}

/** Tell other tabs (and this tab) to reload proposal state from the server. */
export function notifyProposalsChanged() {
  if (typeof window === "undefined") return;
  window.dispatchEvent(new Event(PROPOSALS_CHANGED_EVENT));
  getProposalsChannel()?.postMessage("changed");
}

/** Reload proposal data when it may have changed elsewhere: other tabs, focus, visibility or the poll timer. */
export function useProposalRefresh(reload: () => void, intervalMs = 15000) {
  useEffect(() => {
    const refresh = () => reload();
    const onVisible = () => {
      if (document.visibilityState === "visible") refresh();
    };
    const channel = getProposalsChannel();
    const onMessage = () => refresh();
    window.addEventListener(PROPOSALS_CHANGED_EVENT, refresh);
    window.addEventListener("focus", refresh);
    document.addEventListener("visibilitychange", onVisible);
    channel?.addEventListener("message", onMessage);
    const timer = window.setInterval(refresh, intervalMs);
    return () => {
      window.removeEventListener(PROPOSALS_CHANGED_EVENT, refresh);
      window.removeEventListener("focus", refresh);
      document.removeEventListener("visibilitychange", onVisible);
      channel?.removeEventListener("message", onMessage);
      window.clearInterval(timer);
    };
  }, [reload, intervalMs]);
}

// Shared pending-proposal store, so the header bell and Settings show the same count at once.
const EMPTY_PENDING: Proposal[] = [];
let pendingList: Proposal[] = EMPTY_PENDING;
let pendingWorkspace: string | null = null;
const pendingListeners = new Set<() => void>();

function setPendingList(next: Proposal[]) {
  pendingList = next;
  pendingListeners.forEach((listener) => listener());
}

function subscribePending(listener: () => void) {
  pendingListeners.add(listener);
  return () => pendingListeners.delete(listener);
}

function getPendingSnapshot() {
  return pendingList;
}

function getPendingServerSnapshot() {
  return EMPTY_PENDING;
}

/** Reload the pending proposal list from the server. */
export async function reloadPendingProposals() {
  if (typeof window === "undefined") return;
  const ws = getWorkspaceId();
  if (!ws) return;
  try {
    const list = await apiFetch<Proposal[]>("/ai/proposals?status=pending");
    if (getWorkspaceId() !== ws) return;
    setPendingList(list);
  } catch {
    // Keep the last known list if the reload fails.
  }
}

/** Drop a decided proposal from every pending list at once, then tell other views to reload. */
export function notifyProposalDecided(proposal: Proposal) {
  if (pendingWorkspace && proposal.workspace_id !== pendingWorkspace) {
    notifyProposalsChanged();
    return;
  }
  if (proposal.status !== "pending") setPendingList(pendingList.filter((p) => p.id !== proposal.id));
  notifyProposalsChanged();
}

/** Server-truth count of pending proposals for the active workspace, with instant local updates. */
export function usePendingProposals() {
  const { activeWorkspace } = useAuth();
  const proposals = useSyncExternalStore(subscribePending, getPendingSnapshot, getPendingServerSnapshot);

  useEffect(() => {
    const ws = activeWorkspace?.id || null;
    if (pendingWorkspace !== ws) {
      pendingWorkspace = ws;
      setPendingList(EMPTY_PENDING);
    }
    if (ws) void reloadPendingProposals();
  }, [activeWorkspace?.id]);

  useProposalRefresh(reloadPendingProposals);

  return { proposals, count: proposals.length, reload: reloadPendingProposals };
}
