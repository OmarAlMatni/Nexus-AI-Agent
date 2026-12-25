"use client";

import { useCallback, useEffect, useRef, useState } from "react";

const READ_EVENT = "nexus-notifications-read";
export const NOTIFICATIONS_CHANGED_EVENT = "nexus-notifications-changed";

function storageKey(userId?: string) {
  return `nexus-read-notifications:${userId || "guest"}`;
}

function loadReadIds(userId?: string): string[] {
  if (typeof window === "undefined") return [];
  try {
    const parsed = JSON.parse(window.localStorage.getItem(storageKey(userId)) || "[]");
    return Array.isArray(parsed) ? parsed.filter((x): x is string => typeof x === "string") : [];
  } catch {
    return [];
  }
}

/** Tracks which notification ids were read in this browser, per user. */
export function useReadNotifications(userId?: string) {
  const [readIds, setReadIds] = useState<Set<string>>(new Set());
  const readRef = useRef<Set<string>>(new Set());

  useEffect(() => {
    const sync = () => {
      const next = new Set(loadReadIds(userId));
      readRef.current = next;
      setReadIds(next);
    };
    sync();
    window.addEventListener(READ_EVENT, sync);
    window.addEventListener("storage", sync);
    return () => {
      window.removeEventListener(READ_EVENT, sync);
      window.removeEventListener("storage", sync);
    };
  }, [userId]);

  const persist = useCallback(
    (ids: Set<string>) => {
      try {
        window.localStorage.setItem(storageKey(userId), JSON.stringify(Array.from(ids).slice(-500)));
      } catch {
        // ignore storage failures (private mode or quota)
      }
      window.dispatchEvent(new Event(READ_EVENT));
    },
    [userId]
  );

  const markRead = useCallback(
    (id: string) => {
      if (readRef.current.has(id)) return;
      const next = new Set(readRef.current);
      next.add(id);
      readRef.current = next;
      persist(next);
    },
    [persist]
  );

  const markAllRead = useCallback(
    (ids: string[]) => {
      const next = new Set(readRef.current);
      ids.forEach((id) => next.add(id));
      readRef.current = next;
      persist(next);
    },
    [persist]
  );

  const isRead = useCallback((id: string) => readIds.has(id), [readIds]);
  return { isRead, markRead, markAllRead };
}

export function notifyNotificationsChanged() {
  if (typeof window !== "undefined") window.dispatchEvent(new Event(NOTIFICATIONS_CHANGED_EVENT));
}
