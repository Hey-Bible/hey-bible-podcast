#!/usr/bin/env python3
"""Release compiled book: upload to Cloudflare R2, patch web data, commit."""

import json
import os
import subprocess
import sys
from datetime import datetime
from pathlib import Path

sys.path.insert(0, str(Path(__file__).parent))
from bible_data import BOOK_ORDER
import catalog
import r2

# Paths
BASE_DIR = Path(__file__).parent.parent
INTERMEDIATE_DIR = BASE_DIR / "intermediate"
STATE_FILE = BASE_DIR / "state" / "progress.json"
WEB_DATA_DIR = BASE_DIR / "web" / "src" / "data"
BOOKS_JSON_FILE = WEB_DATA_DIR / "books.json"


def load_progress():
    if STATE_FILE.exists():
        with open(STATE_FILE) as f:
            return json.load(f)
    return {"book": "genesis", "chapter": 1, "verse": 1, "released_books": []}


def save_progress(progress):
    STATE_FILE.parent.mkdir(parents=True, exist_ok=True)
    with open(STATE_FILE, "w") as f:
        json.dump(progress, f, indent=2)


def get_book_title(book: str) -> str:
    return book.replace("-", " ").title()


def get_next_book(book: str) -> str | None:
    try:
        idx = BOOK_ORDER.index(book)
        if idx < len(BOOK_ORDER) - 1:
            return BOOK_ORDER[idx + 1]
    except ValueError:
        pass
    return None


def update_book_metadata(book: str, status: str, release_tag: str | None, release_size: int | None, pub_date: str | None = None):
    """Update a book's status, release tag, size, and stable pubDate in books.json."""
    if not BOOKS_JSON_FILE.exists():
        print(f"  Error: {BOOKS_JSON_FILE} not found")
        return

    with open(BOOKS_JSON_FILE) as f:
        books = json.load(f)

    for b in books:
        if b["slug"] == book:
            b["status"] = status
            b["releaseTag"] = release_tag
            b["releaseSize"] = release_size
            # Stamp pubDate once; never overwrite an existing stamp (analytics / client identity)
            if pub_date and not b.get("pubDate"):
                b["pubDate"] = pub_date
            if status == "available":
                b.pop("progress", None)
            break

    with open(BOOKS_JSON_FILE, "w") as f:
        json.dump(books, f, indent=2)
        f.write("\n")

    print(f"  ✓ Updated {book} status to '{status}'")


def release_book(book: str) -> bool:
    """Upload to R2, then patch books.json."""
    print(f"\nReleasing book: {book.title()}")
    print("=" * 60)

    mp3_file = INTERMEDIATE_DIR / f"{book}-web.mp3"
    json_file = INTERMEDIATE_DIR / f"{book}-web.json"

    if not mp3_file.exists():
        print(f"  Error: Intermediate file not found: {mp3_file}")
        print(f"  Run compile-book.py first on the 25th!")
        return False

    if not r2.upload(mp3_file, json_file):
        return False

    release_tag = f"{book}-{datetime.now().strftime('%Y-%m')}"
    release_size = mp3_file.stat().st_size
    # RFC 2822 UTC — stamped once at first release
    pub_date = datetime.utcnow().strftime("%a, %d %b %Y %H:%M:%S GMT")
    update_book_metadata(book, "available", release_tag, release_size, pub_date=pub_date)

    # The app reads catalog.json to know which books it can play.
    catalog_file = INTERMEDIATE_DIR / catalog.CATALOG_KEY
    catalog.write_catalog(BOOKS_JSON_FILE, catalog_file)
    if not r2.upload_catalog(catalog_file):
        print("  Warning: catalog.json upload failed; run scripts/publish-catalog.py")

    return True


def git_commit_release(book: str) -> bool:
    try:
        os.chdir(BASE_DIR)
        subprocess.run(["git", "add", "-A"], check=True, capture_output=True)

        result = subprocess.run(
            ["git", "diff", "--cached", "--quiet"],
            capture_output=True,
        )

        if result.returncode != 0:
            commit_msg = f"Release: {get_book_title(book)}"
            subprocess.run(
                ["git", "commit", "-m", commit_msg],
                check=True, capture_output=True,
            )
            subprocess.run(
                ["git", "push", "origin", "master"],
                check=True, capture_output=True,
            )
            print(f"  Committed and pushed: {commit_msg}")
            # Full monorepo is multi‑GB (verse/chapter audio); CF times out cloning it.
            # Keep a tiny branch with only web/ for the Workers build.
            sync = BASE_DIR / "scripts" / "sync-cf-deploy-web.sh"
            if sync.exists():
                try:
                    subprocess.run(
                        ["bash", str(sync), f"deploy: web after Release {get_book_title(book)}"],
                        check=False,
                        capture_output=True,
                        text=True,
                        timeout=180,
                    )
                    print("  Synced cf-deploy-web branch for Cloudflare")
                except Exception as se:
                    print(f"  Warning: cf-deploy-web sync failed: {se}")
            return True
    except Exception as e:
        print(f"  Git error: {e}")
        return False

    return False


def advance_released_books(progress, released_book: str):
    """Add book to released_books without changing the current generation position."""
    if "released_books" not in progress:
        progress["released_books"] = []
    if released_book not in progress["released_books"]:
        progress["released_books"].append(released_book)
        save_progress(progress)
        print(f"\n✓ Added '{released_book.title()}' to released books.")
    else:
        print(f"\nBook '{released_book.title()}' was already released.")


def find_compiled_unreleased_book(released_books):
    """Find the earliest book that has been compiled but not released"""
    for book in BOOK_ORDER:
        if book in released_books:
            continue
        mp3_file = INTERMEDIATE_DIR / f"{book}-web.mp3"
        json_file = INTERMEDIATE_DIR / f"{book}-web.json"
        if mp3_file.exists() and json_file.exists():
            return book
    return None


def main():
    print("=" * 60)
    print("WEB Bible Book Release")
    print("=" * 60)
    print()

    progress = load_progress()
    current_book = progress["book"]
    released_books = progress.get("released_books", [])

    print(f"Current book (in generation): {current_book.title()}")
    print(f"Previously released: {len(released_books)} books")
    if released_books:
        print(f"  {', '.join(b.title() for b in released_books)}")
    print()

    # Find compiled-but-unreleased books (may be earlier than current generation)
    book_to_release = find_compiled_unreleased_book(released_books)

    if not book_to_release:
        print("No compiled books ready for release.")
        print(f"The current book '{current_book.title()}' may not be complete yet,")
        print("or compile-book.py hasn't run on any completed books.")
        return

    # Warn if releasing a book that's not the current generation book
    if book_to_release != current_book:
        print(f"Note: Releasing '{book_to_release.title()}' (compiled) rather than")
        print(f"      '{current_book.title()}' (current generation book — not yet complete).")
        print()

    if book_to_release in released_books:
        print(f"Book '{book_to_release.title()}' is already released.")
        return

    if release_book(book_to_release):
        print()
        print("Committing release...")
        git_commit_release(book_to_release)

        print()
        print("Recording release...")
        advance_released_books(progress, book_to_release)

        print()
        print("=" * 60)
        print(f"✓ SUCCESSFULLY RELEASED: {get_book_title(book_to_release)}")
        print("=" * 60)
        r2.print_review_links(book_to_release, include_site=True)
    else:
        print(f"\n✗ Failed to release book '{book_to_release}'")
        sys.exit(1)


if __name__ == "__main__":
    main()
