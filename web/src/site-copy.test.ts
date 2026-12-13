import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

// All 66 books are released, so the site should describe the whole Bible
// and not promise a release schedule. These files used to name one.
const FILES = [
  'layouts/Base.astro',
  'components/SubscribeLinks.astro',
  'pages/about.astro',
  'pages/books/index.astro',
  'pages/books/[book].astro',
  'pages/feed.xml.ts',
  '../scripts/og-image.html',
];

const SCHEDULE = /every sunday|each month|monthly|weekly|on the 1st|several years/i;

function read(file: string): string {
  return readFileSync(new URL(file, import.meta.url), 'utf8');
}

describe('site copy', () => {
  it.each(FILES)('%s does not promise a release schedule', (file) => {
    expect(read(file)).not.toMatch(SCHEDULE);
  });

  it('describes all 66 books in the feed and the default page description', () => {
    expect(read('pages/feed.xml.ts')).toContain('all 66 books of the World English Bible');
    expect(read('layouts/Base.astro')).toContain('all 66 books of the World English Bible');
  });
});
