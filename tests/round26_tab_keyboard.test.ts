import { describe, expect, it, vi } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import type { KeyboardEvent } from 'react';
import {
  handleTabListKeyDown,
  isTabNavKey,
  nextTabIndex,
  type TabNavKey,
} from '../src/shared/tabKeyboard.ts';
import { GUIDES } from '../src/shared/guides.ts';
import { SITE_URL, seoForPath } from '../src/lib/seo.ts';

const root = process.cwd();
const read = (p: string) => fs.readFileSync(path.join(root, p), 'utf8');

// Round 26 — WAI-ARIA Tabs arrow-key navigation (automatic activation +
// roving tabindex) on all three tablists, plus a re-check that the
// sitemap / prerender / seo.ts parity lock from Round 25 still holds.
// No pricing, personal-name or claim changes; no new pages.

// ---------------------------------------------------------------------------
// Fake DOM for handleTabListKeyDown: the handler only touches event.key,
// event.currentTarget.querySelectorAll('[role="tab"]'), event.target,
// event.preventDefault() and tab.focus(), so plain fakes are faithful
// (the suite runs in node, with no jsdom / testing-library).
// ---------------------------------------------------------------------------

function fakeTabs(count: number) {
  const tabs = Array.from({ length: count }, () => ({ focus: vi.fn() }));
  const currentTarget = {
    querySelectorAll: () => tabs,
  };
  return { tabs, currentTarget };
}

function fakeEvent(
  key: string,
  tabs: Array<{ focus: () => void }>,
  currentTarget: { querySelectorAll: () => Array<{ focus: () => void }> },
  targetIndex: number | null,
) {
  return {
    key,
    target: targetIndex === null ? {} : tabs[targetIndex],
    currentTarget,
    preventDefault: vi.fn(),
  } as unknown as KeyboardEvent<HTMLElement>;
}

describe('Round 26 — nextTabIndex (pure index math)', () => {
  it('ArrowRight steps forward and wraps from the last tab to the first', () => {
    expect(nextTabIndex(0, 8, 'ArrowRight')).toBe(1);
    expect(nextTabIndex(6, 8, 'ArrowRight')).toBe(7);
    expect(nextTabIndex(7, 8, 'ArrowRight')).toBe(0);
  });

  it('ArrowLeft steps back and wraps from the first tab to the last', () => {
    expect(nextTabIndex(7, 8, 'ArrowLeft')).toBe(6);
    expect(nextTabIndex(1, 8, 'ArrowLeft')).toBe(0);
    expect(nextTabIndex(0, 8, 'ArrowLeft')).toBe(7);
  });

  it('Home jumps to the first tab, End to the last', () => {
    expect(nextTabIndex(5, 8, 'Home')).toBe(0);
    expect(nextTabIndex(0, 8, 'Home')).toBe(0);
    expect(nextTabIndex(2, 8, 'End')).toBe(7);
    expect(nextTabIndex(7, 8, 'End')).toBe(7);
  });

  it('a single-tab list stays put on every nav key', () => {
    for (const key of ['ArrowRight', 'ArrowLeft', 'Home', 'End'] as const) {
      expect(nextTabIndex(0, 1, key)).toBe(0);
    }
  });

  it('an empty list returns 0 instead of throwing', () => {
    expect(nextTabIndex(0, 0, 'ArrowRight')).toBe(0);
  });

  it('isTabNavKey accepts only the four navigation keys', () => {
    for (const key of ['ArrowRight', 'ArrowLeft', 'Home', 'End']) {
      expect(isTabNavKey(key)).toBe(true);
    }
    for (const key of ['Tab', 'Enter', ' ', 'ArrowUp', 'ArrowDown', 'PageDown']) {
      expect(isTabNavKey(key)).toBe(false);
    }
  });
});

describe('Round 26 — handleTabListKeyDown (focus + automatic activation)', () => {
  it('ArrowRight focuses and activates the next tab, and prevents default', () => {
    const { tabs, currentTarget } = fakeTabs(8);
    const onSelect = vi.fn();
    const event = fakeEvent('ArrowRight', tabs, currentTarget, 0);
    handleTabListKeyDown(event, onSelect);
    expect(tabs[1].focus).toHaveBeenCalledTimes(1);
    expect(tabs[0].focus).not.toHaveBeenCalled();
    expect(onSelect).toHaveBeenCalledTimes(1);
    expect(onSelect).toHaveBeenCalledWith(1);
    expect(event.preventDefault).toHaveBeenCalledTimes(1);
  });

  it('ArrowRight wraps from the last tab to the first', () => {
    const { tabs, currentTarget } = fakeTabs(8);
    const onSelect = vi.fn();
    handleTabListKeyDown(fakeEvent('ArrowRight', tabs, currentTarget, 7), onSelect);
    expect(tabs[0].focus).toHaveBeenCalledTimes(1);
    expect(onSelect).toHaveBeenCalledWith(0);
  });

  it('ArrowLeft wraps from the first tab to the last', () => {
    const { tabs, currentTarget } = fakeTabs(5);
    const onSelect = vi.fn();
    handleTabListKeyDown(fakeEvent('ArrowLeft', tabs, currentTarget, 0), onSelect);
    expect(tabs[4].focus).toHaveBeenCalledTimes(1);
    expect(onSelect).toHaveBeenCalledWith(4);
  });

  it('Home jumps to the first tab and End to the last', () => {
    const { tabs, currentTarget } = fakeTabs(5);
    const onSelect = vi.fn();
    handleTabListKeyDown(fakeEvent('Home', tabs, currentTarget, 3), onSelect);
    expect(tabs[0].focus).toHaveBeenCalledTimes(1);
    expect(onSelect).toHaveBeenCalledWith(0);
    handleTabListKeyDown(fakeEvent('End', tabs, currentTarget, 0), onSelect);
    expect(tabs[4].focus).toHaveBeenCalledTimes(1);
    expect(onSelect).toHaveBeenCalledWith(4);
  });

  it('non-navigation keys do nothing: no focus move, no activation, no preventDefault', () => {
    const { tabs, currentTarget } = fakeTabs(3);
    const onSelect = vi.fn();
    for (const key of ['Tab', 'Enter', ' ', 'ArrowUp', 'a']) {
      const event = fakeEvent(key, tabs, currentTarget, 1);
      handleTabListKeyDown(event, onSelect);
      expect(event.preventDefault).not.toHaveBeenCalled();
    }
    expect(onSelect).not.toHaveBeenCalled();
    for (const tab of tabs) expect(tab.focus).not.toHaveBeenCalled();
  });

  it('a keydown from outside a tab is ignored', () => {
    const { tabs, currentTarget } = fakeTabs(3);
    const onSelect = vi.fn();
    const event = fakeEvent('ArrowRight', tabs, currentTarget, null);
    handleTabListKeyDown(event, onSelect);
    expect(onSelect).not.toHaveBeenCalled();
    expect(event.preventDefault).not.toHaveBeenCalled();
    for (const tab of tabs) expect(tab.focus).not.toHaveBeenCalled();
  });

  it('an empty tablist does not throw', () => {
    const { currentTarget } = fakeTabs(0);
    const onSelect = vi.fn();
    expect(() =>
      handleTabListKeyDown(fakeEvent('ArrowRight', [], currentTarget, null), onSelect),
    ).not.toThrow();
    expect(onSelect).not.toHaveBeenCalled();
  });
});

describe('Round 26 — Settings tab bar wiring (8 tabs)', () => {
  const page = read('src/pages/SettingsPage.tsx');

  it('tablist carries the shared arrow-key handler mapping index to tab key', () => {
    expect(page).toContain("import { handleTabListKeyDown } from '../shared/tabKeyboard.ts';");
    expect(page).toContain('role="tablist"');
    expect(page).toContain(
      'onKeyDown={(e) => handleTabListKeyDown(e, (i) => setTab(SETTINGS_TABS[i][0]))}',
    );
  });

  it('roving tabindex: active tab 0, every other tab -1', () => {
    expect(page).toContain('tabIndex={tab === k ? 0 : -1}');
  });

  it('click activation and aria wiring are unchanged', () => {
    expect(page).toContain('onClick={() => setTab(k)}');
    expect(page).toContain('role="tab"');
    expect(page).toContain('aria-selected={tab === k}');
    expect(page).toContain('aria-controls={`settings-panel-${k}`}');
    expect(page).toContain('id={`settings-tab-${k}`}');
  });

  it('all 8 sections are in the single SETTINGS_TABS source of truth', () => {
    for (const key of [
      'profile',
      'security',
      'team',
      'accreditations',
      'equipment',
      'pricebook',
      'integrations',
      'billing',
    ]) {
      expect(page).toContain(`'${key}'`);
    }
    expect(page.match(/role="tabpanel"/g)?.length).toBe(8);
  });

  it('no aria-pressed remains on the Settings page', () => {
    expect(page).not.toContain('aria-pressed');
  });
});

describe('Round 26 — landing workflow tabs wiring', () => {
  const page = read('src/pages/LandingPage.tsx');

  it('tablist carries the shared arrow-key handler', () => {
    expect(page).toContain("import { handleTabListKeyDown } from '../shared/tabKeyboard.ts';");
    expect(page).toContain('role="tablist"');
    expect(page).toContain('onKeyDown={(e) => handleTabListKeyDown(e, setActiveStageIdx)}');
  });

  it('roving tabindex: active stage 0, every other stage -1', () => {
    expect(page).toContain('tabIndex={isActive ? 0 : -1}');
  });

  it('click activation and aria wiring are unchanged', () => {
    expect(page).toContain('onClick={() => setActiveStageIdx(idx)}');
    expect(page).toContain('role="tab"');
    expect(page).toContain('aria-selected={isActive}');
    expect(page).toContain('aria-controls={`workflow-panel-${stage.id}`}');
    expect(page).toContain('role="tabpanel"');
  });
});

describe('Round 26 — Job detail workspace tabs are a real tablist now', () => {
  const page = read('src/pages/JobDetailPage.tsx');

  it('tablist carries the shared arrow-key handler mapping index to tab key', () => {
    expect(page).toContain("import { handleTabListKeyDown } from '../shared/tabKeyboard.ts';");
    expect(page).toContain('role="tablist"');
    expect(page).toContain('aria-label="Job workspace sections"');
    expect(page).toContain(
      'onKeyDown={(e) => handleTabListKeyDown(e, (i) => setActiveTab(JOB_TABS[i].key))}',
    );
  });

  it('all 5 section tabs have tab/tabpanel wiring with roving tabindex', () => {
    for (const key of ['survey', 'design_quote', 'contract_dnsp', 'install_stc', 'handover_invoice']) {
      expect(page).toContain(`key: '${key}'`);
    }
    expect(page).toContain('role="tab"');
    expect(page).toContain('aria-selected={isActive}');
    expect(page).toContain('aria-controls={`job-tab-panel-${t.key}`}');
    expect(page).toContain('id={`job-tab-${t.key}`}');
    expect(page).toContain('tabIndex={isActive ? 0 : -1}');
    expect(page).toContain('role="tabpanel"');
    expect(page).toContain('id={`job-tab-panel-${activeTab}`}');
    expect(page).toContain('aria-labelledby={`job-tab-${activeTab}`}');
  });

  it('click activation is unchanged and no aria-pressed toggle remains', () => {
    expect(page).toContain('onClick={() => setActiveTab(t.key as TabKey)}');
    expect(page).not.toContain('aria-pressed');
  });
});

describe('Round 26 — tablist audit: only genuine tablists use tab semantics', () => {
  it('exactly three files in src/ declare a tablist', () => {
    const hits: string[] = [];
    const walk = (dir: string) => {
      for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) walk(full);
        // .tsx only: the shared helper (tabKeyboard.ts) mentions the
        // tablist role in its doc comment but declares no tablist.
        else if (entry.name.endsWith('.tsx') && read(path.relative(root, full)).includes('role="tablist"')) {
          hits.push(path.relative(root, full));
        }
      }
    };
    walk(path.join(root, 'src'));
    expect(hits.sort()).toEqual([
      'src/pages/JobDetailPage.tsx',
      'src/pages/LandingPage.tsx',
      'src/pages/SettingsPage.tsx',
    ]);
  });

  it('the Auth mode switcher and bottom nav are deliberately NOT tablists', () => {
    // Auth Sign In / Create Account / Email OTP is a form-mode switcher,
    // not panels of one tabbed interface; the bottom nav is page
    // navigation (aria-current="page"). Neither is forced into tab
    // semantics — the pattern is only for genuine tablists.
    expect(read('src/pages/AuthPage.tsx')).not.toContain('role="tablist"');
    expect(read('src/components/InstallerBottomNav.tsx')).not.toContain('role="tablist"');
  });
});

describe('Round 26 — SEO parity re-check (Round 25 lock still holds)', () => {
  const PUBLIC_ROUTES = [
    '/',
    '/manual',
    '/stc-trust',
    '/calculator',
    '/pricing',
    '/privacy',
    '/terms',
    '/guides',
    ...GUIDES.map((g) => `/guides/${g.slug}`),
  ];

  it('sitemap URLs are exactly the 17 public routes, no more and no fewer', () => {
    const sitemap = read('public/sitemap.xml');
    const locs = [...sitemap.matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => m[1]);
    expect(locs).toHaveLength(17);
    expect(new Set(locs).size).toBe(17);
    expect(locs.sort()).toEqual(PUBLIC_ROUTES.map((r) => `${SITE_URL}${r}`).sort());
  });

  it('prerender covers exactly the same 17 routes', async () => {
    // Round 27: guide/manual/stc-trust entries are generated, so read the
    // generated pages, not route literals in the script.
    const { PRERENDER_PAGES } = await import('../scripts/prerender-public.mjs');
    const routes = (PRERENDER_PAGES as Array<{ route: string }>).map((p) => p.route);
    expect(routes.sort()).toEqual([...PUBLIC_ROUTES].sort());
  });

  it('every public route has a dedicated seo.ts entry with canonical + index robots', () => {
    for (const route of PUBLIC_ROUTES) {
      const meta = seoForPath(route);
      expect(meta.canonical, `${route} canonical`).toBe(`${SITE_URL}${route}`);
      expect(meta.robots, `${route} robots`).toContain('index');
      expect(meta.title, `${route} title`).not.toBe(
        'SolarOps AU — Solar & Battery Operations',
      );
    }
  });

  it('guide lastmods still match the prerender dateModified', async () => {
    const sitemap = read('public/sitemap.xml');
    for (const guide of GUIDES) {
      const block = sitemap.split(`<loc>${SITE_URL}/guides/${guide.slug}</loc>`)[1];
      expect(block, `sitemap entry for ${guide.slug}`).toBeDefined();
      expect(block.split('</url>')[0]).toContain('<lastmod>2026-12-08</lastmod>');
    }
    const { PRERENDER_PAGES } = await import('../scripts/prerender-public.mjs');
    const guides = (PRERENDER_PAGES as Array<{ route: string; dateModified?: string }>).filter((p) =>
      p.route.startsWith('/guides/'),
    );
    expect(guides).toHaveLength(GUIDES.length);
    for (const g of guides) expect(g.dateModified).toBe('2026-12-08');
  });
});
