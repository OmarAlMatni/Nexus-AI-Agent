"use client";

import { useEffect } from "react";
import { useApi } from "./hooks";
import type { Proposal } from "./types";

export const PROPOSALS_CHANGED_EVENT = "nexus-proposals-changed";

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

/** Server-truth count of pending proposals for the active workspace. */
export function usePendingProposals() {
  const { data, reload, setData } = useApi<Proposal[]>("/ai/proposals?status=pending", []);
  useProposalRefresh(reload);

  const proposals = data || [];
  return { proposals, count: proposals.length, reload, setData };
}
