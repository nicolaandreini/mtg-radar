"""Daily collector: CardTrader listings + Scryfall -> state/ and out/data/ JSON."""
import argparse
import csv
import gzip
import json
import os
import sys
import zlib
from collections import defaultdict
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timedelta, timezone

import cardmarket
import ct
import logic
import scryfall

MIN_CENTS = 30
HIST_DAYS = 365
EVENT_DAYS = 90
SITE_DAYS = 120  # per-group series kept in the site shards
STATE_SHARDS = 64
SITE_SHARDS = 512


def _write(path, text, gz=False):
    os.makedirs(os.path.dirname(path) or ".", exist_ok=True)
    tmp = path + ".tmp"
    if gz:
        with gzip.open(tmp, "wt", encoding="utf-8") as f:
            f.write(text)
    else:
        with open(tmp, "w", encoding="utf-8") as f:
            f.write(text)
    os.replace(tmp, path)


def _dump(obj):
    return json.dumps(obj, separators=(",", ":"), ensure_ascii=False)


def _load(path, default):
    if not os.path.exists(path):
        return default
    with (gzip.open(path, "rt", encoding="utf-8") if path.endswith(".gz") else open(path, encoding="utf-8")) as f:
        return json.load(f)


def _read_id(path):
    return open(path, encoding="utf-8").read().strip() if os.path.exists(path) else None


def _cents(s):
    return round(float(s) * 100) if s else None


def scryfall_index(bulk):
    """One pass over the bulk: ({sid: (eur, eur_foil)}, {name: {leg, sets}})."""
    idx, names = {}, {}
    for c in scryfall.iter_default_cards(bulk):
        pr = c.get("prices") or {}
        idx[c["id"]] = (_cents(pr.get("eur")), _cents(pr.get("eur_foil")))
        n = names.setdefault(c["name"], {"leg": c.get("legalities") or {}, "sets": set()})
        if not c.get("digital"):  # Arena/MTGO-only printings are not reprints
            n["sets"].add(c["set"])
    for n in names.values():
        n["sets"] = sorted(n["sets"])
    return idx, names


def _foil(p):
    return str(p.get("properties_hash", {}).get("mtg_foil")).lower() == "true"


def fetch_expansion(exp, cat, idx, tracked=frozenset(), cmk=None):
    """Returns (variant records, snapshot rows). Raw payloads never leave this function.
    Tracked variants with no listings today get a sold-out record (price None, stock 0)."""
    bps = {b["id"]: b for b in ct.blueprints(exp["id"]) if b.get("category_id") == cat}
    by = defaultdict(list)
    for key, listings in ct.products(exp["id"]).items():
        if int(key) in bps:
            for p in listings:
                by[(int(key), _foil(p))].append(p)
    for bp in bps:
        for foil in (False, True):
            if f"{bp}:{'f' if foil else 'n'}" in tracked:
                by.setdefault((bp, foil), [])
    recs, snap = [], []
    for (bp, foil), ls in by.items():
        b = bps[bp]
        vk = f"{bp}:{'f' if foil else 'n'}"
        sf = b.get("scryfall_id")
        # Cardmarket 7-day average (price guide by idProduct); Scryfall trend only as fallback
        cm = next((v[1 if foil else 0] for i in b.get("card_market_ids") or [] if (v := (cmk or {}).get(i)) and v[1 if foil else 0]),
                  None) or idx.get(sf, (None, None))[1 if foil else 0]
        # no Cardmarket price = no way to tell a placeholder next price (e.g. 99.999 €) from a real one: no deal
        deals = {(kl, kc): d for kl, langs in logic.lang_profiles(ls).items() for kc, conds in logic.COND_PROFILES.items()
                 if (d := logic.find_deal(ls, langs, cm, conds=conds))} if cm else {}
        recs.append({"vk": vk, "bp": bp, "name": b["name"], "sf": sf, "foil": foil, "set": exp["code"],
                     "set_name": exp["name"], "price": logic.ref_price(ls), "cm": cm,
                     "stock": sum(p["quantity"] for p in ls),
                     "stock_zero": sum(p["quantity"] for p in ls if logic.is_zero(p)),
                     "deals": deals})
        snap += [(p["id"], vk, p["quantity"], exp["id"]) for p in ls]
    return recs, snap


def _read_snapshot(path):
    rows = []
    if os.path.exists(path):
        with gzip.open(path, "rt", encoding="utf-8", newline="") as f:
            rows = [(int(r["product_id"]), r["variant_key"], int(r["qty"]), int(r["exp_id"]))
                    for r in csv.DictReader(f)]
    return rows


def _write_snapshot(path, rows):
    os.makedirs(os.path.dirname(path) or ".", exist_ok=True)
    tmp = path + ".tmp"
    with gzip.open(tmp, "wt", encoding="utf-8", newline="") as f:
        w = csv.writer(f)
        w.writerow(["product_id", "variant_key", "qty", "exp_id"])
        w.writerows(rows)
    os.replace(tmp, path)


def shard_of(name):
    """Site history shard of a card name; site/shard.js computes the same from the gid."""
    return str(zlib.crc32(name.encode()) % SITE_SHARDS)


def load_history(state):
    """state/history/NN.json.gz, plus the legacy single state/history.json.gz (shards win)."""
    h = _load(os.path.join(state, "history.json.gz"), {})
    hd = os.path.join(state, "history")
    for f in sorted(os.listdir(hd)) if os.path.isdir(hd) else []:
        if f.endswith(".json.gz"):
            h.update(_load(os.path.join(hd, f), {}))
    return h


def save_history(state, history):
    parts = [{} for _ in range(STATE_SHARDS)]
    for vk, rows in history.items():
        parts[zlib.crc32(vk.encode()) % STATE_SHARDS][vk] = rows
    for i, p in enumerate(parts):  # all of them, so a now-empty shard is overwritten too
        _write(os.path.join(state, "history", f"{i:02d}.json.gz"), _dump(p), gz=True)
    legacy = os.path.join(state, "history.json.gz")
    if os.path.exists(legacy):  # migrated
        os.remove(legacy)


def main(argv=None):
    ap = argparse.ArgumentParser()
    ap.add_argument("--state", required=True)
    ap.add_argument("--out", required=True)
    ap.add_argument("--limit", type=int)
    ap.add_argument("--bulk", default="out/default_cards.json")
    a = ap.parse_args(argv)
    now = datetime.now(timezone.utc)
    today = now.strftime("%Y-%m-%d")
    st = lambda f: os.path.join(a.state, f)

    idx, curr_names = scryfall_index(a.bulk)
    try:
        cmk = cardmarket.avg7_index()
    except Exception as e:  # fall back to Scryfall's trend for this run
        print(f"cardmarket price guide failed: {type(e).__name__}", file=sys.stderr)
        cmk = {}
    prev_names = _load(st("names.json.gz"), {})
    history = load_history(a.state)
    prev_snap = _read_snapshot(st("snapshot.csv.gz"))
    # snapshot (actions cache) and history (data branch) are saved separately: if their run ids differ,
    # the snapshot is from another run, so sales against it would be double-counted or lost
    run_id = now.strftime("%Y-%m-%dT%H:%M:%S.%fZ")
    if os.path.exists(st("snapshot.csv.gz")):
        sid, rid = _read_id(st("snapshot.id")), _read_id(st("run.id"))
        if sid is None or sid != rid:
            print(f"snapshot.id {sid} != run.id {rid}: previous snapshot ignored, sales 0 this run", file=sys.stderr)
            prev_snap = []

    exps = ct.magic_expansions()
    if a.limit:
        exps = exps[:a.limit]
    cat = ct.single_card_category_id()

    tracked = set(history)

    def work(exp):
        try:
            return exp, fetch_expansion(exp, cat, idx, tracked, cmk)
        except Exception as e:  # one bad expansion must not stop the run; never log headers/tokens
            print(f"expansion {exp.get('code')} failed: {type(e).__name__}", file=sys.stderr)
            return exp, None

    with ThreadPoolExecutor(max_workers=3) as pool:
        results = list(pool.map(work, exps))

    recs, snap, ok_ids, failed = [], [], set(), 0
    for exp, res in results:
        if res is None:
            failed += 1
        else:
            recs += res[0]
            snap += res[1]
            ok_ids.add(exp["id"])
    if failed > max(10, len(exps) // 20):  # before any state write: keep yesterday's data rather than publish a hollow run
        sys.exit(f"too many failed expansions: {failed}/{len(exps)}")

    # sales vs previous snapshot (none -> all 0)
    prev_by = defaultdict(dict)
    for pid, vk, q, _ in prev_snap:
        prev_by[vk][pid] = q
    cur_by = defaultdict(dict)
    for pid, vk, q, _ in snap:
        cur_by[vk][pid] = q
    for r in recs:
        r["sales"] = logic.estimate_sales(prev_by.get(r["vk"], {}), cur_by[r["vk"]]) if prev_snap else 0
    # failed/unfetched expansions keep their previous snapshot rows
    _write_snapshot(st("snapshot.csv.gz"), snap + [r for r in prev_snap if r[3] not in ok_ids])
    _write(st("snapshot.id"), run_id)

    # history: replace today's row (sales accumulate over same-day runs), keep 365 days,
    # record only price >= 30 or already tracked
    cutoff = (now - timedelta(days=HIST_DAYS)).strftime("%Y-%m-%d")
    site_cut = (now - timedelta(days=SITE_DAYS)).strftime("%Y-%m-%d")

    def add_row(vk, price, cm, stock, sales):
        old = history.get(vk, [])
        sales += sum(x[4] for x in old if x[0] == today)
        history[vk] = [x for x in old if x[0] != today] + [[today, price, cm, stock, sales]]

    for r in recs:
        if r["vk"] in history or (r["price"] is not None and r["price"] >= MIN_CENTS):
            add_row(r["vk"], r["price"], r["cm"], r["stock"], r["sales"])
    history = {k: v for k, v in ((k, [x for x in v if x[0] >= cutoff]) for k, v in history.items()) if v}
    save_history(a.state, history)
    _write(st("run.id"), run_id)

    # events
    ev_path = st("events.json")
    ev_cut = (now - timedelta(days=EVENT_DAYS)).strftime("%Y-%m-%d")
    events = _load(ev_path, []) + logic.diff_events(prev_names, curr_names, today)
    events = sorted((e for e in events if e["date"] >= ev_cut), key=lambda e: e["date"], reverse=True)
    _write(ev_path, _dump(events))
    _write(st("names.json.gz"), _dump(curr_names), gz=True)
    ev_by_name = defaultdict(list)
    for e in events:
        ev_by_name[e["name"]].append(e)
    try:
        upcoming = scryfall.upcoming_sets(today)
    except Exception as e:
        print(f"upcoming_sets failed: {type(e).__name__}", file=sys.stderr)
        upcoming = []

    # radar
    radar, shards = [], defaultdict(dict)
    def last_price(vk):
        return next((x[1] for x in reversed(history.get(vk, [])) if x[1] is not None), None)

    # a tracked variant with no price today (sold out, or no NM/EN Zero offer) groups at its last known price,
    # so it stays in its group and the gid and the group series do not change; "now" is today's real price
    cands = [dict(r, now=r["price"], price=last_price(r["vk"]) if r["price"] is None else r["price"]) for r in recs]
    for g in logic.group_variants(cands):  # each group sorted by grouping price
        live = [v for v in g if v["now"] is not None]
        cheap = min(live, key=lambda v: v["now"]) if live else g[0]
        price = cheap["now"] if live else cheap["price"]
        if price < MIN_CENTS:
            continue
        series = logic.group_series([history.get(v["vk"], []) for v in g])
        last7 = series[-7:]
        sales7 = sum(x[4] for x in last7)
        stock = sum(v["stock"] for v in g)
        gid = f"{cheap['name']}|{'f' if cheap['foil'] else 'n'}|{min(v['bp'] for v in g)}"
        sets = dict.fromkeys((v["set"], v["set_name"]) for v in g)
        rec = {"gid": gid, "name": cheap["name"], "foil": cheap["foil"], "sets": [c for c, _ in sets],
               "set_names": [n for _, n in sets],
               "bp": cheap["bp"], "sf": cheap["sf"], "price": price, "cm": cheap["cm"],
               "stock": stock, "stock_zero": sum(v["stock_zero"] for v in g),
               "sales7": sales7,
               "cover": round(stock / (sales7 / len(last7)), 1) if sales7 else None,
               "risk": logic.risk_score(series, ev_by_name.get(cheap["name"], []), today),
               "stock_chg7": logic.change7([x[3] for x in series]),
               "price_chg7": logic.change7([x[1] for x in series]),
               "spark": [x[3] for x in series[-14:]]}
        if not live:
            rec["stale_price"] = True  # whole group sold out: last known price
        radar.append(rec)
        # the card page reads only its shard: radar record + recent series + members
        shards[shard_of(cheap["name"])][gid] = {"radar": rec, "series": [x for x in series if x[0] >= site_cut], "members": [
            {"bp": v["bp"], "set": v["set"], "set_name": v["set_name"], "price": v["now"], "cm": v["cm"], "stock": v["stock"]} for v in g]}

    deals = sorted(({"bp": r["bp"], "name": r["name"], "set": r["set"], "set_name": r["set_name"],
                     "foil": r["foil"], "sf": r["sf"], "cm": r["cm"], "prof": kl, "pc": kc, **d}
                    for r in recs for (kl, kc), d in r["deals"].items()),
                   key=lambda d: -d["saving"])

    out = lambda f: os.path.join(a.out, f)
    hdir = out("history")
    os.makedirs(hdir, exist_ok=True)
    for f in os.listdir(hdir):
        if f.endswith(".json"):
            os.remove(os.path.join(hdir, f))
    for s, d in shards.items():
        _write(os.path.join(hdir, s + ".json"), _dump(d))
    _write(out("radar.json"), _dump(radar))
    _write(out("deals.json"), _dump(deals))
    _write(out("events.json"), _dump({"events": events, "upcoming": upcoming}))
    _write(out("meta.json"), _dump({"updated": now.strftime("%Y-%m-%dT%H:%M:%SZ"),
                                    "expansions_ok": len(ok_ids), "expansions_failed": failed,
                                    "variants": len(recs), "deals": sum(d["prof"] == "all" and d["pc"] == "nm-sp-mp" for d in deals)}))
    print(f"ok={len(ok_ids)} failed={failed} variants={len(recs)} radar={len(radar)} deals={len(deals)}")


if __name__ == "__main__":
    main()
