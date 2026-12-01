"""Cardmarket public price guide for Magic: {idProduct: (avg7, avg7_foil, low, low_foil)} in cents."""
import json
import urllib.request

URL = "https://downloads.s3.cardmarket.com/productCatalog/priceGuide/price_guide_1.json"


def price_index():
    req = urllib.request.Request(URL, headers={"User-Agent": "mtg-radar/1.0"})
    with urllib.request.urlopen(req, timeout=120) as r:
        guides = json.load(r)["priceGuides"]
    c = lambda v: round(v * 100) if v else None
    return {g["idProduct"]: (c(g.get("avg7")), c(g.get("avg7-foil")), c(g.get("low")), c(g.get("low-foil"))) for g in guides}
