import { describe, expect, it } from 'vitest';
import {
  SKIP_SECONDS,
  chapterEntryTime,
  chapterIndexAt,
  chapterTitle,
  formatClock,
  normalizeChapters,
  parsePlace,
  placeFromQuery,
  searchBooks,
  withBookTitle,
  type ReadingBook,
} from './reading';

const book = (slug: string, name: string, numbers: number[]): ReadingBook => ({
  slug,
  name,
  testament: 'old',
  audioUrl: `https://audio.heybible.org/${slug}-web.mp3`,
  artUrl: null,
  chapters: numbers.map((number, i) => ({ number, start: i * 100 + 2, end: (i + 1) * 100 + 2 })),
});

const BOOKS = [
  book('genesis', 'Genesis', [1, 2, 3]),
  book('job', 'Job', [1, 2]),
  book('psalms', 'Psalms', [22, 23]),
  book('song-of-solomon', 'Song of Solomon', [1]),
  book('jeremiah', 'Jeremiah', [1]),
  book('john', 'John', [1, 2, 3]),
  book('1-john', '1 John', [1, 2]),
];
const names = (query: string) => searchBooks(BOOKS, query).books.map((b) => b.name);

describe('normalizeChapters', () => {
  it('reads the usual layout, sorted by start', () => {
    expect(
      normalizeChapters({
        chapters: [
          { number: 2, title: 'Chapter 2', start: 283, end: 486, duration: 203 },
          { number: 1, title: 'Chapter 1', start: 1.6, end: 283, duration: 281 },
        ],
      }),
    ).toEqual([
      { number: 1, start: 1.6, end: 283 },
      { number: 2, start: 283, end: 486 },
    ]);
  });

  it('reads the chapters_meta layout Exodus was released with', () => {
    expect(
      normalizeChapters({
        chapters: 40,
        chapters_meta: [{ chapter: 1, title: 'Exodus 1', start: 0, end: 156.9 }],
      }),
    ).toEqual([{ number: 1, start: 0, end: 156.9 }]);
  });

  it('drops malformed entries and anything that is not a manifest', () => {
    expect(normalizeChapters({ chapters: [{ number: 1, start: 5, end: 5 }, { start: 1, end: 2 }, 'x'] })).toEqual([]);
    expect(normalizeChapters(null)).toEqual([]);
    expect(normalizeChapters([])).toEqual([]);
  });
});

describe('withBookTitle', () => {
  it('starts the first chapter at 0:00 so the spoken book title plays', () => {
    expect(
      withBookTitle([
        { number: 1, start: 1.7, end: 283 },
        { number: 2, start: 283, end: 486 },
      ]),
    ).toEqual([
      { number: 1, start: 0, end: 283 },
      { number: 2, start: 283, end: 486 },
    ]);
    expect(withBookTitle([])).toEqual([]);
  });
});

describe('chapterIndexAt', () => {
  const chapters = BOOKS[0].chapters; // starts 2, 102, 202

  it('finds the chapter under the playhead', () => {
    expect(chapterIndexAt(chapters, 150)).toBe(1);
    expect(chapterIndexAt(chapters, 202)).toBe(2);
  });

  it('treats the spoken book title as the first chapter, and stays on the last at the end', () => {
    expect(chapterIndexAt(chapters, 0)).toBe(0);
    expect(chapterIndexAt(chapters, 9999)).toBe(2);
  });

  it('is -1 with no chapters', () => {
    expect(chapterIndexAt([], 10)).toBe(-1);
  });
});

describe('chapterTitle and formatClock', () => {
  it('names a psalm in the singular', () => {
    expect(chapterTitle(BOOKS[2], 23)).toBe('Psalm 23');
    expect(chapterTitle(BOOKS[0], 1)).toBe('Genesis 1');
  });

  it('formats minutes and hours', () => {
    expect(formatClock(75)).toBe('1:15');
    expect(formatClock(3725)).toBe('1:02:05');
    expect(formatClock(-3)).toBe('0:00');
    expect(formatClock(NaN)).toBe('0:00');
  });
});

describe('parsePlace', () => {
  it('reads a saved place in a released book', () => {
    expect(parsePlace('{"slug":"job","time":42.5}', BOOKS)).toEqual({ slug: 'job', time: 42.5 });
  });

  it('ignores anything missing, malformed or for a book that is not there', () => {
    expect(parsePlace(null, BOOKS)).toBeNull();
    expect(parsePlace('not json', BOOKS)).toBeNull();
    expect(parsePlace('{"slug":"job"}', BOOKS)).toBeNull();
    expect(parsePlace('{"slug":"job","time":-1}', BOOKS)).toBeNull();
    expect(parsePlace('{"slug":"tobit","time":4}', BOOKS)).toBeNull();
  });
});

describe('chapterEntryTime', () => {
  it('starts the first chapter at 0, so the book title is heard, and others at their start', () => {
    expect(chapterEntryTime(BOOKS[0].chapters, 0)).toBe(0);
    expect(chapterEntryTime(BOOKS[0].chapters, 1)).toBe(102);
    expect(chapterEntryTime(BOOKS[0].chapters, 2)).toBe(202);
  });
});

describe('placeFromQuery', () => {
  it('points a shared link at the chapter start', () => {
    expect(placeFromQuery('?book=psalms&chapter=23', BOOKS)).toEqual({ slug: 'psalms', time: 102 });
  });

  it('uses the first chapter, from the book title, when the chapter is first, missing or unknown', () => {
    expect(placeFromQuery('?book=genesis&chapter=1', BOOKS)).toEqual({ slug: 'genesis', time: 0 });
    expect(placeFromQuery('?book=genesis', BOOKS)).toEqual({ slug: 'genesis', time: 0 });
    expect(placeFromQuery('?book=genesis&chapter=99', BOOKS)).toEqual({ slug: 'genesis', time: 0 });
  });

  it('is null without a known book', () => {
    expect(placeFromQuery('', BOOKS)).toBeNull();
    expect(placeFromQuery('?book=tobit&chapter=1', BOOKS)).toBeNull();
  });
});

describe('searchBooks', () => {
  it('lists every book when nothing is typed', () => {
    expect(searchBooks(BOOKS, ' ')).toEqual({ books: BOOKS, chapter: null });
  });

  it('matches the start of a name, ignoring case and spaces', () => {
    expect(names('ge')).toEqual(['Genesis']);
    expect(names('J')).toEqual(['Job', 'Jeremiah', 'John']);
    expect(names('1 jo')).toEqual(['1 John']);
    expect(names('song of')).toEqual(['Song of Solomon']);
  });

  it('knows other names for Psalms and Song of Solomon', () => {
    expect(names('ps')).toEqual(['Psalms']);
    expect(names('song of songs')).toEqual(['Song of Solomon']);
  });

  it('offers to play a named chapter', () => {
    expect(searchBooks(BOOKS, 'ps 23').chapter).toEqual({ book: BOOKS[2], chapter: 23 });
    expect(searchBooks(BOOKS, 'John 3').chapter).toEqual({ book: BOOKS[5], chapter: 3 });
  });

  it('drops a verse or verse range from a reference', () => {
    expect(searchBooks(BOOKS, 'John 3:16').chapter).toEqual({ book: BOOKS[5], chapter: 3 });
    expect(searchBooks(BOOKS, 'ps 23:1-4').chapter).toEqual({ book: BOOKS[2], chapter: 23 });
    expect(searchBooks(BOOKS, 'ps 23:1–4').chapter).toEqual({ book: BOOKS[2], chapter: 23 });
    expect(searchBooks(BOOKS, 'John 3:').chapter).toEqual({ book: BOOKS[5], chapter: 3 });
    expect(names('John 3:16')).toEqual(['John']);
  });

  it('reads "1 John" as a book, and offers no chapter that does not exist or is ambiguous', () => {
    expect(searchBooks(BOOKS, '1 John').chapter).toBeNull();
    expect(names('1 John')).toEqual(['1 John']);
    expect(searchBooks(BOOKS, 'psalm 1').chapter).toBeNull();
    expect(searchBooks(BOOKS, 'j 2').chapter).toBeNull();
    expect(searchBooks(BOOKS, 'zzz')).toEqual({ books: [], chapter: null });
  });
});

describe('SKIP_SECONDS', () => {
  it('is 10, matching the ±10 s icons phones draw on the lock screen', () => {
    expect(SKIP_SECONDS).toBe(10);
  });
});
