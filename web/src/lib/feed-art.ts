// An episode's artwork tags in the RSS feed.
//
// `itunes:image` stays the square painting: Apple requires a square episode
// image, and Spotify's art spec is square too. Places that show an episode on
// a wide card (Spotify fills the sides of a square with colours from the art)
// can use a 16:9 image instead, so the feed also offers the 1920×1080 version,
// with the cream background extended, in `media:thumbnail` (Media RSS). That
// is how The Daily's feed carries its wide art next to a square itunes:image;
// apps that don't read the tag ignore it.

export const WIDE_WIDTH = 1920;
export const WIDE_HEIGHT = 1080;

function escapeAttr(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

/** The artwork tags for one `<item>`, each on its own indented line. */
export function episodeArtTags(square: string | null, wide: string | null): string {
  const tags: string[] = [];
  if (square) tags.push(`<itunes:image href="${escapeAttr(square)}" />`);
  if (wide) {
    tags.push(`<media:thumbnail url="${escapeAttr(wide)}" width="${WIDE_WIDTH}" height="${WIDE_HEIGHT}" />`);
  }
  return tags.map((t) => `\n      ${t}`).join('');
}
