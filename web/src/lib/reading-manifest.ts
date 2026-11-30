// Build-time only: the released books and their chapter times, embedded in
// the homepage so the player can start without fetching anything but audio.
import { availableBooks, bookAudioUrl } from './books';
import { fetchChapters } from './chapters';
import { episodeArtSquareSrc } from './episode-art';
import type { ReadingBook } from './reading';

export async function readingManifest(): Promise<ReadingBook[]> {
  const books = await Promise.all(
    availableBooks().map(async (book): Promise<ReadingBook | null> => {
      const manifest = await fetchChapters(book);
      const chapters = (manifest?.chapters ?? []).map(({ number, start, end }) => ({
        number,
        start: Math.round(start * 100) / 100,
        end: Math.round(end * 100) / 100,
      }));
      if (chapters.length === 0) return null;
      return {
        slug: book.slug,
        name: book.name,
        testament: book.testament,
        audioUrl: bookAudioUrl(book),
        artUrl: episodeArtSquareSrc(book.slug),
        chapters,
      };
    }),
  );
  return books.filter((b): b is ReadingBook => b !== null);
}
