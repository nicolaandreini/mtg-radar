import math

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
    pool = [p for p in listings if clean(p) and is_zero(p)]
    cands = [p for p in pool if _cents(p) >= 50]
    if not cands:
        return None
    c = min(cands, key=_cents)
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
    return {"product_id": c["blueprint_id"], "price": _cents(c), "next_price": _cents(n),
            "saving": saving, "discount": discount, "lang": _ph(c).get("mtg_language"),
            "condition": _ph(c).get("condition"), "next_condition": _ph(n).get("condition"),
            "cond_warning": _rank(c) >= 3 and _rank(c) > _rank(n),
            "country": c["user"].get("country_code"), "one_day": c["user"].get("one_day_ready", False)}
