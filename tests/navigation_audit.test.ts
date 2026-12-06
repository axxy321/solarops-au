import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';

const read = (p: string) => fs.readFileSync(path.join(process.cwd(), p), 'utf8');
function walk(dir: string): string[] {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const p = path.join(dir, e.name);
    return e.isDirectory() ? walk(p) : e.name.endsWith('.tsx') ? [p] : [];
  });
}

describe('navigation audit: every tab/button/redirection target exists', () => {
  it('all static internal Link/navigate/href targets match a defined route', () => {
    const app = read('src/App.tsx');
    const routes = [...app.matchAll(/<Route path="([^"]+)"/g)].map((m) => m[1]).filter((r) => r !== '*' && r !== '/*');
    const routeMatches = (target: string) =>
      routes.some((r) => {
        const pattern = new RegExp('^' + r.replace(/:[^/]+/g, '[^/]+') + '$');
        return pattern.test(target);
      });
    const bad: string[] = [];
    for (const file of walk('src')) {
      const src = fs.readFileSync(file, 'utf8');
      const targets = [
        ...src.matchAll(/(?:to|href)="(\/[^"#?]*)[^"]*"/g),
        ...src.matchAll(/navigate\('(\/[^'?]*)[^']*'\)/g),
        ...src.matchAll(/<Navigate to="(\/[^"]+)"/g),
      ].map((m) => m[1]);
      for (const t of targets) if (!routeMatches(t)) bad.push(`${file}: ${t}`);
    }
    expect(bad).toEqual([]);
  });

  it('landing anchor links have matching section ids', () => {
    const landing = read('src/pages/LandingPage.tsx');
    const anchors = [...landing.matchAll(/href="#([a-z-]+)"/g)].map((m) => m[1]);
    for (const a of new Set(anchors)) expect(landing).toContain(`id="${a}"`);
  });

  it('no dead placeholder links or empty click handlers', () => {
    for (const file of walk('src')) {
      const src = fs.readFileSync(file, 'utf8');
      expect(src, file).not.toMatch(/href="#"|to="#"|javascript:void|onClick=\{\(\) => \{\}\}/);
    }
  });

  it('jobs filters sync on same-page navigation and settings tabs deep-link', () => {
    expect(read('src/pages/JobsPage.tsx')).toContain("setSearch(searchParams.get('q')");
    expect(read('src/pages/SettingsPage.tsx')).toContain("get('tab')");
    expect(read('src/components/BillingBlockerModal.tsx')).toContain('/settings?tab=security');
    expect(read('src/components/InstallerBottomNav.tsx')).toContain("searchParams.get('jobId')");
  });
});
