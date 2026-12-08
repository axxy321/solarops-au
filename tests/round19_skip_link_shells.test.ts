import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';

const root = process.cwd();
const read = (p: string) => fs.readFileSync(path.join(root, p), 'utf8');
function walk(dir: string): string[] {
  return fs.readdirSync(path.join(root, dir), { withFileTypes: true }).flatMap((e) => {
    const p = path.join(dir, e.name);
    return e.isDirectory() ? walk(p) : p.endsWith('.tsx') ? [p] : [];
  });
}

// Round 19: the app shells that render outside AppLayout — sign-in,
// MFA challenge, platform-admin sign-in, onboarding, platform admin,
// and the customer-facing acceptance + portal pages — carry the same
// "Skip to main content" link (WCAG 2.4.1) as the public pages and the
// workspace shell, with the target <main id="main-content" tabIndex={-1}>.
// Acceptance + Portal render both standalone AND inside AppLayout, so
// they must not duplicate the shell's link or target there.

const STANDALONE_SHELLS = [
  'src/pages/AuthPage.tsx',
  'src/pages/MfaChallengePage.tsx',
  'src/pages/AdminLoginPage.tsx',
  'src/pages/OnboardingPage.tsx',
  'src/pages/PlatformAdminPage.tsx',
];

const DUAL_RENDER_PAGES = ['src/pages/AcceptancePage.tsx', 'src/pages/CustomerPortalPage.tsx'];

/** Index of the first focusable element after `return (` in a component. */
function firstFocusableIdx(src: string): number {
  const body = src.slice(src.indexOf('return ('));
  const hits = ['<a ', '<Link', '<button', '<input', '<select', '<textarea']
    .map((t) => body.indexOf(t))
    .filter((i) => i >= 0);
  return Math.min(...hits);
}

describe('Round 19 — skip link on app shells (WCAG 2.4.1)', () => {
  it('SkipLink suppresses itself when an ancestor shell already provides one', () => {
    const src = read('src/components/SkipLink.tsx');
    expect(src).toContain('href="#main-content"');
    expect(src).toContain('className="skip-link"');
    expect(src).toContain('Skip to main content');
    expect(src).toContain('useSkipLinkProvided');
    expect(src).toContain('if (provided) return null');
    expect(src).toContain('SkipLinkProvider');
  });

  it('AppLayout marks its subtree so page-level skip links do not duplicate', () => {
    const layout = read('src/components/Layout.tsx');
    expect(layout).toContain('<SkipLink />');
    expect(layout).toContain('<SkipLinkProvider>');
    expect(layout).toContain('<main id="main-content"');
    expect((layout.match(/<SkipLink \/>/g) ?? []).length).toBe(1);
    expect((layout.match(/<main id="main-content"/g) ?? []).length).toBe(1);
  });

  it('standalone shells render exactly one skip link as the first focusable element, targeting a focusable main', () => {
    for (const p of STANDALONE_SHELLS) {
      const src = read(p);
      expect(src, p).toContain(`from '../components/SkipLink.tsx'`);
      expect((src.match(/<SkipLink \/>/g) ?? []).length, p).toBe(1);
      expect((src.match(/<main id="main-content" tabIndex=\{-1\}/g) ?? []).length, p).toBe(1);
      // The link is the first focusable element: it precedes every link,
      // button and form control in the rendered output.
      const body = src.slice(src.indexOf('return ('));
      expect(body.indexOf('<SkipLink />'), p).toBeLessThan(firstFocusableIdx(src));
      expect(body.indexOf('<SkipLink />'), p).toBeLessThan(body.indexOf('<main id="main-content"'));
    }
  });

  it('acceptance + portal render the skip link standalone but never duplicate it inside AppLayout', () => {
    for (const p of DUAL_RENDER_PAGES) {
      const src = read(p);
      expect(src, p).toContain(`from '../components/SkipLink.tsx'`);
      expect((src.match(/<SkipLink \/>/g) ?? []).length, p).toBe(1);
      // No literal <main id="main-content"> — the root element is a
      // <main> with that id only when rendered outside AppLayout, and a
      // plain <div> inside it (AppLayout already provides both).
      expect(src, p).not.toContain('<main id="main-content"');
      expect(src, p).toContain('useSkipLinkProvided()');
      expect(src, p).toContain(`const Main = inAppLayout ? 'div' : 'main'`);
      expect(src, p).toContain(`id={inAppLayout ? undefined : 'main-content'}`);
      expect(src, p).toContain('tabIndex={inAppLayout ? undefined : -1}');
      const body = src.slice(src.indexOf('return ('));
      expect(body.indexOf('<SkipLink />'), p).toBeLessThan(firstFocusableIdx(src));
    }
  });

  it('no source file renders more than one skip link', () => {
    for (const f of walk('src')) {
      const src = read(f);
      expect((src.match(/<SkipLink \/>/g) ?? []).length, f).toBeLessThanOrEqual(1);
    }
  });

  it('skip-link target ids are exactly one per shell, conditional only on dual-render pages', () => {
    for (const p of STANDALONE_SHELLS) {
      const src = read(p);
      expect((src.match(/id="main-content"/g) ?? []).length, p).toBe(1);
    }
    for (const p of DUAL_RENDER_PAGES) {
      const src = read(p);
      // No literal id — the conditional expression is the only target,
      // so a second main-content id can never appear inside AppLayout.
      expect(src, p).not.toContain('id="main-content"');
      expect(src, p).toContain(`'main-content'`);
    }
  });
});
