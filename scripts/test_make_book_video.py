"""Tests for make-book-video.py.

Run from the repo root: python3 -m unittest discover -s scripts -p 'test_*.py'
The render test needs ffmpeg and ffprobe and is skipped without them.
"""
import importlib.util
import json
import shutil
import struct
import subprocess
import tempfile
import unittest
from pathlib import Path
from typing import Any

spec = importlib.util.spec_from_file_location("make_book_video", Path(__file__).with_name("make-book-video.py"))
assert spec and spec.loader
mbv: Any = importlib.util.module_from_spec(spec)
spec.loader.exec_module(mbv)


def chapters(*starts: float) -> dict:
    return {"chapters": [{"number": i + 1, "start": s, "end": s + 10} for i, s in enumerate(starts)]}


class DescriptionTest(unittest.TestCase):
    def test_lists_every_chapter_with_chapter_one_at_zero(self):
        text = mbv.description("genesis", "Genesis", chapters(1.7, 283.4, 3725.9))
        self.assertTrue(text.startswith("The Book of Genesis, read aloud from the World English Bible"))
        self.assertTrue(text.endswith("Chapters\n0:00:00 Genesis 1\n0:04:43 Genesis 2\n1:02:05 Genesis 3"))

    def test_names_a_psalm_in_the_singular(self):
        text = mbv.description("psalms", "Psalms", chapters(0, 50))
        self.assertIn("The Book of Psalms,", text)
        self.assertIn("0:00:50 Psalm 2", text)
        self.assertNotIn("Psalms 2", text)

    def test_reads_the_chapters_meta_layout_exodus_uses(self):
        manifest = {"chapters": 2, "chapters_meta": [{"chapter": 2, "start": 160.2}, {"chapter": 1, "start": 0}]}
        self.assertTrue(mbv.description("exodus", "Exodus", manifest).endswith("0:00:00 Exodus 1\n0:02:40 Exodus 2"))

    def test_one_chapter_book_gets_one_line(self):
        self.assertTrue(mbv.description("obadiah", "Obadiah", chapters(1.5)).endswith("Chapters\n0:00:00 Obadiah 1"))

    def test_refuses_no_chapters_and_over_long_descriptions(self):
        with self.assertRaises(ValueError):
            mbv.description("genesis", "Genesis", {"chapters": []})
        with self.assertRaises(ValueError):
            mbv.description("psalms", "Psalms", chapters(*range(0, 300 * 60, 60)))

    def test_psalms_150_chapters_fit_youtube(self):
        self.assertLess(len(mbv.description("psalms", "Psalms", chapters(*range(0, 150 * 100, 100)))), 5000)

    def test_matches_the_genesis_description_already_published(self):
        """Same output as the hand-made Genesis description, for the same chapter times."""
        published = Path(__file__).resolve().parent / "data" / "genesis-youtube.txt"
        manifest = Path(__file__).resolve().parent / "data" / "genesis-web-chapters.json"
        if not (published.exists() and manifest.exists()):
            self.skipTest("Genesis fixtures not present")
        self.assertEqual(mbv.description("genesis", "Genesis", json.loads(manifest.read_text())), published.read_text())


class DescriptionLimitTest(unittest.TestCase):
    def test_limit_counts_bytes_not_characters(self):
        old = mbv.YOUTUBE_DESCRIPTION_LIMIT
        text = mbv.description("genesis", "Genesis", chapters(0))
        self.addCleanup(setattr, mbv, "YOUTUBE_DESCRIPTION_LIMIT", old)
        mbv.YOUTUBE_DESCRIPTION_LIMIT = len(text)  # fits in characters, not in bytes
        with self.assertRaisesRegex(ValueError, "bytes"):
            mbv.description("genesis", "Genesis", chapters(0))


class Headers(dict):
    pass


class FakeResponse:
    def __init__(self, body: bytes, etag: str):
        self.body, self.headers = body, Headers({"ETag": etag})

    def __enter__(self):
        return self

    def __exit__(self, *a):
        return False

    def read(self, n=-1):
        body, self.body = self.body, b""
        return body


class FetchTest(unittest.TestCase):
    def setUp(self):
        self.published = {"body": b"v1", "etag": '"1"'}
        self.gets = 0
        real = mbv.urlopen
        self.addCleanup(setattr, mbv, "urlopen", real)

        def fake(url, method="GET"):
            if method == "GET":
                self.gets += 1
            return FakeResponse(self.published["body"] if method == "GET" else b"", self.published["etag"])
        mbv.urlopen = fake
        d = tempfile.TemporaryDirectory()
        self.addCleanup(d.cleanup)
        self.dest = Path(d.name) / "genesis-web.mp3"

    def test_reuses_an_unchanged_download(self):
        mbv.fetch("u", self.dest)
        mbv.fetch("u", self.dest)
        self.assertEqual((self.gets, self.dest.read_bytes()), (1, b"v1"))

    def test_downloads_again_after_a_re_release(self):
        mbv.fetch("u", self.dest)
        self.published.update(body=b"v2", etag='"2"')
        mbv.fetch("u", self.dest)
        self.assertEqual((self.gets, self.dest.read_bytes()), (2, b"v2"))


class CatalogTest(unittest.TestCase):
    def test_reads_released_books_from_catalog_json(self):
        catalog = {"version": 1, "books": [
            {"slug": "genesis", "name": "Genesis", "status": "available"},
            {"slug": "tobit", "name": "Tobit", "status": "coming-soon"},
        ]}
        self.assertEqual([b["slug"] for b in mbv.released_books(catalog)], ["genesis"])


class FfmpegCommandTest(unittest.TestCase):
    def test_builds_to_spotifys_video_spec(self):
        cmd = mbv.ffmpeg_command(Path("a.jpg"), Path("b.mp3"), Path("c.mp4"), 13220.048)
        joined = " ".join(cmd)
        for part in ("-loop 1 -framerate 24 -t 13220.048 -i a.jpg", "-i b.mp3", "-c:v libx264", "-tune stillimage",
                     "-bf 0", "format=yuv420p", "out_color_matrix=bt709",
                     "setparams=color_primaries=bt709:color_trc=bt709:colorspace=bt709:range=tv", "-colorspace bt709", "-color_range tv",
                     "-c:a aac -b:a 128k -ac 1", "-use_editlist 0", "-movflags +faststart", "-shortest"):
            self.assertIn(part, joined)
        self.assertEqual(cmd[-1], "c.mp4")


def box(name: str, payload: bytes = b"") -> bytes:
    return struct.pack(">I", 8 + len(payload)) + name.encode() + payload


class MovieHeaderFirstTest(unittest.TestCase):
    def write(self, data: bytes) -> Path:
        f = tempfile.NamedTemporaryFile(suffix=".mp4", delete=False)
        f.write(data)
        f.close()
        self.addCleanup(Path(f.name).unlink)
        return Path(f.name)

    def test_faststart_has_moov_before_mdat(self):
        self.assertTrue(mbv.movie_header_first(self.write(box("ftyp", b"isom") + box("moov") + box("mdat", b"x" * 32))))

    def test_moov_at_the_end_is_not_faststart(self):
        self.assertFalse(mbv.movie_header_first(self.write(box("ftyp", b"isom") + box("mdat", b"x" * 32) + box("moov"))))

    def test_no_moov(self):
        self.assertFalse(mbv.movie_header_first(self.write(box("ftyp", b"isom") + box("mdat"))))

    def test_whole_file_is_complete(self):
        self.assertTrue(mbv.complete(self.write(box("ftyp", b"isom") + box("moov") + box("mdat", b"x" * 32))))

    def test_mdat_cut_short_is_not_complete(self):
        self.assertFalse(mbv.complete(self.write((box("ftyp", b"isom") + box("moov") + box("mdat", b"x" * 32))[:-10])))

    def test_stray_bytes_after_the_last_box_are_not_complete(self):
        self.assertFalse(mbv.complete(self.write(box("ftyp", b"isom") + box("moov") + b"\0\0")))


@unittest.skipUnless(shutil.which("ffmpeg") and shutil.which("ffprobe"), "needs ffmpeg")
class RenderTest(unittest.TestCase):
    def test_renders_a_checked_faststart_video(self):
        with tempfile.TemporaryDirectory() as d:
            tmp = Path(d)
            art, audio, out = tmp / "a.jpg", tmp / "a.mp3", tmp / "a.mp4"
            subprocess.run(["ffmpeg", "-v", "error", "-f", "lavfi", "-i", "color=c=beige:s=1920x1080", "-frames:v", "1", str(art)], check=True)
            subprocess.run(["ffmpeg", "-v", "error", "-f", "lavfi", "-i", "sine=frequency=440:duration=3", "-ac", "1", str(audio)], check=True)
            # A JPEG, like the book art: it decodes as full-range bt470bg.
            subprocess.run(mbv.ffmpeg_command(art, audio, out, 3.0), check=True)
            self.assertEqual(mbv.check_video(out, audio), [])
            self.assertTrue(mbv.movie_header_first(out))
            self.assertFalse(mbv.has_edit_list(out))

    def test_check_flags_the_old_recipe(self):
        """The first Genesis render (edit list, video 2.3 s past the audio,
        full-range colour) is what Spotify refused; the check must catch it."""
        with tempfile.TemporaryDirectory() as d:
            tmp = Path(d)
            art, audio, out = tmp / "a.jpg", tmp / "a.mp3", tmp / "a.mp4"
            subprocess.run(["ffmpeg", "-v", "error", "-f", "lavfi", "-i", "color=c=beige:s=1920x1080", "-frames:v", "1", str(art)], check=True)
            subprocess.run(["ffmpeg", "-v", "error", "-f", "lavfi", "-i", "sine=frequency=440:duration=3", "-ac", "1", str(audio)], check=True)
            subprocess.run(["ffmpeg", "-v", "error", "-y", "-loop", "1", "-framerate", "24", "-i", str(art), "-i", str(audio),
                            "-c:v", "libx264", "-tune", "stillimage", "-pix_fmt", "yuv420p", "-c:a", "aac",
                            "-movflags", "+faststart", "-t", "5", str(out)], check=True)
            problems = " ".join(mbv.check_video(out, audio))
            self.assertIn("edit list", problems)
            self.assertIn("tracks differ", problems)
            self.assertIn("picture is", problems)


    def make_inputs(self, tmp: Path) -> tuple[Path, Path]:
        art_dir, audio_dir = tmp / "art", tmp / "audio"
        art_dir.mkdir()
        audio_dir.mkdir()
        subprocess.run(["ffmpeg", "-v", "error", "-f", "lavfi", "-i", "color=c=beige:s=1920x1080", "-frames:v", "1",
                        str(art_dir / "genesis.jpg")], check=True)
        subprocess.run(["ffmpeg", "-v", "error", "-f", "lavfi", "-i", "sine=frequency=440:duration=3", "-ac", "1",
                        str(audio_dir / "genesis-web.mp3")], check=True)
        (audio_dir / "genesis-web.json").write_text(json.dumps(chapters(0)))
        real = mbv.ART_DIR
        self.addCleanup(setattr, mbv, "ART_DIR", real)
        mbv.ART_DIR = art_dir
        return audio_dir, tmp / "out"

    def test_a_render_that_fails_its_checks_leaves_no_video(self):
        with tempfile.TemporaryDirectory() as d:
            audio_dir, out = self.make_inputs(Path(d))
            out.mkdir()
            real = mbv.check_video
            self.addCleanup(setattr, mbv, "check_video", real)
            mbv.check_video = lambda video, audio: ["broken"]
            with self.assertRaisesRegex(RuntimeError, "genesis: broken"):
                mbv.make({"slug": "genesis", "name": "Genesis"}, out, audio_dir, False)
            self.assertEqual(sorted(p.name for p in out.iterdir()), ["genesis-youtube.txt"])

    def test_skip_existing_re_renders_a_video_that_fails_its_checks(self):
        with tempfile.TemporaryDirectory() as d:
            audio_dir, out = self.make_inputs(Path(d))
            out.mkdir()
            (out / "genesis.mp4").write_bytes(b"not a video")
            mbv.make({"slug": "genesis", "name": "Genesis"}, out, audio_dir, True)
            self.assertEqual(mbv.check_video(out / "genesis.mp4", audio_dir / "genesis-web.mp3"), [])

    def test_skip_existing_re_renders_a_truncated_video(self):
        """A faststart file cut short still probes at full length (its moov is
        intact), so only the box walk notices the missing samples."""
        with tempfile.TemporaryDirectory() as d:
            audio_dir, out = self.make_inputs(Path(d))
            out.mkdir()
            audio = audio_dir / "genesis-web.mp3"
            mbv.make({"slug": "genesis", "name": "Genesis"}, out, audio_dir, False)
            video = out / "genesis.mp4"
            whole = video.stat().st_size
            with video.open("r+b") as f:
                f.truncate(whole // 2)
            self.assertIn("cut short", " ".join(mbv.check_video(video, audio)))
            mbv.make({"slug": "genesis", "name": "Genesis"}, out, audio_dir, True)
            self.assertEqual(video.stat().st_size, whole)
            self.assertEqual(mbv.check_video(video, audio), [])


if __name__ == "__main__":
    unittest.main()
