"""Tests for catalog.py. Run with: python3 -m unittest discover -s scripts -p 'test_*.py'"""

import json
import sys
import tempfile
import unittest
from datetime import datetime, timezone
from pathlib import Path

sys.path.insert(0, str(Path(__file__).parent))
import catalog

BOOKS = [
    {"slug": "habakkuk", "name": "Habakkuk", "testament": "old", "chapters": 3,
     "status": "available", "releaseSize": 1234},
    {"slug": "zephaniah", "name": "Zephaniah", "testament": "old", "chapters": 3,
     "status": "coming-soon", "releaseSize": None},
]
NOW = datetime(2026, 11, 30, 12, 0, tzinfo=timezone.utc)


class BuildCatalogTest(unittest.TestCase):
    def test_available_book_has_audio_and_chapter_urls(self):
        book = catalog.build_catalog(BOOKS, now=NOW)["books"][0]
        self.assertEqual(book["status"], "available")
        self.assertEqual(book["audioUrl"], "https://audio.heybible.org/habakkuk-web.mp3")
        self.assertEqual(book["chaptersUrl"], "https://audio.heybible.org/habakkuk-web.json")
        self.assertEqual(book["sizeBytes"], 1234)
        self.assertEqual(book["chapters"], 3)

    def test_unreleased_book_is_listed_without_audio(self):
        book = catalog.build_catalog(BOOKS, now=NOW)["books"][1]
        self.assertEqual(book["status"], "coming-soon")
        self.assertIsNone(book["audioUrl"])
        self.assertIsNone(book["chaptersUrl"])
        self.assertIsNone(book["sizeBytes"])

    def test_keeps_bible_order_and_header(self):
        data = catalog.build_catalog(BOOKS, now=NOW)
        self.assertEqual([b["slug"] for b in data["books"]], ["habakkuk", "zephaniah"])
        self.assertEqual(data["version"], 1)
        self.assertEqual(data["updatedAt"], "2026-11-30T12:00:00Z")
        self.assertEqual(data["translation"], "WEB")

    def test_every_book_has_art(self):
        for book in catalog.build_catalog(BOOKS, now=NOW)["books"]:
            self.assertEqual(
                book["artUrl"], f"https://podcast.heybible.org/book-art/{book['slug']}-square.jpg"
            )

    def test_write_catalog_round_trips(self):
        with tempfile.TemporaryDirectory() as tmp:
            src = Path(tmp) / "books.json"
            out = Path(tmp) / "out" / "catalog.json"
            src.write_text(json.dumps(BOOKS))
            catalog.write_catalog(src, out, now=NOW)
            self.assertEqual(json.loads(out.read_text()), catalog.build_catalog(BOOKS, now=NOW))

    def test_real_books_json_has_all_66_books(self):
        books_json = Path(__file__).parent.parent / "web" / "src" / "data" / "books.json"
        data = catalog.build_catalog(json.loads(books_json.read_text()), now=NOW)
        self.assertEqual(len(data["books"]), 66)
        self.assertEqual(data["books"][0]["slug"], "genesis")
        self.assertEqual(data["books"][-1]["slug"], "revelation")


if __name__ == "__main__":
    unittest.main()
