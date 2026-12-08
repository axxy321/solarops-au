// WAI-ARIA Tabs pattern — arrow-key navigation with automatic activation
// (Round 26). Shared by every tablist in the app (Settings, landing
// workflow stages, Job detail workspace sections) so the keyboard
// behaviour is identical everywhere instead of three hand-rolled copies.
//
// Behaviour, per https://www.w3.org/WAI/ARIA/apg/patterns/tabs/:
//  - ArrowRight / ArrowLeft move focus to the next / previous tab and
//    activate it (automatic activation — the same as clicking it).
//    Navigation wraps: Right from the last tab goes to the first, Left
//    from the first goes to the last.
//  - Home / End jump to the first / last tab (and activate it).
//  - Roving tabindex: the active tab has tabindex="0", every other tab
//    tabindex="-1", so Tab enters the tablist once and arrow keys move
//    within it. The components set tabIndex themselves; this module only
//    owns the key handling and the index math.

import type { KeyboardEvent } from 'react';

/** Horizontal-tab navigation keys handled by a tablist. */
export const TAB_NAV_KEYS = ['ArrowRight', 'ArrowLeft', 'Home', 'End'] as const;
export type TabNavKey = (typeof TAB_NAV_KEYS)[number];

export function isTabNavKey(key: string): key is TabNavKey {
  return (TAB_NAV_KEYS as readonly string[]).includes(key);
}

/**
 * Pure index math: the tab index a navigation key lands on, wrapping at
 * both ends. Returns the unchanged index for no-op input (count <= 0).
 */
export function nextTabIndex(current: number, count: number, key: TabNavKey): number {
  if (count <= 0) return 0;
  switch (key) {
    case 'ArrowRight':
      return (current + 1) % count;
    case 'ArrowLeft':
      return (current - 1 + count) % count;
    case 'Home':
      return 0;
    case 'End':
      return count - 1;
  }
}

/**
 * Keydown handler to attach to a `role="tablist"` container. Finds the
 * focused tab among the container's `[role="tab"]` elements, moves focus
 * to the target tab and calls `onSelect` with its index (automatic
 * activation). Non-navigation keys and keydowns from outside a tab are
 * ignored. `preventDefault` stops the arrow keys scrolling the page.
 */
export function handleTabListKeyDown(
  event: KeyboardEvent<HTMLElement>,
  onSelect: (index: number) => void,
): void {
  if (!isTabNavKey(event.key)) return;
  const tabs = Array.from(
    event.currentTarget.querySelectorAll<HTMLElement>('[role="tab"]'),
  );
  const current = tabs.indexOf(event.target as HTMLElement);
  if (current === -1) return;
  const next = nextTabIndex(current, tabs.length, event.key);
  event.preventDefault();
  tabs[next]?.focus();
  onSelect(next);
}
