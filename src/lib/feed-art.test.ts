import { describe, expect, it } from 'vitest';
import { episodeArtWideHref, episodeArtSquareHref, versionedHref } from './episode-art';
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

describe('the art on disk', () => {
  it('exists for a released book, square and wide', () => {
    expect(episodeArtWideHref('genesis', SITE)).toMatch(/^https:\/\/podcast\.heybible\.org\/book-art\/genesis\.jpg\?v=[0-9a-f]{8}$/);
    expect(episodeArtSquareHref('genesis', SITE)).toMatch(/^https:\/\/podcast\.heybible\.org\/book-art\/genesis-square\.jpg\?v=[0-9a-f]{8}$/);
    expect(episodeArtWideHref('tobit', SITE)).toBeNull();
  });
});

// Podcast apps cache artwork by URL. When an image is replaced under the same
// name, the feed has to hand out a new URL or the apps keep the old picture.
describe('versionedHref', () => {
  it('stamps the URL with a hash of the file, so a new image gets a new URL', () => {
    const cover = versionedHref('podcast-cover.jpg', SITE);
    const square = versionedHref('book-art/genesis-square.jpg', SITE);
    expect(cover).toMatch(/^https:\/\/podcast\.heybible\.org\/podcast-cover\.jpg\?v=[0-9a-f]{8}$/);
    expect(versionedHref('podcast-cover.jpg', SITE)).toBe(cover);
    expect(square!.split('?v=')[1]).not.toBe(cover!.split('?v=')[1]);
  });

  it('is null for a missing file', () => {
    expect(versionedHref('book-art/tobit-square.jpg', SITE)).toBeNull();
  });
});
