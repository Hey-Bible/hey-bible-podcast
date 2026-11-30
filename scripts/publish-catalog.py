#!/usr/bin/env python3
"""Build catalog.json from web/src/data/books.json and upload it to R2.

release-book.py does this after every release. Run it by hand to refresh the
catalog without releasing a book, or with --dry-run to only write the file to
intermediate/catalog.json.
"""

import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).parent))
import catalog
import r2

BASE_DIR = Path(__file__).parent.parent
BOOKS_JSON_FILE = BASE_DIR / "web" / "src" / "data" / "books.json"
OUT_FILE = BASE_DIR / "intermediate" / catalog.CATALOG_KEY


def main() -> int:
    data = catalog.write_catalog(BOOKS_JSON_FILE, OUT_FILE)
    available = sum(1 for b in data["books"] if b["status"] == "available")
    print(f"Wrote {OUT_FILE} ({available} of {len(data['books'])} books available)")
    if "--dry-run" in sys.argv:
        return 0
    return 0 if r2.upload_catalog(OUT_FILE) else 1


if __name__ == "__main__":
    sys.exit(main())
