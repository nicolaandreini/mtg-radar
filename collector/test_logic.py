from logic import *


def L(id, cents, cond="Near Mint", lang="en", zero=True, foil=False, graded=False, qty=1, **flags):
    return {"id": id, "blueprint_id": id + 1000, "quantity": qty,
            "price": {"cents": cents, "currency": "EUR"},
            "properties_hash": {"condition": cond, "mtg_language": lang, "mtg_foil": foil,
                                "signed": False, "altered": False, **flags},
            "graded": graded,
            "user": {"can_sell_via_hub": zero, "country_code": "IT", "one_day_ready": False}}


def test_ref_price():
    assert ref_price([L(1, 500, "Slightly Played"), L(2, 800), L(3, 300, lang="it"), L(4, 200, zero=False)]) == 800
    assert ref_price([L(1, 500, lang="de")]) is None


def test_placeholder():
    assert ref_price([L(1, 1839318), L(2, 900)], cm=118) == 900  # 18.393 € listing on a 1,18 € card: placeholder
    assert ref_price([L(1, 1839318)], cm=118) is None
    assert ref_price([L(1, 1839318)]) == 1839318  # no Cardmarket price: no way to tell
    assert ref_price([L(1, 40)], cm=3) == 40  # bulk: 13x CM but only 0,37 euro over it
    assert is_placeholder(99999999, 134) and not is_placeholder(800, 200) and not is_placeholder(None, 100)
    h = {"a:n": [["2026-11-30", 1839318, 118, 5, 0], ["2026-12-01", 150, 118, 4, 1]]}
    drop_placeholders(h)
    assert h["a:n"][0][1] is None and h["a:n"][1][1] == 150


def test_cheap():
    fd = lambda ls: find_deal(ls, min_copies=1, **CHEAP)
    d = fd([L(1, 80), L(2, 160)])
    assert d and d["saving"] == 80 and d["price"] == 80
    assert fd([L(1, 10), L(2, 15)]) is None  # 5 cents saved
    assert fd([L(1, 5), L(2, 100)]) is None  # under 0,10
    assert fd([L(1, 200), L(2, 900)]) is None  # 2 euro is not under 2 euro
    assert fd([L(1, 150), L(2, 200)]) is None  # 25% < 37%
    assert find_deal([L(1, 80), L(2, 160)], min_copies=1) is None  # main deals unchanged: saving under 2 euro


def test_hot_new():
    names = {"A": {"leg": {"modern": "legal"}}, "B": {"leg": {"modern": "legal"}}}
    mk = lambda name, price, disc, first: {"name": name, "prof": "en+it", "pc": "nm-sp", "cm": 1000, "price": price,
                                           "discount": disc, "first": first}
    ds = [mk("A", 150, .5, "t1"), mk("B", 120, .4, "t2"), mk("A", 100, .6, "t0")]
    assert hot_pick(ds, names) == []  # main hot: from 2 euro
    assert [(d["name"], d["discount"]) for d in hot_pick(ds, names, lo=0)] == [("A", .6), ("B", .4)]
    assert [(d["name"], d["first"]) for d in hot_pick(ds, names, lo=0, newest=True)] == [("B", "t2"), ("A", "t1")]


def test_threshold():
    assert deal_threshold(1) == 0.37
    assert deal_threshold(50) == 0.15
    assert abs(deal_threshold(10) - 0.26) < 1e-9


def test_deal():
    fd = lambda ls, **k: find_deal(ls, min_copies=1, **k)  # rule tests, copies tested below
    d = fd([L(1, 300), L(2, 1000)])
    assert abs(d["discount"] - 0.7) < 1e-9 and d["saving"] == 700
    assert d["product_id"] == 1 and d["price"] == 300 and d["next_price"] == 1000 and d["country"] == "IT" and d["one_day"] is False and d["qty"] == 1
    assert fd([L(1, 300), L(2, 450)]) is None
    assert fd([L(1, 300, "Slightly Played"), L(2, 1000)])["cond_warning"] is False
    assert fd([L(1, 300, "Played"), L(2, 1000)])["cond_warning"] is True
    assert fd([L(1, 300, "Played"), L(2, 1000, "Played")])["cond_warning"] is False
    assert fd([L(1, 300, graded=True), L(2, 1000)]) is None
    assert fd([L(1, 30), L(2, 1000)]) is None
    assert fd([L(1, 45), L(2, 47), L(3, 55), L(4, 267)]) is None  # Agent of Erebos: 0,55 is not the cheapest


def test_deal_guards():
    # thin pool: fewer than MIN_COPIES Zero copies -> no deal
    assert find_deal([L(1, 300), L(2, 1000)]) is None
    assert find_deal([L(1, 300, qty=5), L(2, 1000, qty=5)])["copies"] == 10
    # placeholder next price (> OUTLIER x Cardmarket avg7) -> no deal; without cm it stays
    big = [L(1, 300, qty=9), L(2, 99999999)]
    assert find_deal(big, cm=400) is None and find_deal(big) is not None
    # language pools: the comparison happens inside the chosen languages
    ls = [L(1, 300, lang="jp", qty=10), L(2, 1000, lang="jp"), L(3, 350, qty=10), L(4, 1200)]
    assert find_deal(ls) is None  # all languages pooled: 3,00 vs 3,50 is no deal
    assert find_deal(ls, langs={"jp"})["next_price"] == 1000
    assert find_deal(ls, langs={"en"})["price"] == 350
    assert find_deal(ls, langs={"en", "it"})["next_price"] == 1200
    assert find_deal(ls, langs={"it"}) is None
    assert set(lang_profiles(ls)) == {"all", "en+it", "en", "jp"}


def test_deal_missed():
    # thin pool: fine when Cardmarket confirms the price, not when it is above
    thin = [L(1, 1466), L(2, 8064)]
    assert find_deal(thin, cm=2914)["price"] == 1466 and find_deal(thin, cm=1400) is None and find_deal([L(1, 1466)], cm=2914) is None
    # two listings at the same lowest price are both bargains; the better condition is shown
    tie = find_deal([L(1, 1008, "Played", qty=5), L(2, 1008, qty=5), L(3, 1411)])
    assert tie["product_id"] == 2 and tie["next_price"] == 1411
    assert find_deal([L(1, 1008, qty=5), L(2, 1008, qty=5)]) is None  # nothing dearer to compare with


def test_first_seen():
    assert first_seen(None, 1000, "t2") == ["t2", 1000] and first_seen(["t1", 1000], 950, "t2") == ["t1", 1000]
    assert first_seen(["t1", 1000], 900, "t2") == ["t2", 900]  # price cut: a new deal
    assert first_seen(["", None], 500, "t2") == ["", 500]  # saved without a price


def test_deal_conds():
    ls = [L(1, 100, "Poor", qty=10), L(2, 300, "Moderately Played", qty=10), L(3, 1000), L(4, 1200, "Slightly Played")]
    assert find_deal(ls)["price"] == 100  # all conditions: Poor 1,00 vs MP 3,00
    d = find_deal(ls, conds=COND_PROFILES["nm-sp-mp"])
    assert d["price"] == 300 and d["next_price"] == 1000 and d["cond_warning"] is True
    assert find_deal(ls, conds=COND_PROFILES["nm-sp"]) is None  # 10,00 vs 12,00: no deal, and only 2 copies


def test_ref_verify():
    assert with_ref("https://x.com/cards/1") == "https://x.com/cards/1?share_code=nicolaninoandreini"
    assert with_ref("https://x.com/a?b=1#t") == "https://x.com/a?b=1&share_code=nicolaninoandreini#t"
    v = verify_stats({"a": [80, 100], "b": [70, 100], "c": [10, 100], "d": [90, None]}, {"a": 150, "b": 110, "c": 90})
    assert v["high"] == {"n": 2, "median": 0.3, "hit": 0.5} and v["low"] == {"n": 1, "median": -0.1, "hit": 0.0}


def test_change7():
    assert change7([100, None, 80]) == -0.2
    assert change7([None, 50]) is None and change7([0, 5]) is None
    assert change7([100, 90, 120], 2) == round(30 / 90, 4)
    assert change7(list(range(1, 20))) == round((19 - 13) / 13, 4)


def test_consensus():
    assert consensus([0.3, 0.0]) == 0.0  # one version of two moving alone: no move
    assert consensus([0.3, 0.0, None, 0.1]) == 0.1 and consensus([-0.2, -0.1]) == -0.1
    assert consensus([0.2, 0.25, 0.3]) == 0.25 and consensus([None]) is None


def V(name, price, foil=False, **kw):
    return {"name": name, "foil": foil, "price": price, **kw}


def test_estimate_sales():
    assert estimate_sales({1: 4, 2: 1}, {1: 1, 3: 5}) == 3.5
    assert estimate_sales({}, {1: 4}) == 0


def test_group_variants():
    vs = [V("A", 400), V("A", 130), V("A", 100), V("A", 110), V("A", 105, foil=True), V("A", None)]
    g = [[v["price"] for v in grp] for grp in group_variants(vs)]
    assert sorted(g) == [[100, 110, 130], [105], [400]], g


def test_group_series():
    a = [["2026-01-01", 100, 150, 5, 1.0], ["2026-01-02", None, None, 4, 0.5]]
    b = [["2026-01-01", 90, None, 3, 2.0], ["2026-01-02", 120, 200, 2, 1.0]]
    assert group_series([a, b]) == [["2026-01-01", 90, None, 8, 3.0], ["2026-01-02", 120, 200, 6, 1.5]]


def _s(stocks, sales, price=100, cm=100):
    return [["2026-01-%02d" % (i + 1), price, cm, st, sa] for i, (st, sa) in enumerate(zip(stocks, sales))]


def test_risk():
    assert risk_score(_s([1, 1], [0, 0]), [], "2026-01-10") is None
    assert risk_score(_s([3, 2, 1], [1, 1, 1]), [], "2026-01-10") is None  # 3 copies: one sale is not a spike
    assert risk_score(_s([60, 30, 2], [0, 10, 10]), [], "2026-01-10") > 0  # real sell-out from 60 copies still scored
    assert risk_score(_s([100] * 5, [0] * 5), [], "2026-01-10") == 0
    hot = _s([100, 80, 60, 40, 20], [20] * 5, cm=200)
    r = risk_score(hot, [], "2026-01-10")
    assert r >= 55, r  # cover 24,6 + drop 25 + gap 10 with the current WEIGHTS
    assert risk_score(hot, [], "2026-01-10", edh=100) >= r + 9  # top EDHREC demand adds ~the full demand weight
    assert risk_score(hot, [{"date": "2026-01-05", "type": "reprint"}], "2026-01-10") < r
    assert risk_score(hot, [{"date": "2025-01-05", "type": "reprint"}], "2026-01-10") == r
    assert risk_score(hot, [{"date": "2026-01-05", "type": "unban"}], "2026-01-10") > r


def test_market_risk():
    hot, still = _s([100, 80, 60, 40, 20], [20] * 5), _s([100] * 5, [0] * 5)
    day, own = "2026-01-10", risk_score(_s([100, 80, 60, 40, 20], [20] * 5), [], "2026-01-10")
    assert market_risk([hot], [], [], day) == own  # the card's only version
    assert market_risk([hot], [_s([0] * 5, [0] * 5), still[:2]], [], day) == own  # the others: sold out long ago, or just printed
    assert market_risk([hot], [still], [], day) == 0 and market_risk([hot, still], [], [], day) == 0  # one version alone
    assert market_risk([hot], [hot], [], day) == own and market_risk([hot, hot, still], [], [], day) > 0
    assert market_risk([_s([3, 2, 1], [1] * 3)], [hot], [], day) is None


def test_resale():
    assert resale_score(None, None, None) == 0
    assert resale_score(None, 200, None) == 100 and resale_score(None, 2000, None) == 50 and resale_score(None, 20000, None) == 0
    assert resale_score({"modern": [0.25, 4]}, None, None) == 100
    assert resale_score({"vintage": [0.5, 4]}, None, None) == 40  # small format weighs less
    assert resale_score({"modern": [0.125, 2]}, None, 20) == round(100 * (0.75 * 0.5 + 0.25))
    assert resale_score(None, 50, 0) == 75  # known zero sales pull it down


def C(leg=None, sets=()):
    return {"leg": leg or {}, "sets": list(sets)}


def test_diff_events():
    T = "2026-01-10"
    ev = lambda p, c: [(e["type"], e["name"], e.get("format"), e.get("set")) for e in diff_events(p, c, T)]
    assert diff_events({}, {"A": C({"modern": "banned"})}, T) == []
    assert diff_events({"A": C({"modern": "legal"})}, {"A": C({"modern": "banned"})}, T) == [
        {"date": T, "type": "ban", "name": "A", "format": "modern"}]
    assert ev({"A": C({"vintage": "restricted"})}, {"A": C({"vintage": "banned"})}) == [("ban", "A", "vintage", None)]
    assert ev({"A": C({"legacy": "banned"})}, {"A": C({"legacy": "legal"})}) == [("unban", "A", "legacy", None)]
    assert ev({"A": C({"vintage": "banned"})}, {"A": C({"vintage": "restricted"})}) == [("unban", "A", "vintage", None)]
    assert ev({"A": C({"pioneer": "not_legal"})}, {"A": C({"pioneer": "legal"})}) == [("legal", "A", "pioneer", None)]
    assert ev({"A": C({})}, {"A": C({"pioneer": "legal"})}) == [("legal", "A", "pioneer", None)]
    assert ev({"A": C({"alchemy": "legal"})}, {"A": C({"alchemy": "banned"})}) == []
    assert ev({"A": C({"modern": "legal"})}, {"A": C({"modern": "legal"})}) == []
    assert ev({"A": C(sets=["x"])}, {"A": C(sets=["x", "y"])}) == [("reprint", "A", None, "y")]
    assert ev({"A": C()}, {"A": C(), "B": C({"modern": "banned"}, ["z"])}) == []


def test_hot_pick():
    D = lambda name, price, cm, disc, prof="en+it", pc="nm-sp": {"name": name, "price": price, "cm": cm, "discount": disc,
                                                                 "prof": prof, "pc": pc}
    names = {"Ok": {"leg": {"modern": "legal"}, "edh": None},
             "Edh": {"leg": {"legacy": "legal", "commander": "legal"}, "edh": 500},
             "Old": {"leg": {"legacy": "legal"}, "edh": 25000},
             "Play": {"leg": {}, "edh": None},
             "Pau": {"leg": {"pauper": "legal"}, "edh": None},
             "Pre": {"leg": {"premodern": "legal", "legacy": "legal"}, "edh": None},
             **{f"N{i}": {"leg": {"modern": "legal"}, "edh": None} for i in range(30)}}
    pick = lambda ds: [d["name"] for d in hot_pick(ds, names)]
    assert pick([D("Ok", 500, 600, .5)]) == ["Ok"]
    assert pick([D("Edh", 500, 600, .5), D("Pau", 300, 400, .6), D("Pre", 300, 400, .4)]) == ["Pau", "Edh", "Pre"]
    assert pick([D("Old", 500, 600, .5), D("Play", 500, 600, .9), D("Unknown", 500, 600, .9)]) == []
    assert pick([D("Ok", 199, 600, .5), D("Ok", 700, 600, .5)]) == []  # under 2 euro, above Cardmarket
    assert pick([D("Ok", 500, None, .5), D("Ok", 500, 600, .5, pc="nm-sp-mp"), D("Ok", 500, 600, .5, prof="all")]) == []
    two = hot_pick([D("Ok", 500, 600, .4), D("Ok", 400, 600, .7)], names)
    assert len(two) == 1 and two[0]["discount"] == .7  # one per name, the biggest discount
    assert len(hot_pick([D(f"N{i}", 500, 600, i / 100) for i in range(30)], names)) == 12 and hot_pick([], names) == []


def test_cm_index():
    from cardmarket import index
    g = [{"idProduct": 1, "avg1": 3, "avg7": 2.5, "avg7-foil": None, "trend-foil": 9.99, "low": 1.8, "low-foil": 5, "avg30": 2},
         {"idProduct": 2, "avg7": None, "trend": 262.86, "low": 199}]  # sealed: often no avg7, only trend
    assert index(g) == {1: (250, None, 180, 500, None, 999, 300, None, 200, None),
                        2: (None, None, 19900, None, 26286, None, None, None, None, None)}


def test_mkm():
    from mkm import rows
    cmk = {5: (200, 900, 150, 700, 210, 1000, 220, 950, 190, 800)}
    stock = [{"a": 1, "p": 5, "f": False, "eur": 300}, {"a": 2, "p": 5, "f": True, "eur": 900}, {"a": 3, "p": 6, "eur": 50},
             {"a": 4, "p": 5, "f": False, "eur": 250}]
    hist = {"5:0": [["2026-11-01", 100], ["2026-12-10", 180], ["2026-12-14", 190], ["2026-12-20", 1]], "6:0": [["2026-12-01", 40]]}
    out, h = rows(stock, cmk, hist, "2026-12-20")
    assert out[0]["trend"] == 210 and out[0]["avg1"] == 220 and out[0]["avg7"] == 200 and out[0]["avg30"] == 190 and out[0]["low"] == 150
    assert out[1]["trend"] == 1000 and out[1]["avg30"] == 800 and out[1]["t7"] is None  # foil prices, no foil history yet
    assert out[0]["t7"] == 180 and out[0]["t30"] == 100 and out[3]["t7"] == 180  # same product twice: one history row
    assert out[2]["trend"] is None and out[2]["t7"] == 40  # not in the guide today: history kept as is
    assert h == {"5:0": [["2026-11-01", 100], ["2026-12-10", 180], ["2026-12-14", 190], ["2026-12-20", 210]], "5:1": [["2026-12-20", 1000]],
                 "6:0": [["2026-12-01", 40]]}
    assert rows([], cmk, hist, "2026-12-20")[1] == {}  # sold out: history dropped


if __name__ == "__main__":
    test_ref_price()
    test_placeholder()
    test_cheap()
    test_hot_new()
    test_threshold()
    test_deal()
    test_deal_guards()
    test_deal_conds()
    test_deal_missed()
    test_first_seen()
    test_ref_verify()
    test_change7()
    test_estimate_sales()
    test_group_variants()
    test_group_series()
    test_risk()
    test_market_risk()
    test_resale()
    test_diff_events()
    test_hot_pick()
    test_cm_index()
    test_mkm()
    test_consensus()
    print("ok")
