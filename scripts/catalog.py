"""The audiobook catalog the Hey Bible app reads.

The app has no copy of web/src/data/books.json (it only exists inside the
podcast site's build), so every release also uploads catalog.json next to the
book audio on R2: https://audio.heybible.org/catalog.json. The app fetches it
to learn which books it can play, where each book's audio and chapter times
live, and which books are still coming.
"""

import json
from datetime import datetime, timezone
from pathlib import Path

AUDIO_BASE = "https://audio.heybible.org"
SITE_BASE = "https://podcast.heybible.org"
CATALOG_KEY = "catalog.json"
CATALOG_VERSION = 1


def build_catalog(books: list[dict], now: datetime | None = None) -> dict:
    """Turn books.json entries into the catalog the app reads.

    Every book is listed in Bible order so the app can show the ones still to
    come. Only available books get audio and chapter-time URLs.
    """
    now = now or datetime.now(timezone.utc)
    entries = []
    for book in books:
        slug = book["slug"]
        available = book.get("status") == "available"
        entries.append(
            {
                "slug": slug,
                "name": book["name"],
                "testament": book.get("testament"),
                "chapters": book.get("chapters"),
                "status": "available" if available else "coming-soon",
                "audioUrl": f"{AUDIO_BASE}/{slug}-web.mp3" if available else None,
                "chaptersUrl": f"{AUDIO_BASE}/{slug}-web.json" if available else None,
                "sizeBytes": book.get("releaseSize") if available else None,
                "artUrl": f"{SITE_BASE}/book-art/{slug}-square.jpg",
            }
        )
    return {
        "version": CATALOG_VERSION,
        "updatedAt": now.strftime("%Y-%m-%dT%H:%M:%SZ"),
        "translation": "WEB",
        "reader": "Bill",
        "books": entries,
    }


def write_catalog(books_json: Path, out_path: Path, now: datetime | None = None) -> dict:
    """Read books.json and write catalog.json. Returns the catalog."""
    books = json.loads(books_json.read_text())
    catalog = build_catalog(books, now=now)
    out_path.parent.mkdir(parents=True, exist_ok=True)
    out_path.write_text(json.dumps(catalog, indent=2) + "\n")
    return catalog
