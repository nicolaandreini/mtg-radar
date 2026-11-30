import { withRef } from "./ref.js";
import { shardOf } from "./shard.js";

const app = document.getElementById("app");
const PAGE = 60;
const STALE_H = 36;
const COND = { Mint: "M", "Near Mint": "NM", "Slightly Played": "SP", "Moderately Played": "MP", "Heavily Played": "HP", Poor: "PO" };
const EV_LABEL = { ban: "Ban", unban: "Unban", legal: "Ora legale", reprint: "Ristampa" };
const cache = {};

// ---------- utils ----------
function h(tag, attrs, ...kids) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v == null || v === false) continue;
    if (k === "class") e.className = v;
    else if (k.startsWith("on")) e.addEventListener(k.slice(2), v);
    else e.setAttribute(k, v === true ? "" : v);
  }
  for (const k of kids.flat()) if (k != null && k !== false) e.append(k.nodeType ? k : document.createTextNode(k));
  return e;
}
const eur = (c) => (c == null ? "–" : (c / 100).toLocaleString("it-IT", { style: "currency", currency: "EUR" }));
const num = (n, d = 0) => (n == null ? "–" : n.toLocaleString("it-IT", { maximumFractionDigits: d }));
const fdate = (s) => s.split("-").reverse().join("/");
const debounce = (fn, ms = 200) => { let t; return (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); }; };
const ctUrl = (bp) => withRef("https://www.cardtrader.com/en/cards/" + bp);
const imgUrl = (sf, v = "small") => `https://cards.scryfall.io/${v}/front/${sf[0]}/${sf[1]}/${sf}.jpg`; // CDN, not rate-limited like api.scryfall.com
const img = (sf, name, v) => h("img", { src: sf ? imgUrl(sf, v) : null, alt: name, loading: "lazy", decoding: "async", width: 488, height: 680 });
const cap = (s) => s.charAt(0).toUpperCase() + s.slice(1);

async function load(path) {
  if (cache[path]) return cache[path];
  let r;
  try { r = await fetch(`./data/${path}`, { cache: "no-cache" }); } catch { r = null; }
  if (!r || !r.ok) throw new Error(path);
  return (cache[path] = await r.json());
}
// radar.json is {cols, rows} (smaller); older data was an array of objects
async function loadRadar() {
  if (cache.radarObjs) return cache.radarObjs;
  const r = await load("radar.json");
  return (cache.radarObjs = Array.isArray(r) ? r : r.rows.map((row) => Object.fromEntries(r.cols.map((c, i) => [c, row[i]]))));
}

// watchlist (preferite), saved in this browser only
const WKEY = "mtgr-watch";
const watch = new Set(JSON.parse(localStorage.getItem(WKEY) || "[]"));
function star(name) {
  const on = () => watch.has(name);
  const b = h("button", { type: "button", class: "star" + (on() ? " on" : ""), "aria-pressed": String(on()),
    title: "Aggiungi/togli dalle preferite. Per gli avvisi Telegram scrivi /segui " + name + " al bot." }, on() ? "★" : "☆");
  b.onclick = (e) => {
    e.preventDefault(); e.stopPropagation();
    on() ? watch.delete(name) : watch.add(name);
    localStorage.setItem(WKEY, JSON.stringify([...watch]));
    b.classList.toggle("on", on()); b.setAttribute("aria-pressed", String(on())); b.textContent = on() ? "★" : "☆";
  };
  return b;
}
const favOk = (state, name) => !state.fav || watch.has(name);
const favField = (state, onChange) => field("Preferite", sel(state, "fav", [["", "Tutte"], ["1", "Solo preferite ★"]], onChange));

// resale margin on Cardmarket: avg7 minus your Cardmarket fee, minus the Zero price plus your CardTrader costs
const FEES = { cm: 5, ct: 0, ...JSON.parse(localStorage.getItem("mtgr-fees") || "{}") };
const margin = (d) => (d.cm ? Math.round(d.cm * (1 - FEES.cm / 100) - d.price * (1 + FEES.ct / 100)) : null);
const marginEl = (d) => { const m = margin(d); return m == null ? "–" : h("span", { class: m > 0 ? "pos" : "neg" }, eur(m)); };

const errBox = (file) => h("p", { class: "msg err" }, `Non riesco a caricare i dati (${file}). Il collector potrebbe non aver ancora pubblicato i file: riprova tra qualche minuto.`);

// ---------- filter bar & paging ----------
function sel(state, key, opts, onChange) {
  return h("select", { onchange: (e) => { state[key] = e.target.value; onChange(); } },
    opts.map(([v, l]) => h("option", { value: v, selected: state[key] === v }, l)));
}
function inp(state, key, attrs, onChange) {
  const d = debounce(onChange);
  return h("input", { ...attrs, value: state[key], oninput: (e) => { state[key] = e.target.value; d(); } });
}
const field = (label, ...c) => h("label", {}, label, ...c);

function filterBar(state, onChange, setOpts, extra) {
  return h("div", { class: "filters" },
    field("Nome", inp(state, "q", { type: "search", placeholder: "Cerca carta…" }, onChange)),
    field("Edizione", sel(state, "set", [["", "Tutte"], ...setOpts], onChange)),
    field("Foil", sel(state, "foil", [["", "Tutte"], ["1", "Solo foil"], ["0", "Non foil"]], onChange)),
    field("Prezzo €", h("span", { class: "pair" },
      inp(state, "min", { type: "number", min: 0, step: "any", placeholder: "min" }, onChange), "–",
      inp(state, "max", { type: "number", min: 0, step: "any", placeholder: "max" }, onChange))),
    extra);
}
function priceOk(state, cents) {
  if (state.min !== "" && cents < state.min * 100) return false;
  if (state.max !== "" && cents > state.max * 100) return false;
  return true;
}
function foilOk(state, foil) { return state.foil === "" || (state.foil === "1") === !!foil; }

// shows `items` PAGE at a time into `host` via add(slice)
function pager(host, more, items, add) {
  host.replaceChildren();
  let n = 0;
  const next = () => {
    add(items.slice(n, n + PAGE));
    n += PAGE;
    more.hidden = n >= items.length;
    more.textContent = `Carica altri (${num(items.length - n)})`;
  };
  more.onclick = next;
  next();
}

// ---------- deals ----------
const D = { q: "", set: "", foil: "", min: "", max: "", disc: "", lang: "en+it", cond: "nm-sp-mp", fav: "", vscm: "le", sort: "discount" };
// "in linea con Cardmarket": prezzo Zero al massimo il 5% sopra la media CM a 7 giorni
const CM_TOL = 1.05;
const cmOk = (d) => d.cm != null && d.price <= d.cm * CM_TOL;
const CONDS = [["nm-sp-mp", "NM + SP + MP"], ["nm-sp", "NM + SP"], ["nm", "Solo NM / Mint"], ["all", "Tutte le condizioni"]];
const LANG = { all: "Tutte le lingue", "en+it": "Inglese + italiano", en: "Solo inglese", it: "Solo italiano", fr: "Solo francese", de: "Solo tedesco", es: "Solo spagnolo", pt: "Solo portoghese", jp: "Solo giapponese", ko: "Solo coreano", ru: "Solo russo", "zh-CN": "Solo cinese (sempl.)", "zh-TW": "Solo cinese (trad.)" };
const langLabel = (k) => LANG[k] || "Solo " + k.toUpperCase();
// signed % change; for stock a fall is the spike signal, for price a rise
const pct = (v, cls) => v == null ? "–" : h("span", { class: cls }, (v > 0 ? "+" : "") + (v * 100).toFixed(1).replace(".", ",") + "%");
const setsOf = (g) => (g.set_names || g.sets.map((s) => s.toUpperCase())).join(", ");
const SORTS = { discount: (a, b) => b.discount - a.discount, saving: (a, b) => b.saving - a.saving, price: (a, b) => a.price - b.price,
  margin: (a, b) => (margin(b) ?? -1e12) - (margin(a) ?? -1e12) };

// testo per il canale Telegram, copiato negli appunti
const e2 = (c) => (c / 100).toFixed(2) + "€";
const tgText = (d) => [withRef("https://www.cardtrader.com/en/cards/" + d.bp),
  `Prezzo: ${e2(d.price)}` + (d.qty ? ` > ${d.qty} ${d.qty === 1 ? "copia" : "copie"}` : ""),
  `Prossima offerta: ${e2(d.next_price)}`,
  d.cm && `Trend Cardmarket: ${e2(d.cm)}`,
  `Lingua: ${(d.lang || "").toUpperCase()}`, `Foil: ${d.foil ? "SI" : "NO"}`, `Condizione: ${COND[d.condition] || d.condition}`,
].filter(Boolean).join("\n");
function tgBtn(d, cls) {
  const b = h("button", { type: "button", class: cls, title: "Copia il testo da incollare su Telegram" }, "Copia testo");
  b.onclick = async () => {
    try { await navigator.clipboard.writeText(tgText(d)); b.textContent = "Copiato ✓"; }
    catch { prompt("Copia il testo:", tgText(d)); }
    setTimeout(() => (b.textContent = "Copia testo"), 1500);
  };
  return b;
}

function dealCard(d) {
  const below = d.cm && d.price < 0.8 * d.cm;
  const c = (x) => COND[x] || x;
  return h("article", { class: "card" },
    h("div", { class: "art" }, img(d.sf, d.name), h("span", { class: "off" }, "−" + Math.round(d.discount * 100) + "%")),
    h("div", { class: "body" },
      h("div", { class: "head" }, h("div", {}, h("div", { class: "name" }, d.name), h("div", { class: "set" }, d.set_name)), star(d.name)),
      h("div", { class: "price" }, eur(d.price)),
      h("div", { class: "badges" },
        d.foil && h("span", { class: "badge foil" }, "Foil"),
        below && h("span", { class: "badge cm" }, "sotto Cardmarket"),
        d.cond_warning && h("span", { class: "badge warn", title: "L'offerta più economica è in condizione peggiore della seconda" }, "⚠ condizione peggiore")),
      h("div", { class: "kv" },
        "Risparmi", h("b", {}, eur(d.saving)),
        "2° prezzo", h("b", {}, eur(d.next_price)),
        "Condizione", h("b", { title: `${d.condition} (2ª offerta: ${d.next_condition})` }, `${c(d.condition)} · 2ª ${c(d.next_condition)}`),
        "Lingua", h("b", {}, (d.lang || "").toUpperCase()),
        "Copie Zero", h("b", {}, num(d.copies)),
        "CM media 7 gg", h("b", {}, eur(d.cm)),
        "Margine su CM", h("b", {}, marginEl(d))),
      h("a", { class: "btn", href: ctUrl(d.bp), target: "_blank", rel: "noopener" }, "Compra →"),
      tgBtn(d, "btn ghost")));
}

// "migliori": sconto più alto sulla seconda offerta, tra quelle sotto o in linea con Cardmarket
const best10 = (items) => items.filter(cmOk).sort((a, b) => b.discount - a.discount || b.saving - a.saving).slice(0, 10);

function dealRow(d) {
  const below = d.cm && d.price < 0.8 * d.cm;
  const c = (x) => COND[x] || x;
  return h("tr", {},
    h("td", {}, h("div", { class: "who" }, star(d.name), img(d.sf, d.name),
      h("div", {}, h("a", { class: "name", href: ctUrl(d.bp), target: "_blank", rel: "noopener" }, d.name),
        h("div", { class: "set" }, d.set_name, d.foil && " · ", d.foil && h("span", { class: "badge foil" }, "Foil")),
        (below || d.cond_warning) && h("div", { class: "badges" },
          below && h("span", { class: "badge cm" }, "sotto Cardmarket"),
          d.cond_warning && h("span", { class: "badge warn" }, "⚠ condizione peggiore"))))),
    h("td", { class: "num" }, h("b", {}, eur(d.price))),
    h("td", { class: "num" }, h("span", { class: "disc" }, "−" + Math.round(d.discount * 100) + "%")),
    h("td", { class: "num" }, eur(d.next_price)), h("td", { class: "num" }, eur(d.saving)),
    h("td", {}, `${c(d.condition)} · 2ª ${c(d.next_condition)}`),
    h("td", {}, (d.lang || "").toUpperCase()), h("td", { class: "num" }, num(d.copies)),
    h("td", { class: "num" }, eur(d.cm)), h("td", { class: "num" }, marginEl(d)),
    h("td", {}, h("div", { class: "acts" }, h("a", { class: "btn sm", href: ctUrl(d.bp), target: "_blank", rel: "noopener" }, "Compra →"),
      tgBtn(d, "btn sm ghost"))));
}

async function dealsPage() {
  const all = await load("deals.json");
  const sets = [...new Map(all.map((d) => [d.set, d.set_name])).entries()]
    .sort((a, b) => a[1].localeCompare(b[1])).map(([c, n]) => [c, n]);
  const best = h("div", { class: "grid best" });
  const body = h("tbody");
  const more = h("button", { class: "btn ghost", type: "button" });
  const count = h("p", { class: "count" });
  const update = () => {
    const q = D.q.trim().toLowerCase();
    const items = all.filter((d) =>
      (d.prof || "all") === D.lang && (d.pc || "all") === D.cond && (!q || d.name.toLowerCase().includes(q)) && (!D.set || d.set === D.set) && foilOk(D, d.foil) &&
      priceOk(D, d.price) && (D.disc === "" || d.discount * 100 >= D.disc) && favOk(D, d.name) && (D.vscm !== "le" || cmOk(d)));
    const top = best10(items);
    const inTop = new Set(top);
    const rest = items.filter((d) => !inTop.has(d)).sort(SORTS[D.sort]);
    count.textContent = `${num(items.length)} offerte`;
    best.replaceChildren(...(top.length ? top.map(dealCard) : [h("p", { class: "msg" }, "Nessuna offerta con questi filtri.")]));
    pager(body, more, rest, (s) => body.append(...s.map(dealRow)));
    if (!rest.length) more.hidden = true;
  };
  const profs = [...new Set(all.map((d) => d.prof || "all"))].sort((a, b) => (a === "all" ? -1 : b === "all" ? 1 : a === "en+it" ? -1 : b === "en+it" ? 1 : langLabel(a).localeCompare(langLabel(b))));
  if (!profs.includes(D.lang)) D.lang = profs[0]; // dati senza filtri di lingua: "Tutte"
  if (!all.some((d) => d.pc)) D.cond = "all"; // dati senza filtri di condizione
  const extra = [
    field("Lingua", sel(D, "lang", profs.map((k) => [k, langLabel(k)]), update)),
    field("Condizioni", sel(D, "cond", CONDS, update)),
    field("Rispetto a Cardmarket", sel(D, "vscm", [["le", "Sotto o in linea (≤ +5%)"], ["", "Tutte"]], update)),
    field("Sconto ≥ %", inp(D, "disc", { type: "number", min: 0, max: 100, placeholder: "0" }, update)),
    favField(D, update),
    field("Ordina elenco per", sel(D, "sort", [["discount", "Sconto"], ["saving", "Risparmio €"], ["margin", "Margine su CM"], ["price", "Prezzo"]], update)),
    field("Comm. Cardmarket %", h("input", { type: "number", min: 0, max: 50, step: "any", value: FEES.cm, class: "fee",
      oninput: debounce((e) => { FEES.cm = +e.target.value || 0; localStorage.setItem("mtgr-fees", JSON.stringify(FEES)); update(); }) })),
    field("Costi CT Zero %", h("input", { type: "number", min: 0, max: 50, step: "any", value: FEES.ct, class: "fee",
      title: "Commissione CardTrader Zero + spedizione ripartita, in % del prezzo",
      oninput: debounce((e) => { FEES.ct = +e.target.value || 0; localStorage.setItem("mtgr-fees", JSON.stringify(FEES)); update(); }) }))];
  const page = h("section", {},
    h("h1", {}, "Offerte CardTrader Zero"),
    h("p", { class: "sub" }, "Offerte Zero molto più economiche della successiva offerta Zero nelle lingue e condizioni scelte, con almeno 10 copie Zero disponibili. Aggiornate ogni ora."),
    filterBar(D, update, sets, extra), count,
    h("h2", {}, "Le 10 migliori offerte"),
    h("p", { class: "muted small" }, "Lo sconto più alto sulla seconda offerta Zero, solo tra le offerte sotto o in linea con la media Cardmarket a 7 giorni (al massimo +5%)."),
    best,
    h("h2", {}, "Tutte le altre offerte"),
    h("div", { class: "tablewrap" }, h("table", { class: "deals" },
      h("thead", {}, h("tr", {}, ["Carta", "Prezzo", "Sconto", "2° prezzo", "Risparmi", "Condizione", "Lingua", "Copie Zero", "CM 7 gg", "Margine CM", ""]
        .map((t, i) => h("th", { class: [1, 2, 3, 4, 7, 8, 9].includes(i) ? "num" : "" }, t)))), body)),
    h("p", { class: "more" }, more));
  update();
  return page;
}

// ---------- radar ----------
const R = { q: "", set: "", foil: "", min: "", max: "", risk: "", fmt: "", fav: "", sort: "risk", dir: -1 };
const FORMATS = ["standard", "pioneer", "modern", "legacy", "vintage", "pauper", "commander", "premodern"];
const COLS = [
  ["risk", "Rischio"], ["name", "Carta"], ["price", "Prezzo Zero", 1], ["price_chg7", "Prezzo 7 gg", 1], ["cm", "CM media 7 gg", 1],
  ["stock", "Stock", 1], ["stock_chg7", "Stock 7 gg", 1], ["sales7", "Vend. 7 gg (stima)", 1], ["cover", "Copertura (gg)", 1], ["edh", "EDHREC #", 1], [null, "Stock 14 gg"]];

function spark(vals) {
  const w = 84, hh = 26, p = 3;
  const v = vals.length > 1 ? vals : [vals[0] ?? 0, vals[0] ?? 0];
  const lo = Math.min(...v), hi = Math.max(...v), span = hi - lo || 1;
  const pts = v.map((y, i) => `${(p + (i * (w - 2 * p)) / (v.length - 1)).toFixed(1)},${(hh - p - ((y - lo) / span) * (hh - 2 * p)).toFixed(1)}`).join(" ");
  const s = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  s.setAttribute("class", "spark"); s.setAttribute("width", w); s.setAttribute("height", hh);
  s.setAttribute("viewBox", `0 0 ${w} ${hh}`); s.setAttribute("role", "img");
  s.setAttribute("aria-label", `Stock: da ${vals[0] ?? 0} a ${vals[vals.length - 1] ?? 0}`);
  const l = document.createElementNS("http://www.w3.org/2000/svg", "polyline");
  l.setAttribute("points", pts); s.append(l);
  return s;
}
const gidHref = (g) => "#card/" + encodeURIComponent(g.gid);
// stale_price: every version of the group is sold out, the price is the last one seen
const priceOf = (g) => (g.stale_price ? [eur(g.price), h("small", { class: "stale" }, "esaurito / prezzo ultimo noto")] : eur(g.price));

function radarRow(g) {
  const r = g.risk;
  return h("tr", {},
    h("td", {}, r == null ? h("span", { class: "risk na" }, "dati insufficienti") : h("span", { class: "risk" + (r >= 67 ? " hi" : r >= 34 ? " mid" : "") }, Math.round(r))),
    h("td", {}, h("div", { class: "who" }, star(g.name), img(g.sf, g.name),
      h("div", {}, h("a", { class: "name", href: gidHref(g) }, g.name),
        h("div", { class: "set" }, setsOf(g), g.foil && " · ", g.foil && h("span", { class: "badge foil" }, "Foil"))))),
    h("td", { class: "num" }, priceOf(g)), h("td", { class: "num" }, pct(g.price_chg7, g.price_chg7 > 0 ? "up" : "")), h("td", { class: "num" }, eur(g.cm)),
    h("td", { class: "num" }, num(g.stock)), h("td", { class: "num" }, pct(g.stock_chg7, g.stock_chg7 < 0 ? "up" : "")), h("td", { class: "num" }, num(g.sales7, 1)),
    h("td", { class: "num" }, g.cover == null ? "–" : num(g.cover, 1)),
    h("td", { class: "num" }, g.edh == null ? "–" : num(g.edh)),
    h("td", {}, spark(g.spark)));
}

async function radarPage() {
  const all = await loadRadar();
  const sets = [...new Map(all.flatMap((g) => g.sets.map((c, i) => [c, (g.set_names || [])[i] || c.toUpperCase()]))).entries()]
    .sort((a, b) => a[1].localeCompare(b[1]));
  const body = h("tbody");
  const more = h("button", { class: "btn ghost", type: "button" });
  const count = h("p", { class: "count" });
  const head = h("tr");
  const update = () => {
    const q = R.q.trim().toLowerCase();
    const k = R.sort, d = R.dir;
    const items = all.filter((g) =>
      (!q || g.name.toLowerCase().includes(q)) && (!R.set || g.sets.includes(R.set)) && foilOk(R, g.foil) &&
      priceOk(R, g.price) && (R.risk === "" || (g.risk != null && g.risk >= R.risk)) &&
      (!R.fmt || (g.fmt || []).includes(R.fmt)) && favOk(R, g.name))
      .sort((a, b) => {
        const x = a[k], y = b[k];
        if (x == null || y == null) return (x == null) - (y == null); // nulls always last
        return (typeof x === "string" ? x.localeCompare(y) : x - y) * d;
      });
    count.textContent = `${num(items.length)} carte/versioni${items.length !== all.length ? ` su ${num(all.length)}` : ""}`;
    head.replaceChildren(...COLS.map(([key, label, isNum]) => h("th", {
      class: (key ? "sort" : "") + (isNum ? " num" : "") + (key === k ? " on" : ""),
      "aria-sort": key === k ? (d > 0 ? "ascending" : "descending") : null,
      onclick: key && (() => { R.dir = R.sort === key ? -R.dir : (key === "name" ? 1 : -1); R.sort = key; update(); }),
    }, label + (key === k ? (d > 0 ? " ↑" : " ↓") : ""))));
    pager(body, more, items, (s) => body.append(...s.map(radarRow)));
    if (!items.length) { body.replaceChildren(h("tr", {}, h("td", { colspan: COLS.length, class: "muted" }, "Nessuna carta con questi filtri."))); more.hidden = true; }
  };
  const extra = [field("Rischio ≥", inp(R, "risk", { type: "number", min: 0, max: 100, placeholder: "0" }, update)),
    field("Formato", sel(R, "fmt", [["", "Tutti"], ...FORMATS.map((f) => [f, cap(f)])], update)), favField(R, update)];
  const page = h("section", {},
    h("h1", {}, "Radar spike"),
    h("p", { class: "sub" }, "Carte raggruppate per versione di valore simile. Il rischio (0–100) è un'euristica su copertura dello stock, calo, accelerazione delle vendite stimate, gap con Cardmarket, eventi e domanda in Commander (EDHREC). Parte dopo 3 giorni di storico."),
    filterBar(R, update, sets, extra), count,
    h("div", { class: "tablewrap" }, h("table", {}, h("thead", {}, head), body)),
    h("p", { class: "more" }, more));
  update();
  return page;
}

// ---------- card detail ----------
let charts = [], pending = [];
const C = { blue: "#257de0", orange: "#f47230", ink2: "#666666", grid: "#e7e7e7", axis: "#c2c2c2" };

function chartBox(title, note, build, fallback) {
  const cv = h("canvas", { role: "img", "aria-label": title });
  const box = h("div", { class: "chart" }, h("h3", {}, title), h("p", {}, note), h("div", { class: "cv" }, cv));
  if (window.Chart) pending.push(() => charts.push(new window.Chart(cv, build()))); // creati dopo l'inserimento nel DOM
  else box.querySelector(".cv").replaceChildren(h("p", { class: "msg" }, "Grafico non disponibile (Chart.js non caricato). Vedi la tabella dati sotto."));
  return box;
}
function chartCfg(type, labels, datasets, { money = false, legend = false } = {}) {
  const fmt = money ? (v) => eur(Math.round(v * 100)) : (v) => num(v, 1);
  return {
    type, data: { labels, datasets },
    options: {
      responsive: true, maintainAspectRatio: false, animation: false,
      interaction: { mode: "index", intersect: false },
      plugins: {
        legend: { display: legend, position: "bottom", labels: { usePointStyle: true, boxWidth: 8, boxHeight: 8, color: C.ink2 } },
        tooltip: { callbacks: { label: (c) => `${c.dataset.label}: ${fmt(c.parsed.y)}` } },
      },
      scales: {
        x: { grid: { display: false }, border: { color: C.axis }, ticks: { color: C.ink2, maxTicksLimit: 6 } },
        y: { beginAtZero: !money, grid: { color: C.grid }, border: { display: false }, ticks: { color: C.ink2, callback: (v) => (money ? eur(Math.round(v * 100)) : v) } },
      },
    },
  };
}
const line = (label, data, color) => ({ label, data, borderColor: color, backgroundColor: color, borderWidth: 2, pointRadius: data.length < 4 ? 4 : 0, pointHoverRadius: 6, pointHitRadius: 14, tension: 0.15, spanGaps: false });

async function cardPage(gid) {
  // only the card's shard (radar record + history), never the whole radar.json
  const hist = (await load(`history/${shardOf(gid)}.json`))[gid];
  if (!hist) return h("p", { class: "msg" }, "Carta non trovata nel radar. Potrebbe essere uscita dal catalogo: ", h("a", { href: "#radar" }, "torna al radar"), ".");
  const g = hist.radar;

  let events = [];
  try { events = (await load("events.json")).events.filter((e) => e.name === g.name); } catch { /* sezione eventi opzionale */ }

  const rows = hist.series;
  const labels = rows.map((r) => fdate(r[0]).slice(0, 5));
  const r = g.risk;
  const stat = (l, v) => h("div", { class: "stat" }, h("span", {}, l), h("b", {}, v));

  const page = h("section", {},
    h("a", { class: "back", href: "#radar" }, "← Radar spike"),
    h("div", { class: "hero" },
      img(g.sf, g.name, "normal"),
      h("div", {},
        h("h1", {}, g.name, " ", star(g.name)),
        h("p", { class: "sub" }, setsOf(g), g.foil ? " · Foil" : ""),
        h("div", { class: "stats" },
          stat("Prezzo Zero", priceOf(g)), stat("Prezzo 7 gg", pct(g.price_chg7, g.price_chg7 > 0 ? "up" : "")), stat("CM media 7 gg", eur(g.cm)),
          stat("Stock", num(g.stock)), stat("Stock 7 gg", pct(g.stock_chg7, g.stock_chg7 < 0 ? "up" : "")), stat("Vend. 7 gg (stima)", num(g.sales7, 1)),
          stat("Copertura", g.cover == null ? "–" : num(g.cover, 1) + " gg"), stat("EDHREC #", g.edh == null ? "–" : num(g.edh)),
          stat("Rischio", r == null ? "dati insufficienti" : Math.round(r))),
        h("a", { class: "btn", href: ctUrl(g.bp), target: "_blank", rel: "noopener" }, "Vedi su CardTrader →"))));

  page.append(h("h2", {}, "Storico"));
  if (!rows.length) page.append(h("p", { class: "msg err" }, "Storico non disponibile per questa carta."));
  else {
    const price = rows.map((x) => (x[1] == null ? null : x[1] / 100));
    const cm = rows.map((x) => (x[2] == null ? null : x[2] / 100));
    page.append(h("div", { class: "charts" },
      chartBox("Prezzo Zero vs Cardmarket", "Prezzo minimo Zero e media Cardmarket a 7 giorni, in €.",
        () => chartCfg("line", labels, [line("Prezzo Zero", price, C.blue), line("Cardmarket media 7 gg", cm, C.orange)], { money: true, legend: true })),
      chartBox("Stock", "Copie totali in vendita (tutte le offerte).",
        () => chartCfg("line", labels, [line("Stock", rows.map((x) => x[3]), C.blue)])),
      chartBox("Vendite stimate al giorno", "Stima dalle variazioni delle offerte, non dati reali di vendita.",
        () => chartCfg("bar", labels, [{ label: "Vendite stimate", data: rows.map((x) => x[4]), backgroundColor: C.blue, borderRadius: 3, maxBarThickness: 28 }]))));
    page.append(h("details", {}, h("summary", {}, "Tabella dati"),
      h("div", { class: "tablewrap" }, h("table", {},
        h("thead", {}, h("tr", {}, ["Data", "Prezzo Zero", "CM media 7 gg", "Stock", "Vendite stimate"].map((t, i) => h("th", { class: i ? "num" : "" }, t)))),
        h("tbody", {}, [...rows].reverse().map((x) => h("tr", {}, h("td", {}, fdate(x[0])),
          h("td", { class: "num" }, eur(x[1])), h("td", { class: "num" }, eur(x[2])), h("td", { class: "num" }, num(x[3])), h("td", { class: "num" }, num(x[4], 1)))))))));
  }

  if (hist.members.length) {
    page.append(h("h2", {}, "Versioni nel gruppo"),
      h("div", { class: "tablewrap" }, h("table", {},
        h("thead", {}, h("tr", {}, ["Edizione", "Prezzo Zero", "CM media 7 gg", "Stock", ""].map((t, i) => h("th", { class: i && i < 4 ? "num" : "" }, t)))),
        h("tbody", {}, hist.members.map((m) => h("tr", {}, h("td", {}, m.set_name || m.set.toUpperCase()),
          h("td", { class: "num" }, eur(m.price)), h("td", { class: "num" }, eur(m.cm)), h("td", { class: "num" }, num(m.stock)),
          h("td", {}, h("a", { href: ctUrl(m.bp), target: "_blank", rel: "noopener" }, "CardTrader →"))))))));
  }

  page.append(h("h2", {}, "Eventi per questa carta"));
  page.append(events.length
    ? eventList(events)
    : h("p", { class: "muted" }, "Nessun evento negli ultimi 90 giorni."));
  return page;
}

// ---------- events ----------
const E = { type: "", format: "" };
const fmtName = (e) => (e.type === "reprint" ? `in ${(e.set || "").toUpperCase()}` : `in ${cap(e.format || "")}`);

function eventLi(e) {
  const what = {
    ban: "bandita", unban: "tornata legale (unban)", legal: "ora legale", reprint: "ristampata",
  }[e.type] || e.type;
  return h("li", {},
    h("span", { class: "date" }, fdate(e.date)),
    h("span", { class: `badge t-${e.type}` }, EV_LABEL[e.type] || e.type),
    h("span", { class: "what" }, h("a", { href: "#radar", onclick: () => { R.q = e.name; R.set = ""; } }, e.name), ` ${what} ${fmtName(e)}`));
}
function eventList(items) { return h("ul", { class: "list" }, items.map(eventLi)); }

async function eventsPage() {
  const { events, upcoming } = await load("events.json");
  const formats = [...new Set(events.map((e) => e.format).filter(Boolean))].sort().map((f) => [f, cap(f)]);
  const list = h("ul", { class: "list" });
  const more = h("button", { class: "btn ghost", type: "button" });
  const count = h("p", { class: "count" });
  const update = () => {
    const items = events.filter((e) => (!E.type || e.type === E.type) && (!E.format || e.format === E.format));
    count.textContent = `${num(items.length)} eventi negli ultimi 90 giorni`;
    pager(list, more, items, (s) => list.append(...s.map(eventLi)));
    if (!items.length) { list.replaceChildren(h("li", { class: "muted" }, "Nessun evento con questi filtri.")); more.hidden = true; }
  };
  const bar = h("div", { class: "filters" },
    field("Tipo", sel(E, "type", [["", "Tutti"], ["ban", "Ban"], ["unban", "Unban"], ["legal", "Ora legale"], ["reprint", "Ristampe"]], update)),
    field("Formato", sel(E, "format", [["", "Tutti"], ...formats], update)));
  const up = [...(upcoming || [])].sort((a, b) => a.released_at.localeCompare(b.released_at));
  const page = h("section", {},
    h("h1", {}, "Eventi"),
    h("p", { class: "sub" }, "Ban, unban, nuove legalità e ristampe rilevate confrontando Scryfall giorno per giorno."),
    bar, count, list, h("p", { class: "more" }, more),
    h("h2", {}, "Set in uscita"),
    up.length ? h("ul", { class: "list" }, up.map((s) => h("li", {},
      h("span", { class: "date" }, fdate(s.released_at)), h("span", { class: "badge" }, s.set_type),
      h("span", { class: "what" }, s.name, " ", h("span", { class: "muted" }, `(${s.code.toUpperCase()})`)))))
      : h("p", { class: "muted" }, "Nessun set in uscita noto."));
  update();
  return page;
}

// ---------- movers ----------
const M = { min: "1", foil: "" };
async function moversPage() {
  const all = await loadRadar();
  const host = h("div", { class: "movers" });
  const LISTS = [
    ["price_chg1", "Prezzo in salita · 24 ore", -1, "up"], ["price_chg7", "Prezzo in salita · 7 giorni", -1, "up"],
    ["stock_chg1", "Stock in calo · 24 ore", 1, "up"], ["stock_chg7", "Stock in calo · 7 giorni", 1, "up"]];
  const update = () => {
    const base = all.filter((g) => !g.stale_price && foilOk(M, g.foil) && (M.min === "" || g.price >= M.min * 100));
    host.replaceChildren(...LISTS.map(([k, title, dir, cls]) => {
      const top = base.filter((g) => g[k] != null && g[k] * -dir > 0).sort((a, b) => (a[k] - b[k]) * dir).slice(0, 25);
      return h("div", { class: "box" }, h("h2", {}, title),
        top.length ? h("table", {}, h("tbody", {}, top.map((g) => h("tr", {},
          h("td", {}, h("div", { class: "who" }, star(g.name), img(g.sf, g.name), h("div", {},
            h("a", { class: "name", href: gidHref(g) }, g.name), h("div", { class: "set" }, setsOf(g), g.foil ? " · Foil" : "")))),
          h("td", { class: "num" }, eur(g.price)), h("td", { class: "num" }, pct(g[k], cls))))))
          : h("p", { class: "muted" }, "Servono almeno 2 giorni di dati."));
    }));
  };
  const page = h("section", {},
    h("h1", {}, "Movers"),
    h("p", { class: "sub" }, "Le carte che si muovono di più: prezzo Zero in salita e stock in calo, nelle ultime 24 ore e negli ultimi 7 giorni."),
    h("div", { class: "filters" },
      field("Prezzo minimo €", inp(M, "min", { type: "number", min: 0, step: "any" }, update)),
      field("Foil", sel(M, "foil", [["", "Tutte"], ["1", "Solo foil"], ["0", "Non foil"]], update))),
    host);
  update();
  return page;
}

// ---------- deal history ----------
const W = { lang: "en+it", cond: "nm-sp-mp", status: "" };
const STATUS = { active: ["Attiva", "ok"], sold: ["Venduta o ritirata", "gone"], repriced: ["Riprezzata", "warn"], ended: ["Non più offerta", ""] };
const dur = (a, b) => fmtDur(Date.parse(b) - Date.parse(a));
function fmtDur(ms) {
  const m = Math.max(0, Math.round(ms / 60000));
  return m < 60 ? `${m} min` : m < 1440 ? `${Math.floor(m / 60)} h ${m % 60} min` : `${Math.floor(m / 1440)} g ${Math.floor((m % 1440) / 60)} h`;
}
async function weekPage() {
  const all = await load("week.json");
  const body = h("tbody");
  const more = h("button", { class: "btn ghost", type: "button" });
  const count = h("p", { class: "count" });
  const c = (x) => COND[x] || x;
  const update = () => {
    const items = all.filter((d) => d.profs.some(([l, k]) => l === W.lang && k === W.cond) && (!W.status || d.status === W.status));
    const gone = items.filter((d) => d.status === "sold");
    count.textContent = `${num(items.length)} offerte negli ultimi 7 giorni · ${num(gone.length)} vendute o ritirate` +
      (gone.length ? `, durata mediana ${fmtDur(gone.map((d) => Date.parse(d.end) - Date.parse(d.first)).sort((a, b) => a - b)[gone.length >> 1])}` : "");
    pager(body, more, items, (sl) => body.append(...sl.map((d) => {
      const [label, cls] = STATUS[d.status] || [d.status, ""];
      return h("tr", {},
        h("td", {}, h("div", { class: "who" }, star(d.name), img(d.sf, d.name), h("div", {},
          h("a", { class: "name", href: ctUrl(d.bp), target: "_blank", rel: "noopener" }, d.name),
          h("div", { class: "set" }, d.set_name, d.foil ? " · Foil" : "")))),
        h("td", { class: "num" }, h("b", {}, eur(d.price))), h("td", { class: "num" }, h("span", { class: "disc" }, "−" + Math.round(d.discount * 100) + "%")),
        h("td", { class: "num" }, eur(d.next_price)), h("td", {}, `${c(d.condition)} · ${(d.lang || "").toUpperCase()}`),
        h("td", {}, h("span", { class: "badge st-" + cls }, label)),
        h("td", {}, new Date(Date.parse(d.first)).toLocaleString("it-IT", { dateStyle: "short", timeStyle: "short" })),
        h("td", {}, dur(d.first, d.end || d.last)));
    })));
    if (!items.length) { body.replaceChildren(h("tr", {}, h("td", { colspan: 8, class: "muted" }, "Nessuna offerta con questi filtri."))); more.hidden = true; }
  };
  const profs = [...new Set(all.flatMap((d) => d.profs.map(([l]) => l)))].sort();
  if (profs.length && !profs.includes(W.lang)) W.lang = profs[0];
  const page = h("section", {},
    h("h1", {}, "Storico offerte"),
    h("p", { class: "sub" }, "Le offerte Zero degli ultimi 7 giorni e che fine hanno fatto: quanto sono durate prima di essere vendute (o ritirate) o riprezzate."),
    h("div", { class: "filters" },
      field("Lingua", sel(W, "lang", (profs.length ? profs : ["en+it"]).map((k) => [k, langLabel(k)]), update)),
      field("Condizioni", sel(W, "cond", CONDS, update)),
      field("Stato", sel(W, "status", [["", "Tutti"], ...Object.entries(STATUS).map(([k, [l]]) => [k, l])], update))),
    count,
    h("div", { class: "tablewrap" }, h("table", {},
      h("thead", {}, h("tr", {}, ["Carta", "Prezzo", "Sconto", "2° prezzo", "Cond. · lingua", "Stato", "Vista il", "Durata"]
        .map((t, i) => h("th", { class: [1, 2, 3].includes(i) ? "num" : "" }, t)))), body)),
    h("p", { class: "more" }, more));
  update();
  return page;
}

// ---------- radar verification ----------
async function verifyPage() {
  const v = await load("verify.json");
  const pc = (x) => (x == null ? "–" : (x > 0 ? "+" : "") + (x * 100).toFixed(1).replace(".", ",") + "%");
  const table = (rows) => h("div", { class: "tablewrap" }, h("table", {},
    h("thead", {}, h("tr", {}, ["Giorno del rischio", "Rischio alto: carte", "variazione mediana", "salite ≥ 20%", "Rischio basso: carte", "variazione mediana", "salite ≥ 20%"]
      .map((t, i) => h("th", { class: i ? "num" : "" }, t)))),
    h("tbody", {}, [...rows].reverse().map((r) => h("tr", {}, h("td", {}, fdate(r.date)),
      h("td", { class: "num" }, num(r.high.n)), h("td", { class: "num" }, pc(r.high.median)), h("td", { class: "num" }, pc(r.high.hit)),
      h("td", { class: "num" }, num(r.low.n)), h("td", { class: "num" }, pc(r.low.median)), h("td", { class: "num" }, pc(r.low.hit)))))));
  const page = h("section", {},
    h("h1", {}, "Verifica del radar"),
    h("p", { class: "sub" }, "Ogni giorno si annotano rischio e prezzo di 300 carte ad alto rischio (≥ 67) e 300 a basso rischio (< 34). Dopo 7 e 14 giorni si confronta il prezzo: se il radar funziona, le carte ad alto rischio salgono più delle altre. Serve a tarare i pesi del rischio."),
    h("p", { class: "count" }, `${num(v.days_logged)} giorni annotati`));
  for (const hz of ["7", "14"]) {
    const rows = (v.horizons || {})[hz] || [];
    page.append(h("h2", {}, `Dopo ${hz} giorni`),
      rows.length ? table(rows) : h("p", { class: "muted" }, `Disponibile dopo ${hz} giorni di dati con il rischio calcolato.`));
  }
  return page;
}

// ---------- router & footer ----------
let token = 0;
async function route() {
  const t = ++token;
  const hash = location.hash.slice(1) || "deals";
  const [name, ...rest] = hash.split("/");
  const key = ["deals", "week", "radar", "movers", "events", "verify", "card"].includes(name) ? name : "deals";
  document.querySelectorAll("#nav a").forEach((a) => a.classList.toggle("on", a.dataset.r === (key === "card" ? "radar" : key)));
  charts.forEach((c) => c.destroy()); charts = []; pending = [];
  app.replaceChildren(h("p", { class: "msg" }, "Caricamento…"));
  let view;
  try {
    view = await ({ deals: dealsPage, week: weekPage, radar: radarPage, movers: moversPage, events: eventsPage, verify: verifyPage, card: () => cardPage(decodeURIComponent(rest.join("/"))) }[key])();
  } catch (e) {
    view = errBox(e.message || "dati");
  }
  if (t !== token) return;
  app.replaceChildren(view);
  pending.forEach((f) => f()); pending = [];
  window.scrollTo(0, 0);
}

async function footer() {
  const u = document.getElementById("updated"), s = document.getElementById("stale");
  try {
    const m = await load("meta.json");
    const t = Date.parse(m.updated);
    u.textContent = `Ultimo aggiornamento: ${new Date(t).toLocaleString("it-IT", { dateStyle: "short", timeStyle: "short" })}`;
    const warn = [];
    if (Date.now() - t > STALE_H * 3600e3) warn.push(`⚠ Dati non aggiornati da più di ${STALE_H} ore: i prezzi potrebbero essere vecchi.`);
    if (m.expansions_failed > 0) warn.push(`⚠ ${num(m.expansions_failed)} edizioni non aggiornate in questo giro.`);
    if (warn.length) { s.hidden = false; s.textContent = warn.join(" "); }
  } catch {
    u.textContent = "Ultimo aggiornamento: non disponibile";
    s.hidden = false; s.textContent = "⚠ Impossibile leggere meta.json: i dati potrebbero non essere aggiornati.";
  }
}

window.addEventListener("hashchange", route);
route();
footer();
