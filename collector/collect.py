"""Daily collector: CardTrader listings + Scryfall -> state/ and out/data/ JSON."""
import argparse
import csv
import gzip
import json
import os
import sys
import time
import zlib
from collections import defaultdict
from concurrent.futures import ThreadPoolExecutor
from datetime import date, datetime, timedelta, timezone

import cardmarket
import ct
import goldfish
import logic
import mkm
import notify
import scryfall

MIN_CENTS = 30
# CardTrader sealed categories: booster boxes, boosters, complete sets, starter decks, theme/extra boxes, boxed sets,
# precons, bundles/fat packs, prerelease packs, tins (accessories excluded)
SEALED_CATS = {4, 5, 6, 7, 10, 13, 17, 23, 24, 271}
HIST_DAYS = 365
EVENT_DAYS = 90
SITE_DAYS = 120  # per-group series kept in the site shards
STATE_SHARDS = 64
SITE_SHARDS = 512
WEEK_DAYS = 7      # "Migliori della settimana": deals of the last 7 days and what happened to them
RISK_LOG_DAYS = 60  # radar verification
RADAR_COLS = ["gid", "name", "foil", "sets", "set_names", "bp", "sf", "price", "cm", "stock", "stock_zero", "sales7", "cover",
              "risk", "stock_chg7", "price_chg7", "stock_chg1", "price_chg1", "edh", "fmt", "spark", "stale_price", "stock_max7",
              "cm_chg1"]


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
    """One pass over the bulk: ({sid: (eur, eur_foil)}, {name: {leg, sets, edh}})."""
    idx, names = {}, {}
    for c in scryfall.iter_default_cards(bulk):
        pr = c.get("prices") or {}
        idx[c["id"]] = (_cents(pr.get("eur")), _cents(pr.get("eur_foil")))
        n = names.setdefault(c["name"], {"leg": c.get("legalities") or {}, "sets": set(), "edh": None})
        er = c.get("edhrec_rank")
        if er and (n["edh"] is None or er < n["edh"]):
            n["edh"] = er
        if not c.get("digital"):  # Arena/MTGO-only printings are not reprints
            n["sets"].add(c["set"])
    for n in names.values():
        n["sets"] = sorted(n["sets"])
    return idx, names


def _foil(p):
    return str(p.get("properties_hash", {}).get("mtg_foil")).lower() == "true"


def cm_prices(b, foil, cmk):
    """(reference, low) in cents for this finish: the first Cardmarket id of blueprint b with a 7-day average,
    else the first with a trend; (None, None) if none."""
    f = 1 if foil else 0
    vals = [v for i in b.get("card_market_ids") or [] if (v := (cmk or {}).get(i))]
    for k in (f, 4 + f):  # avg7, then trend
        for v in vals:
            if v[k]:
                return v[k], v[2 + f]
    return None, None


def cm_day(b, foil, cmk):
    """Cardmarket yesterday's average vs the 7-day average of blueprint b (first id with both), as a change; None if missing."""
    f = 1 if foil else 0
    for i in b.get("card_market_ids") or []:
        v = (cmk or {}).get(i)
        if v and len(v) > 7 and v[6 + f] and v[f]:
            return round(v[6 + f] / v[f] - 1, 4)
    return None


def columns(rows):
    """[{...}] -> {cols, rows}: the same records without repeating the keys (the site's load() turns them back)."""
    cols = sorted({k for r in rows for k in r})
    return {"cols": cols, "rows": [[r.get(c) for c in cols] for r in rows]}


def deal_sets(ls, cm):
    """({(lang profile, cond profile): deal}, same for the under-2-euro page) for one card variant's listings.
    No Cardmarket price = no way to tell a placeholder next price (e.g. 99.999 euro) from a real one: no deal."""
    if not cm:
        return {}, {}
    profs = logic.lang_profiles(ls)
    pick = lambda **k: {(kl, kc): d for kl, langs in profs.items() for kc, conds in logic.COND_PROFILES.items()
                        if (d := logic.find_deal(ls, langs, cm, conds=conds, **k))}
    return pick(), pick(**logic.CHEAP)


RECHECK_S = None  # time budget for live rechecks in seconds; None = every card with a deal (~15k cards, ~30 min at 8 req/s)


def recheck(recs, budget=RECHECK_S, live_prices=None):
    """The per-expansion feed lags, so a sold listing can still look like a deal: every card with a deal is re-read live
    (one call per card), English+Italian first, then all languages, best discount first, until the time budget (if any) runs out.
    Rechecked records get live=True; live_prices, if given, gets {bp: {listing id: cents}} of the rechecked cards.
    Returns [rechecked, cards with deals]."""
    by_bp, score = defaultdict(list), {}
    for r in recs:
        ds = list(r["deals"].items()) + list(r["cheap"].items())
        if ds:
            by_bp[r["bp"]].append(r)
            score[r["bp"]] = max([score.get(r["bp"], (False, False, 0))] + [(kl == "en+it", kl == "all", d["discount"]) for (kl, _), d in ds])
    end = time.monotonic() + budget if budget else float("inf")

    def one(bp):
        if time.monotonic() > end:
            return False
        try:
            live = ct.blueprint_products(bp).get(str(bp), [])
        except Exception:  # never log the error text: it could carry request details
            return False
        for r in by_bp[bp]:
            r["deals"], r["cheap"] = deal_sets([p for p in live if _foil(p) == r["foil"]], r["cm"])
            r["live"] = True
        if live_prices is not None:
            live_prices[bp] = {p["id"]: p["price"]["cents"] for p in live}
        return True

    with ThreadPoolExecutor(max_workers=4) as pool:
        done = sum(pool.map(one, sorted(by_bp, key=score.get, reverse=True)))
    return [done, len(by_bp)]


def fetch_expansion(exp, cat, idx, tracked=frozenset(), cmk=None, watch_pids=frozenset()):
    """Returns (variant records, snapshot rows, sealed deals, {listing id: cents} for watch_pids). Raw payloads never leave this function.
    Tracked variants with no listings today get a sold-out record (price None, stock 0)."""
    all_bps = ct.blueprints(exp["id"])
    bps = {b["id"]: b for b in all_bps if b.get("category_id") == cat}
    sealed_bps = {b["id"]: b for b in all_bps if b.get("category_id") in SEALED_CATS}
    by, sealed_ls = defaultdict(list), {}
    for key, listings in ct.products(exp["id"]).items():
        if int(key) in bps:
            for p in listings:
                by[(int(key), _foil(p))].append(p)
        elif int(key) in sealed_bps:
            sealed_ls[int(key)] = listings
    for bp in bps:
        for foil in (False, True):
            if f"{bp}:{'f' if foil else 'n'}" in tracked:
                by.setdefault((bp, foil), [])
    recs, snap, prices = [], [], {}
    for (bp, foil), ls in by.items():
        b = bps[bp]
        vk = f"{bp}:{'f' if foil else 'n'}"
        sf = b.get("scryfall_id")
        # Cardmarket 7-day average (price guide by idProduct); Scryfall trend only as fallback
        cm, cm_low = cm_prices(b, foil, cmk)
        cm = cm or idx.get(sf, (None, None))[1 if foil else 0]
        deals, cheap = deal_sets(ls, cm)
        recs.append({"vk": vk, "bp": bp, "name": b["name"], "sf": sf, "foil": foil, "set": exp["code"], "exp": exp["id"],
                     "set_name": exp["name"], "price": logic.ref_price(ls, cm), "cm": cm, "cm_low": cm_low, "cm_chg": cm_day(b, foil, cmk),
                     "stock": sum(p["quantity"] for p in ls),
                     "stock_zero": sum(p["quantity"] for p in ls if logic.is_zero(p)),
                     "deals": deals, "cheap": cheap})
        snap += [(p["id"], vk, p["quantity"], exp["id"]) for p in ls]
        prices.update((p["id"], p["price"]["cents"]) for p in ls if p["id"] in watch_pids)
    sealed = []
    for bp, ls in sealed_ls.items():
        b = sealed_bps[bp]
        cm, cm_low = cm_prices(b, False, cmk)
        if not cm:  # same rule as cards: no Cardmarket price, no deal
            continue
        sealed += [{"bp": bp, "name": b["name"], "set": exp["code"], "set_name": exp["name"], "cat": b["category_id"],
                    "img": b.get("image_url"), "cm": cm, "cm_low": cm_low, "prof": kl, **d}
                   for kl, langs in logic.lang_profiles(ls).items()
                   if (d := logic.find_deal(ls, langs, cm, min_copies=logic.MIN_COPIES_SEALED))]
    return recs, snap, sealed, prices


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


# deal summary kept in the log; the user's default profile wins when the same listing is a deal in several
PREF = [("en+it", "nm-sp-mp"), ("all", "nm-sp-mp"), ("all", "all")]
KEEP = ["bp", "name", "set_name", "sf", "foil", "price", "next_price", "discount", "saving", "lang", "condition", "cm", "cm_low",
        "qty", "country", "rv"]


def update_deal_log(log, deals, prices, live, ok_ids, now):
    """Tracks each deal listing: active while it is a deal; then sold (listing gone: sold or removed),
    repriced (still listed at another price) or ended (same price, no longer a deal). The listing's price now comes from
    the live recheck of its card if there was one (live: {bp: {id: cents}}), else from the expansion feed (prices).
    Returns the last WEEK_DAYS days."""
    iso = now.strftime("%Y-%m-%dT%H:%M:%SZ")
    cur = {}
    for d in deals:
        e = cur.setdefault(str(d["product_id"]), {"d": None, "profs": [], "exp": d.get("exp")})
        e["profs"].append([d["prof"], d["pc"]])
        if e["d"] is None or (d["prof"], d["pc"]) in PREF[:1]:
            e["d"] = {k: d.get(k) for k in KEEP}
    for pid, e in log.items():
        if e["status"] != "active" or pid in cur:
            continue
        bp = e["d"]["bp"]
        if bp in live:
            now_price = live[bp].get(int(pid))
        elif e.get("exp") in ok_ids:
            now_price = prices.get(int(pid))
        else:
            continue  # its expansion was not fetched this run: unknown, stays active
        e["status"] = "sold" if now_price is None else "repriced" if now_price != e["d"]["price"] else "ended"
        e["end"] = iso
    for pid, c in cur.items():
        e = log.get(pid)
        if e and e["status"] == "active":
            e.update(last=iso, profs=c["profs"], d=c["d"])
        else:
            log[pid] = {"d": c["d"], "profs": c["profs"], "exp": c["exp"], "first": iso, "last": iso, "status": "active"}
    cut = (now - timedelta(days=WEEK_DAYS)).strftime("%Y-%m-%dT%H:%M:%SZ")
    for pid in [p for p, e in log.items() if e["last"] < cut]:
        del log[pid]
    return sorted(({**e["d"], "product_id": int(p), "profs": e["profs"], "first": e["first"], "last": e["last"],
                    "status": e["status"], "end": e.get("end")} for p, e in log.items()), key=lambda x: x["first"], reverse=True)


def update_risk_log(state, radar, today):
    """Once a day logs [risk, price] of the 300 highest-risk and 300 low-risk groups; 7 and 14 days later
    compares with today's price (logic.verify_stats). Returns the verification table for the site."""
    path = os.path.join(state, "risk_log.json.gz")
    log = _load(path, {})
    if today not in log:
        scored = [g for g in radar if g["risk"] is not None and not g.get("stale_price")]
        high = sorted(scored, key=lambda g: -g["risk"])[:300]
        low = sorted((g for g in scored if g["risk"] < 34), key=lambda g: zlib.crc32(g["gid"].encode()))[:300]
        log[today] = {g["gid"]: [g["risk"], g["price"]] for g in high + low}
    cut = (date.fromisoformat(today) - timedelta(days=RISK_LOG_DAYS)).isoformat()
    log = {d: v for d, v in log.items() if d >= cut}
    _write(path, _dump(log), gz=True)
    now = {g["gid"]: g["price"] for g in radar if not g.get("stale_price")}
    res = {}
    for h in (7, 14):
        rows = []
        for d in sorted(log):
            if d <= (date.fromisoformat(today) - timedelta(days=h)).isoformat():
                rows.append({"date": d, **logic.verify_stats(log[d], now)})
        res[str(h)] = rows[-30:]
    return {"days_logged": len(log), "horizons": res}


def main(argv=None):
    ap = argparse.ArgumentParser()
    ap.add_argument("--state", required=True)
    ap.add_argument("--out", required=True)
    ap.add_argument("--limit", type=int)
    ap.add_argument("--bulk", default="out/default_cards.json")
    ap.add_argument("--mkm", default="mkm/stock.json")
    a = ap.parse_args(argv)
    now = datetime.now(timezone.utc)
    today = now.strftime("%Y-%m-%d")
    st = lambda f: os.path.join(a.state, f)

    idx, curr_names = scryfall_index(a.bulk)
    staples = goldfish.daily(st("staples.json"), today)
    try:
        cmk = cardmarket.price_index()
    except Exception as e:  # fall back to Scryfall's trend for this run
        print(f"cardmarket price guide failed: {type(e).__name__}", file=sys.stderr)
        cmk = {}
    prev_names = _load(st("names.json.gz"), {})
    history = load_history(a.state)
    logic.drop_placeholders(history)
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
    deal_log = _load(st("deal_log.json"), {})
    watch_pids = {int(k) for k, e in deal_log.items() if e["status"] == "active"}

    def work(exp):
        try:
            return exp, fetch_expansion(exp, cat, idx, tracked, cmk, watch_pids)
        except Exception as e:  # one bad expansion must not stop the run; never log headers/tokens
            print(f"expansion {exp.get('code')} failed: {type(e).__name__}", file=sys.stderr)
            return exp, None

    with ThreadPoolExecutor(max_workers=3) as pool:
        results = list(pool.map(work, exps))

    recs, snap, sealed, prices, ok_ids, failed = [], [], [], {}, set(), 0
    for exp, res in results:
        if res is None:
            failed += 1
        else:
            recs += res[0]
            snap += res[1]
            sealed += res[2]
            prices.update(res[3])
            ok_ids.add(exp["id"])
    if failed > max(10, len(exps) // 20):  # before any state write: keep yesterday's data rather than publish a hollow run
        sys.exit(f"too many failed expansions: {failed}/{len(exps)}")
    live_prices = {}
    rechecked = recheck(recs, live_prices=live_prices)
    print(f"live recheck: {rechecked[0]}/{rechecked[1]} cards with deals")

    # sales vs previous snapshot (none -> all 0)
    prev_by = defaultdict(dict)
    for pid, vk, q, _ in prev_snap:
        prev_by[vk][pid] = q
    cur_by = defaultdict(dict)
    for pid, vk, q, _ in snap:
        cur_by[vk][pid] = q
    for r in recs:
        r["sales"] = logic.estimate_sales(prev_by.get(r["vk"], {}), cur_by[r["vk"]]) if prev_snap else 0
    # the per-expansion feed is a cached copy refreshed a few times a day: a run that sees exactly the previous run's
    # listings learned nothing, and copying them into today's row would make every 24 h change read 0 until the next refresh
    sig = format(zlib.crc32(_dump(sorted((r["vk"], r["price"], r["stock"]) for r in recs)).encode()), "x")
    same_feed = not failed and sig == _read_id(st("feed.sig"))
    if same_feed:
        print("CardTrader feed unchanged since the previous run: history not updated")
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

    for r in [] if same_feed else recs:
        if r["vk"] in history or (r["price"] is not None and r["price"] >= MIN_CENTS):
            add_row(r["vk"], r["price"], r["cm"], r["stock"], r["sales"])
    history = {k: v for k, v in ((k, [x for x in v if x[0] >= cutoff]) for k, v in history.items()) if v}
    save_history(a.state, history)
    _write(st("feed.sig"), sig)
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
    radar, shards, bp_gid, vk_sales = [], defaultdict(dict), {}, {}
    def vchg(v, n):
        """One version's price change; None when it is over 3x Cardmarket: its cheap NM English Zero copies are gone
        and a lone high listing is left, which is not a market move."""
        if v["now"] is not None and v["cm"] and v["now"] > logic.OUTLIER * v["cm"]:
            return None
        return logic.change7([x[1] for x in history.get(v["vk"], [])], n)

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
               "stock": stock, "stock_zero": sum(v["stock_zero"] for v in g), "stock_max7": max(x[3] for x in last7),
               "sales7": sales7,
               "cover": round(stock / (sales7 / len(last7)), 1) if sales7 else None,
               "risk": logic.risk_score(series, ev_by_name.get(cheap["name"], []), today,
                                        curr_names.get(cheap["name"], {}).get("edh")),
               "stock_chg7": logic.change7([x[3] for x in series]),
               # price: the change most versions share, not the group's lowest price (logic.consensus)
               "price_chg7": logic.consensus(vchg(v, 7) for v in g),
               "stock_chg1": logic.change7([x[3] for x in series], 2),
               "price_chg1": logic.consensus(vchg(v, 2) for v in g),
               "cm_chg1": logic.consensus(v["cm_chg"] for v in g),
               "edh": curr_names.get(cheap["name"], {}).get("edh"),
               "fmt": [f for f in logic.TRACKED_FORMATS
                       if curr_names.get(cheap["name"], {}).get("leg", {}).get(f) in ("legal", "restricted")],
               "spark": [x[3] for x in series[-14:]]}
        if not live:
            rec["stale_price"] = True  # whole group sold out: last known price
        radar.append(rec)
        bp_gid.update((v["bp"], gid) for v in g)
        vk_sales.update((v["vk"], sales7) for v in g)
        # the card page reads only its shard: radar record + recent series + members
        shards[shard_of(cheap["name"])][gid] = {"radar": rec, "series": [x for x in series if x[0] >= site_cut], "members": [
            {"bp": v["bp"], "set": v["set"], "set_name": v["set_name"], "price": v["now"], "cm": v["cm"], "stock": v["stock"]} for v in g]}

    def play(r):
        """Resale potential of a deal: formats where the card is played (share, copies), EDHREC rank, its group's sales."""
        meta, edh, sales7 = staples.get(goldfish.key(r["name"])), curr_names.get(r["name"], {}).get("edh"), vk_sales.get(r["vk"])
        p = {"rv": logic.resale_score(meta, edh, sales7), "edh": edh, "sales7": sales7}
        if meta:
            p["meta"] = sorted(([f, q, c] for f, (q, c) in meta.items()), key=lambda x: -x[1])
        return p

    flat = lambda k: sorted(({"bp": r["bp"], "name": r["name"], "set": r["set"], "set_name": r["set_name"],
                              "foil": r["foil"], "sf": r["sf"], "cm": r["cm"], "cm_low": r["cm_low"], "exp": r["exp"], "prof": kl, "pc": kc,
                              "live": r.get("live", False),
                              **play(r), **d}
                             for r in recs for (kl, kc), d in r[k].items()),
                            key=lambda d: -d["saving"])
    deals, cheap = flat("deals"), flat("cheap")
    # New deals: when each deal listing (any page, any profile) was first seen; None = already there before tracking began.
    # ponytail: a listing in an expansion that failed this run drops out and comes back as new; fine while failures are rare
    fs_path = st("first_seen.json")
    prev_fs = _load(fs_path, None)
    iso = now.strftime("%Y-%m-%dT%H:%M:%SZ")
    first = {str(d["product_id"]): (prev_fs.get(str(d["product_id"]), iso) if prev_fs is not None else "") for d in deals + cheap}
    _write(fs_path, _dump(first))
    for d in deals + cheap:
        d["first"] = first[str(d["product_id"])] or None

    out = lambda f: os.path.join(a.out, f)
    hdir = out("history")
    os.makedirs(hdir, exist_ok=True)
    for f in os.listdir(hdir):
        if f.endswith(".json"):
            os.remove(os.path.join(hdir, f))
    for s, d in shards.items():
        _write(os.path.join(hdir, s + ".json"), _dump(d))
    # radar as columns + rows: the same 63k records without repeating the keys (about half the size)
    _write(out("radar.json"), _dump({"cols": RADAR_COLS, "rows": [[r.get(c) for c in RADAR_COLS] for r in radar]}))
    _write(out("deals.json"), _dump(columns(deals)))
    newest = lambda ds, lo: logic.hot_pick([d for d in ds if d["first"]], curr_names, lo=lo, newest=True)
    _write(out("cheap.json"), _dump(columns(cheap)))
    _write(out("hot.json"), _dump(logic.hot_pick(deals, curr_names)))
    _write(out("hot_cheap.json"), _dump(logic.hot_pick(cheap, curr_names, lo=0)))
    _write(out("new.json"), _dump(newest(deals, logic.HOT_MIN)))
    _write(out("new_cheap.json"), _dump(newest(cheap, 0)))
    _write(out("sealed.json"), _dump(sorted(sealed, key=lambda d: -d["saving"])))
    _write(out("events.json"), _dump({"events": events, "upcoming": upcoming}))
    _write(out("meta.json"), _dump({"updated": now.strftime("%Y-%m-%dT%H:%M:%SZ"),
                                    "expansions_ok": len(ok_ids), "expansions_failed": failed,
                                    "variants": len(recs), "deals": sum(d["prof"] == "all" and d["pc"] == "nm-sp-mp" for d in deals),
                                    "rechecked": rechecked,
                                    "finished": datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")}))
    week = update_deal_log(deal_log, deals, prices, live_prices, ok_ids, now)
    _write(st("deal_log.json"), _dump(deal_log))
    _write(out("week.json"), _dump(columns(week)))
    if cmk and os.path.exists(a.mkm):  # without the guide, keep yesterday's mkm.json and its trend history
        try:
            stock = _load(a.mkm, {})
            mine, mh = mkm.rows(stock["rows"], cmk, _load(st("mkm_trend.json"), {}), today)
            _write(st("mkm_trend.json"), _dump(mh))
            _write(out("mkm.json"), _dump({"exported": stock.get("exported"), "rows": mine}))
        except Exception as e:  # a bad export must not stop the collection
            print(f"mkm stock skipped: {type(e).__name__} {e}", file=sys.stderr)
    verify = update_risk_log(a.state, radar, today)
    _write(out("verify.json"), _dump(verify))
    notify.run(a.state, radar, deals, today, bp_gid)
    print(f"ok={len(ok_ids)} failed={failed} variants={len(recs)} radar={len(radar)} deals={len(deals)}")


if __name__ == "__main__":
    main()
