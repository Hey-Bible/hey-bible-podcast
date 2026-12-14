import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Book } from './books';
import { fetchChapters } from './chapters';

// Each test uses its own slug: fetchChapters caches by URL.
const book = (slug: string, status: Book['status'] = 'available'): Book => ({
  slug,
  name: slug[0].toUpperCase() + slug.slice(1),
  testament: 'old',
  chapters: 2,
  totalVerses: 10,
  status,
  releaseTag: null,
  releaseSize: null,
});

function stubFetch(response: () => Response | Promise<Response>) {
  const fetch = vi.fn(async () => response());
  vi.stubGlobal('fetch', fetch);
  return fetch;
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('fetchChapters', () => {
  it('reads the usual layout, titling chapters and deriving their durations', async () => {
    const fetch = stubFetch(() =>
      Response.json({
        duration: 250,
        chapters: [
          { number: 2, start: 120, end: 240, title: 'ignored' },
          { number: 1, start: 1.5, end: 120 },
        ],
      }),
    );
    expect(await fetchChapters(book('alpha'))).toEqual({
      book: 'alpha',
      title: 'Alpha',
      duration: 250,
      chapters: [
        { number: 1, title: 'Chapter 1', start: 1.5, end: 120, duration: 118.5 },
        { number: 2, title: 'Chapter 2', start: 120, end: 240, duration: 120 },
      ],
    });
    expect(fetch).toHaveBeenCalledWith('https://audio.heybible.org/alpha-web.json');
  });

  it('reads the older layout (chapters_meta + chapter), taking the duration from the last chapter', async () => {
    stubFetch(() =>
      Response.json({
        chapters: 2,
        chapters_meta: [
          { chapter: 1, start: 2, end: 100 },
          { chapter: 2, start: 100, end: 180 },
        ],
      }),
    );
    const manifest = await fetchChapters(book('beta'));
    expect(manifest?.duration).toBe(180);
    expect(manifest?.chapters.map((c) => [c.number, c.title, c.duration])).toEqual([
      [1, 'Chapter 1', 98],
      [2, 'Chapter 2', 80],
    ]);
  });

  it('is null on an HTTP error or a failed fetch, with a warning', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    stubFetch(() => new Response('nope', { status: 404 }));
    expect(await fetchChapters(book('gamma'))).toBeNull();
    stubFetch(() => Promise.reject(new Error('offline')));
    expect(await fetchChapters(book('delta'))).toBeNull();
    expect(warn).toHaveBeenCalledTimes(2);
  });

  it('does not fetch a book that is not released', async () => {
    const fetch = stubFetch(() => Response.json({}));
    expect(await fetchChapters(book('epsilon', 'coming-soon'))).toBeNull();
    expect(fetch).not.toHaveBeenCalled();
  });
});
