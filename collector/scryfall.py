"""Scryfall client (no auth). Bulk file is streamed to disk and read line by line."""
import gzip
import json
import os
import shutil
import urllib.request
from datetime import date

HEADERS = {"User-Agent": "mtg-radar/1.0", "Accept": "application/json"}
SKIP_TYPES = {"token", "memorabilia", "minigame", "alchemy"}


def _open(url):
    return urllib.request.urlopen(urllib.request.Request(url, headers=HEADERS), timeout=120)


def _get(url):
    with _open(url) as r:
        return json.load(r)


def _fresh(path):
    return os.path.exists(path) and date.fromtimestamp(os.path.getmtime(path)) == date.today()


def iter_default_cards(path):
    if not _fresh(path):
        meta = _get("https://api.scryfall.com/bulk-data/default-cards")
        # Scryfall now serves only a gzipped JSONL (jsonl_download_uri); older API gave download_uri
        uri = meta.get("download_uri") or meta["jsonl_download_uri"]
        os.makedirs(os.path.dirname(path) or ".", exist_ok=True)
        tmp = path + ".tmp"
        with _open(uri) as r, open(tmp, "wb") as f:
            shutil.copyfileobj(gzip.GzipFile(fileobj=r) if uri.endswith(".gz") else r, f, 1 << 20)
        os.replace(tmp, path)
    with open(path, encoding="utf-8") as f:
        for line in f:
            line = line.strip().rstrip(",")
            if line and line not in ("[", "]"):
                yield json.loads(line)


def upcoming_sets(today):
    return [
        {k: s[k] for k in ("code", "name", "released_at", "set_type")}
        for s in _get("https://api.scryfall.com/sets")["data"]
        if s.get("released_at") and s["released_at"] > today and s["set_type"] not in SKIP_TYPES
    ]
