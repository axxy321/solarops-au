import React, { createContext, useContext } from 'react';

/**
 * "Skip to main content" link (WCAG 2.4.1 bypass block).
 *
 * Must be the first focusable element on the page, and the page's <main>
 * must carry id="main-content". Visually hidden until keyboard focus
 * (see .skip-link in src/index.css). The prerendered static HTML carries
 * the same anchor so it is present on first paint, before React hydrates.
 *
 * Round 19: some pages (Acceptance, Customer Portal) render both inside
 * AppLayout — which already provides a skip link — and standalone
 * (signed-out / onboarding routes). AppLayout marks its subtree via
 * SkipLinkContext so a page-level SkipLink renders nothing there
 * instead of duplicating the shell's link. Pages can read the same
 * context with useSkipLinkProvided() to downgrade their own main
 * element to a plain div inside the layout.
 */
const SkipLinkContext = createContext(false);

/** True when an ancestor shell (AppLayout) already renders a skip link. */
export const useSkipLinkProvided = (): boolean => useContext(SkipLinkContext);

export const SkipLinkProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => (
  <SkipLinkContext.Provider value={true}>{children}</SkipLinkContext.Provider>
);

export const SkipLink: React.FC = () => {
  const provided = useSkipLinkProvided();
  // Inside AppLayout the shell's own link is already the first focusable
  // element — a second one would be a duplicate tab stop and a second
  // anchor to the same target.
  if (provided) return null;
  return (
    <a href="#main-content" className="skip-link">
      Skip to main content
    </a>
  );
};
