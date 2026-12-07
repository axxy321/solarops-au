import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const root = join(__dirname, '..');
const read = (p: string) => readFileSync(join(root, p), 'utf8');
function tsxFiles(dir: string): string[] {
  return readdirSync(join(root, dir), { withFileTypes: true }).flatMap((e) =>
    e.isDirectory() ? tsxFiles(join(dir, e.name)) : e.name.endsWith('.tsx') ? [join(dir, e.name)] : [],
  );
}

describe('polish: no toy-like surfaces', () => {
  it('shows no internal migration/server jargon to users', () => {
    for (const f of [...tsxFiles('src/pages'), ...tsxFiles('src/components')]) {
      const src = read(f);
      expect(src, f).not.toMatch(/database migration \d/i);
      expect(src, f).not.toMatch(/sandbox\/unconfigured/i);
      expect(src, f).not.toMatch(/Paddle environment:/i);
    }
  });

  it('unknown URLs get a real 404, known protected URLs still go to login', () => {
    const app = read('src/App.tsx');
    expect(app).toContain('<NotFoundPage />');
    expect(app).toContain("'/dashboard'");
    expect(read('src/pages/NotFoundPage.tsx')).toContain('Page not found');
  });

  it('operations forms are labelled, busy-guarded and reset after save', () => {
    const ops = read('src/pages/OperationsPage.tsx');
    expect(ops).toContain('busyForm');
    expect(ops).toContain('No tasks yet');
    expect(ops).toContain('Event end must be after its start');
    expect(ops).not.toMatch(/placeholder="(Subject|Recipient|Notes|Location|Supplier)"/);
  });

  it('mobile fields do not trigger iOS focus zoom; modal is labelled', () => {
    expect(read('src/index.css')).toContain('font-size: 16px !important');
    const ui = read('src/components/UI.tsx');
    expect(ui).toContain('aria-labelledby={titleId}');
    expect(ui).toContain('role="alert"');
  });

  it('calculator default date is the visitor’s local today, not a hardcoded date', () => {
    const calc = read('src/pages/CalculatorPage.tsx');
    expect(calc).not.toContain("const TODAY = '2026-12-08'");
    expect(calc).toContain("toLocaleDateString('en-CA')");
  });

  it('calculator date field keeps its label and help text associated', () => {
    const calc = read('src/pages/CalculatorPage.tsx');
    expect(calc).toContain('htmlFor="install-date"');
    expect(calc).toContain('id="install-date"');
    expect(calc).toContain('aria-describedby="date-help"');
    const au = read('src/components/AuDateInput.tsx');
    expect(au).toContain('id={id}');
    expect(au).toContain('aria-describedby={ariaDescribedBy}');
  });
});
