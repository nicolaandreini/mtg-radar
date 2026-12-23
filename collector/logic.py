import math
from datetime import date, timedelta

GROUP_RATIO = 1.25
WEIGHTS = {"cover": 25, "drop": 25, "accel": 20, "gap": 10, "event": 10, "demand": 10}
MIN_STOCK = 20  # max group stock over 7 days: below it one sale looks like a spike (site filter starts at the same value)
REF = "share_code=nicolaninoandreini"


def with_ref(url):
    """Same rule as site/ref.js: ?share_code=... or &share_code=..., before any #fragment."""
    base, hash_, frag = url.partition("#")
    return base + ("&" if "?" in base else "?") + REF + hash_ + frag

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


# ponytail: a real overnight spike above 10x CM avg7 and 20 euro over it would be dropped too; CM avg7 lags, so keep the bar high
PLACEHOLDER_X = 10
PLACEHOLDER_MIN = 2000  # cents over CM


def is_placeholder(price, cm):
    """A listing at e.g. 18.393 euro on a 1 euro card is a seller's placeholder, not a price (needs a Cardmarket price)."""
    return bool(price and cm) and price > PLACEHOLDER_X * cm and price - cm > PLACEHOLDER_MIN


def drop_placeholders(history):
    """History rows [date, price, cm, stock, sales] saved before the placeholder check: placeholder price -> None."""
    for rows in history.values():
        for x in rows:
            if is_placeholder(x[1], x[2]):
                x[1] = None


def ref_price(listings, cm=None):
    prices = [_cents(p) for p in listings
              if clean(p) and is_zero(p) and _ph(p).get("mtg_language") == "en" and _rank(p) <= 1
              and not is_placeholder(_cents(p), cm)]
    return min(prices, default=None)


def deal_threshold(price_eur):
    if price_eur <= 2:
        return 0.37
    if price_eur >= 50:
        return 0.15
    return 0.37 - 0.22 * math.log(price_eur / 2) / math.log(25)


MIN_COPIES = 10   # Zero copies in the compared pool: thin pools make random prices look like deals, unless Cardmarket confirms the price
MIN_COPIES_SEALED = 3  # sealed products have far fewer copies listed
OUTLIER = 3       # next price above OUTLIER x Cardmarket avg7 = placeholder price, not a real comparison
CHEAP = {"floor": 10, "ceil": 200, "min_saving": 30}  # "Sotto 2 euro" page: 0,10-1,99 euro, at least 0,30 euro saved


def find_deal(listings, langs=None, cm=None, min_copies=MIN_COPIES, conds=None, floor=50, ceil=None, min_saving=200):
    """Cheapest Zero listing vs the next Zero listing among languages `langs` and conditions `conds` (None = all)."""
    pool = [p for p in listings if clean(p) and is_zero(p)
            and (langs is None or _ph(p).get("mtg_language") in langs)
            and (conds is None or _ph(p).get("condition") in conds)]
    copies = sum(p["quantity"] for p in pool)
    c = min(pool, key=lambda p: (_cents(p), _rank(p)), default=None)
    n = min((p for p in pool if _cents(p) > _cents(c)), key=_cents, default=None)  # two copies at the same low price: both are deals
    if n is None or (copies < min_copies and not (cm and _cents(c) <= cm)):
        return None
    if cm and _cents(n) > OUTLIER * cm:
        return None
    saving = _cents(n) - _cents(c)
    discount = 1 - _cents(c) / _cents(n)
    # cheapest under the floor (0,50) = no deal, but cheaper copies still count: they make the next one no bargain
    if _cents(c) < floor or (ceil and _cents(c) >= ceil) or saving < min_saving or discount < deal_threshold(_cents(n) / 100):
        return None
    return {"product_id": c["id"], "price": _cents(c), "qty": c["quantity"], "next_price": _cents(n),
            "saving": saving, "discount": discount, "lang": _ph(c).get("mtg_language"), "copies": copies,
            "condition": _ph(c).get("condition"), "next_condition": _ph(n).get("condition"),
            "cond_warning": _rank(c) >= 3 and _rank(c) > _rank(n),
            "country": c["user"].get("country_code"), "one_day": c["user"].get("one_day_ready", False)}


# condition filters offered on the site; the default is nm-sp-mp
COND_PROFILES = {"nm": {"Mint", "Near Mint"}, "nm-sp": {"Mint", "Near Mint", "Slightly Played"},
                 "nm-sp-mp": {"Mint", "Near Mint", "Slightly Played", "Moderately Played"}, "all": None}


def lang_profiles(listings):
    """Language filters offered on the site: all, en+it, and each language present."""
    present = sorted({_ph(p).get("mtg_language") for p in listings if is_zero(p)} - {None})
    return {"all": None, "en+it": {"en", "it"}, **{l: {l} for l in present}}


def change7(vals, n=7):
    """Relative change from the oldest to the newest of the last n non-None values (n=2: last day); None if not computable."""
    v = [x for x in vals if x is not None][-n:]
    return round((v[-1] - v[0]) / v[0], 4) if len(v) >= 2 and v[0] else None


PRICE_CUT = 0.9


def first_seen(prev, price, iso):
    """[first seen, price then] of a deal listing. prev: the saved pair, None if new. A cut of 10% or more makes it a new deal."""
    first, was = prev or (iso, price)
    return [iso, price] if was and price <= PRICE_CUT * was else [first, was or price]


def consensus(changes):
    """Change shared by most versions of a card: the median, and between the two middle values the one closer to 0.
    One version moving alone is not a spike (nor is the group's lowest price jumping when its cheapest version sells out)."""
    ch = sorted(c for c in changes if c is not None)
    return min(ch[(len(ch) - 1) // 2: len(ch) // 2 + 1], key=abs) if ch else None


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


def risk_score(series, events, today, edh=None, min_stock=MIN_STOCK):
    last7, last30 = series[-7:], series[-30:]
    if len(series) < 3 or max(r[3] for r in last7) < min_stock:
        return None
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
    s_demand = _clamp(1 - edh / 10000) if edh else 0  # EDHREC rank: 1 = most played in Commander
    s = {"cover": s_cover, "drop": s_drop, "accel": s_accel, "gap": s_gap, "event": s_event, "demand": s_demand}
    return round(max(0, min(100, sum(WEIGHTS[k] * s[k] for k in WEIGHTS))))


def market_risk(group, others, events, today, edh=None):
    """Risk of a group that holds without any one of its versions: a single printing selling out is not a spike.
    group / others: histories of the group's versions and of the card's other versions (same finish). A group with one
    version is checked against the others; a card with a single version on sale keeps its own score."""
    risk = risk_score(group_series(group), events, today, edh)
    if risk is None:
        return None
    on_sale = lambda hs: [h for h in hs if len(h) >= 3 and any(x[3] for x in h[-7:])]
    mine = on_sale(group)
    rests = [mine[:i] + mine[i + 1:] for i in range(len(mine))] if len(mine) > 1 else [on_sale(others)]
    return min([risk] + [risk_score(group_series(r), events, today, edh, min_stock=0) for r in rests if r])


# resale potential: a 30% share in Vintage (few players) is worth less than in Modern
FORMAT_WEIGHTS = {"modern": 1, "standard": 1, "pioneer": 0.8, "legacy": 0.8, "pauper": 0.6, "vintage": 0.4}
FULL_SHARE = 0.25  # share of decks that counts as fully played
FULL_SALES = 20    # estimated sales over 7 days that count as fully liquid


def resale_score(meta, edh, sales7):
    """0-100: how easily a card resells. meta {format: [share, copies]} (MTGGoldfish), edh = EDHREC rank,
    sales7 = estimated sales of its radar group (None: no group, e.g. under 0,30 euro)."""
    played = max([FORMAT_WEIGHTS.get(f, 0) * min(1, q / FULL_SHARE) for f, (q, _) in (meta or {}).items()]
                 + [_clamp(1 - math.log(edh / 200) / math.log(100)) if edh else 0])  # top 200 = 1, 2000 = 0.5, 20000 = 0
    if sales7 is None:
        return round(100 * played)
    return round(100 * (0.75 * played + 0.25 * min(1, sales7 / FULL_SALES)))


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


HOT_N = 12
HOT_MIN = 200       # cents
HOT_EDH = 20000     # EDHREC rank: played in Commander
HOT_FORMATS = ("standard", "pioneer", "modern", "pauper", "premodern")
_LEGAL = ("legal", "restricted")


def hot_pick(deals, names, n=HOT_N, lo=HOT_MIN, newest=False):
    """Hot right now: en+it NM/SP deals at or below Cardmarket avg7, >= 2 euro, of cards that are legal somewhere
    (no playtest, 30th Anniversary, gold border) and still played (EDHREC top 20k or a constructed format); one per name.
    lo: minimum price in cents (0 for the under-2-euro page). newest: rank by d["first"] (first seen), then discount."""
    rank = (lambda d: (d["first"], d["discount"])) if newest else (lambda d: d["discount"])
    best = {}
    for d in deals:
        leg = (names.get(d["name"]) or {}).get("leg", {})
        edh = (names.get(d["name"]) or {}).get("edh")
        if (d["prof"] != "en+it" or d["pc"] != "nm-sp" or d["cm"] is None or d["price"] > d["cm"] or d["price"] < lo
                or not any(leg.get(f) in _LEGAL for f in TRACKED_FORMATS)
                or not ((edh and edh <= HOT_EDH) or any(leg.get(f) in _LEGAL for f in HOT_FORMATS))):
            continue
        if d["name"] not in best or rank(d) > rank(best[d["name"]]):
            best[d["name"]] = d
    return sorted(best.values(), key=rank, reverse=True)[:n]


def _median(xs):
    xs = sorted(xs)
    return None if not xs else (xs[len(xs) // 2] if len(xs) % 2 else (xs[len(xs) // 2 - 1] + xs[len(xs) // 2]) / 2)


HIGH_RISK = 50  # same value as in site/app.js


def verify_stats(logged, now):
    """logged {gid: [risk, price_then]}, now {gid: price_now}: does high risk (>=HIGH_RISK) rise more than low risk (<34)?"""
    out = {}
    for k, ok in (("high", lambda r: r >= HIGH_RISK), ("low", lambda r: r < 34)):
        ch = [now[g] / p - 1 for g, (r, p) in logged.items() if ok(r) and p and now.get(g)]
        out[k] = {"n": len(ch), "median": None if not ch else round(_median(ch), 4),
                  "hit": None if not ch else round(sum(c >= 0.2 for c in ch) / len(ch), 4)}
    return out
