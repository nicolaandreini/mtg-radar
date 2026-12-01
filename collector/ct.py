"""CardTrader v2 client. Token only from env CARDTRADER_TOKEN."""
import http.client
import json
import os
import threading
import time
import urllib.error
import urllib.parse
import urllib.request

BASE = "https://api.cardtrader.com/api/v2"
MIN_GAP = 0.125  # <= 8 req/s
TRIES = 5
TIMEOUT = 120

_lock = threading.Lock()
_last = 0.0


def _throttle():
    # ponytail: lock held while sleeping; serialises request starts globally, fine at 8 req/s
    global _last
    with _lock:
        wait = _last + MIN_GAP - time.monotonic()
        if wait > 0:
            time.sleep(wait)
        _last = time.monotonic()


def get(path, **params):
    token = os.environ.get("CARDTRADER_TOKEN", "").strip()
    if not token:
        raise RuntimeError("CARDTRADER_TOKEN not set")
    url = BASE + path + ("?" + urllib.parse.urlencode(params) if params else "")
    err = None
    for _ in range(TRIES):
        _throttle()
        req = urllib.request.Request(url, headers={"Authorization": "Bearer " + token})
        try:
            with urllib.request.urlopen(req, timeout=TIMEOUT) as r:
                return json.load(r)
        except urllib.error.HTTPError as e:
            if e.code not in (429, 500, 502, 503, 504):
                raise RuntimeError(f"CardTrader GET {path} -> HTTP {e.code}") from None
            err = e
            delay = 2 if e.code == 429 else 5
            if e.code == 503:
                try:
                    delay = float(e.headers.get("Retry-After", 5))
                except ValueError:
                    pass
            time.sleep(delay)
        except (urllib.error.URLError, http.client.HTTPException, OSError, json.JSONDecodeError) as e:
            # network, timeout, IncompleteRead, truncated JSON
            err = e
            time.sleep(2)
    raise RuntimeError(f"CardTrader GET {path} failed after {TRIES} tries: {err}")


def magic_expansions():
    return [e for e in get("/expansions") if e["game_id"] == 1]


def single_card_category_id():
    for c in get("/categories", game_id=1):
        if c["name"] == "Magic Single Card":
            return c["id"]
    raise RuntimeError("category 'Magic Single Card' not found")


def blueprints(exp_id):
    return get("/blueprints/export", expansion_id=exp_id)


def products(exp_id):
    """Per-expansion feed: a cached copy that lags (sold listings stay for hours)."""
    return get("/marketplace/products", expansion_id=exp_id)


def blueprint_products(bp):
    """Per-card feed: live."""
    return get("/marketplace/products", blueprint_id=bp)
