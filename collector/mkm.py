"""My Cardmarket stock (mkm/stock.json, from mkm/snippet_prezzi_italia.js) priced with the Cardmarket price guide, plus a daily trend history."""
from datetime import date, timedelta

HIST_DAYS = 45


def _ago(hist, today, days):
    """Trend on the latest recorded day at least `days` days before today, else None."""
    cut = (date.fromisoformat(today) - timedelta(days=days)).isoformat()
    return next((t for d, t in reversed(hist) if d <= cut), None)


def rows(stock, cmk, hist, today):
    """(articles with the guide prices of their product and finish, updated trend history {"pid:f": [[day, trend]]})."""
    out, seen = [], {}
    for a in stock:
        g, f = cmk.get(a.get("p")), 1 if a.get("f") else 0
        k = f"{a.get('p')}:{f}"
        r = dict(a, trend=None, avg1=None, avg7=None, avg30=None, low=None, t7=None, t30=None)
        if g:
            r.update(trend=g[4 + f], avg1=g[6 + f], avg7=g[f], avg30=g[8 + f], low=g[2 + f])
            if r["trend"] is not None and k not in seen:
                seen[k] = [x for x in hist.get(k, []) if x[0] != today][-HIST_DAYS:] + [[today, r["trend"]]]
        h = seen.get(k, hist.get(k, []))
        r["t7"], r["t30"] = _ago(h, today, 7), _ago(h, today, 30)
        out.append(r)
        if k not in seen and k in hist:  # missing from today's guide: keep its history, drop only what is no longer in stock
            seen[k] = hist[k]
    return out, seen
