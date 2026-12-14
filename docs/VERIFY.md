# Verifying hey-bible-podcast

Two parts of this repository can be checked from a job: the website in `web/` and the book
video script `scripts/make-book-video.py`. Neither needs Docker, a database or secrets. Both
need network access to `https://audio.heybible.org`, where the chapter times, the catalog and
the audio are published.

The MP3s in this repository are Git LFS pointers, and `.supermog.yml` leaves them that way.
Neither part reads them: the site plays audio from audio.heybible.org, and the video script
downloads it from there.

## Website (`web/`)

podcast.heybible.org is a static Astro site. The repository uses npm (`web/package-lock.json`).

```sh
cd web
env -u CI npm ci
env -u CI npm run build          # writes the site to web/dist/
npx astro preview --host 0.0.0.0 --port <P>
```

- The build fetches every released book's `{slug}-web.json` from audio.heybible.org, so it fails
  without that network access. It builds about 70 pages in under a minute.
- Open `http://<host>:<P>/` once the preview prints its address. `/`, `/about/`, `/books/<slug>/`,
  `/feed.xml`, `/robots.txt` and `/sitemap-index.xml` return 200; an unknown path returns 404.
- `web/wrangler.jsonc` serves `dist/` as static assets, with a Worker (`web/worker/`) in front of
  `/ingest/*` only, which forwards the site's analytics to PostHog. `astro preview` serves every
  page as production does, but not `/ingest`. `npx --yes wrangler@4 dev` (from `web/`, after a
  build) serves both.
- PostHog analytics (`web/src/lib/analytics.ts`) start only when the host is
  `podcast.heybible.org` or `xn--pci.fm` (✝.fm), so nothing is sent from `localhost` or a preview
  and posthog-js is not even downloaded there. That is expected, not a bug. Don't send events
  through `wrangler dev` to the real `/ingest` proxy: they land in the live PostHog project.
  Fetching `/ingest/static/array.js` through it is harmless and shows the proxy works.
- The homepage player streams audio from audio.heybible.org. If the browser cannot reach that
  host, playback fails; that is not a bug in the change.

### Checks

- `cd web && npm test` runs Vitest (64 tests, a few seconds). It stubs `fetch`, so it needs no
  network. `src/sitemap.test.ts` runs a full `astro build` into a temp dir and checks the sitemap
  lists `/`, `/about/`, `/books/` and all 66 book pages, and that every page loads the analytics
  starter. `worker/index.test.ts` covers the `/ingest` proxy.

## Book videos (`scripts/make-book-video.py`)

The script makes a book's YouTube/Spotify video (`{slug}.mp4`: the book's painting from
`web/public/book-art/{slug}.jpg` held still over its MP3) and its YouTube description with
chapter times (`{slug}-youtube.txt`). It needs python3 (3.13 works), ffmpeg and ffprobe on the
host; it has no Python dependencies beyond the standard library.

### Checks

```sh
python3 -m unittest discover -s scripts -p 'test_make_book_video.py'
```

These run in under a minute (23 tests, about 25 s on a Pi 5) and need ffmpeg and ffprobe, but no
network.

### Render a book

```sh
python3 scripts/make-book-video.py <slug> --out <dir>
```

- It reads `catalog.json` from audio.heybible.org (in memory, not saved), downloads `{slug}-web.mp3`
  and `{slug}-web.json` into `<dir>/_inputs/`, then writes `<dir>/{slug}.mp4` and `<dir>/{slug}-youtube.txt`, and prints
  `slug<TAB>length<TAB>size`.
- Rendering is slow on a Pi. Use `2-john`, the shortest book (about 2½ minutes on a Pi 5 for 1:50 of audio). Obadiah took about
  5 minutes, Jude about 6 and Jonah about 13; never render a long book or `--all` in a job.
- A slug must be a released book in the catalog; an unknown slug exits with a usage error.

### Descriptions for a long book

To check the description of a long book without rendering hours of video, pass `--audio-dir` with
a short local MP3 and the published chapter times. The catalog is still downloaded, so this needs
the network too.

```sh
mkdir -p /tmp/inputs /tmp/out
curl -sfo /tmp/inputs/genesis-web.json https://audio.heybible.org/genesis-web.json
ffmpeg -loglevel error -f lavfi -i "sine=frequency=440:duration=10" -c:a libmp3lame /tmp/inputs/genesis-web.mp3
python3 scripts/make-book-video.py genesis --out /tmp/out --audio-dir /tmp/inputs
```

This takes well under a minute. `/tmp/out/genesis-youtube.txt` lists all 50 chapters with their
published start times; the 10-second `genesis.mp4` is only a by-product.
