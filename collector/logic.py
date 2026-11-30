import math
from datetime import date, timedelta

GROUP_RATIO = 1.25
WEIGHTS = {"cover": 30, "drop": 25, "accel": 20, "gap": 15, "event": 10}

COND_RANK = {"Mint": 0, "Near Mint": 1, "Slightly Played": 2, "Moderately Played": 3,
             "Played": 4, "Heavily Played": 5, "Poor": 6}


def _ph(p):
    return p.get("properties_hash", {})


def _rank(p):
    return COND_RANK.get(_ph(p).get("condition"), 6)


def clean(p):
    return not p.get("graded") and not _ph(p).get("signed") and not _ph(p).get("altered")


def is_zero(p):
    return bool(p["user"].get("can_sell_via_hub"))


def _cents(p):
    return p["price"]["cents"]


def ref_price(listings):
    prices = [_cents(p) for p in listings
              if clean(p) and is_zero(p) and _ph(p).get("mtg_language") == "en" and _rank(p) <= 1]
    return min(prices, default=None)


def deal_threshold(price_eur):
    if price_eur <= 2:
        return 0.37
    if price_eur >= 50:
        return 0.15
    return 0.37 - 0.22 * math.log(price_eur / 2) / math.log(25)


def find_deal(listings):
    pool = [p for p in listings if clean(p) and is_zero(p) and _cents(p) >= 50]
    if not pool:
        return None
    c = min(pool, key=_cents)
    others = [p for p in pool if p["id"] != c["id"]]
    same = [p for p in others if _ph(p).get("mtg_language") == _ph(c).get("mtg_language")]
    rest = same or others
    if not rest:
        return None
    n = min(rest, key=_cents)
    saving = _cents(n) - _cents(c)
    discount = 1 - _cents(c) / _cents(n)
    if saving < 200 or discount < deal_threshold(_cents(c) / 100):
        return None
    return {"product_id": c["id"], "price": _cents(c), "next_price": _cents(n),
            "saving": saving, "discount": discount, "lang": _ph(c).get("mtg_language"),
            "condition": _ph(c).get("condition"), "next_condition": _ph(n).get("condition"),
            "cond_warning": _rank(c) >= 3 and _rank(c) > _rank(n),
            "country": c["user"].get("country_code"), "one_day": c["user"].get("one_day_ready", False)}


def estimate_sales(prev, curr):
    if not prev:
        return 0
    sold = sum(max(0, q - curr[i]) for i, q in prev.items() if i in curr)
    gone = sum(q for i, q in prev.items() if i not in curr)
    return sold + 0.5 * gone


def group_variants(variants):
    by = {}
    for v in variants:
        if v["price"] is not None:
            by.setdefault((v["name"], v["foil"]), []).append(v)
    out = []
    for vs in by.values():
        vs.sort(key=lambda v: v["price"])
        cur = [vs[0]]
        for v in vs[1:]:
            if v["price"] / cur[-1]["price"] > GROUP_RATIO:
                out.append(cur)
                cur = []
            cur.append(v)
        out.append(cur)
    return out


def group_series(members_hist):
    by = {}
    for hist in members_hist:
        for row in hist:
            by.setdefault(row[0], []).append(row)
    out = []
    for d in sorted(by):
        rows = by[d]
        priced = [r for r in rows if r[1] is not None]
        low = min(priced, key=lambda r: r[1]) if priced else None
        out.append([d, low[1] if low else None, low[2] if low else None,
                    sum(r[3] for r in rows), sum(r[4] for r in rows)])
    return out


def _clamp(x):
    return max(0.0, min(1.0, x))


def risk_score(series, events, today):
    if len(series) < 3:
        return None
    last7, last30 = series[-7:], series[-30:]
    mean7 = sum(r[4] for r in last7) / len(last7)
    mean30 = sum(r[4] for r in last30) / len(last30)
    _, price, cm, stock, _ = series[-1]
    s_cover = _clamp((60 - stock / mean7) / 60) if mean7 > 0 else 0
    first = last7[0][3]
    s_drop = _clamp((first - stock) / first / 0.5) if first else 0
    s_accel = _clamp((mean7 / mean30 - 1) / 2) if mean30 > 0 else 0
    s_gap = _clamp(cm / price - 1) if cm is not None and price else 0
    since = (date.fromisoformat(today) - timedelta(days=30)).isoformat()
    types = {e["type"] for e in events if e["date"] >= since}
    s_event = 1 if types & {"unban", "legal"} else -1 if "reprint" in types else 0
    s = {"cover": s_cover, "drop": s_drop, "accel": s_accel, "gap": s_gap, "event": s_event}
    return round(max(0, min(100, sum(WEIGHTS[k] * s[k] for k in WEIGHTS))))


TRACKED_FORMATS = ["standard", "pioneer", "modern", "legacy", "vintage", "pauper", "commander", "premodern"]


def diff_events(prev, curr, today):
    if not prev:
        return []
    out = []
    for name, c in curr.items():
        if name not in prev:
            continue
        p = prev[name]
        for fmt in TRACKED_FORMATS:
            old, new = p["leg"].get(fmt, "not_legal"), c["leg"].get(fmt, "not_legal")
            if old in ("legal", "restricted") and new == "banned":
                t = "ban"
            elif old == "banned" and new in ("legal", "restricted"):
                t = "unban"
            elif old == "not_legal" and new == "legal":
                t = "legal"
            else:
                continue
            out.append({"date": today, "type": t, "name": name, "format": fmt})
        for code in set(c["sets"]) - set(p["sets"]):
            out.append({"date": today, "type": "reprint", "name": name, "set": code})
    return sorted(out, key=lambda e: (e["type"], e["name"], e.get("format") or e.get("set")))
