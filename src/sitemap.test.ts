import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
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

// These reuse the build above: a second build in another file could race this
// one on the project's .astro directory.
describe('analytics in the built pages', () => {
  const htmlPages = (dir: string): string[] =>
    readdirSync(join(outDir, dir), { withFileTypes: true }).flatMap((entry) => {
      const path = join(dir, entry.name);
      if (entry.isDirectory()) return htmlPages(path);
      return entry.name.endsWith('.html') ? [path] : [];
    });

  /** The page's module scripts that carry the PostHog key. */
  const starters = (html: string) =>
    [...html.matchAll(/<script type="module" src="([^"]+)"/g)]
      .map((match) => match[1])
      .filter((src) => readFileSync(join(outDir, src), 'utf8').includes('phc_Aw3Xr2sR8jCB7BNQKX8eaazkbciVCXgvMFSkAnFX4Nj6'));

  it('loads the same PostHog starter on every page', () => {
    const pages = htmlPages('');
    expect(pages.length).toBeGreaterThanOrEqual(69);
    const found = new Set<string>();
    for (const page of pages) {
      const scripts = starters(readFileSync(join(outDir, page), 'utf8'));
      expect(scripts, page).toHaveLength(1);
      found.add(scripts[0]);
    }
    expect(found.size).toBe(1);
  });

  it('checks the host before it loads posthog-js, and sends to /ingest', () => {
    const [src] = starters(readFileSync(join(outDir, 'index.html'), 'utf8'));
    const starter = readFileSync(join(outDir, src), 'utf8');
    expect(starter).toContain('"podcast.heybible.org"');
    expect(starter).toContain('"xn--pci.fm"');
    expect(starter).toContain('api_host:"/ingest"');
    expect(starter).toContain('cookieless_mode:"always"');
    // posthog-js itself is a separate file, fetched only on the live domains
    expect(starter).toMatch(/import\("\.\/[^"]+\.js"\)/);
    expect(starter.length).toBeLessThan(5000);
  });
});
