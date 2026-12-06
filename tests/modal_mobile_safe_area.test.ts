import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

const read = (f: string) => readFile(path.join(process.cwd(), f), 'utf8');

describe('mobile modal safe-area layout', () => {
  it.each([
    'src/components/PWAInstall.tsx',
    'src/components/BillingBlockerModal.tsx',
    'src/components/UI.tsx',
  ])('%s portals to body with dvh cap and safe-area padding', async (file) => {
    const src = await read(file);
    // Portal escapes backdrop-blur/transformed ancestors (e.g. sticky header)
    // that become the containing block for position:fixed and clip the modal.
    expect(src).toContain("import { createPortal } from 'react-dom'");
    expect(src).toContain('document.body');
    expect(src).toContain('max-h-[calc(100dvh-2rem)]');
    expect(src).toContain('overflow-y-auto');
    expect(src).toContain('env(safe-area-inset-top)');
    expect(src).toContain('env(safe-area-inset-bottom)');
    expect(src).toContain('items-end');
    expect(src).toContain('sm:items-center');
  });
});
