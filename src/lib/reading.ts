// The continuous reading on the homepage: the whole Bible as one reading that
// keeps the listener's place. Pure helpers, shared by the build (to embed the
// manifest) and the player script in the browser. Kept free of Node and DOM
// imports so both can use it, and so it can be unit tested.

/** A chapter as a stretch of its book's MP3, in seconds. */
export interface ReadingChapter {
  number: number;
  start: number;
  end: number;
}

/** A released book in the reading. */
export interface ReadingBook {
  slug: string;
  name: string;
  testament: 'old' | 'new';
  audioUrl: string;
  artUrl: string | null;
  chapters: ReadingChapter[];
}

/** Where the listener is: a book and seconds into its MP3. */
export interface ReadingPlace {
  slug: string;
  time: number;
}

/** localStorage key for the listener's place. */
export const PLACE_KEY = 'heybible-podcast-place';

/** Seconds the skip buttons move. */
// 10, to match the ±10 s icons phones draw on the lock screen.
export const SKIP_SECONDS = 10;

/** Within this many seconds of a chapter's start, "previous" goes to the chapter before. */
export const RESTART_THRESHOLD_SECONDS = 3;

/** Save the place at most this often while playing. */
export const SAVE_EVERY_SECONDS = 5;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * Reads a book's {slug}-web.json into chapters sorted by start time. Most books
 * list `chapters: [{ number, start, end }]`. Exodus was released with an older
 * layout, `chapters_meta: [{ chapter, start, end }]` (and `chapters` as a
 * count), so both are read.
 */
export function normalizeChapters(json: unknown): ReadingChapter[] {
  if (!isRecord(json)) return [];
  const list = Array.isArray(json.chapters)
    ? json.chapters
    : Array.isArray(json.chapters_meta)
      ? json.chapters_meta
      : [];
  return list
    .filter(isRecord)
    .map((c) => ({
      number: typeof c.number === 'number' ? c.number : c.chapter,
      start: c.start,
      end: c.end,
    }))
    .filter(
      (c): c is ReadingChapter =>
        typeof c.number === 'number' &&
        typeof c.start === 'number' &&
        typeof c.end === 'number' &&
        c.end > c.start,
    )
    .sort((a, b) => a.start - b.start);
}

/**
 * Each book's MP3 opens with the spoken title ("The Book of Genesis") before
 * chapter 1, and the chapter times start chapter 1 after it. For the player,
 * the first chapter starts at 0:00, so starting a book plays its title.
 */
export function withBookTitle(chapters: ReadingChapter[]): ReadingChapter[] {
  return chapters.map((c, i) => (i === 0 ? { ...c, start: 0 } : c));
}

/**
 * The index of the chapter playing at `time` seconds into the book. Before the
 * first chapter (the spoken book title) it is the first chapter; after the
 * last it stays on the last. -1 only when there are no chapters.
 */
export function chapterIndexAt(chapters: ReadingChapter[], time: number): number {
  if (chapters.length === 0) return -1;
  for (let i = chapters.length - 1; i >= 0; i--) {
    if (time >= chapters[i].start) return i;
  }
  return 0;
}

/**
 * Where to start playing a chapter. The first chapter starts at 0 so the
 * spoken book title before it is heard; `chapterIndexAt` already counts that
 * time as the first chapter.
 */
export function chapterEntryTime(chapters: ReadingChapter[], index: number): number {
  return index <= 0 ? 0 : chapters[index].start;
}

/** "Genesis 1", and "Psalm 23" rather than "Psalms 23". */
export function chapterTitle(book: Pick<ReadingBook, 'slug' | 'name'>, chapter: number): string {
  return `${book.slug === 'psalms' ? 'Psalm' : book.name} ${chapter}`;
}

/** 75 → "1:15", 3725 → "1:02:05". */
export function formatClock(seconds: number): string {
  const total = Math.max(0, Math.floor(Number.isFinite(seconds) ? seconds : 0));
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = String(total % 60).padStart(2, '0');
  return h > 0 ? `${h}:${String(m).padStart(2, '0')}:${s}` : `${m}:${s}`;
}

/** A saved place, or null when it is missing, malformed, or names no released book. */
export function parsePlace(raw: string | null, books: ReadingBook[]): ReadingPlace | null {
  if (!raw) return null;
  try {
    const value: unknown = JSON.parse(raw);
    if (
      isRecord(value) &&
      typeof value.slug === 'string' &&
      typeof value.time === 'number' &&
      Number.isFinite(value.time) &&
      value.time >= 0 &&
      books.some((b) => b.slug === value.slug)
    ) {
      return { slug: value.slug, time: value.time };
    }
  } catch {
    // fall through
  }
  return null;
}

/**
 * Where a shared link (?book=psalms&chapter=23) points, as a place at the
 * chapter's start (the book's start for its first chapter). Without a chapter
 * it is the book's first chapter.
 */
export function placeFromQuery(search: string, books: ReadingBook[]): ReadingPlace | null {
  const params = new URLSearchParams(search);
  const book = books.find((b) => b.slug === params.get('book'));
  if (!book || book.chapters.length === 0) return null;
  const number = Number(params.get('chapter'));
  const index = Math.max(0, book.chapters.findIndex((c) => c.number === number));
  return { slug: book.slug, time: chapterEntryTime(book.chapters, index) };
}

/** Other names people type for a book. */
const BOOK_ALIASES: Record<string, string[]> = {
  psalms: ['psalm', 'ps'],
  'song-of-solomon': ['songofsongs', 'song', 'canticles'],
};

/** "1 John" → "1john", "Song of Solomon" → "songofsolomon". */
function normalize(text: string): string {
  return text.toLowerCase().replace(/[^a-z0-9]/g, '');
}

function bookMatches(book: { slug: string; name: string }, query: string): boolean {
  const names = [book.name, ...(BOOK_ALIASES[book.slug] ?? [])].map(normalize);
  return names.some((name) => name.startsWith(query));
}

export interface SearchResult<B> {
  /** Books whose name matches, in Bible order. */
  books: B[];
  /** "John 3" names one book and one of its chapters: offer to play it. */
  chapter: { book: B; chapter: number } | null;
}

/**
 * Filters the books by what was typed. A trailing number is read as a chapter
 * ("john 3", "ps 23"), unless it is the whole query or the book's own number
 * ("1 john" is the book 1 John, not chapter 1 of John). A verse ("john 3:16",
 * "ps 23:1-4") is dropped: the reading moves by chapter.
 */
export function searchBooks<B extends { slug: string; name: string; chapters: unknown[] }>(
  books: B[],
  query: string,
): SearchResult<B> {
  const trimmed = query.trim().replace(/\s*:\s*(?:\d+(?:\s*[-–]\s*\d+)?)?$/, '');
  if (!trimmed) return { books, chapter: null };
  const byName = books.filter((book) => bookMatches(book, normalize(trimmed)));

  const withChapter = /^(.*\D)\s*(\d+)$/.exec(trimmed);
  if (withChapter && byName.length === 0) {
    const name = normalize(withChapter[1]);
    const number = Number(withChapter[2]);
    const byBook = name ? books.filter((book) => bookMatches(book, name)) : [];
    if (byBook.length > 0) {
      const [first] = byBook;
      const playable =
        byBook.length === 1 &&
        first.chapters.some((c) => (c as ReadingChapter).number === number);
      return { books: byBook, chapter: playable ? { book: first, chapter: number } : null };
    }
  }
  return { books: byName, chapter: null };
}
