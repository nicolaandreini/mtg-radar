"""MTGGoldfish format staples (no auth): share of decks and average copies of the ~150 most played cards per format."""
import html
import json
import os
import re
import sys
import time
import urllib.request

HEADERS = {"User-Agent": "mtg-radar/1.0"}
FORMATS = ["standard", "pioneer", "modern", "legacy", "vintage", "pauper"]  # premodern: empty on Goldfish
PAGES = ["all", "creatures", "spells", "lands"]  # top 50 each
URL = "https://www.mtggoldfish.com/format-staples/{}/full/{}"
PAUSE = 1  # seconds between pages


def _get(url):
    with urllib.request.urlopen(urllib.request.Request(url, headers=HEADERS), timeout=60) as r:
        return r.read().decode("utf-8")


def key(name):
    """Front face, lower case: Scryfall/CardTrader 'Delver of Secrets // Insectile Aberration' = Goldfish 'Delver of Secrets'."""
    return name.split(" // ")[0].strip().lower()


def parse(page):
    """[(name, share of decks 0-1, average copies)] for each row of a staples table."""
    out = []
    for row in re.findall(r"<tr[^>]*>(.*?)</tr>", page, re.S):
        name = re.search(r'<a data-card-id="[^"]*"[^>]*>([^<]+)</a>', row)
        vals = re.findall(r"<td class='text-end'>\s*([\d.]+)(%?)\s*</td>", row)  # rank, share %, copies
        share = next((i for i, (_, pct) in enumerate(vals) if pct), None)
        if name and share is not None and share + 1 < len(vals):
            out.append((html.unescape(name.group(1)).strip(), float(vals[share][0]) / 100, float(vals[share + 1][0])))
    return out


def fetch_staples():
    """{key: {format: [share, copies]}}, highest values across a format's pages. Raises if any page fails or has no rows
    (a changed page must not replace good data with nothing)."""
    out = {}
    for fmt in FORMATS:
        for pg in PAGES:
            rows = parse(_get(URL.format(fmt, pg)))
            if not rows:
                raise ValueError(f"no rows: {fmt}/{pg}")
            for name, share, copies in rows:
                old = out.setdefault(key(name), {}).get(fmt)
                out[key(name)][fmt] = [max(share, old[0]), max(copies, old[1])] if old else [share, copies]
            time.sleep(PAUSE)
    return out


def daily(path, today):
    """Staples fetched once a day and kept in `path`; on failure yesterday's data (or {}) and a retry next run.
    ponytail: one blocked page keeps the whole file old forever; refresh per format if that ever happens."""
    prev = {}
    if os.path.exists(path):
        with open(path, encoding="utf-8") as f:
            prev = json.load(f)
    if prev.get("date") == today:
        return prev["cards"]
    try:
        cards = fetch_staples()
    except Exception as e:  # never log the error text
        print(f"goldfish failed: {type(e).__name__}", file=sys.stderr)
        return prev.get("cards", {})
    tmp = path + ".tmp"
    os.makedirs(os.path.dirname(path) or ".", exist_ok=True)
    with open(tmp, "w", encoding="utf-8") as f:
        json.dump({"date": today, "cards": cards}, f, separators=(",", ":"), ensure_ascii=False)
    os.replace(tmp, path)
    return cards
