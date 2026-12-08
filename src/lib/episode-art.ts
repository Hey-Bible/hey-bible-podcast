import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const publicDir = join(fileURLToPath(new URL('.', import.meta.url)), '../../public');

/**
 * A full URL for a file in public/, stamped with a short hash of its bytes
 * (`?v=1a2b3c4d`). Podcast apps cache artwork by URL, so replacing an image
 * under the same name leaves them showing the old one. The stamp changes the
 * URL whenever the image changes, and only then. Null when the file is missing.
 */
export function versionedHref(publicPath: string, site: string): string | null {
  const file = join(publicDir, publicPath);
  if (!existsSync(file)) return null;
  const version = createHash('sha256').update(readFileSync(file)).digest('hex').slice(0, 8);
  return `${site}/${publicPath}?v=${version}`;
}

export function episodeArtSrc(slug: string): string | null {
  const file = join(publicDir, 'book-art', `${slug}.jpg`);
  return existsSync(file) ? `/book-art/${slug}.jpg` : null;
}

export function episodeArtThumbSrc(slug: string): string | null {
  const thumb = join(publicDir, 'book-art', `${slug}-thumb.jpg`);
  if (existsSync(thumb)) return `/book-art/${slug}-thumb.jpg`;
  return episodeArtSrc(slug);
}

/** The square painting, as a versioned full URL, for the feed's itunes:image. */
export function episodeArtSquareHref(slug: string, site: string): string | null {
  return versionedHref(`book-art/${slug}-square.jpg`, site);
}

/** The square painting, as a path on this site, for the player's large art. */
export function episodeArtSquareSrc(slug: string): string | null {
  const file = join(publicDir, 'book-art', `${slug}-square.jpg`);
  return existsSync(file) ? `/book-art/${slug}-square.jpg` : episodeArtSrc(slug);
}

/**
 * The 1920×1080 version (the sticker centred on matching cream), as a versioned full URL,
 * for the feed's wide-image tags. Null when the book has no art yet.
 */
export function episodeArtWideHref(slug: string, site: string): string | null {
  return versionedHref(`book-art/${slug}.jpg`, site);
}
