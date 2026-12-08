import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { MANUAL_SECTIONS } from '../src/pages/ManualPage.tsx';

const read = (f: string) => readFile(path.join(process.cwd(), f), 'utf8');

describe('what we provide + manual', () => {
  it('landing lists all provided areas in points and links manual', async () => {
    const landing = await read('src/pages/LandingPage.tsx');
    for (const text of ['What we provide','Management dashboard','Customers and leads','Survey, design and STC calculation','Quotes and acceptance','Contract and DNSP tracking','Scheduling and install evidence','CER evidence and STC pack','Handover','Invoices, payments and Xero','Service and warranty','Team roles','Import, export and reports','no auto-submit to CER or a DNSP','built and operated from India']) expect(landing).toContain(text);
    expect(landing.match(/to="\/manual"/g)?.length).toBeGreaterThanOrEqual(3);
    expect(landing).not.toMatch(/Ankur|Vishwakarma/);
  });
  it('manual covers full lifecycle honestly', async () => {
    const titles = MANUAL_SECTIONS.map((s) => s.title).join(' ');
    for (const text of ['trial and ABN','Company setup','Team and roles','Customer, lead and job','Survey, design, quote','Contract and DNSP','Schedule, install, photos','STC pack','Handover, invoices','Service, warranty','Billing and plans','Reports, import and export']) expect(titles).toContain(text);
    const manual = await read('src/pages/ManualPage.tsx');
    for (const text of ['does not auto-submit to CER','built and operated from India']) expect(manual).toContain(text);
    // Round 27: section steps live in src/shared/manualSections.ts (the
    // prerender script generates /manual from the same data).
    const sections = await read('src/shared/manualSections.ts');
    for (const text of ['14-day trial','ABN Lookup','Xero','Paddle']) expect(sections).toContain(text);
    expect(manual).not.toMatch(/Ankur|Vishwakarma/);
  });
  it('manual route registered in all auth trees and app nav', async () => {
    const app = await read('src/App.tsx');
    expect(app.match(/path="\/manual"/g)?.length).toBe(3);
    const layout = await read('src/components/Layout.tsx');
    expect(layout).toContain("{ to: '/manual', label: 'Manual'");
  });
});
