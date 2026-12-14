import type { Book } from './books';
import { bookChaptersJsonUrl } from './books';
import { normalizeChapters } from './reading';

export interface Chapter {
  number: number;
  title: string;
  start: number;
  end: number;
  duration: number;
}

export interface ChaptersManifest {
  book: string;
  title: string;
  duration: number;
  chapters: Chapter[];
}

const cache = new Map<string, ChaptersManifest | null>();

export async function fetchChapters(book: Book): Promise<ChaptersManifest | null> {
  if (book.status !== 'available') return null;
  const url = bookChaptersJsonUrl(book);
  if (cache.has(url)) return cache.get(url) ?? null;

  try {
    const res = await fetch(url);
    if (!res.ok) {
      console.warn(`[chapters] ${book.slug}: HTTP ${res.status} for ${url}`);
      cache.set(url, null);
      return null;
    }
    // Normalised, so books released with the older layout (Exodus:
    // chapters_meta + chapter) read the same as the rest.
    const raw: unknown = await res.json();
    const chapters: Chapter[] = normalizeChapters(raw).map((c) => ({
      ...c,
      title: `Chapter ${c.number}`,
      duration: c.end - c.start,
    }));
    const duration =
      typeof (raw as { duration?: unknown })?.duration === 'number'
        ? (raw as { duration: number }).duration
        : (chapters.at(-1)?.end ?? 0);
    const data: ChaptersManifest = { book: book.slug, title: book.name, duration, chapters };
    cache.set(url, data);
    return data;
  } catch (err) {
    console.warn(`[chapters] ${book.slug}: fetch failed —`, err);
    cache.set(url, null);
    return null;
  }
}

export function formatTime(seconds: number): string {
  if (!Number.isFinite(seconds)) return '0:00';
  const m = Math.floor(seconds / 60);
  const s = Math.floor(seconds % 60);
  return `${m}:${s.toString().padStart(2, '0')}`;
}
