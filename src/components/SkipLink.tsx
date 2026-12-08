import React from 'react';

/**
 * "Skip to main content" link (WCAG 2.4.1 bypass block).
 *
 * Must be the first focusable element on the page, and the page's <main>
 * must carry id="main-content". Visually hidden until keyboard focus
 * (see .skip-link in src/index.css). The prerendered static HTML carries
 * the same anchor so it is present on first paint, before React hydrates.
 */
export const SkipLink: React.FC = () => (
  <a href="#main-content" className="skip-link">
    Skip to main content
  </a>
);
