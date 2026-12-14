// Build-time only: the released books and their chapter times, embedded in
// the homepage so the player can start without fetching anything but audio.
import { availableBooks, bookAudioUrl } from './books';
import { fetchChapters } from './chapters';
import { episodeArtSquareSrc } from './episode-art';
import { withBookTitle, type ReadingBook } from './reading';

export async function readingManifest(): Promise<ReadingBook[]> {
  const books = await Promise.all(
    availableBooks().map(async (book): Promise<ReadingBook> => {
      const manifest = await fetchChapters(book);
      const chapters = (manifest?.chapters ?? []).map(({ number, start, end }) => ({
        number,
        start: Math.round(start * 100) / 100,
        end: Math.round(end * 100) / 100,
      }));
      // A released book with no chapters means its chapter file failed to load.
      // Dropping it would skip it in the reading and reset every listener whose
      // place is in it, so the build fails instead.
      if (chapters.length === 0) {
        throw new Error(
          `[reading] ${book.slug}: no chapters (its chapter file failed to load or is empty); refusing to build without it`,
        );
      }
      return {
        slug: book.slug,
        name: book.name,
        testament: book.testament,
        audioUrl: bookAudioUrl(book),
        artUrl: episodeArtSquareSrc(book.slug),
        // Chapter 1 from 0:00, so starting a book plays its spoken title.
        chapters: withBookTitle(chapters),
      };
    }),
  );
  return books;
}
