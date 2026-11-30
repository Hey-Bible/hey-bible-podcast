import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const publicDir = join(fileURLToPath(new URL('.', import.meta.url)), '../../public');

export function episodeArtSrc(slug: string): string | null {
  const file = join(publicDir, 'book-art', `${slug}.jpg`);
  return existsSync(file) ? `/book-art/${slug}.jpg` : null;
}

export function episodeArtThumbSrc(slug: string): string | null {
  const thumb = join(publicDir, 'book-art', `${slug}-thumb.jpg`);
  if (existsSync(thumb)) return `/book-art/${slug}-thumb.jpg`;
  return episodeArtSrc(slug);
}

export function episodeArtSquareHref(slug: string, site: string): string | null {
  const file = join(publicDir, 'book-art', `${slug}-square.jpg`);
  return existsSync(file) ? `${site}/book-art/${slug}-square.jpg` : null;
}

/** The square painting, as a path on this site, for the player's large art. */
export function episodeArtSquareSrc(slug: string): string | null {
  const file = join(publicDir, 'book-art', `${slug}-square.jpg`);
  return existsSync(file) ? `/book-art/${slug}-square.jpg` : episodeArtSrc(slug);
}

/**
 * The 1920×1080 version (the sticker centred on matching cream), as a full URL,
 * for the feed's wide-image tags. Null when the book has no art yet.
 */
export function episodeArtWideHref(slug: string, site: string): string | null {
  const file = join(publicDir, 'book-art', `${slug}.jpg`);
  return existsSync(file) ? `${site}/book-art/${slug}.jpg` : null;
}
