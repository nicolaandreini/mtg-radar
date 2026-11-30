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

D = tempfile.mkdtemp()
bulk, st, out = D + "/bulk.json", D + "/st", D + "/out"
cards = [{"id": "s1", "name": "Bolt", "set": "aaa", "prices": {"eur": "1.00"}, "legalities": {"modern": "legal"}},
         {"id": "s2", "name": "Bolt", "set": "dig", "digital": True, "prices": {}, "legalities": {}},
         {"id": "s3", "name": "Shock", "set": "bbb", "prices": {"eur": "1.00"}, "legalities": {}}]
with open(bulk, "w") as f:
    f.write("\n".join(json.dumps(c) for c in cards))  # mtime = today, so no download
scryfall.upcoming_sets = lambda t: []
cardmarket.avg7_index = lambda: {77: (250, None)}  # Cardmarket avg7 beats the Scryfall trend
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

collect.main(args)  # (a) first run
h = hist()
assert h["10:n"] == [[h["10:n"][0][0], 100, 100, 10, 0]] and h["20:n"][0][4] == 0 and h["20:n"][0][2] == 250
r0 = {g["name"]: g for g in json.load(open(out + "/radar.json"))}
assert r0["Bolt"]["set_names"] == ["A"] and r0["Bolt"]["stock_chg7"] is None
assert json.load(open(st + "/events.json")) == [] and json.load(open(out + "/events.json"))["events"] == []
names = json.load(gzip.open(st + "/names.json.gz", "rt"))
assert names["Bolt"]["sets"] == ["aaa"]  # digital printing is not a reprint
assert json.load(open(out + "/radar.json"))[0]["sets"] in (["aaa"], ["bbb"])
assert len(os.listdir(st + "/history")) == 64 and not os.path.exists(st + "/history.json.gz")
shard = json.load(open(out + f"/history/{zlib.crc32(b'Bolt') % 512}.json"))  # site shard: radar record + series
assert shard["Bolt|n|10"]["radar"]["price"] == 100 and len(shard["Bolt|n|10"]["series"]) == 1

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
radar = json.load(open(out + "/radar.json"))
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
radar = json.load(open(out + "/radar.json"))
assert [(r["gid"], r["price"], r["sets"], "stale_price" in r) for r in radar] == [("Bolt|n|10", 110, ["aaa", "bbb"], False)], radar
e = json.load(open(out + f"/history/{collect.shard_of('Bolt')}.json"))["Bolt|n|10"]
assert {"bp": 10, "set": "aaa", "set_name": "A", "price": None, "cm": 100, "stock": 0} in e["members"]
assert e["series"] == [[day(1), 100, 100, 12, 1], [day(0), 110, 100, 4, 2]], e["series"]  # 200-day row: state only
assert hist()["10:n"][0][0] == day(200) and hist()["10:n"][-1][3:] == [0, 2]  # 4 vanished copies count 0.5 each

del listed[2]  # whole group sold out: stays, at its last known price
collect.main(args)
r = json.load(open(out + "/radar.json"))
assert [(x["gid"], x["price"], x["bp"], x.get("stale_price")) for x in r] == [("Bolt|n|10", 100, 10, True)], r
print("ok")
