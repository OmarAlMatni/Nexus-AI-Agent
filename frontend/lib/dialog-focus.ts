export const FOCUSABLE_SELECTOR = [
  "a[href]",
  "button:not([disabled])",
  "input:not([disabled]):not([type='hidden'])",
  "select:not([disabled])",
  "textarea:not([disabled])",
  "summary",
  "[tabindex]:not([tabindex='-1'])",
].join(",");

export type DialogKeyAction = { type: "close" } | { type: "focus"; index: number } | null;

/**
 * Pure keyboard decision for a modal side drawer: Esc closes, Tab wraps at
 * the first and last focusable controls.
 */
export function dialogKeyAction(
  event: { key: string; shiftKey?: boolean },
  currentIndex: number,
  focusableCount: number
): DialogKeyAction {
  if (event.key === "Escape") return { type: "close" };
  if (event.key !== "Tab" || focusableCount <= 0) return null;
  const index = currentIndex >= 0 && currentIndex < focusableCount ? currentIndex : -1;
  if (event.shiftKey) {
    if (index <= 0) return { type: "focus", index: focusableCount - 1 };
    return null;
  }
  if (index === -1 || index === focusableCount - 1) return { type: "focus", index: 0 };
  return null;
}

export function focusableElements(root: HTMLElement | null): HTMLElement[] {
  if (!root) return [];
  return Array.from(root.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR)).filter(
    (el) => !el.hasAttribute("disabled") && !el.closest("[inert]") && !el.closest("[hidden]")
  );
}
