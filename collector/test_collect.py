"""Offline check of collect.main: stubs CardTrader/Scryfall, runs several times on a temp state."""
import csv
import gzip
import json
import os
import shutil
import sys
import tempfile
from datetime import datetime, timedelta, timezone
import zlib

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import collect
import cardmarket
import ct
import scryfall


def _offline(bp):  # live rechecks: off unless a section stubs them
    raise RuntimeError("offline")


ct.blueprint_products = _offline
import goldfish
FETCH = goldfish.fetch_staples  # the real one, tested at the end with a fake page reader
goldfish.fetch_staples = lambda: {"bolt": {"modern": [0.26, 3.5]}}  # no network in collect.main

D = tempfile.mkdtemp()
bulk, st, out = D + "/bulk.json", D + "/st", D + "/out"
cards = [{"id": "s1", "name": "Bolt", "set": "aaa", "prices": {"eur": "1.00"}, "legalities": {"modern": "legal"}},
         {"id": "s2", "name": "Bolt", "set": "dig", "digital": True, "prices": {}, "legalities": {}},
         {"id": "s3", "name": "Shock", "set": "bbb", "prices": {"eur": "1.00"}, "legalities": {}}]
with open(bulk, "w") as f:
    f.write("\n".join(json.dumps(c) for c in cards))  # mtime = today, so no download
scryfall.upcoming_sets = lambda t: []
cardmarket.price_index = lambda: {77: (250, None, 180, None, None, None)}  # Cardmarket avg7 beats the Scryfall trend
ct.magic_expansions = lambda: [{"id": 1, "code": "aaa", "name": "A"}, {"id": 2, "code": "bbb", "name": "B"}]
ct.single_card_category_id = lambda: 9
ct.blueprints = lambda e: [{"id": 10 * e, "category_id": 9, "name": ["", "Bolt", "Shock"][e], "scryfall_id": {1: "s1", 2: "s3"}[e], "card_market_ids": {1: [], 2: [77]}[e]}]
qty, fail, gone = {1: 10, 2: 10}, {"x": None}, {"x": None}


def prods(e):
    if fail["x"] == e:
        raise ValueError("boom")
    if gone["x"] == e:
        return {}
    return {str(10 * e): [{"id": 100 * e, "quantity": qty[e], "price": {"cents": 100}, "user": {"can_sell_via_hub": True},
                           "properties_hash": {"mtg_language": "en", "condition": "Near Mint", "mtg_foil": False}}]}


ct.products = prods
args = ["--state", st, "--out", out, "--bulk", bulk]
hist = lambda: collect.load_history(st)
snap = lambda: [r for r in csv.DictReader(gzip.open(st + "/snapshot.csv.gz", "rt"))]
meta = lambda: json.load(open(out + "/meta.json"))


def rows_of(f):  # radar, deals and cheap are columns + rows
    r = json.load(open(out + "/" + f))
    return [dict(zip(r["cols"], row)) for row in r["rows"]]


load_radar = lambda: rows_of("radar.json")



collect.main(args)  # (a) first run
h = hist()
assert h["10:n"] == [[h["10:n"][0][0], 100, 100, 10, 0]] and h["20:n"][0][4] == 0 and h["20:n"][0][2] == 250
r0 = {g["name"]: g for g in load_radar()}
assert r0["Bolt"]["set_names"] == ["A"] and r0["Bolt"]["stock_chg7"] is None
assert r0["Bolt"]["stock_max7"] == 10
assert json.load(open(st + "/events.json")) == [] and json.load(open(out + "/events.json"))["events"] == []
names = json.load(gzip.open(st + "/names.json.gz", "rt"))
assert names["Bolt"]["sets"] == ["aaa"]  # digital printing is not a reprint
assert load_radar()[0]["sets"] in (["aaa"], ["bbb"])
assert len(os.listdir(st + "/history")) == 64 and not os.path.exists(st + "/history.json.gz")
shard = json.load(open(out + f"/history/{zlib.crc32(b'Bolt') % 512}.json"))  # site shard: radar record + series
assert shard["Bolt|n|10"]["radar"]["price"] == 100 and len(shard["Bolt|n|10"]["series"]) == 1
assert os.path.exists(out + "/week.json") and os.path.exists(st + "/deal_log.json")

qty[1] = 6  # (b) same day, 4 sold; then 3 more sold: sales accumulate
collect.main(args)
assert hist()["10:n"][0][3:] == [6, 4], hist()["10:n"]
qty[1] = 3
collect.main(args)
assert hist()["10:n"][0][3:] == [3, 7], hist()["10:n"]

fail["x"] = 2  # (c) failing expansion keeps history and snapshot rows
before = [r for r in snap() if r["exp_id"] == "2"]
collect.main(args)
assert meta()["expansions_failed"] == 1
assert [r for r in snap() if r["exp_id"] == "2"] == before and "20:n" in hist()

fail["x"], gone["x"] = None, 2  # (d) sold out: stock-0 row, sales = estimate_sales(prev, {})
collect.main(args)
row = hist()["20:n"]
assert len(row) == 1 and row[0][1] is None and row[0][3] == 0 and row[0][4] == 5  # vanished listing counts 0.5, row
radar = load_radar()
assert all(r["name"] != "Shock" for r in radar)  # tracked today only: no earlier price to show

for v in hist().values():  # (e) no duplicate dates
    assert len({x[0] for x in v}) == len(v)

# (f) too many failed expansions (the blueprints stub raises for unknown ids): exit before writing any state
before, exps = {f: os.path.getmtime(os.path.join(st, f)) for f in os.listdir(st)}, ct.magic_expansions
ct.magic_expansions = lambda: [{"id": 9, "code": f"x{i}", "name": "X"} for i in range(11)]
try:
    collect.main(args)
    raise AssertionError("expected SystemExit")
except SystemExit as e:
    assert "too many failed expansions: 11/11" in str(e)
assert {f: os.path.getmtime(os.path.join(st, f)) for f in os.listdir(st)} == before
ct.magic_expansions = exps
# (g) snapshot cache and data branch out of step (cache save failed after publish, or id missing):
# the previous snapshot is ignored, so that run adds no sales
qty[1] = 10
collect.main(args)
sales = lambda: hist()["10:n"][-1][4]
s0, old = sales(), D + "/old"
os.makedirs(old)
for f in ("snapshot.csv.gz", "snapshot.id"):
    shutil.copy(os.path.join(st, f), old)
collect.main(args)  # publishes a new run.id; its snapshot cache is then "lost"
for f in ("snapshot.csv.gz", "snapshot.id"):
    shutil.copy(os.path.join(old, f), st)
qty[1] = 8
collect.main(args)
assert sales() == s0, (sales(), s0)
os.remove(st + "/snapshot.id")
qty[1] = 6
collect.main(args)
assert sales() == s0
qty[1] = 5  # ids back in step: sales count again
collect.main(args)
assert sales() == s0 + 1
# (h) sell-out keeps the group: two Bolt printings 100/110, the cheapest sells out, then both.
# Starts from a legacy single history.json.gz, which must be migrated.
st, out = D + "/st2", D + "/out2"
args = ["--state", st, "--out", out, "--bulk", bulk]
day = lambda n: (datetime.now(timezone.utc) - timedelta(days=n)).strftime("%Y-%m-%d")
os.makedirs(st)
with gzip.open(st + "/history.json.gz", "wt") as f:
    json.dump({"10:n": [[day(200), 100, 100, 9, 0], [day(1), 100, 100, 7, 1]], "20:n": [[day(1), 110, 100, 5, 0]]}, f)
ct.blueprints = lambda e: [{"id": 10 * e, "category_id": 9, "name": "Bolt", "scryfall_id": "s1"}]
listed = {1: 100, 2: 110}
ct.products = lambda e: {str(10 * e): [{"id": 100 * e, "quantity": 4, "price": {"cents": listed[e]}, "user": {"can_sell_via_hub": True},
                                         "properties_hash": {"mtg_language": "en", "condition": "Near Mint"}}]} if e in listed else {}
collect.main(args)
assert not os.path.exists(st + "/history.json.gz") and len(os.listdir(st + "/history")) == 64
assert [x[0] for x in hist()["10:n"]] == [day(200), day(1), day(0)]

del listed[1]  # cheapest printing sells out
collect.main(args)
radar = load_radar()
assert [(r["gid"], r["price"], r["sets"], bool(r.get("stale_price"))) for r in radar] == [("Bolt|n|10", 110, ["aaa", "bbb"], False)], radar
e = json.load(open(out + f"/history/{collect.shard_of('Bolt')}.json"))["Bolt|n|10"]
assert {"bp": 10, "set": "aaa", "set_name": "A", "price": None, "cm": 100, "stock": 0} in e["members"]
assert e["series"] == [[day(1), 100, 100, 12, 1], [day(0), 110, 100, 4, 2]], e["series"]  # 200-day row: state only
assert hist()["10:n"][0][0] == day(200) and hist()["10:n"][-1][3:] == [0, 2]  # 4 vanished copies count 0.5 each

del listed[2]  # whole group sold out: stays, at its last known price
collect.main(args)
r = load_radar()
assert [(x["gid"], x["price"], x["bp"], x.get("stale_price")) for x in r] == [("Bolt|n|10", 100, 10, True)], r

# (i) new data: Cardmarket "from" price (cm_low), hot right now, sealed products
st, out = D + "/st3", D + "/out3"
args = ["--state", st, "--out", out, "--bulk", bulk]
cardmarket.price_index = lambda: {77: (600, None, 180, None, None, None), 88: (None, None, 4500, None, 5000, None)}
ct.magic_expansions = lambda: [{"id": 1, "code": "aaa", "name": "A"}]
ct.blueprints = lambda e: [{"id": 10, "category_id": 9, "name": "Bolt", "scryfall_id": "s1", "card_market_ids": [77]},
                          {"id": 11, "category_id": 4, "name": "A Box", "scryfall_id": None, "card_market_ids": [88],
                           "image_url": "https://x/box.jpg"},
                          {"id": 12, "category_id": 19, "name": "A Playmat", "scryfall_id": None, "card_market_ids": [88]}]
Z = lambda pid, cents, q=1, **ph: {"id": pid, "quantity": q, "price": {"cents": cents}, "user": {"can_sell_via_hub": True},
                                   "properties_hash": ph}
ct.products = lambda e: {"10": [Z(1, 300, 9, mtg_language="en", condition="Near Mint"),
                                Z(2, 1000, 1, mtg_language="en", condition="Near Mint")],
                         "11": [Z(3, 3000, 1, mtg_language="en"), Z(4, 6000, 1, mtg_language="en"), Z(5, 6100, 1)],
                         "12": [Z(6, 3000, 1), Z(7, 6000, 1), Z(8, 6100, 1)]}
collect.main(args)
deals = rows_of("deals.json")
assert deals and all(d["cm_low"] == 180 for d in deals), deals
assert not deals[0]["live"]  # live recheck offline here: not verified
assert deals[0]["meta"] == [["modern", 0.26, 3.5]] and deals[0]["rv"] > 0 and "sales7" in deals[0] and "edh" in deals[0], deals[0]
assert rows_of("cheap.json") == []  # Bolt 3 euro: not under 2 euro
assert [d["name"] for d in json.load(open(out + "/hot.json"))] == ["Bolt"]  # NM, 3 < 6 euro avg7, legal in modern
s = json.load(open(out + "/sealed.json"))
assert any(x["name"] == "A Box" and x["prof"] == "all" and x["price"] == 3000 and x["cat"] == 4 and x["img"] and x["cm_low"] == 4500
           and x["qty"] == 1 for x in s), s
assert all(x["name"] != "A Playmat" for x in s)  # accessories are not sealed products
assert {g["name"] for g in load_radar()} == {"Bolt"} and not any(k.startswith(("11:", "12:")) for k in hist())
# new deals: the first run knows no previous deals (nothing is new), then a new listing is a new deal
assert json.load(open(out + "/new.json")) == [] and json.load(open(out + "/hot_cheap.json")) == [] == json.load(open(out + "/new_cheap.json"))
collect.main(args)
assert json.load(open(out + "/new.json")) == []  # same listings: not new
ct.products = lambda e: {"10": [Z(9, 300, 9, mtg_language="en", condition="Near Mint"), Z(2, 1000, 1, mtg_language="en", condition="Near Mint")]}
collect.main(args)
nw = json.load(open(out + "/new.json"))
assert [(d["name"], d["product_id"]) for d in nw] == [("Bolt", 9)] and nw[0]["first"], nw
# live recheck: the per-expansion feed still lists pid 9, the live per-card read does not (sold) -> no deal, and it is counted
ct.blueprint_products = lambda bp: {"10": [Z(2, 1000, 1, mtg_language="en", condition="Near Mint"),
                                           Z(5, 1100, 9, mtg_language="en", condition="Near Mint")]}
collect.main(args)
assert rows_of("deals.json") == [] and json.load(open(out + "/new.json")) == []
assert json.load(open(out + "/meta.json"))["rechecked"] == [1, 1]
wk = {d["product_id"]: d for d in rows_of("week.json")}
assert wk[9]["status"] == "sold" and wk[9]["end"], wk  # the week page knows the deal of the previous run is gone
ct.blueprint_products = _offline
# (j) Cardmarket reference: avg7 from any id beats a trend-only id; trend only when no id has avg7
cmk = {1: (None, None, 100, None, 300, None), 2: (250, None, 180, None, 260, None)}
assert collect.cm_prices({"card_market_ids": [1, 2]}, False, cmk) == (250, 180)
assert collect.cm_prices({"card_market_ids": [1]}, False, cmk) == (300, 100)
assert collect.cm_prices({"card_market_ids": [3]}, False, cmk) == (None, None)
assert collect.cm_day({"card_market_ids": [1, 2]}, False, {2: (250, None, 0, None, 0, None, 300, None)}) == 0.2
# (k) two Bolt printings 100/110 since yesterday; the feed is not refreshed overnight, then only the 110 one rises:
# no history row for a copy of yesterday's feed, and one version moving alone is not a group move
st, out = D + "/st4", D + "/out4"
args = ["--state", st, "--out", out, "--bulk", bulk]
cardmarket.price_index = lambda: {}
ct.magic_expansions = lambda: [{"id": 1, "code": "aaa", "name": "A"}, {"id": 2, "code": "bbb", "name": "B"}]
ct.blueprints = lambda e: [{"id": 10 * e, "category_id": 9, "name": "Bolt", "scryfall_id": "s1"}]
listed = {1: 100, 2: 110}
ct.products = lambda e: {str(10 * e): [Z(e, listed[e], 30, mtg_language="en", condition="Near Mint")]}
collect.main(args)
collect.save_history(st, {vk: [[day(1)] + rows[-1][1:]] for vk, rows in hist().items()})  # today's row -> yesterday
collect.main(args)  # same listings as the previous run
assert all(len(v) == 1 for v in hist().values()), hist()
listed[2] = 125  # +13.6%, still within the 1.25 group ratio
collect.main(args)
g = load_radar()[0]
assert len(hist()["20:n"]) == 2 and g["price_chg1"] == 0.0, g
listed[1] = listed[2] = 400  # over 3x Cardmarket (1 euro): lone high listings, not a rise
collect.main(args)
assert load_radar()[0]["price_chg1"] is None and load_radar()[0]["price_chg7"] is None
print("ok")

# ---- Telegram bot: commands and alerts (pure functions, no network) ----
import notify
cfg = {"offset": 0, "watch": [], "risk_min": 60, "sent": {}, "inv_day": None}
known = {"ragavan, nimble pilferer": "Ragavan, Nimble Pilferer"}
assert "Seguo <b>Ragavan, Nimble Pilferer</b>" in notify.handle("/segui ragavan, nimble pilferer", cfg, known)
assert cfg["watch"] == ["Ragavan, Nimble Pilferer"]
notify.handle("/segui Ragavan, Nimble Pilferer", cfg, known)
assert len(cfg["watch"]) == 1  # no duplicates
assert "60" in notify.handle("/lista", cfg, known) and notify.handle("/soglia 70", cfg, known) and cfg["risk_min"] == 70
assert "comandi" in notify.handle("/boh", cfg, known)
g = {"gid": "Ragavan, Nimble Pilferer|n|5", "name": "Ragavan, Nimble Pilferer", "foil": False, "bp": 5, "price": 5000,
     "risk": 80, "stock_chg1": -0.3, "price_chg1": 0.2, "price_chg7": 0.25}
dl = {"product_id": 9, "bp": 5, "name": "Ragavan, Nimble Pilferer", "set_name": "MH2", "foil": False, "price": 4000,
      "next_price": 6000, "discount": 1 / 3, "saving": 2000, "condition": "Near Mint", "lang": "en", "prof": "en+it", "pc": "nm-sp-mp",
      "cm": 4000}
over = dict(dl, product_id=10, name="Other", cm=3000)  # 4000 > 3000 x 1.05: not a top deal
al = dict(notify.alerts(cfg, [g], [dl, over], "2026-12-01", inv=[{"id": 1, "bp": 5, "price": 3000}], bp_gid={5: g["gid"]}))
assert set(al) == {"deal:9", f"risk:{g['gid']}", f"stock:{g['gid']}:2026-12-01", f"price:{g['gid']}:2026-12-01",
                   f"inv-up:{g['gid']}", "inv-low:1"}, al
assert "share_code=nicolaninoandreini" in al["deal:9"]  # referral on every CardTrader link
cfg["risk_min"] = 90
assert f"risk:{g['gid']}" not in dict(notify.alerts(cfg, [g], [], "2026-12-01"))
print("ok")

# ---- MTGGoldfish staples ----
row = ("<tr><td class='text-end'>1</td><td class='col-card'><span><a data-card-id=\"Mishra's Bauble [BRO]\" href='/x'>"
       "Mishra&#39;s Bauble</a></span></td><td class='responsive-column'></td><td class='text-end'>25%</td><td class='text-end'>4.0</td></tr>")
assert goldfish.parse("<table>" + row + "</table>") == [("Mishra's Bauble", 0.25, 4.0)]
assert goldfish.parse("<html>nothing</html>") == []
assert goldfish.key("Delver of Secrets // Insectile Aberration") == goldfish.key("Delver of Secrets") == "delver of secrets"
p = D + "/staples.json"
goldfish.fetch_staples = lambda: {"x": {"modern": [0.3, 4.0]}}
assert goldfish.daily(p, "2026-12-05") == {"x": {"modern": [0.3, 4.0]}}
goldfish.fetch_staples = lambda: (_ for _ in ()).throw(ValueError("blocked"))
assert goldfish.daily(p, "2026-12-05") == {"x": {"modern": [0.3, 4.0]}}  # same day: cached, no fetch
assert goldfish.daily(p, "2026-12-06") == {"x": {"modern": [0.3, 4.0]}}  # fetch fails: yesterday's data
assert json.load(open(p))["date"] == "2026-12-05"  # not overwritten: retried next run
assert goldfish.daily(D + "/none.json", "2026-12-06") == {}
goldfish.PAUSE = 0
real_get = goldfish._get
pages = {"all": "<table>" + row + "</table>", "lands": "<table>" + row.replace("25%", "40%") + "</table>"}
goldfish._get = lambda url: pages.get(url.rsplit("/", 1)[1], "<table>" + row + "</table>")
st_ = FETCH()
assert st_["mishra's bauble"]["modern"] == [0.4, 4.0] and set(st_["mishra's bauble"]) == set(goldfish.FORMATS)  # max over pages
goldfish._get = lambda url: "<html>changed</html>"
try:
    FETCH()
    raise AssertionError("0 rows must fail")
except ValueError:
    pass
goldfish._get = real_get

# ---- deal log ("Migliori della settimana"): active -> sold / repriced / ended; a live recheck beats the lagging feed ----
now0 = datetime(2026, 12, 1, 10, tzinfo=timezone.utc)
log = {}
mk = lambda pid, price, exp=1, bp=1: {"product_id": pid, "prof": "en+it", "pc": "nm-sp-mp", "exp": exp, "bp": bp, "name": "X",
                                      "set_name": "S", "sf": None, "foil": False, "price": price, "next_price": 900, "discount": .5,
                                      "saving": 400, "lang": "en", "condition": "Near Mint", "cm": 800, "qty": 1, "country": "IT", "rv": 50}
w = collect.update_deal_log(log, [mk(1, 400), mk(2, 400), mk(3, 400), mk(4, 400, exp=2), mk(5, 400, bp=7)], {}, {}, {1, 2}, now0)
assert [x["status"] for x in w] == ["active"] * 5 and w[0]["rv"] == 50
# 5: still in the feed at the same price, but the live recheck of its card no longer has it -> sold
w = {x["product_id"]: x for x in collect.update_deal_log(log, [], {2: 450, 3: 400, 5: 400}, {7: {9: 100}}, {1}, now0 + timedelta(hours=1))}
assert w[1]["status"] == "sold" and w[2]["status"] == "repriced" and w[3]["status"] == "ended" and w[4]["status"] == "active"
assert w[5]["status"] == "sold" and w[5]["end"] == "2026-12-01T11:00:00Z"
assert collect.update_deal_log(log, [], {}, {}, {1, 2}, now0 + timedelta(days=8)) == []  # older than 7 days: dropped
print("ok")
