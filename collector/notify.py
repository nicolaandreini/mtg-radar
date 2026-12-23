"""Telegram bot, run once per collect: answers commands and sends alerts. Silent if the secrets are missing.

Commands: /segui <carta>, /smetti <carta>, /lista, /soglia <0-100>, /aiuto.
Alerts: new top-10 deals (English + Italian, NM+SP+MP, biggest discount among those <= Cardmarket +5%), followed cards (risk over the threshold, stock -20% or
price +15% in a day, deals), and once a day your own CardTrader listings (price rising, or yours under the Zero minimum)
and your Cardmarket stock (trend well above your price).
Only dedupe keys and the watch list are stored (state/telegram.json); the inventory is never written to disk.
"""
import html
import json
import os
import sys
import urllib.parse
import urllib.request
from datetime import date, timedelta

import ct
import logic

API = "https://api.telegram.org/bot{}/{}"
DEFAULT_PROFILE = ("en+it", "nm-sp-mp")  # same defaults as the site
KEEP_DAYS = 7  # a key is not re-sent for 7 days
CM_TOL = 1.05  # "in line with Cardmarket": at most 5% above the avg7 (same as the site)
MKM_UP, MKM_MIN = 1.15, 50  # your Cardmarket card: trend at least 15% and 0,50 euro above your price
HELP = ("<b>MTG Radar</b>: comandi\n"
        "/segui &lt;carta&gt; — avvisi su una carta (rischio, stock, prezzo, offerte)\n"
        "/smetti &lt;carta&gt; — smetti di seguirla\n"
        "/lista — carte seguite e soglia\n"
        "/soglia &lt;0-100&gt; — rischio minimo per l'avviso (ora {risk_min})\n"
        "Ricevi anche le nuove top 10 offerte e, una volta al giorno, gli avvisi sulle tue carte in vendita su CardTrader e Cardmarket.")


def _call(token, method, **params):
    req = urllib.request.Request(API.format(token, method), data=urllib.parse.urlencode(params).encode())
    with urllib.request.urlopen(req, timeout=30) as r:
        return json.load(r)


def send(token, chat, lines):
    """Joins lines into messages under Telegram's 4096-char cap, splitting only between lines."""
    msg = ""
    for line in lines:
        if msg and len(msg) + len(line) > 3800:
            _call(token, "sendMessage", chat_id=chat, text=msg, parse_mode="HTML", disable_web_page_preview="true")
            msg = ""
        msg += line + "\n"
    if msg:
        _call(token, "sendMessage", chat_id=chat, text=msg, parse_mode="HTML", disable_web_page_preview="true")


def handle(text, cfg, known):
    """One command -> reply text. `known` maps lower-case card names to their spelling in the radar."""
    parts = text.strip().split(maxsplit=1)
    cmd = parts[0].split("@")[0].lower() if parts else ""
    arg = parts[1].strip() if len(parts) > 1 else ""
    if cmd == "/segui" and arg:
        name = known.get(arg.lower(), arg)
        if name.lower() not in {w.lower() for w in cfg["watch"]}:
            cfg["watch"].append(name)
        note = "" if arg.lower() in known else " (non è nel radar ora: controllo il nome esatto in inglese)"
        return f"Seguo <b>{html.escape(name)}</b>{note}."
    if cmd == "/smetti" and arg:
        before = len(cfg["watch"])
        cfg["watch"] = [w for w in cfg["watch"] if w.lower() != arg.lower()]
        return f"Non seguo più <b>{html.escape(arg)}</b>." if len(cfg["watch"]) < before else "Non la stavo seguendo."
    if cmd == "/lista":
        ws = ", ".join(html.escape(w) for w in cfg["watch"]) or "nessuna"
        return f"Carte seguite: {ws}\nSoglia rischio: {cfg['risk_min']}"
    if cmd == "/soglia" and arg.isdigit() and 0 <= int(arg) <= 100:
        cfg["risk_min"] = int(arg)
        return f"Soglia rischio: {cfg['risk_min']}."
    return HELP.format(risk_min=cfg["risk_min"])


def _eur(c):
    return "–" if c is None else f"{c / 100:.2f} €".replace(".", ",")


def _link(bp):
    return html.escape(logic.with_ref(f"https://www.cardtrader.com/en/cards/{bp}"))


def _deal_line(d):
    return (f"💸 <b>{html.escape(d['name'])}</b> ({html.escape(d['set_name'])}{', foil' if d['foil'] else ''}) "
            f"{_eur(d['price'])} invece di {_eur(d['next_price'])} (−{round(d['discount'] * 100)}%), "
            f"{html.escape(d['condition'] or '')} {html.escape((d['lang'] or '').upper())} · "
            f"<a href=\"{_link(d['bp'])}\">Compra</a>")


def alerts(cfg, radar, deals, today, inv=None, bp_gid=None, mkm=None):
    """-> [(dedupe key, html line)] for this run. inv: your CardTrader products, mkm: your Cardmarket
    stock (mkm.rows), both only once a day."""
    out = []
    mine = [d for d in deals if (d.get("prof"), d.get("pc")) == DEFAULT_PROFILE]
    # best = biggest discount on the next Zero offer, among those at or below Cardmarket avg7 (+5%), like the site
    good = [d for d in mine if d.get("cm") and d["price"] <= d["cm"] * CM_TOL]
    for d in sorted(good, key=lambda d: (-d["discount"], -d["saving"]))[:10]:
        out.append((f"deal:{d['product_id']}", _deal_line(d)))
    watch = {w.lower() for w in cfg["watch"]}
    for d in mine:
        if d["name"].lower() in watch:
            out.append((f"deal:{d['product_id']}", "⭐ " + _deal_line(d)))
    for g in radar:
        if g["name"].lower() not in watch:
            continue
        who = f"<b>{html.escape(g['name'])}</b>{' foil' if g['foil'] else ''} ({_eur(g['price'])})"
        link = f" · <a href=\"{_link(g['bp'])}\">CardTrader</a>"
        if g.get("risk") is not None and g["risk"] >= cfg["risk_min"]:
            out.append((f"risk:{g['gid']}", f"🔥 {who}: rischio spike {g['risk']}{link}"))
        if g.get("stock_chg1") is not None and g["stock_chg1"] <= -0.2:
            out.append((f"stock:{g['gid']}:{today}", f"📉 {who}: stock {round(g['stock_chg1'] * 100)}% in un giorno{link}"))
        if g.get("price_chg1") is not None and g["price_chg1"] >= 0.15:
            out.append((f"price:{g['gid']}:{today}", f"📈 {who}: prezzo Zero +{round(g['price_chg1'] * 100)}% in un giorno{link}"))
    by_gid = {g["gid"]: g for g in radar}
    for p in inv or []:
        g = by_gid.get((bp_gid or {}).get(p["bp"]))
        if not g:
            continue
        who = f"<b>{html.escape(g['name'])}</b> (la vendi a {_eur(p['price'])})"
        if g.get("price_chg7") is not None and g["price_chg7"] >= 0.2:
            out.append((f"inv-up:{g['gid']}", f"💼 {who}: prezzo Zero +{round(g['price_chg7'] * 100)}% in 7 giorni, ora {_eur(g['price'])}"))
        if g.get("price") and p["price"] < 0.9 * g["price"]:
            out.append((f"inv-low:{p['id']}", f"💼 {who}: sei sotto il minimo Zero di {_eur(g['price'])}"))
    low = [r for r in mkm or [] if r.get("trend") and r["trend"] >= MKM_UP * r["eur"] and r["trend"] - r["eur"] >= MKM_MIN
           and f"mkm:{r['a']}" not in cfg["sent"]]
    for r in sorted(low, key=lambda r: r["eur"] - r["trend"])[:10]:
        out.append((f"mkm:{r['a']}", f"🏷 <b>{html.escape(r['n'])}</b>{' foil' if r.get('f') else ''}: su Cardmarket la vendi a {_eur(r['eur'])}, "
                                     f"il trend è {_eur(r['trend'])} · <a href=\"{html.escape(r['url'])}\">Cardmarket</a>"))
    seen, uniq = set(), []
    for k, line in out:
        if k not in seen:
            seen.add(k)
            uniq.append((k, line))
    return uniq


def run(state, radar, deals, today, bp_gid, mkm=None):
    token, chat = os.environ.get("TELEGRAM_TOKEN", "").strip(), os.environ.get("TELEGRAM_CHAT_ID", "").strip()
    if not token or not chat:
        return
    path = os.path.join(state, "telegram.json")
    cfg = {"offset": 0, "watch": [], "risk_min": 60, "sent": {}, "inv_day": None}
    if os.path.exists(path):
        cfg.update(json.load(open(path, encoding="utf-8")))
    known = {g["name"].lower(): g["name"] for g in radar}
    try:  # never log the URL: it contains the bot token
        for u in _call(token, "getUpdates", offset=cfg["offset"], timeout=0).get("result", []):
            cfg["offset"] = u["update_id"] + 1
            m = u.get("message") or {}
            if str(m.get("chat", {}).get("id")) == chat and m.get("text"):
                send(token, chat, [handle(m["text"], cfg, known)])
        inv = None
        if cfg["inv_day"] != today:
            try:
                inv = [{"id": p["id"], "bp": p["blueprint_id"], "price": p["price_cents"]} for p in ct.get("/products/export")]
            except Exception as e:
                print(f"telegram: inventory failed: {type(e).__name__}", file=sys.stderr)
            cfg["inv_day"] = today
        else:
            mkm = None
        new = [(k, line) for k, line in alerts(cfg, radar, deals, today, inv, bp_gid, mkm) if k not in cfg["sent"]]
        if new:
            send(token, chat, [f"<b>MTG Radar</b> · {len(new)} novità"] + [line for _, line in new])
            for k, _ in new:
                cfg["sent"][k] = today
    except Exception as e:
        print(f"telegram failed: {type(e).__name__}", file=sys.stderr)
    cut = (date.fromisoformat(today) - timedelta(days=KEEP_DAYS)).isoformat()
    cfg["sent"] = {k: d for k, d in cfg["sent"].items() if d >= cut}
    with open(path + ".tmp", "w", encoding="utf-8") as f:
        json.dump(cfg, f, ensure_ascii=False)
    os.replace(path + ".tmp", path)
