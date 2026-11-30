from logic import *


def L(id, cents, cond="Near Mint", lang="en", zero=True, foil=False, graded=False, **flags):
    return {"id": id, "blueprint_id": id + 1000, "quantity": 1,
            "price": {"cents": cents, "currency": "EUR"},
            "properties_hash": {"condition": cond, "mtg_language": lang, "mtg_foil": foil,
                                "signed": False, "altered": False, **flags},
            "graded": graded,
            "user": {"can_sell_via_hub": zero, "country_code": "IT", "one_day_ready": False}}


def test_ref_price():
    assert ref_price([L(1, 500, "Slightly Played"), L(2, 800), L(3, 300, lang="it"), L(4, 200, zero=False)]) == 800
    assert ref_price([L(1, 500, lang="de")]) is None


def test_threshold():
    assert deal_threshold(1) == 0.37
    assert deal_threshold(50) == 0.15
    assert abs(deal_threshold(10) - 0.26) < 1e-9


def test_deal():
    d = find_deal([L(1, 300), L(2, 1000)])
    assert abs(d["discount"] - 0.7) < 1e-9 and d["saving"] == 700
    assert d["product_id"] == 1 and d["price"] == 300 and d["next_price"] == 1000 and d["country"] == "IT" and d["one_day"] is False
    assert find_deal([L(1, 300), L(2, 450)]) is None
    assert find_deal([L(1, 300, "Slightly Played"), L(2, 1000)])["cond_warning"] is False
    assert find_deal([L(1, 300, "Played"), L(2, 1000)])["cond_warning"] is True
    assert find_deal([L(1, 300, "Played"), L(2, 1000, "Played")])["cond_warning"] is False
    assert find_deal([L(1, 300, graded=True), L(2, 1000)]) is None
    assert find_deal([L(1, 30), L(2, 1000)]) is None
    d = find_deal([L(1, 30), L(2, 300), L(3, 1000)])
    assert d["price"] == 300 and d["next_price"] == 1000 and d["product_id"] == 2


if __name__ == "__main__":
    test_ref_price()
    test_threshold()
    test_deal()
    print("ok")
