import { describe, expect, it } from 'vitest';
import { episodeArtWideHref, episodeArtSquareHref } from './episode-art';
import { episodeArtTags } from './feed-art';

const SITE = 'https://podcast.heybible.org';

describe('episodeArtTags', () => {
  it('keeps the square image in itunes:image and offers the wide one in media:thumbnail', () => {
    const tags = episodeArtTags(`${SITE}/book-art/genesis-square.jpg`, `${SITE}/book-art/genesis.jpg`);
    expect(tags.split('\n').map((l) => l.trim()).filter(Boolean)).toEqual([
      `<itunes:image href="${SITE}/book-art/genesis-square.jpg" />`,
      `<media:thumbnail url="${SITE}/book-art/genesis.jpg" width="1920" height="1080" />`,
    ]);
  });

  it('leaves out what a book does not have', () => {
    expect(episodeArtTags(null, null)).toBe('');
    expect(episodeArtTags(`${SITE}/a.jpg`, null)).toBe(`\n      <itunes:image href="${SITE}/a.jpg" />`);
  });

  it('escapes attribute values', () => {
    expect(episodeArtTags(null, `${SITE}/x.jpg?a=1&b=2`)).toContain('url="https://podcast.heybible.org/x.jpg?a=1&amp;b=2"');
  });
});

describe('the wide art on disk', () => {
  it('exists for a released book, next to its square', () => {
    expect(episodeArtWideHref('genesis', SITE)).toBe(`${SITE}/book-art/genesis.jpg`);
    expect(episodeArtSquareHref('genesis', SITE)).toBe(`${SITE}/book-art/genesis-square.jpg`);
    expect(episodeArtWideHref('tobit', SITE)).toBeNull();
  });
});
