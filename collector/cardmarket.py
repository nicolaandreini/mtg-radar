"""Cardmarket public price guide for Magic: {idProduct: (avg7, avg7_foil, low, low_foil, trend, trend_foil, avg1, avg1_foil, avg30, avg30_foil)} in cents."""
import json
import urllib.request

URL = "https://downloads.s3.cardmarket.com/productCatalog/priceGuide/price_guide_1.json"


def index(guides):
    """trend is the fallback when no id has a 7-day average (sealed products often lack one); low = cheapest listing, any condition."""
    c = lambda v: round(v * 100) if v else None
    return {g["idProduct"]: (c(g.get("avg7")), c(g.get("avg7-foil")), c(g.get("low")), c(g.get("low-foil")),
                             c(g.get("trend")), c(g.get("trend-foil")), c(g.get("avg1")), c(g.get("avg1-foil")),
                             c(g.get("avg30")), c(g.get("avg30-foil"))) for g in guides}


def price_index():
    req = urllib.request.Request(URL, headers={"User-Agent": "mtg-radar/1.0"})
    with urllib.request.urlopen(req, timeout=120) as r:
        return index(json.load(r)["priceGuides"])
