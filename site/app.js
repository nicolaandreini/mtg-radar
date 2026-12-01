import { withRef } from "./ref.js";
import { shardOf } from "./shard.js";
import { T, LOC, LANG_UI, setLang } from "./i18n.js";

const app = document.getElementById("app");
const PAGE = 60;
const STALE_H = 36;
const COND = { Mint: "M", "Near Mint": "NM", "Slightly Played": "SP", "Moderately Played": "MP", "Heavily Played": "HP", Poor: "PO" };
const EV_LABEL = { ban: T("Ban"), unban: T("Unban"), legal: T("Ora legale"), reprint: T("Ristampa") };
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
const eur = (c) => (c == null ? "–" : (c / 100).toLocaleString(LOC, { style: "currency", currency: "EUR" }));
const num = (n, d = 0) => (n == null ? "–" : n.toLocaleString(LOC, { maximumFractionDigits: d }));
const fdate = (s) => s.split("-").reverse().join("/");
const debounce = (fn, ms = 200) => { let t; return (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); }; };
const ctUrl = (bp) => withRef("https://www.cardtrader.com/en/cards/" + bp);
const imgUrl = (sf, v = "small") => `https://cards.scryfall.io/${v}/front/${sf[0]}/${sf[1]}/${sf}.jpg`; // CDN, not rate-limited like api.scryfall.com
const img = (sf, name, v) => h("img", { src: sf ? imgUrl(sf, v) : null, alt: name, loading: "lazy", decoding: "async", width: 488, height: 680 });
const pct1 = (x) => x.toLocaleString(LOC, { minimumFractionDigits: 1, maximumFractionDigits: 1 });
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
    title: T("Aggiungi/togli dalle preferite. Per gli avvisi Telegram scrivi /segui {name} al bot.", { name }) }, on() ? "★" : "☆");
  b.onclick = (e) => {
    e.preventDefault(); e.stopPropagation();
    on() ? watch.delete(name) : watch.add(name);
    localStorage.setItem(WKEY, JSON.stringify([...watch]));
    b.classList.toggle("on", on()); b.setAttribute("aria-pressed", String(on())); b.textContent = on() ? "★" : "☆";
  };
  return b;
}
const favOk = (state, name) => !state.fav || watch.has(name);
const favField = (state, onChange) => field(T("Preferite"), sel(state, "fav", [["", T("Tutte")], ["1", T("Solo preferite ★")]], onChange));

// resale margin on Cardmarket: avg7 minus your Cardmarket fee, minus the Zero price plus your CardTrader costs
const FEES = { cm: 5, ct: 0, ...JSON.parse(localStorage.getItem("mtgr-fees") || "{}") };
const margin = (d) => (d.cm ? Math.round(d.cm * (1 - FEES.cm / 100) - d.price * (1 + FEES.ct / 100)) : null);
const marginEl = (d) => { const m = margin(d); return m == null ? "–" : h("span", { class: m > 0 ? "pos" : "neg" }, eur(m)); };

const errBox = (file) => h("p", { class: "msg err" }, T("Non riesco a caricare i dati ({f}). Il collector potrebbe non aver ancora pubblicato i file: riprova tra qualche minuto.", { f: file }));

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
    field(T("Nome"), inp(state, "q", { type: "search", placeholder: T("Cerca carta…") }, onChange)),
    field(T("Edizione"), sel(state, "set", [["", T("Tutte")], ...setOpts], onChange)),
    field(T("Foil"), sel(state, "foil", [["", T("Tutte")], ["1", T("Solo foil")], ["0", T("Non foil")]], onChange)),
    field(T("Prezzo €"), h("span", { class: "pair" },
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
    more.textContent = T("Carica altri ({n})", { n: num(items.length - n) });
  };
  more.onclick = next;
  next();
}

// ---------- deals ----------
const D = { q: "", set: "", foil: "", min: "", max: "", disc: "", lang: "en+it", cond: "nm-sp-mp", fav: "", vscm: "le",
  country: "", oneday: "", nowarn: "", sort: "best", dir: -1 };
// "in linea con Cardmarket": prezzo Zero al massimo il 5% sopra la media CM a 7 giorni
const CM_TOL = 1.05;
const cmOk = (d) => d.cm != null && d.price <= d.cm * CM_TOL;
const CONDS = [["nm-sp-mp", T("NM + SP + MP")], ["nm-sp", T("NM + SP")], ["nm", T("Solo NM / Mint")], ["all", T("Tutte le condizioni")]];
const LANG = { all: T("Tutte le lingue"), "en+it": T("Inglese + italiano"), en: T("Solo inglese"), it: T("Solo italiano"), fr: T("Solo francese"), de: T("Solo tedesco"), es: T("Solo spagnolo"), pt: T("Solo portoghese"), jp: T("Solo giapponese"), ko: T("Solo coreano"), ru: T("Solo russo"), "zh-CN": T("Solo cinese (sempl.)"), "zh-TW": T("Solo cinese (trad.)") };
const langLabel = (k) => LANG[k] || T("Solo {l}", { l: k.toUpperCase() });
const sortLangs = (a, b) => (a === "all" ? -1 : b === "all" ? 1 : a === "en+it" ? -1 : b === "en+it" ? 1 : langLabel(a).localeCompare(langLabel(b)));
// signed % change; for stock a fall is the spike signal, for price a rise
const pct = (v, cls) => v == null ? "–" : h("span", { class: cls }, (v > 0 ? "+" : "") + pct1(v * 100) + "%");
const setsOf = (g) => (g.set_names || g.sets.map((s) => s.toUpperCase())).join(", ");
const REGION = (() => { try { return new Intl.DisplayNames([LOC], { type: "region" }); } catch { return null; } })();
const countryName = (c) => { try { return c ? REGION?.of(c.toUpperCase()) || c : "–"; } catch { return c; } };

// testo per il canale Telegram, copiato negli appunti (sempre in italiano)
const e2 = (c) => (c / 100).toFixed(2) + "€";
const tgText = (d) => [withRef("https://www.cardtrader.com/en/cards/" + d.bp),
  `Prezzo: ${e2(d.price)}` + (d.qty ? ` > ${d.qty} ${d.qty === 1 ? "copia" : "copie"}` : ""),
  `Prossima offerta: ${e2(d.next_price)}`,
  d.cm && `Trend Cardmarket: ${e2(d.cm)}`,
  `Lingua: ${(d.lang || "").toUpperCase()}`,
  "foil" in d && `Foil: ${d.foil ? "SI" : "NO"}`,
  d.condition && `Condizione: ${COND[d.condition] || d.condition}`,
].filter(Boolean).join("\n");
function tgBtn(d, cls) {
  const b = h("button", { type: "button", class: cls, title: T("Copia il testo da incollare su Telegram") }, T("Copia testo"));
  b.onclick = async () => {
    try { await navigator.clipboard.writeText(tgText(d)); b.textContent = T("Copiato ✓"); }
    catch { prompt(T("Copia il testo:"), tgText(d)); }
    setTimeout(() => (b.textContent = T("Copia testo")), 1500);
  };
  return b;
}

// ordinamento per colonna: valori mancanti sempre in fondo
const sortVal = (d, k) => (k === "margin" ? margin(d) : d[k]);
const cmpBy = (k, dir) => (a, b) => {
  const x = sortVal(a, k), y = sortVal(b, k);
  if (x == null || y == null) return (x == null) - (y == null);
  return (typeof x === "string" ? x.localeCompare(y) : x - y) * dir;
};
// "migliori": prima le offerte sotto o in linea con Cardmarket, poi sconto e risparmio più alti
const bestCmp = (a, b) => cmOk(b) - cmOk(a) || b.discount - a.discount || b.saving - a.saving;
const sortItems = (items, st) => [...items].sort(st.sort === "best" ? bestCmp : cmpBy(st.sort, st.dir));
const ASC = new Set(["name", "set_name", "price", "next_price", "cat"]);

// intestazione ordinabile: cols = [[chiave di ordinamento | null, etichetta (o funzione che la crea), numerica?]]
function sortHead(st, cols, onChange) {
  return h("tr", {}, cols.map(([key, label, isNum]) => h("th", {
    class: (key ? "sort" : "") + (isNum ? " num" : "") + (key && key === st.sort ? " on" : ""),
    "aria-sort": key && key === st.sort ? (st.dir > 0 ? "ascending" : "descending") : null,
    onclick: key && (() => { st.dir = st.sort === key ? -st.dir : (ASC.has(key) ? 1 : -1); st.sort = key; onChange(); }),
  }, typeof label === "function" ? label() : label, key && key === st.sort ? (st.dir > 0 ? " ↑" : " ↓") : "")));
}

// tabella a pagine: « Prec · Pagina N / M · Succ »
function pages(host, nav, items, render, per = 50) {
  const n = Math.max(1, Math.ceil(items.length / per));
  let p = 0;
  const show = (scroll) => {
    host.replaceChildren(...render(items.slice(p * per, (p + 1) * per)));
    nav.replaceChildren(
      h("button", { type: "button", class: "btn sm ghost", disabled: p === 0, onclick: () => { p--; show(true); } }, T("« Prec")),
      h("span", {}, T("Pagina {p} / {n}", { p: num(p + 1), n: num(n) })),
      h("button", { type: "button", class: "btn sm ghost", disabled: p >= n - 1, onclick: () => { p++; show(true); } }, T("Succ »")));
    nav.hidden = n <= 1;
    if (scroll) host.closest(".tablewrap")?.scrollIntoView({ block: "start" });
  };
  show(false);
}

// celle condivise da offerte e sigillati
const discEl = (d) => h("span", { class: "disc" }, "−" + Math.round(d.discount * 100) + "%");
const nextCell = (d, c) => [eur(d.next_price),
  h("small", { class: "sub2" }, `+${eur(d.saving)} · +${Math.round((d.next_price / d.price - 1) * 100)}%`),
  d.next_condition && d.condition && d.next_condition !== d.condition && h("small", { class: "vs" }, T("vs {c}", { c: c(d.next_condition) }))];
const cmCell = (d) => [eur(d.cm), d.cm_low != null && h("small", { class: "sub2" }, T("da {p}", { p: eur(d.cm_low) }))];
const shipCell = (d) => [countryName(d.country), d.one_day && h("span", { class: "badge day", title: "CardTrader 1-Day Ready" }, "⚡1-Day")];
const cmHelp = () => h("a", { class: "help", href: "#how/reference", onclick: (e) => e.stopPropagation(), title: T("Media Cardmarket a 7 giorni e prezzo più basso su Cardmarket (qualsiasi lingua e condizione). Clicca per i dettagli.") }, "?");
const actCell = (d) => h("div", { class: "acts" }, h("a", { class: "btn sm", href: ctUrl(d.bp), target: "_blank", rel: "noopener" }, T("Compra →")), tgBtn(d, "btn sm ghost"));

function dealRow(d) {
  const below = d.cm && d.price < 0.8 * d.cm;
  const c = (x) => COND[x] || x;
  return h("tr", {},
    h("td", {}, h("div", { class: "who" }, star(d.name), img(d.sf, d.name),
      h("div", {}, h("a", { class: "name", href: ctUrl(d.bp), target: "_blank", rel: "noopener" }, d.name),
        (d.foil || below || d.cond_warning) && h("div", { class: "badges" },
          d.foil && h("span", { class: "badge foil" }, T("Foil")),
          below && h("span", { class: "badge cm" }, T("sotto Cardmarket")),
          d.cond_warning && h("span", { class: "badge warn", title: T("L'offerta più economica è in condizione peggiore della seconda") }, T("⚠ condizione peggiore")))))),
    h("td", { class: "wrap2" }, d.set_name),
    h("td", { class: "num" }, h("b", {}, eur(d.price)), " ", discEl(d)),
    h("td", { class: "num" }, nextCell(d, c)),
    h("td", { class: "num" }, cmCell(d)),
    h("td", {}, `${c(d.condition)} · ${(d.lang || "").toUpperCase()}`),
    h("td", { class: "num" }, num(d.qty)),
    h("td", {}, shipCell(d)),
    h("td", { class: "num" }, marginEl(d)),
    h("td", {}, actCell(d)));
}

function hotTile(d) {
  return h("a", { class: "hottile", href: ctUrl(d.bp), target: "_blank", rel: "noopener" },
    h("div", { class: "art" }, img(d.sf, d.name, "normal"), h("span", { class: "off" }, "−" + Math.round(d.discount * 100) + "%")),
    h("div", { class: "nm" }, d.name),
    h("div", { class: "set" }, d.set_name, d.foil ? " · " + T("Foil") : ""),
    h("div", { class: "p" }, h("b", {}, eur(d.price)), " ", h("s", { title: T("CM media 7 gg") }, eur(d.cm))));
}
// Hot right now: hot.json (scelte dal collector); se manca o è vuoto, niente striscia
async function hotStrip() {
  let hot;
  try { hot = await load("hot.json"); } catch { return null; }
  if (!hot.length) return null;
  const strip = h("div", { class: "hot" }, hot.map(hotTile));
  const go = (dir) => strip.scrollBy({ left: dir * strip.clientWidth * 0.9, behavior: "smooth" });
  return h("section", { class: "hotbox" },
    h("div", { class: "hothead" }, h("h2", {}, T("Hot right now")),
      h("div", { class: "arrows" },
        h("button", { type: "button", class: "arrow", "aria-label": T("Indietro"), onclick: () => go(-1) }, "«"),
        h("button", { type: "button", class: "arrow", "aria-label": T("Avanti"), onclick: () => go(1) }, "»"))),
    h("p", { class: "muted small" }, T("Carte NM o SP da almeno 2 €, sotto la media Cardmarket a 7 giorni e giocate in almeno un formato. Una per carta, in inglese o italiano.")),
    strip);
}

const DEAL_COLS = [["name", T("Carta")], ["set_name", T("Espansione")], ["price", T("Min"), 1], ["next_price", T("Prossima"), 1],
  ["cm", () => [T("CM 7 gg · da"), cmHelp()], 1], [null, T("Cond / Lingua")], ["qty", T("Copie al min"), 1], [null, T("Spedizione")],
  ["margin", T("Margine"), 1], [null, ""]];
const yesNo = [["", T("Tutte")], ["1", T("Sì")]];

async function dealsPage() {
  const [all, hot] = await Promise.all([load("deals.json"), hotStrip()]);
  const sets = [...new Map(all.map((d) => [d.set, d.set_name])).entries()].sort((a, b) => a[1].localeCompare(b[1]));
  const countries = [...new Set(all.map((d) => d.country).filter(Boolean))].map((c) => [c, countryName(c)]).sort((a, b) => a[1].localeCompare(b[1]));
  const body = h("tbody"), nav = h("p", { class: "pages" }), count = h("p", { class: "count" }), head = h("thead");
  const sortSel = sel(D, "sort", [["best", T("Migliori")], ["discount", T("Sconto")], ["saving", T("Risparmio €")], ["margin", T("Margine su CM")],
    ["price", T("Prezzo")], ["next_price", T("Prossima offerta")], ["cm", T("CM media 7 gg")], ["qty", T("Copie al min")], ["name", T("Nome")], ["set_name", T("Espansione")]],
    () => { D.dir = ASC.has(D.sort) ? 1 : -1; update(); });
  const update = () => {
    const q = D.q.trim().toLowerCase();
    const items = sortItems(all.filter((d) =>
      (d.prof || "all") === D.lang && (d.pc || "all") === D.cond && (!q || d.name.toLowerCase().includes(q)) && (!D.set || d.set === D.set) && foilOk(D, d.foil) &&
      priceOk(D, d.price) && (D.disc === "" || d.discount * 100 >= D.disc) && favOk(D, d.name) && (D.vscm !== "le" || cmOk(d)) &&
      (!D.country || d.country === D.country) && (!D.oneday || d.one_day) && (!D.nowarn || !d.cond_warning)), D);
    count.textContent = T("{n} offerte", { n: num(items.length) });
    sortSel.value = D.sort;
    head.replaceChildren(sortHead(D, DEAL_COLS, update));
    pages(body, nav, items, (s) => s.map(dealRow));
    if (!items.length) body.replaceChildren(h("tr", {}, h("td", { colspan: DEAL_COLS.length, class: "muted" }, T("Nessuna offerta con questi filtri."))));
  };
  const profs = [...new Set(all.map((d) => d.prof || "all"))].sort(sortLangs);
  if (!profs.includes(D.lang)) D.lang = profs[0]; // dati senza filtri di lingua: "Tutte"
  if (!all.some((d) => d.pc)) D.cond = "all"; // dati senza filtri di condizione
  const extra = [
    field(T("Lingua"), sel(D, "lang", profs.map((k) => [k, langLabel(k)]), update)),
    field(T("Condizioni"), sel(D, "cond", CONDS, update)),
    field(T("Rispetto a Cardmarket"), sel(D, "vscm", [["le", T("Sotto o in linea (≤ +5%)")], ["", T("Tutte")]], update)),
    field(T("Sconto ≥ %"), inp(D, "disc", { type: "number", min: 0, max: 100, placeholder: "0" }, update)),
    field(T("Paese venditore"), sel(D, "country", [["", T("Tutti")], ...countries], update)),
    field(T("Solo 1-Day Ready"), sel(D, "oneday", yesNo, update)),
    field(T("Nascondi ⚠ condizione peggiore"), sel(D, "nowarn", [["", T("No")], ["1", T("Sì")]], update)),
    favField(D, update),
    field(T("Ordina per"), sortSel),
    field(T("Comm. Cardmarket %"), h("input", { type: "number", min: 0, max: 50, step: "any", value: FEES.cm, class: "fee",
      oninput: debounce((e) => { FEES.cm = +e.target.value || 0; localStorage.setItem("mtgr-fees", JSON.stringify(FEES)); update(); }) })),
    field(T("Costi CT Zero %"), h("input", { type: "number", min: 0, max: 50, step: "any", value: FEES.ct, class: "fee",
      title: T("Commissione CardTrader Zero + spedizione ripartita, in % del prezzo"),
      oninput: debounce((e) => { FEES.ct = +e.target.value || 0; localStorage.setItem("mtgr-fees", JSON.stringify(FEES)); update(); }) }))];
  const page = h("section", {},
    h("h1", {}, T("Offerte CardTrader Zero")),
    h("p", { class: "sub" }, T("Offerte Zero molto più economiche della successiva offerta Zero nelle lingue e condizioni scelte, con almeno 10 copie Zero disponibili. Aggiornate ogni ora.")),
    hot,
    filterBar(D, update, sets, extra), count,
    h("div", { class: "tablewrap" }, h("table", { class: "deals" }, head, body)),
    nav);
  update();
  return page;
}

// ---------- sealed ----------
const SL = { q: "", lang: "en+it", cat: "", set: "", min: "", max: "", country: "", sort: "discount", dir: -1 };
const CATS = { 4: T("Booster box"), 5: T("Buste"), 6: T("Set completi"), 7: T("Starter deck"), 10: T("Box a tema / extra"), 13: T("Boxed set"),
  17: T("Mazzi precostruiti"), 23: T("Bundle / Fat pack"), 24: T("Prerelease pack"), 271: T("Tin") };
const SEALED_COLS = [["name", T("Prodotto")], ["set_name", T("Categoria · Set")], ["price", T("Min"), 1], ["next_price", T("Prossima"), 1],
  ["cm", () => [T("CM 7 gg · da"), cmHelp()], 1], [null, T("Lingua")], ["qty", T("Copie al min"), 1], [null, T("Spedizione")], [null, ""]];

function sealedRow(d) {
  return h("tr", {},
    h("td", {}, h("div", { class: "who" }, h("img", { src: d.img, alt: d.name, loading: "lazy", decoding: "async", class: "sealed" }),
      h("a", { class: "name", href: ctUrl(d.bp), target: "_blank", rel: "noopener" }, d.name))),
    h("td", { class: "wrap2" }, h("b", {}, CATS[d.cat] || ""), h("br"), d.set_name),
    h("td", { class: "num" }, h("b", {}, eur(d.price)), " ", discEl(d)),
    h("td", { class: "num" }, nextCell(d, (x) => x)),
    h("td", { class: "num" }, cmCell(d)),
    h("td", {}, (d.lang || "–").toUpperCase()),
    h("td", { class: "num" }, num(d.qty)),
    h("td", {}, shipCell(d)),
    h("td", {}, actCell(d)));
}

async function sealedPage() {
  let all;
  try { all = await load("sealed.json"); } catch { all = []; }
  const intro = [h("h1", {}, T("Prodotti sigillati")),
    h("p", { class: "sub" }, T("Buste, box, bundle, mazzi e prerelease su CardTrader Zero molto più economici della successiva offerta Zero, con almeno 3 copie Zero disponibili."))];
  if (!all.length) return h("section", {}, ...intro, h("p", { class: "msg" }, T("Nessuna offerta sui sigillati al momento.")));
  const sets = [...new Map(all.map((d) => [d.set, d.set_name])).entries()].sort((a, b) => a[1].localeCompare(b[1]));
  const cats = [...new Set(all.map((d) => d.cat))].filter((c) => CATS[c]).map((c) => [String(c), CATS[c]]).sort((a, b) => a[1].localeCompare(b[1]));
  const countries = [...new Set(all.map((d) => d.country).filter(Boolean))].map((c) => [c, countryName(c)]).sort((a, b) => a[1].localeCompare(b[1]));
  const profs = [...new Set(all.map((d) => d.prof || "all"))].sort(sortLangs);
  if (!profs.includes(SL.lang)) SL.lang = profs[0];
  const body = h("tbody"), nav = h("p", { class: "pages" }), count = h("p", { class: "count" }), head = h("thead");
  const update = () => {
    const q = SL.q.trim().toLowerCase();
    const items = sortItems(all.filter((d) => (d.prof || "all") === SL.lang && (!q || d.name.toLowerCase().includes(q)) &&
      (!SL.cat || String(d.cat) === SL.cat) && (!SL.set || d.set === SL.set) && priceOk(SL, d.price) && (!SL.country || d.country === SL.country)), SL);
    count.textContent = T("{n} offerte", { n: num(items.length) });
    head.replaceChildren(sortHead(SL, SEALED_COLS, update));
    pages(body, nav, items, (s) => s.map(sealedRow));
    if (!items.length) body.replaceChildren(h("tr", {}, h("td", { colspan: SEALED_COLS.length, class: "muted" }, T("Nessuna offerta con questi filtri."))));
  };
  const bar = h("div", { class: "filters" },
    field(T("Nome"), inp(SL, "q", { type: "search", placeholder: T("Cerca prodotto…") }, update)),
    field(T("Lingua"), sel(SL, "lang", profs.map((k) => [k, langLabel(k)]), update)),
    field(T("Categoria"), sel(SL, "cat", [["", T("Tutte")], ...cats], update)),
    field(T("Edizione"), sel(SL, "set", [["", T("Tutte")], ...sets], update)),
    field(T("Prezzo €"), h("span", { class: "pair" },
      inp(SL, "min", { type: "number", min: 0, step: "any", placeholder: "min" }, update), "–",
      inp(SL, "max", { type: "number", min: 0, step: "any", placeholder: "max" }, update))),
    field(T("Paese venditore"), sel(SL, "country", [["", T("Tutti")], ...countries], update)));
  const page = h("section", {}, ...intro, bar, count,
    h("div", { class: "tablewrap" }, h("table", { class: "deals" }, head, body)), nav);
  update();
  return page;
}

// ---------- radar ----------
const R = { q: "", set: "", foil: "", min: "", max: "", risk: "", fmt: "", fav: "", sort: "risk", dir: -1 };
const FORMATS = ["standard", "pioneer", "modern", "legacy", "vintage", "pauper", "commander", "premodern"];
const COLS = [
  ["risk", T("Rischio")], ["name", T("Carta")], ["price", T("Prezzo Zero"), 1], ["price_chg7", T("Prezzo 7 gg"), 1], ["cm", T("CM media 7 gg"), 1],
  ["stock", T("Stock"), 1], ["stock_chg7", T("Stock 7 gg"), 1], ["sales7", T("Vend. 7 gg (stima)"), 1], ["cover", T("Copertura (gg)"), 1], ["edh", T("EDHREC #"), 1], [null, T("Stock 14 gg")]];

function spark(vals) {
  const w = 84, hh = 26, p = 3;
  const v = vals.length > 1 ? vals : [vals[0] ?? 0, vals[0] ?? 0];
  const lo = Math.min(...v), hi = Math.max(...v), span = hi - lo || 1;
  const pts = v.map((y, i) => `${(p + (i * (w - 2 * p)) / (v.length - 1)).toFixed(1)},${(hh - p - ((y - lo) / span) * (hh - 2 * p)).toFixed(1)}`).join(" ");
  const s = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  s.setAttribute("class", "spark"); s.setAttribute("width", w); s.setAttribute("height", hh);
  s.setAttribute("viewBox", `0 0 ${w} ${hh}`); s.setAttribute("role", "img");
  s.setAttribute("aria-label", T("Stock: da {a} a {b}", { a: vals[0] ?? 0, b: vals[vals.length - 1] ?? 0 }));
  const l = document.createElementNS("http://www.w3.org/2000/svg", "polyline");
  l.setAttribute("points", pts); s.append(l);
  return s;
}
const gidHref = (g) => "#card/" + encodeURIComponent(g.gid);
// stale_price: every version of the group is sold out, the price is the last one seen
const priceOf = (g) => (g.stale_price ? [eur(g.price), h("small", { class: "stale" }, T("esaurito / prezzo ultimo noto"))] : eur(g.price));

function radarRow(g) {
  const r = g.risk;
  return h("tr", {},
    h("td", {}, r == null ? h("span", { class: "risk na" }, T("dati insufficienti")) : h("span", { class: "risk" + (r >= 67 ? " hi" : r >= 34 ? " mid" : "") }, Math.round(r))),
    h("td", {}, h("div", { class: "who" }, star(g.name), img(g.sf, g.name),
      h("div", {}, h("a", { class: "name", href: gidHref(g) }, g.name),
        h("div", { class: "set" }, setsOf(g), g.foil && " · ", g.foil && h("span", { class: "badge foil" }, T("Foil")))))),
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
    count.textContent = T("{n} carte/versioni", { n: num(items.length) }) + (items.length !== all.length ? T(" su {n}", { n: num(all.length) }) : "");
    head.replaceChildren(...COLS.map(([key, label, isNum]) => h("th", {
      class: (key ? "sort" : "") + (isNum ? " num" : "") + (key === k ? " on" : ""),
      "aria-sort": key === k ? (d > 0 ? "ascending" : "descending") : null,
      onclick: key && (() => { R.dir = R.sort === key ? -R.dir : (key === "name" ? 1 : -1); R.sort = key; update(); }),
    }, label + (key === k ? (d > 0 ? " ↑" : " ↓") : ""))));
    pager(body, more, items, (s) => body.append(...s.map(radarRow)));
    if (!items.length) { body.replaceChildren(h("tr", {}, h("td", { colspan: COLS.length, class: "muted" }, T("Nessuna carta con questi filtri.")))); more.hidden = true; }
  };
  const extra = [field(T("Rischio ≥"), inp(R, "risk", { type: "number", min: 0, max: 100, placeholder: "0" }, update)),
    field(T("Formato"), sel(R, "fmt", [["", T("Tutti")], ...FORMATS.map((f) => [f, cap(f)])], update)), favField(R, update)];
  const page = h("section", {},
    h("h1", {}, T("Radar spike")),
    h("p", { class: "sub" }, T("Carte raggruppate per versione di valore simile. Il rischio (0–100) è un'euristica su copertura dello stock, calo, accelerazione delle vendite stimate, gap con Cardmarket, eventi e domanda in Commander (EDHREC). Parte dopo 3 giorni di storico.")),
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
  else box.querySelector(".cv").replaceChildren(h("p", { class: "msg" }, T("Grafico non disponibile (Chart.js non caricato). Vedi la tabella dati sotto.")));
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
  if (!hist) return h("p", { class: "msg" }, T("Carta non trovata nel radar. Potrebbe essere uscita dal catalogo: "), h("a", { href: "#radar" }, T("torna al radar")), ".");
  const g = hist.radar;

  let events = [];
  try { events = (await load("events.json")).events.filter((e) => e.name === g.name); } catch { /* sezione eventi opzionale */ }

  const rows = hist.series;
  const labels = rows.map((r) => fdate(r[0]).slice(0, 5));
  const r = g.risk;
  const stat = (l, v) => h("div", { class: "stat" }, h("span", {}, l), h("b", {}, v));

  const page = h("section", {},
    h("a", { class: "back", href: "#radar" }, T("← Radar spike")),
    h("div", { class: "hero" },
      img(g.sf, g.name, "normal"),
      h("div", {},
        h("h1", {}, g.name, " ", star(g.name)),
        h("p", { class: "sub" }, setsOf(g), g.foil ? " · " + T("Foil") : ""),
        h("div", { class: "stats" },
          stat(T("Prezzo Zero"), priceOf(g)), stat(T("Prezzo 7 gg"), pct(g.price_chg7, g.price_chg7 > 0 ? "up" : "")), stat(T("CM media 7 gg"), eur(g.cm)),
          stat(T("Stock"), num(g.stock)), stat(T("Stock 7 gg"), pct(g.stock_chg7, g.stock_chg7 < 0 ? "up" : "")), stat(T("Vend. 7 gg (stima)"), num(g.sales7, 1)),
          stat(T("Copertura"), g.cover == null ? "–" : T("{n} gg", { n: num(g.cover, 1) })), stat(T("EDHREC #"), g.edh == null ? "–" : num(g.edh)),
          stat(T("Rischio"), r == null ? T("dati insufficienti") : Math.round(r))),
        h("a", { class: "btn", href: ctUrl(g.bp), target: "_blank", rel: "noopener" }, T("Vedi su CardTrader →")))));

  page.append(h("h2", {}, T("Storico")));
  if (!rows.length) page.append(h("p", { class: "msg err" }, T("Storico non disponibile per questa carta.")));
  else {
    const price = rows.map((x) => (x[1] == null ? null : x[1] / 100));
    const cm = rows.map((x) => (x[2] == null ? null : x[2] / 100));
    page.append(h("div", { class: "charts" },
      chartBox(T("Prezzo Zero vs Cardmarket"), T("Prezzo minimo Zero e media Cardmarket a 7 giorni, in €."),
        () => chartCfg("line", labels, [line(T("Prezzo Zero"), price, C.blue), line(T("Cardmarket media 7 gg"), cm, C.orange)], { money: true, legend: true })),
      chartBox(T("Stock"), T("Copie totali in vendita (tutte le offerte)."),
        () => chartCfg("line", labels, [line(T("Stock"), rows.map((x) => x[3]), C.blue)])),
      chartBox(T("Vendite stimate al giorno"), T("Stima dalle variazioni delle offerte, non dati reali di vendita."),
        () => chartCfg("bar", labels, [{ label: T("Vendite stimate"), data: rows.map((x) => x[4]), backgroundColor: C.blue, borderRadius: 3, maxBarThickness: 28 }]))));
    page.append(h("details", {}, h("summary", {}, T("Tabella dati")),
      h("div", { class: "tablewrap" }, h("table", {},
        h("thead", {}, h("tr", {}, [T("Data"), T("Prezzo Zero"), T("CM media 7 gg"), T("Stock"), T("Vendite stimate")].map((t, i) => h("th", { class: i ? "num" : "" }, t)))),
        h("tbody", {}, [...rows].reverse().map((x) => h("tr", {}, h("td", {}, fdate(x[0])),
          h("td", { class: "num" }, eur(x[1])), h("td", { class: "num" }, eur(x[2])), h("td", { class: "num" }, num(x[3])), h("td", { class: "num" }, num(x[4], 1)))))))));
  }

  if (hist.members.length) {
    page.append(h("h2", {}, T("Versioni nel gruppo")),
      h("div", { class: "tablewrap" }, h("table", {},
        h("thead", {}, h("tr", {}, [T("Edizione"), T("Prezzo Zero"), T("CM media 7 gg"), T("Stock"), ""].map((t, i) => h("th", { class: i && i < 4 ? "num" : "" }, t)))),
        h("tbody", {}, hist.members.map((m) => h("tr", {}, h("td", {}, m.set_name || m.set.toUpperCase()),
          h("td", { class: "num" }, eur(m.price)), h("td", { class: "num" }, eur(m.cm)), h("td", { class: "num" }, num(m.stock)),
          h("td", {}, h("a", { href: ctUrl(m.bp), target: "_blank", rel: "noopener" }, T("CardTrader →")))))))));
  }

  page.append(h("h2", {}, T("Eventi per questa carta")));
  page.append(events.length
    ? eventList(events)
    : h("p", { class: "muted" }, T("Nessun evento negli ultimi 90 giorni.")));
  return page;
}

// ---------- events ----------
const E = { type: "", format: "" };
const fmtName = (e) => (e.type === "reprint" ? T("in {x}", { x: (e.set || "").toUpperCase() }) : T("in {x}", { x: cap(e.format || "") }));

function eventLi(e) {
  const what = {
    ban: T("bandita"), unban: T("tornata legale (unban)"), legal: T("ora legale"), reprint: T("ristampata"),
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
    count.textContent = T("{n} eventi negli ultimi 90 giorni", { n: num(items.length) });
    pager(list, more, items, (s) => list.append(...s.map(eventLi)));
    if (!items.length) { list.replaceChildren(h("li", { class: "muted" }, T("Nessun evento con questi filtri."))); more.hidden = true; }
  };
  const bar = h("div", { class: "filters" },
    field(T("Tipo"), sel(E, "type", [["", T("Tutti")], ["ban", T("Ban")], ["unban", T("Unban")], ["legal", T("Ora legale")], ["reprint", T("Ristampe")]], update)),
    field(T("Formato"), sel(E, "format", [["", T("Tutti")], ...formats], update)));
  const up = [...(upcoming || [])].sort((a, b) => a.released_at.localeCompare(b.released_at));
  const page = h("section", {},
    h("h1", {}, T("Eventi")),
    h("p", { class: "sub" }, T("Ban, unban, nuove legalità e ristampe rilevate confrontando Scryfall giorno per giorno.")),
    bar, count, list, h("p", { class: "more" }, more),
    h("h2", {}, T("Set in uscita")),
    up.length ? h("ul", { class: "list" }, up.map((s) => h("li", {},
      h("span", { class: "date" }, fdate(s.released_at)), h("span", { class: "badge" }, s.set_type),
      h("span", { class: "what" }, s.name, " ", h("span", { class: "muted" }, `(${s.code.toUpperCase()})`)))))
      : h("p", { class: "muted" }, T("Nessun set in uscita noto.")));
  update();
  return page;
}

// ---------- movers ----------
const M = { min: "1", foil: "" };
async function moversPage() {
  const all = await loadRadar();
  const host = h("div", { class: "movers" });
  const LISTS = [
    ["price_chg1", T("Prezzo in salita · 24 ore"), -1, "up"], ["price_chg7", T("Prezzo in salita · 7 giorni"), -1, "up"],
    ["stock_chg1", T("Stock in calo · 24 ore"), 1, "up"], ["stock_chg7", T("Stock in calo · 7 giorni"), 1, "up"]];
  const update = () => {
    const base = all.filter((g) => !g.stale_price && foilOk(M, g.foil) && (M.min === "" || g.price >= M.min * 100));
    host.replaceChildren(...LISTS.map(([k, title, dir, cls]) => {
      const top = base.filter((g) => g[k] != null && g[k] * -dir > 0).sort((a, b) => (a[k] - b[k]) * dir).slice(0, 25);
      return h("div", { class: "box" }, h("h2", {}, title),
        top.length ? h("table", {}, h("tbody", {}, top.map((g) => h("tr", {},
          h("td", {}, h("div", { class: "who" }, star(g.name), img(g.sf, g.name), h("div", {},
            h("a", { class: "name", href: gidHref(g) }, g.name), h("div", { class: "set" }, setsOf(g), g.foil ? " · " + T("Foil") : "")))),
          h("td", { class: "num" }, eur(g.price)), h("td", { class: "num" }, pct(g[k], cls))))))
          : h("p", { class: "muted" }, T("Servono almeno 2 giorni di dati.")));
    }));
  };
  const page = h("section", {},
    h("h1", {}, T("Movers")),
    h("p", { class: "sub" }, T("Le carte che si muovono di più: prezzo Zero in salita e stock in calo, nelle ultime 24 ore e negli ultimi 7 giorni.")),
    h("div", { class: "filters" },
      field(T("Prezzo minimo €"), inp(M, "min", { type: "number", min: 0, step: "any" }, update)),
      field(T("Foil"), sel(M, "foil", [["", T("Tutte")], ["1", T("Solo foil")], ["0", T("Non foil")]], update))),
    host);
  update();
  return page;
}

// ---------- deal history ----------
const W = { lang: "en+it", cond: "nm-sp-mp", status: "" };
const STATUS = { active: [T("Attiva"), "ok"], sold: [T("Venduta o ritirata"), "gone"], repriced: [T("Riprezzata"), "warn"], ended: [T("Non più offerta"), ""] };
const dur = (a, b) => fmtDur(Date.parse(b) - Date.parse(a));
function fmtDur(ms) {
  const m = Math.max(0, Math.round(ms / 60000));
  return m < 60 ? T("{n} min", { n: m }) : m < 1440 ? T("{h} h {m} min", { h: Math.floor(m / 60), m: m % 60 }) : T("{d} g {h} h", { d: Math.floor(m / 1440), h: Math.floor((m % 1440) / 60) });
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
    count.textContent = T("{n} offerte negli ultimi 7 giorni · {g} vendute o ritirate", { n: num(items.length), g: num(gone.length) }) +
      (gone.length ? T(", durata mediana {d}", { d: fmtDur(gone.map((d) => Date.parse(d.end) - Date.parse(d.first)).sort((a, b) => a - b)[gone.length >> 1]) }) : "");
    pager(body, more, items, (sl) => body.append(...sl.map((d) => {
      const [label, cls] = STATUS[d.status] || [d.status, ""];
      return h("tr", {},
        h("td", {}, h("div", { class: "who" }, star(d.name), img(d.sf, d.name), h("div", {},
          h("a", { class: "name", href: ctUrl(d.bp), target: "_blank", rel: "noopener" }, d.name),
          h("div", { class: "set" }, d.set_name, d.foil ? " · " + T("Foil") : "")))),
        h("td", { class: "num" }, h("b", {}, eur(d.price))), h("td", { class: "num" }, h("span", { class: "disc" }, "−" + Math.round(d.discount * 100) + "%")),
        h("td", { class: "num" }, eur(d.next_price)), h("td", {}, `${c(d.condition)} · ${(d.lang || "").toUpperCase()}`),
        h("td", {}, h("span", { class: "badge st-" + cls }, label)),
        h("td", {}, new Date(Date.parse(d.first)).toLocaleString(LOC, { dateStyle: "short", timeStyle: "short" })),
        h("td", {}, dur(d.first, d.end || d.last)));
    })));
    if (!items.length) { body.replaceChildren(h("tr", {}, h("td", { colspan: 8, class: "muted" }, T("Nessuna offerta con questi filtri.")))); more.hidden = true; }
  };
  const profs = [...new Set(all.flatMap((d) => d.profs.map(([l]) => l)))].sort();
  if (profs.length && !profs.includes(W.lang)) W.lang = profs[0];
  const page = h("section", {},
    h("h1", {}, T("Storico offerte")),
    h("p", { class: "sub" }, T("Le offerte Zero degli ultimi 7 giorni e che fine hanno fatto: quanto sono durate prima di essere vendute (o ritirate) o riprezzate.")),
    h("div", { class: "filters" },
      field(T("Lingua"), sel(W, "lang", (profs.length ? profs : ["en+it"]).map((k) => [k, langLabel(k)]), update)),
      field(T("Condizioni"), sel(W, "cond", CONDS, update)),
      field(T("Stato"), sel(W, "status", [["", T("Tutti")], ...Object.entries(STATUS).map(([k, [l]]) => [k, l])], update))),
    count,
    h("div", { class: "tablewrap" }, h("table", {},
      h("thead", {}, h("tr", {}, [T("Carta"), T("Prezzo"), T("Sconto"), T("2° prezzo"), T("Cond. · lingua"), T("Stato"), T("Vista il"), T("Durata")]
        .map((t, i) => h("th", { class: [1, 2, 3].includes(i) ? "num" : "" }, t)))), body)),
    h("p", { class: "more" }, more));
  update();
  return page;
}

// ---------- radar verification ----------
async function verifyPage() {
  const v = await load("verify.json");
  const pc = (x) => (x == null ? "–" : (x > 0 ? "+" : "") + pct1(x * 100) + "%");
  const table = (rows) => h("div", { class: "tablewrap" }, h("table", {},
    h("thead", {}, h("tr", {}, [T("Giorno del rischio"), T("Rischio alto: carte"), T("variazione mediana"), T("salite ≥ 20%"), T("Rischio basso: carte"), T("variazione mediana"), T("salite ≥ 20%")]
      .map((t, i) => h("th", { class: i ? "num" : "" }, t)))),
    h("tbody", {}, [...rows].reverse().map((r) => h("tr", {}, h("td", {}, fdate(r.date)),
      h("td", { class: "num" }, num(r.high.n)), h("td", { class: "num" }, pc(r.high.median)), h("td", { class: "num" }, pc(r.high.hit)),
      h("td", { class: "num" }, num(r.low.n)), h("td", { class: "num" }, pc(r.low.median)), h("td", { class: "num" }, pc(r.low.hit)))))));
  const page = h("section", {},
    h("h1", {}, T("Verifica del radar")),
    h("p", { class: "sub" }, T("Ogni giorno si annotano rischio e prezzo di 300 carte ad alto rischio (≥ 67) e 300 a basso rischio (< 34). Dopo 7 e 14 giorni si confronta il prezzo: se il radar funziona, le carte ad alto rischio salgono più delle altre. Serve a tarare i pesi del rischio.")),
    h("p", { class: "count" }, T("{n} giorni annotati", { n: num(v.days_logged) })));
  for (const hz of ["7", "14"]) {
    const rows = (v.horizons || {})[hz] || [];
    page.append(h("h2", {}, T("Dopo {n} giorni", { n: hz })),
      rows.length ? table(rows) : h("p", { class: "muted" }, T("Disponibile dopo {n} giorni di dati con il rischio calcolato.", { n: hz })));
  }
  return page;
}

// ---------- router & footer ----------
let token = 0;
async function route() {
  const t = ++token;
  const hash = location.hash.slice(1) || "deals";
  const [name, ...rest] = hash.split("/");
  const key = ["deals", "sealed", "week", "radar", "movers", "events", "verify", "card"].includes(name) ? name : "deals";
  document.querySelectorAll("#nav a").forEach((a) => a.classList.toggle("on", a.dataset.r === (key === "card" ? "radar" : key)));
  charts.forEach((c) => c.destroy()); charts = []; pending = [];
  app.replaceChildren(h("p", { class: "msg" }, T("Caricamento…")));
  let view;
  try {
    view = await ({ deals: dealsPage, sealed: sealedPage, week: weekPage, radar: radarPage, movers: moversPage, events: eventsPage, verify: verifyPage, card: () => cardPage(decodeURIComponent(rest.join("/"))) }[key])();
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
    u.textContent = T("Ultimo aggiornamento: {t}", { t: new Date(t).toLocaleString(LOC, { dateStyle: "short", timeStyle: "short" }) });
    const warn = [];
    if (Date.now() - t > STALE_H * 3600e3) warn.push(T("⚠ Dati non aggiornati da più di {h} ore: i prezzi potrebbero essere vecchi.", { h: STALE_H }));
    if (m.expansions_failed > 0) warn.push(T("⚠ {n} edizioni non aggiornate in questo giro.", { n: num(m.expansions_failed) }));
    if (warn.length) { s.hidden = false; s.textContent = warn.join(" "); }
  } catch {
    u.textContent = T("Ultimo aggiornamento: non disponibile");
    s.hidden = false; s.textContent = T("⚠ Impossibile leggere meta.json: i dati potrebbero non essere aggiornati.");
  }
}

// testi statici di index.html e cambio lingua
document.documentElement.lang = LANG_UI;
document.querySelectorAll("[data-t]").forEach((e) => (e.textContent = T(e.dataset.t)));
document.querySelectorAll("[data-t-aria]").forEach((e) => e.setAttribute("aria-label", T(e.dataset.tAria)));
document.querySelectorAll("#langsw button").forEach((b) => {
  b.classList.toggle("on", b.dataset.l === LANG_UI);
  b.setAttribute("aria-pressed", String(b.dataset.l === LANG_UI));
  b.onclick = () => b.dataset.l !== LANG_UI && setLang(b.dataset.l);
});
window.addEventListener("hashchange", route);
route();
footer();
