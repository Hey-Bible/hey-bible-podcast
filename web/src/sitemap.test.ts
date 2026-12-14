import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'astro';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import booksData from '~/data/books.json';

const SITE = 'https://podcast.heybible.org';
const root = fileURLToPath(new URL('..', import.meta.url));
let outDir: string;

// Builds the real site into a temp dir. The build fetches each released book's
// chapter JSON from audio.heybible.org; fetch is stubbed with a one-chapter
// file so this needs no network.
beforeAll(async () => {
  outDir = mkdtempSync(join(tmpdir(), 'heybible-sitemap-'));
  vi.stubGlobal('fetch', async () =>
    Response.json({ duration: 60, chapters: [{ number: 1, start: 0, end: 60 }] }),
  );
  await build({ root, outDir, logLevel: 'error' });
}, 180_000);

afterAll(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  if (outDir) rmSync(outDir, { recursive: true, force: true });
});

const locs = (xml: string) => [...xml.matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => m[1]);

describe('sitemap', () => {
  it('writes sitemap-index.xml on the canonical domain', () => {
    const index = readFileSync(join(outDir, 'sitemap-index.xml'), 'utf8');
    expect(locs(index)).toEqual([`${SITE}/sitemap-0.xml`]);
  });

  it('lists /, /about/, /books/ and every book page', () => {
    const urls = locs(readFileSync(join(outDir, 'sitemap-0.xml'), 'utf8'));
    const expected = [
      `${SITE}/`,
      `${SITE}/about/`,
      `${SITE}/books/`,
      ...booksData.map((b) => `${SITE}/books/${b.slug}/`),
    ];
    expect(booksData).toHaveLength(66);
    expect([...urls].sort()).toEqual([...expected].sort());
  });

  it('is the sitemap robots.txt points at', () => {
    const robots = readFileSync(join(outDir, 'robots.txt'), 'utf8');
    expect(robots).toMatch(new RegExp(`^Sitemap: ${SITE}/sitemap-index\\.xml$`, 'm'));
    expect(robots).not.toMatch(/xn--/);
  });
});
