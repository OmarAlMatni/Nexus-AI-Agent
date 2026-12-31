export const TECHNICAL_EVIDENCE_PREFIX = "nexus:technical-evidence:";

export interface PreferenceStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

/** One per-user localStorage key, so two users on one browser do not share the setting. */
export function technicalEvidenceKey(userId: string): string {
  return `${TECHNICAL_EVIDENCE_PREFIX}${userId}`;
}

function resolveStorage(storage?: PreferenceStorage | null): PreferenceStorage | null {
  if (storage !== undefined) return storage;
  if (typeof window === "undefined") return null;
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

/** Technical evidence is OFF by default. Missing or unreadable values mean OFF. */
export function readTechnicalEvidence(userId: string | null | undefined, storage?: PreferenceStorage | null): boolean {
  if (!userId) return false;
  const store = resolveStorage(storage);
  if (!store) return false;
  try {
    return store.getItem(technicalEvidenceKey(userId)) === "on";
  } catch {
    return false;
  }
}

export function writeTechnicalEvidence(
  userId: string | null | undefined,
  enabled: boolean,
  storage?: PreferenceStorage | null
): void {
  if (!userId) return;
  const store = resolveStorage(storage);
  if (!store) return;
  try {
    if (enabled) store.setItem(technicalEvidenceKey(userId), "on");
    else store.removeItem(technicalEvidenceKey(userId));
  } catch {
    /* ignore storage limits or private mode */
  }
}
