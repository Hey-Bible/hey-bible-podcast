#!/usr/bin/env python3
"""Make a book's YouTube / Spotify video and its YouTube description.

The video is the book's wide painting (web/public/book-art/{slug}.jpg,
1920x1080) held still over the book's MP3, as an MP4 whose length sits in a
movie header at the front (faststart). The description lists every chapter's
start time, which YouTube turns into chapters on the progress bar.

    python3 scripts/make-book-video.py exodus --out ~/videos
    python3 scripts/make-book-video.py --all --out ~/videos --skip-existing

Inputs default to the published files (audio.heybible.org for the MP3, the
chapter times and the catalog; the repo for the art); pass --audio-dir to use
local {slug}-web.mp3 / {slug}-web.json copies instead. Writes {slug}.mp4 and
{slug}-youtube.txt to --out. Needs ffmpeg and ffprobe.
"""
from __future__ import annotations

import argparse
import json
import math
import shutil
import subprocess
import sys
import urllib.request
from pathlib import Path
from typing import Any

AUDIO_BASE = "https://audio.heybible.org"
CATALOG_URL = f"{AUDIO_BASE}/catalog.json"
ART_DIR = Path(__file__).resolve().parent.parent / "web" / "public" / "book-art"

YOUTUBE_DESCRIPTION_LIMIT = 5000  # bytes of UTF-8, not characters
# The file against the MP3, and the two tracks against each other (AAC pads
# its last frame, so the audio track runs ~25 ms long).
DURATION_TOLERANCE_SECONDS = 0.5
TRACK_TOLERANCE_SECONDS = 0.1

INTRO = (
    "The Book of {name}, read aloud from the World English Bible (public domain). "
    "Jump to any chapter from the list below or the chapters in the progress bar.\n"
    "\n"
    "Listen to the whole Bible free at ✝️.fm (https://podcast.heybible.org) "
    "or in the Hey Bible app: https://heybible.org/download\n"
    "\n"
    "Chapters\n"
)


def normalize_chapters(manifest: Any) -> list[dict[str, float]]:
    """Chapters as {number, start} sorted by start. Most books list
    `chapters: [{number, start, end}]`; Exodus uses the older
    `chapters_meta: [{chapter, start, end}]` (with `chapters` as a count)."""
    if not isinstance(manifest, dict):
        return []
    raw = manifest.get("chapters")
    if not isinstance(raw, list):
        raw = manifest.get("chapters_meta")
    if not isinstance(raw, list):
        return []
    out = []
    for c in raw:
        if not isinstance(c, dict):
            continue
        number = c.get("number", c.get("chapter"))
        start = c.get("start")
        if isinstance(number, (int, float)) and isinstance(start, (int, float)):
            out.append({"number": int(number), "start": float(start)})
    return sorted(out, key=lambda c: c["start"])


def clock(seconds: float) -> str:
    """Whole seconds, floored, as H:MM:SS (YouTube reads 0:00:00 style stamps)."""
    s = max(0, math.floor(seconds))
    return f"{s // 3600}:{(s % 3600) // 60:02d}:{s % 60:02d}"


def chapter_label(slug: str, name: str, number: int) -> str:
    """"Psalm 23", not "Psalms 23"."""
    return f"{'Psalm' if slug == 'psalms' else name} {number}"


def description(slug: str, name: str, manifest: Any) -> str:
    """The YouTube description. The first chapter is always at 0:00:00: the
    spoken book title before it is part of chapter 1, and YouTube only shows
    chapters when the first stamp is zero."""
    chapters = normalize_chapters(manifest)
    if not chapters:
        raise ValueError(f"{slug}: no chapters in its chapter times")
    lines = [
        f"{'0:00:00' if i == 0 else clock(c['start'])} {chapter_label(slug, name, int(c['number']))}"
        for i, c in enumerate(chapters)
    ]
    text = INTRO.format(name=name) + "\n".join(lines)
    size = len(text.encode("utf-8"))  # YouTube counts bytes, and ✝️ is several
    if size > YOUTUBE_DESCRIPTION_LIMIT:
        raise ValueError(f"{slug}: description is {size} bytes, over YouTube's {YOUTUBE_DESCRIPTION_LIMIT}")
    return text


def ffmpeg_command(art: Path, audio: Path, out: Path, seconds: float) -> list[str]:
    """A still image over the MP3, built to Spotify's video spec
    (support.spotify.com/us/creators/article/video-specs):
    - the picture lasts exactly as long as the audio (`-t`), since "audio and
      video tracks must be the same duration";
    - no edit list (`-use_editlist 0`), which Spotify does not support, and no
      B-frames (`-bf 0`), so the first frame is at time 0 without one;
    - Rec.709, limited range 4:2:0 (a JPEG decodes as full-range bt470bg).
      The tags are set in the filter graph with `setparams`: on ffmpeg 7.1 the
      `-color_primaries`/`-color_trc` output flags lose to the JPEG frames'
      `unknown` values, so those flags alone leave the stream half-tagged;
    - a keyframe every 10 s (Spotify needs one at least every 60 s);
    - faststart, so the movie header with the length comes first (Automate It
      reads the length from it).
    """
    return [
        "ffmpeg", "-v", "error", "-y",
        "-loop", "1", "-framerate", "24", "-t", f"{seconds:.3f}", "-i", str(art),
        "-i", str(audio),
        "-map", "0:v", "-map", "1:a",
        "-vf", ("scale=1920:1080:out_range=tv:out_color_matrix=bt709,format=yuv420p,"
                "setparams=color_primaries=bt709:color_trc=bt709:colorspace=bt709:range=tv"),
        "-c:v", "libx264", "-preset", "medium", "-tune", "stillimage", "-crf", "20", "-g", "240", "-bf", "0",
        "-colorspace", "bt709", "-color_primaries", "bt709", "-color_trc", "bt709", "-color_range", "tv",
        "-r", "24",
        "-c:a", "aac", "-b:a", "128k", "-ac", "1",
        "-use_editlist", "0", "-movflags", "+faststart", "-shortest",
        str(out),
    ]


def probe(path: Path) -> dict[str, Any]:
    result = subprocess.run(
        ["ffprobe", "-v", "error", "-show_entries", "format=duration:stream=codec_type,codec_name,width,height,pix_fmt,color_space,color_primaries,color_transfer,color_range,start_time,duration",
         "-of", "json", str(path)],
        check=True, capture_output=True, text=True,
    )
    return json.loads(result.stdout)


def check_video(video: Path, audio: Path) -> list[str]:
    """Problems with a rendered video, or an empty list."""
    v, a = probe(video), probe(audio)
    problems = []
    streams = {s.get("codec_type"): s for s in v.get("streams", [])}
    vs, aus = streams.get("video", {}), streams.get("audio", {})
    if (vs.get("codec_name"), vs.get("width"), vs.get("height")) != ("h264", 1920, 1080):
        problems.append(f"video stream is {vs.get('codec_name')} {vs.get('width')}x{vs.get('height')}, want h264 1920x1080")
    if aus.get("codec_name") != "aac":
        problems.append(f"audio stream is {aus.get('codec_name')}, want aac")
    picture = tuple(vs.get(k) for k in ("pix_fmt", "color_space", "color_primaries", "color_transfer", "color_range"))
    if picture != ("yuv420p", "bt709", "bt709", "bt709", "tv"):
        problems.append(f"picture is {' '.join(map(str, picture))}, want yuv420p bt709 bt709 bt709 tv")
    gap = abs(float(v["format"]["duration"]) - float(a["format"]["duration"]))
    if gap > DURATION_TOLERANCE_SECONDS:
        problems.append(f"video is {gap:.2f} s off the MP3's length")
    track_gap = abs(float(vs.get("duration", 0)) - float(aus.get("duration", 0)))
    if track_gap > TRACK_TOLERANCE_SECONDS:
        problems.append(f"video and audio tracks differ by {track_gap:.2f} s (Spotify needs them equal)")
    for kind, st in (("video", vs), ("audio", aus)):
        if float(st.get("start_time", 0)) > 0.05:
            problems.append(f"{kind} starts at {float(st['start_time']):.3f} s (Spotify allows 50 ms)")
    if has_edit_list(video):
        problems.append("file has an edit list (Spotify does not support them)")
    if not movie_header_first(video):
        problems.append("movie header (moov) is not before the media (mdat); re-render with -movflags +faststart")
    if not complete(video):
        problems.append("file is cut short (a box runs past the end); re-render it")
    return problems


def _boxes(path: Path) -> list[tuple[str, int]]:
    out = []
    size = path.stat().st_size
    with path.open("rb") as f:
        offset = 0
        while offset + 8 <= size and len(out) < 64:
            f.seek(offset)
            head = f.read(16)
            box_size = int.from_bytes(head[:4], "big")
            name = head[4:8].decode("latin-1")
            if box_size == 1:
                box_size = int.from_bytes(head[8:16], "big")
            elif box_size == 0:
                box_size = size - offset
            if box_size < 8:
                break
            out.append((name, offset))
            offset += box_size
    return out


def complete(path: Path) -> bool:
    """Whether every top-level box ends within the file. A copy cut short keeps
    its faststart `moov`, so ffprobe still reports the full length, but the
    `mdat` it declares runs past the end of the file."""
    size = path.stat().st_size
    with path.open("rb") as f:
        offset = 0
        while offset < size:
            f.seek(offset)
            head = f.read(16)
            if len(head) < 8:
                return False
            box_size = int.from_bytes(head[:4], "big")
            if box_size == 1:
                if len(head) < 16:
                    return False
                box_size = int.from_bytes(head[8:16], "big")
            elif box_size == 0:
                return True
            if box_size < 8 or offset + box_size > size:
                return False
            offset += box_size
    return True


def has_edit_list(path: Path) -> bool:
    """Whether the movie header holds an `elst` (edit list) box."""
    boxes = dict(_boxes(path))
    if "moov" not in boxes:
        return False
    with path.open("rb") as f:
        f.seek(boxes["moov"])
        size = int.from_bytes(f.read(4), "big")
        return b"elst" in f.read(size - 4)


def movie_header_first(path: Path) -> bool:
    """Whether `moov` (which holds the length) comes before `mdat`, so
    Automate It reads the length from the first few KB."""
    offsets = {name: offset for name, offset in reversed(_boxes(path))}
    return "moov" in offsets and offsets["moov"] < offsets.get("mdat", float("inf"))


def released_books(catalog: Any) -> list[dict[str, Any]]:
    """The released books in Bible order, from catalog.json (`{"books": [...]}`)."""
    books = catalog.get("books", []) if isinstance(catalog, dict) else catalog
    return [b for b in books if isinstance(b, dict) and b.get("status") == "available"]


def urlopen(url: str, method: str = "GET"):
    """Cloudflare refuses Python's default User-Agent (403), so send our own."""
    return urllib.request.urlopen(
        urllib.request.Request(url, method=method, headers={"User-Agent": "hey-bible-make-book-video/1.0"}))


def remote_version(headers: Any) -> str:
    """What identifies the published file: its ETag, else its length and date."""
    return headers.get("ETag") or f"{headers.get('Content-Length')} {headers.get('Last-Modified')}"


def fetch(url: str, dest: Path) -> Path:
    """Download url to dest, reusing a copy from an earlier run only while the
    published file is unchanged (a re-released book is re-uploaded to the same
    URL). The version it was downloaded at is kept beside it in {dest}.version."""
    version_file = dest.with_name(dest.name + ".version")
    if dest.exists() and version_file.exists():
        with urlopen(url, method="HEAD") as resp:
            if remote_version(resp.headers) == version_file.read_text():
                return dest
    tmp = dest.with_name(dest.name + ".part")
    with urlopen(url) as resp, tmp.open("wb") as f:
        shutil.copyfileobj(resp, f)
        version = remote_version(resp.headers)
    tmp.replace(dest)
    version_file.write_text(version)
    return dest


def passes(video: Path, audio: Path) -> bool:
    """Whether an existing video passes every check (one ffprobe can't read doesn't)."""
    try:
        return not check_video(video, audio)
    except (subprocess.CalledProcessError, ValueError, KeyError):
        return False


def render(art: Path, audio: Path, video: Path) -> None:
    """Render to {slug}.part.mp4 and move it to {slug}.mp4 only once it passes
    every check, so a bad render never sits where a good one is expected."""
    tmp = video.with_name(video.stem + ".part.mp4")
    try:
        seconds = float(probe(audio)["format"]["duration"])
        subprocess.run(ffmpeg_command(art, audio, tmp, seconds), check=True)
        problems = check_video(tmp, audio)
        if problems:
            raise RuntimeError("; ".join(problems))
        tmp.replace(video)
    finally:
        tmp.unlink(missing_ok=True)


def make(book: dict[str, Any], out_dir: Path, audio_dir: Path | None, skip_existing: bool) -> str:
    slug, name = book["slug"], book["name"]
    video, desc_path = out_dir / f"{slug}.mp4", out_dir / f"{slug}-youtube.txt"
    work = audio_dir or (out_dir / "_inputs")
    work.mkdir(parents=True, exist_ok=True)
    audio = work / f"{slug}-web.mp3"
    chapters_json = work / f"{slug}-web.json"
    if audio_dir is None:
        fetch(f"{AUDIO_BASE}/{slug}-web.mp3", audio)
        fetch(f"{AUDIO_BASE}/{slug}-web.json", chapters_json)
    art = ART_DIR / f"{slug}.jpg"
    for p in (audio, chapters_json, art):
        if not p.exists():
            raise FileNotFoundError(p)

    desc_path.write_text(description(slug, name, json.loads(chapters_json.read_text())))
    # An existing video is kept only if it still passes; otherwise it is redone.
    if not (skip_existing and video.exists() and passes(video, audio)):
        try:
            render(art, audio, video)
        except RuntimeError as err:
            raise RuntimeError(f"{slug}: {err}") from err
    secs = float(probe(video)["format"]["duration"])
    return f"{slug}\t{clock(secs)}\t{video.stat().st_size / 1e6:.0f} MB"


def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("slugs", nargs="*", help="book slugs, e.g. exodus psalms")
    ap.add_argument("--all", action="store_true", help="every released book in catalog.json, in Bible order")
    ap.add_argument("--out", type=Path, required=True, help="where {slug}.mp4 and {slug}-youtube.txt go")
    ap.add_argument("--audio-dir", type=Path, help="local {slug}-web.mp3 and {slug}-web.json instead of downloading")
    ap.add_argument("--skip-existing", action="store_true", help="keep an existing {slug}.mp4 that passes the checks (one that fails is re-rendered)")
    args = ap.parse_args()

    with urlopen(CATALOG_URL) as resp:
        catalog = json.load(resp)
    books = released_books(catalog)
    by_slug = {b["slug"]: b for b in books}
    if args.all:
        wanted = books
    else:
        unknown = [s for s in args.slugs if s not in by_slug]
        if unknown or not args.slugs:
            ap.error(f"unknown or missing slugs: {unknown or 'none given'}")
        wanted = [by_slug[s] for s in args.slugs]

    args.out.mkdir(parents=True, exist_ok=True)
    failed = 0
    for book in wanted:
        try:
            print(make(book, args.out, args.audio_dir, args.skip_existing), flush=True)
        except Exception as err:  # keep going; report every failure at the end
            failed += 1
            print(f"{book['slug']}\tFAILED\t{err}", file=sys.stderr, flush=True)
    return 1 if failed else 0


if __name__ == "__main__":
    sys.exit(main())
