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
  const j = await r.json();
  // radar, deals and cheap are {cols, rows} (about half the size): back to an array of objects
  return (cache[path] = j && j.cols && j.rows ? j.rows.map((row) => Object.fromEntries(j.cols.map((c, i) => [c, row[i]]))) : j);
}
const loadRadar = () => load("radar.json");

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
const D = { q: "", set: "", foil: "", min: "", max: "", disc: "", rv: "", age: "", lang: "en+it", cond: "nm-sp-mp", fav: "", vscm: "le",
  country: "", oneday: "", nowarn: "", sort: "best", dir: -1, c1: "discount", c2: "rv" };
const DC = { ...D };  // filtri della pagina "Sotto 2 €"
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
  d.lang && `Lingua: ${d.lang.toUpperCase()}`,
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
// punteggio combinato: posizione media dell'offerta nelle classifiche dei due criteri scelti (c1, c2); dir -1 = più alto è meglio
const COMBO = [["discount", T("Sconto %"), -1], ["saving", T("Risparmio €"), -1], ["margin", T("Margine su CM"), -1], ["rv", T("Rivendibilità"), -1],
  ["first", T("Aggiunte di recente"), -1], ["price", T("Prezzo più basso"), 1]];
function comboSort(items, st) {
  const rank = (k) => {
    const dir = (COMBO.find((c) => c[0] === k) || [k, "", -1])[2];
    return new Map([...items].sort(cmpBy(k, dir)).map((d, i) => [d, sortVal(d, k) == null ? items.length : i]));
  };
  const r1 = rank(st.c1), r2 = rank(st.c2), sc = (d) => r1.get(d) + r2.get(d);
  return [...items].sort((a, b) => sc(a) - sc(b) || b.discount - a.discount);
}
const sortItems = (items, st) => st.sort === "combo" ? comboSort(items, st) : [...items].sort(st.sort === "best" ? bestCmp : cmpBy(st.sort, st.dir));
const comboFields = (st, update) => {
  const opts = COMBO.map(([k, l]) => [k, l]);
  return [field(T("Combinato: criterio 1"), sel(st, "c1", opts, update)), field(T("Combinato: criterio 2"), sel(st, "c2", opts, update))];
};
const ASC = new Set(["name", "set_name", "price", "next_price"]);

// intestazione ordinabile: cols = [[chiave di ordinamento | null, etichetta (o funzione che la crea), numerica?]]
// asc: chiavi che al primo clic ordinano in modo crescente. Le intestazioni si usano anche da tastiera (Tab, Invio/Spazio)
function sortHead(st, cols, onChange, asc = ASC) {
  return h("tr", {}, cols.map(([key, label, isNum]) => {
    const go = () => { st.dir = st.sort === key ? -st.dir : (asc.has(key) ? 1 : -1); st.sort = key; onChange(); };
    return h("th", {
      class: (key ? "sort" : "") + (isNum ? " num" : "") + (key && key === st.sort ? " on" : ""),
      "aria-sort": key && key === st.sort ? (st.dir > 0 ? "ascending" : "descending") : null,
      tabindex: key ? 0 : null,
      onclick: key && go,
      onkeydown: key && ((e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); go(); } }),
    }, typeof label === "function" ? label() : label, key && key === st.sort ? (st.dir > 0 ? " ↑" : " ↓") : "");
  }));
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
    const wrap = host.closest(".tablewrap"); // torna all'inizio della tabella, sotto l'header fisso
    if (scroll && wrap) window.scrollTo(0, wrap.getBoundingClientRect().top + window.scrollY - (document.querySelector(".top")?.offsetHeight || 0) - 10);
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
// rivendibilità (collector: logic.resale_score): punteggio, formati in cui è giocata (MTGGoldfish), EDHREC, vendite stimate
const FMT_AB = { standard: "STD", pioneer: "PIO", modern: "MOD", legacy: "LEG", vintage: "VIN", pauper: "PAU" };
const rvCell = (d) => d.rv == null ? "–" : [h("span", { class: "risk" + (d.rv >= 67 ? " ok" : d.rv >= 34 ? " mid" : "") }, d.rv),
  h("small", { class: "sub2" }, [...(d.meta || []).map(([f, q, c]) => `${FMT_AB[f] || f.toUpperCase()} ${Math.round(q * 100)}% ×${num(c, 1)}`),
    d.edh != null && "EDH #" + num(d.edh), d.sales7 != null && T("{n} vend./7 gg", { n: num(d.sales7, 1) })].filter(Boolean).map((x) => x.replace(/ /g, "\u00a0")).join(" · "))];  // a capo solo tra le parti
const rvHelp = () => h("a", { class: "help", href: "#how/resale", onclick: (e) => e.stopPropagation(), title: T("Quanto è facile rivendere la carta (0-100): formati in cui è giocata, posizione EDHREC e vendite stimate. Clicca per i dettagli.") }, "?");
// data di aggiunta: prima volta che il sito ha visto l'annuncio (null = già presente quando è iniziato il tracciamento)
const firstCell = (d) => d.first
  ? h("span", { title: new Date(d.first).toLocaleString(LOC, { dateStyle: "short", timeStyle: "short" }) }, ago(Date.parse(d.first)))
  : h("span", { class: "muted", title: T("Già presente quando il sito ha iniziato a registrare le offerte") }, "–");
const ageOk = (st, d) => st.age === "" || (d.first && Date.now() - Date.parse(d.first) <= st.age * 3600e3);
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
    h("td", { class: "num" }, marginEl(d)),
    h("td", { class: "num rv" }, rvCell(d)),
    h("td", { class: "num" }, firstCell(d)),
    h("td", {}, liveCell(d)),
    h("td", {}, actCell(d)));
}

function hotTile(d) {
  return h("a", { class: "hottile", href: ctUrl(d.bp), target: "_blank", rel: "noopener" },
    h("div", { class: "art" }, img(d.sf, d.name, "normal"), h("span", { class: "off" }, "−" + Math.round(d.discount * 100) + "%")),
    h("div", { class: "nm" }, d.name),
    h("div", { class: "set" }, d.set_name, d.foil ? " · " + T("Foil") : ""),
    h("div", { class: "p" }, h("b", {}, eur(d.price)), " ", h("s", { title: T("Riferimento Cardmarket (media 7 gg, o trend se manca)") }, eur(d.cm))),
    d.first ? h("div", { class: "set" }, T("comparsa {t}", { t: new Date(d.first).toLocaleString(LOC, { dateStyle: "short", timeStyle: "short" }) })) : null);
}
// strisce scorrevoli (scelte dal collector): Hot right now, New deals e le versioni sotto 2 €.
// Se il file manca o è vuoto: niente striscia, oppure il messaggio `empty`
async function hotStrip(file, title, desc, empty) {
  let hot;
  try { hot = await load(file); } catch { hot = []; }
  if (!hot.length && !empty) return null;
  const strip = h("div", { class: "hot" }, hot.map(hotTile));
  const go = (dir) => strip.scrollBy({ left: dir * strip.clientWidth * 0.9, behavior: "smooth" });
  return h("section", { class: "hotbox" },
    h("div", { class: "hothead" }, h("h2", {}, title),
      hot.length ? h("div", { class: "arrows" },
        h("button", { type: "button", class: "arrow", "aria-label": T("Indietro"), onclick: () => go(-1) }, "«"),
        h("button", { type: "button", class: "arrow", "aria-label": T("Avanti"), onclick: () => go(1) }, "»")) : null),
    h("p", { class: "muted small" }, desc),
    hot.length ? strip : h("p", { class: "muted" }, empty));
}
const strips = (cheap) => cheap
  ? [hotStrip("hot_cheap.json", T("Hot sotto 2 €"), T("Carte NM o SP sotto 2 €, al prezzo di riferimento Cardmarket o sotto, e giocate in almeno un formato. Una per carta, in inglese o italiano.")),
     hotStrip("new_cheap.json", T("New deals sotto 2 €"), T("Le offerte sotto 2 € comparse per ultime, le più recenti prima, con le stesse regole di Hot."), T("Nessuna offerta nuova per ora."))]
  : [hotStrip("hot.json", T("Hot right now"), T("Carte NM o SP da almeno 2 €, al prezzo di riferimento Cardmarket o sotto, e giocate in almeno un formato. Una per carta, in inglese o italiano.")),
     hotStrip("new.json", T("New deals"), T("Le offerte comparse per ultime, le più recenti prima, con le stesse regole di Hot right now."), T("Nessuna offerta nuova per ora."))];

const DEAL_COLS = [["name", T("Carta")], ["set_name", T("Espansione")], ["price", T("Min"), 1], ["next_price", T("Prossima"), 1],
  ["cm", () => [T("CM 7 gg · da"), cmHelp()], 1], [null, T("Cond / Lingua")], ["margin", T("Margine"), 1], ["rv", () => [T("Rivendibilità"), rvHelp()], 1], ["first", T("Aggiunta"), 1], ["live", T("Stato")], [null, ""]];
// stato di un'offerta attuale: ricontrollata live su CardTrader durante l'ultimo aggiornamento (il listino per espansione è in ritardo)
const liveCell = (d) => d.live == null ? "–" : d.live
  ? h("span", { class: "badge cm", title: T("Annuncio ricontrollato live su CardTrader durante l'ultimo aggiornamento: era ancora in vendita a questo prezzo") }, T("Attiva ✓"))
  : h("span", { class: "badge", title: T("Non è stato possibile ricontrollarla live: potrebbe essere già venduta") }, T("Non verificata"));
const yesNo = [["", T("Tutte")], ["1", T("Sì")]];

// cheap = pagina "Sotto 2 €": stessa tabella, dati cheap.json, filtri e strisce proprie
async function dealsPage(cheap = false) {
  const S = cheap ? DC : D;
  const [all, ...hot] = await Promise.all([load(cheap ? "cheap.json" : "deals.json").catch(() => []), ...strips(cheap)]);
  const sets = [...new Map(all.map((d) => [d.set, d.set_name])).entries()].sort((a, b) => a[1].localeCompare(b[1]));
  const countries = [...new Set(all.map((d) => d.country).filter(Boolean))].map((c) => [c, countryName(c)]).sort((a, b) => a[1].localeCompare(b[1]));
  const body = h("tbody"), nav = h("p", { class: "pages" }), count = h("p", { class: "count" }), head = h("thead");
  const sortSel = sel(S, "sort", [["best", T("Migliori")], ["combo", T("Punteggio combinato")], ["discount", T("Sconto")], ["saving", T("Risparmio €")], ["margin", T("Margine su CM")], ["rv", T("Rivendibilità")], ["first", T("Aggiunte di recente")],
    ["price", T("Prezzo")], ["next_price", T("Prossima offerta")], ["cm", T("CM media 7 gg")], ["name", T("Nome")], ["set_name", T("Espansione")]],
    () => { S.dir = ASC.has(S.sort) ? 1 : -1; update(); });
  const combo = comboFields(S, () => update());
  const update = () => {
    combo.forEach((f) => (f.hidden = S.sort !== "combo"));
    const q = S.q.trim().toLowerCase();
    const items = sortItems(all.filter((d) =>
      (d.prof || "all") === S.lang && (d.pc || "all") === S.cond && (!q || d.name.toLowerCase().includes(q)) && (!S.set || d.set === S.set) && foilOk(S, d.foil) &&
      priceOk(S, d.price) && (S.disc === "" || d.discount * 100 >= S.disc) && (S.rv === "" || (d.rv != null && d.rv >= S.rv)) && ageOk(S, d) && favOk(S, d.name) && (S.vscm !== "le" || cmOk(d)) &&
      (!S.country || d.country === S.country) && (!S.oneday || d.one_day) && (!S.nowarn || !d.cond_warning)), S);
    count.textContent = T("{n} offerte", { n: num(items.length) });
    sortSel.value = S.sort;
    head.replaceChildren(sortHead(S, DEAL_COLS, update));
    pages(body, nav, items, (s) => s.map(dealRow));
    if (!items.length) body.replaceChildren(h("tr", {}, h("td", { colspan: DEAL_COLS.length, class: "muted" }, T("Nessuna offerta con questi filtri."))));
  };
  const profs = [...new Set(all.map((d) => d.prof || "all"))].sort(sortLangs);
  if (!profs.includes(S.lang)) S.lang = profs[0]; // dati senza filtri di lingua: "Tutte"
  if (!all.some((d) => d.pc)) S.cond = "all"; // dati senza filtri di condizione
  const extra = [
    field(T("Lingua"), sel(S, "lang", profs.map((k) => [k, langLabel(k)]), update)),
    field(T("Condizioni"), sel(S, "cond", CONDS, update)),
    field(T("Rispetto a Cardmarket"), sel(S, "vscm", [["le", T("Sotto o in linea (≤ +5%)")], ["", T("Tutte")]], update)),
    field(T("Sconto ≥ %"), inp(S, "disc", { type: "number", min: 0, max: 100, placeholder: "0" }, update)),
    field(T("Rivendibilità ≥"), inp(S, "rv", { type: "number", min: 0, max: 100, placeholder: "0" }, update)),
    field(T("Aggiunte nelle ultime"), sel(S, "age", [["", T("Tutte")], ["6", T("6 ore")], ["24", T("24 ore")], ["72", T("3 giorni")], ["168", T("7 giorni")]], update)),
    field(T("Paese venditore"), sel(S, "country", [["", T("Tutti")], ...countries], update)),
    field(T("Solo 1-Day Ready"), sel(S, "oneday", yesNo, update)),
    field(T("Nascondi ⚠ condizione peggiore"), sel(S, "nowarn", [["", T("No")], ["1", T("Sì")]], update)),
    favField(S, update),
    field(T("Ordina per"), sortSel), ...combo,
    field(T("Comm. Cardmarket %"), h("input", { type: "number", min: 0, max: 50, step: "any", value: FEES.cm, class: "fee",
      oninput: debounce((e) => { FEES.cm = +e.target.value || 0; localStorage.setItem("mtgr-fees", JSON.stringify(FEES)); update(); }) })),
    field(T("Costi CT Zero %"), h("input", { type: "number", min: 0, max: 50, step: "any", value: FEES.ct, class: "fee",
      title: T("Commissione CardTrader Zero + spedizione ripartita, in % del prezzo"),
      oninput: debounce((e) => { FEES.ct = +e.target.value || 0; localStorage.setItem("mtgr-fees", JSON.stringify(FEES)); update(); }) }))];
  const page = h("section", {},
    h("h1", {}, cheap ? T("Offerte sotto 2 €") : T("Offerte CardTrader Zero")),
    h("p", { class: "sub" }, cheap
      ? T("Carte da 0,10 a 1,99 € su CardTrader Zero, almeno il 37% sotto la successiva offerta Zero e con almeno 0,30 € di risparmio, con almeno 10 copie Zero disponibili. Aggiornate ogni ora.")
      : T("Offerte Zero molto più economiche della successiva offerta Zero nelle lingue e condizioni scelte, con almeno 10 copie Zero disponibili. Aggiornate ogni ora.")),
    ...hot,
    filterBar(S, update, sets, extra), count,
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
  const sortSel = sel(SL, "sort", [["discount", T("Sconto")], ["saving", T("Risparmio €")], ["price", T("Prezzo")], ["next_price", T("Prossima offerta")],
    ["cm", T("CM media 7 gg")], ["qty", T("Copie al min")], ["name", T("Nome")], ["set_name", T("Espansione")]],
    () => { SL.dir = ASC.has(SL.sort) ? 1 : -1; update(); });
  const update = () => {
    const q = SL.q.trim().toLowerCase();
    const items = sortItems(all.filter((d) => (d.prof || "all") === SL.lang && (!q || d.name.toLowerCase().includes(q)) &&
      (!SL.cat || String(d.cat) === SL.cat) && (!SL.set || d.set === SL.set) && priceOk(SL, d.price) && (!SL.country || d.country === SL.country)), SL);
    count.textContent = T("{n} offerte", { n: num(items.length) });
    sortSel.value = SL.sort;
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
    field(T("Paese venditore"), sel(SL, "country", [["", T("Tutti")], ...countries], update)),
    field(T("Ordina per"), sortSel));
  const page = h("section", {}, ...intro, bar, count,
    h("div", { class: "tablewrap" }, h("table", { class: "deals" }, head, body)), nav);
  update();
  return page;
}

// ---------- radar ----------
const RADAR_ASC = new Set(["name"]);
const R = { q: "", set: "", foil: "", min: "", max: "", risk: "", fmt: "", fav: "", smin: "20", sort: "risk", dir: -1 };
// stock minimo: massimo dello stock del gruppo negli ultimi 7 giorni (stesso valore di MIN_STOCK in collector/logic.py).
// Sotto, una sola vendita sembra uno spike e il rischio non si calcola. Dati vecchi senza stock_max7: stock di oggi
const MIN_STOCK = 20;
const stockRef = (g) => g.stock_max7 ?? g.stock;
const stockOk = (st, g) => st.smin === "" || stockRef(g) >= st.smin;
const thin = (g) => stockRef(g) < MIN_STOCK;
const naText = (g) => (thin(g) ? T("stock basso") : T("dati insufficienti"));
const sminField = (st, update) => field(T("Stock minimo (7 gg)"), inp(st, "smin", { type: "number", min: 0, placeholder: "0",
  title: T("Solo i gruppi con almeno queste copie negli ultimi 7 giorni") }, update));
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
    h("td", {}, r == null ? h("span", { class: "risk na", title: thin(g) ? T("Meno di 20 copie negli ultimi 7 giorni: una vendita sembrerebbe uno spike") : null }, naText(g)) : h("span", { class: "risk" + (r >= 67 ? " hi" : r >= 34 ? " mid" : "") }, Math.round(r))),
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
      (!R.fmt || (g.fmt || []).includes(R.fmt)) && favOk(R, g.name) && stockOk(R, g))
      .sort((a, b) => {
        const x = a[k], y = b[k];
        if (x == null || y == null) return (x == null) - (y == null); // nulls always last
        return (typeof x === "string" ? x.localeCompare(y) : x - y) * d;
      });
    count.textContent = T("{n} carte/versioni", { n: num(items.length) }) + (items.length !== all.length ? T(" su {n}", { n: num(all.length) }) : "");
    head.replaceChildren(...sortHead(R, COLS, update, RADAR_ASC).children);
    pager(body, more, items, (s) => body.append(...s.map(radarRow)));
    if (!items.length) { body.replaceChildren(h("tr", {}, h("td", { colspan: COLS.length, class: "muted" }, T("Nessuna carta con questi filtri.")))); more.hidden = true; }
  };
  const extra = [field(T("Rischio ≥"), inp(R, "risk", { type: "number", min: 0, max: 100, placeholder: "0" }, update)), sminField(R, update),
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
          stat(T("Rischio"), r == null ? naText(g) : Math.round(r))),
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
const M = { min: "1", foil: "", smin: "20" };
async function moversPage() {
  const all = await loadRadar();
  const host = h("div", { class: "movers" });
  const LISTS = [
    ["price_chg1", T("Prezzo in salita · 24 ore"), -1, "up"], ["price_chg7", T("Prezzo in salita · 7 giorni"), -1, "up"],
    ["stock_chg1", T("Stock in calo · 24 ore"), 1, "up"], ["stock_chg7", T("Stock in calo · 7 giorni"), 1, "up"],
    ["cm_chg1", T("Cardmarket in salita · ieri vs media 7 gg"), -1, "up"]];
  const update = () => {
    // senza prezzo Cardmarket non si distingue un annuncio segnaposto (es. 1.000 €) da un prezzo vero: fuori dai movers
    const base = all.filter((g) => !g.stale_price && g.cm != null && foilOk(M, g.foil) && (M.min === "" || g.price >= M.min * 100) && stockOk(M, g));
    host.replaceChildren(...LISTS.map(([k, title, dir, cls]) => {
      const top = base.filter((g) => g[k] != null && g[k] * -dir > 0).sort((a, b) => (a[k] - b[k]) * dir).slice(0, 25);
      const st1 = k !== "stock_chg1";  // variazione dello stock rispetto al giorno prima (nella lista "stock 24 ore" è già la colonna principale)
      const cm1 = k !== "cm_chg1";  // conferma da Cardmarket: media di ieri vs media a 7 giorni
      return h("div", { class: "box" }, h("h2", {}, title),
        top.length ? h("table", {}, h("thead", {}, h("tr", {}, h("th", {}, T("Carta")), h("th", { class: "num" }, T("Prezzo")),
          h("th", { class: "num" }, T({ price_chg1: "Prezzo 24 h", price_chg7: "Prezzo 7 gg", stock_chg1: "Stock 24 h", stock_chg7: "Stock 7 gg", cm_chg1: "CM ieri" }[k])),
          st1 ? h("th", { class: "num" }, T("Stock 24 h")) : null,
          cm1 ? h("th", { class: "num", title: T("Media Cardmarket di ieri rispetto alla media a 7 giorni: conferma il movimento fuori da CardTrader") }, T("CM ieri")) : null)),
          h("tbody", {}, top.map((g) => h("tr", {},
          h("td", {}, h("div", { class: "who" }, star(g.name), img(g.sf, g.name), h("div", {},
            h("a", { class: "name", href: gidHref(g) }, g.name), h("div", { class: "set" }, setsOf(g), g.foil ? " · " + T("Foil") : "")))),
          h("td", { class: "num" }, eur(g.price)), h("td", { class: "num" }, pct(g[k], cls)),
          st1 ? h("td", { class: "num" }, pct(g.stock_chg1, g.stock_chg1 < 0 ? "up" : "")) : null,
          cm1 ? h("td", { class: "num" }, pct(g.cm_chg1, g.cm_chg1 > 0 ? "up" : "")) : null))))
          : h("p", { class: "muted" }, T("Nessuna carta in questa lista con i filtri scelti.")));
    }));
  };
  const page = h("section", {},
    h("h1", {}, T("Movers")),
    h("p", { class: "sub" }, T("Le carte che si muovono di più: prezzo Zero in salita e stock in calo, nelle ultime 24 ore e negli ultimi 7 giorni.")),
    h("p", { class: "muted small" }, T("Per le carte con più versioni conta la variazione condivisa dalla maggior parte delle versioni: una versione che si muove da sola non fa salire la carta. 24 ore = le ultime due letture diverse del listino CardTrader, che si aggiorna poche volte al giorno.")),
    h("div", { class: "filters" },
      field(T("Prezzo minimo €"), inp(M, "min", { type: "number", min: 0, step: "any" }, update)), sminField(M, update),
      field(T("Foil"), sel(M, "foil", [["", T("Tutte")], ["1", T("Solo foil")], ["0", T("Non foil")]], update))),
    host);
  update();
  return page;
}

// ---------- migliori della settimana: offerte Zero degli ultimi 7 giorni e il loro stato ----------
const W = { q: "", set: "", foil: "", min: "", max: "", lang: "en+it", cond: "nm-sp-mp", status: "", sort: "first", dir: -1, c1: "discount", c2: "rv" };
// ordine della colonna Stato (crescente): prima le attive
const STATUS = { active: [T("Attiva"), "cm"], repriced: [T("Riprezzata"), "warn"], ended: [T("Non più un affare"), ""], sold: [T("Venduta o ritirata"), ""] };
const ST_ORD = Object.keys(STATUS);
function fmtDur(ms) {
  const m = Math.max(0, Math.round(ms / 60000));
  return m < 60 ? T("{n} min", { n: m }) : m < 1440 ? T("{h} h {m} min", { h: Math.floor(m / 60), m: m % 60 }) : T("{d} g {h} h", { d: Math.floor(m / 1440), h: Math.floor((m % 1440) / 60) });
}
const WEEK_COLS = [["name", T("Carta")], ["set_name", T("Espansione")], ["price", T("Min"), 1], ["next_price", T("Prossima"), 1], ["cm", T("CM 7 gg"), 1],
  [null, T("Cond / Lingua")], [null, T("Spedizione")], ["rv", T("Rivendibilità"), 1], ["st", T("Stato")], ["first", T("Vista il"), 1], ["dur", T("Durata"), 1], [null, ""]];
async function weekPage() {
  const all = (await load("week.json")).map((d) => ({ ...d, st: ST_ORD.indexOf(d.status), dur: Date.parse(d.end || d.last) - Date.parse(d.first) }));
  const body = h("tbody"), nav = h("p", { class: "pages" }), count = h("p", { class: "count" }), head = h("thead");
  const c = (x) => COND[x] || x;
  const sortSel = sel(W, "sort", [["first", T("Viste di recente")], ["st", T("Stato (prima le attive)")], ["combo", T("Punteggio combinato")], ["discount", T("Sconto")],
    ["saving", T("Risparmio €")], ["rv", T("Rivendibilità")], ["price", T("Prezzo")], ["dur", T("Durata")]],
    () => { W.dir = ASC.has(W.sort) || W.sort === "st" ? 1 : -1; update(); });
  const combo = comboFields(W, () => update());
  const row = (d) => {
    const [label, cls] = STATUS[d.status] || [d.status, ""];
    return h("tr", {},
      h("td", {}, h("div", { class: "who" }, star(d.name), img(d.sf, d.name), h("div", {},
        h("a", { class: "name", href: ctUrl(d.bp), target: "_blank", rel: "noopener" }, d.name),
        d.foil && h("div", { class: "badges" }, h("span", { class: "badge foil" }, T("Foil")))))),
      h("td", { class: "wrap2" }, d.set_name),
      h("td", { class: "num" }, h("b", {}, eur(d.price)), " ", discEl(d)),
      h("td", { class: "num" }, eur(d.next_price), h("small", { class: "sub2" }, `+${eur(d.saving)}`)),
      h("td", { class: "num" }, cmCell(d)),
      h("td", {}, `${c(d.condition)} · ${(d.lang || "").toUpperCase()}`),
      h("td", {}, countryName(d.country)),
      h("td", { class: "num" }, d.rv == null ? "–" : h("span", { class: "risk" + (d.rv >= 67 ? " ok" : d.rv >= 34 ? " mid" : "") }, d.rv)),
      h("td", {}, h("span", { class: "badge " + cls, title: d.end ? T("dal {d}", { d: new Date(d.end).toLocaleString(LOC, { dateStyle: "short", timeStyle: "short" }) }) : null }, label)),
      h("td", { class: "num" }, new Date(d.first).toLocaleString(LOC, { dateStyle: "short", timeStyle: "short" })),
      h("td", { class: "num" }, fmtDur(d.dur)),
      h("td", {}, d.status === "active" ? h("a", { class: "btn sm", href: ctUrl(d.bp), target: "_blank", rel: "noopener" }, T("Compra →")) : ""));
  };
  const update = () => {
    combo.forEach((f) => (f.hidden = W.sort !== "combo"));
    sortSel.value = W.sort;
    const q = W.q.trim().toLowerCase();
    const inProf = all.filter((d) => d.profs.some(([l, k]) => l === W.lang && k === W.cond));
    const items = sortItems(inProf.filter((d) => (!W.status || d.status === W.status) && (!q || d.name.toLowerCase().includes(q))
      && (!W.set || d.set_name === W.set) && foilOk(W, d.foil) && priceOk(W, d.price)), W);
    const gone = inProf.filter((d) => d.status === "sold");
    count.textContent = T("{n} offerte mostrate · negli ultimi 7 giorni {t}, di cui {a} ancora attive e {g} vendute o ritirate", {
      n: num(items.length), t: num(inProf.length), a: num(inProf.filter((d) => d.status === "active").length), g: num(gone.length) })
      + (gone.length ? T(", durata mediana {d}", { d: fmtDur(gone.map((d) => d.dur).sort((x, y) => x - y)[gone.length >> 1]) }) : "");
    head.replaceChildren(sortHead(W, WEEK_COLS, update, new Set([...ASC, "st"])));
    pages(body, nav, items, (s) => s.map(row));
    if (!items.length) body.replaceChildren(h("tr", {}, h("td", { colspan: WEEK_COLS.length, class: "muted" }, T("Nessuna offerta con questi filtri."))));
  };
  const profs = [...new Set(all.flatMap((d) => d.profs.map(([l]) => l)))].sort(sortLangs);
  if (profs.length && !profs.includes(W.lang)) W.lang = profs[0];
  const sets = [...new Set(all.map((d) => d.set_name))].sort().map((s) => [s, s]);
  const page = h("section", {},
    h("h1", {}, T("Migliori della settimana")),
    h("p", { class: "sub" }, T("Le offerte Zero degli ultimi 7 giorni e che fine hanno fatto: ancora attive, riprezzate, non più un affare o vendute (o ritirate), e quanto sono durate.")),
    h("p", { class: "muted small" }, T("Lo stato si aggiorna a ogni giro del collector (ogni ora): un'offerta attiva potrebbe essere stata comprata nel frattempo.")),
    filterBar(W, update, sets, [
      field(T("Lingua"), sel(W, "lang", (profs.length ? profs : ["en+it"]).map((k) => [k, langLabel(k)]), update)),
      field(T("Condizioni"), sel(W, "cond", CONDS, update)),
      field(T("Stato"), sel(W, "status", [["", T("Tutti")], ...Object.entries(STATUS).map(([k, [l]]) => [k, l])], update)),
      field(T("Ordina per"), sortSel), ...combo]),
    count,
    h("div", { class: "tablewrap" }, h("table", { class: "deals" }, head, body)),
    nav);
  update();
  return page;
}

// ---------- le mie carte Cardmarket (mkm/stock.json esportato con mkm/snippet_prezzi_italia.js) ----------
// "da aggiornare": il tuo prezzo si scosta dal trend Cardmarket di almeno pct % e almeno eur €
// riferimento per lo scarto: "it" = offerta più bassa dei venditori italiani (snapshot dell'export), "trend" = trend Cardmarket (ogni giorno)
const K = { q: "", set: "", foil: "", show: "todo", ref: "it", pct: "15", eur: "0.2", sort: "dabs", dir: -1 };
// prezzi già cambiati su Cardmarket, salvati in questo browser: {idArticle: [prezzo nell'export, nuovo prezzo]}.
// Valgono finché un nuovo export ha ancora il vecchio prezzo; poi conta l'export.
const KKEY = "mtgr-mkm";
const kset = JSON.parse(localStorage.getItem(KKEY) || "{}");
const chg = (now, then) => (now != null && then ? now / then - 1 : null);
const MKM_COLS = [["name", T("Carta")], ["mine", T("Tuo prezzo"), 1], ["itmin", T("Min Italia"), 1], ["trend", T("Trend CM"), 1], ["gap", T("Scarto"), 1], ["dabs", T("Scarto €"), 1],
  ["c7", T("Trend 7 gg"), 1], ["c30", T("Trend 30 gg"), 1], [null, T("Nuovo prezzo")]];
async function mkmPage() {
  const data = await load("mkm.json");
  const all = data.rows.map((r) => {
    const o = kset[r.a], mine = o && o[0] === r.eur ? o[1] : r.eur;
    return { ...r, name: r.n, set: r.e, mine, itmin: r.it?.[0] ?? null, c7: chg(r.trend, r.t7), c30: chg(r.trend, r.t30) };
  });
  const hasIt = all.some((r) => r.it);  // export senza prezzi italiani: niente colonna Italia, confronto col trend
  if (!hasIt) K.ref = "trend";
  const cols = hasIt ? MKM_COLS : MKM_COLS.filter(([k]) => k !== "itmin");
  // scarto del tuo prezzo dal riferimento scelto (+ = sei sopra)
  const calc = (r) => {
    const ref = K.ref === "it" ? r.itmin : r.trend;
    return Object.assign(r, { ref, edited: r.mine !== r.eur, gap: ref ? r.mine / ref - 1 : null, diff: ref == null ? null : ref - r.mine, dabs: ref == null ? null : Math.abs(ref - r.mine) });
  };
  const todo = (r) => r.ref != null && Math.abs(r.gap) * 100 >= (+K.pct || 0) && r.dabs >= (+K.eur || 0) * 100;
  const sets = [...new Set(all.map((r) => r.e))].sort().map((s) => [s, s]);
  const body = h("tbody"), nav = h("p", { class: "pages" }), count = h("p", { class: "count" }), head = h("thead");
  const row = (r) => {
    const input = h("input", { type: "number", min: 0.02, step: 0.01, value: ((r.ref ?? r.mine) / 100).toFixed(2), "aria-label": T("Nuovo prezzo €") });
    const done = () => {
      const v = Math.round(+input.value * 100);
      if (!(v >= 2)) return;
      if (v === r.eur) delete kset[r.a]; else kset[r.a] = [r.eur, v];
      localStorage.setItem(KKEY, JSON.stringify(kset));
      r.mine = v;
      tr.replaceWith(row(calc(r)));
    };
    // rosso = sottoprezzo (sei sotto il riferimento oltre le soglie), verde = sovraprezzo
    const tone = todo(r) ? (r.diff > 0 ? "under" : "over") : "", cls = { under: "neg", over: "pos", "": "muted" }[tone];
    const tr = h("tr", { class: tone && "mkm-" + tone },
      h("td", {}, h("div", { class: "who" }, h("div", {},
        h("a", { class: "name", href: r.url, target: "_blank", rel: "noopener" }, r.n),
        r.f && h("div", { class: "badges" }, h("span", { class: "badge foil", title: T("Prezzi confrontati con il trend foil") }, T("Foil"))),
        h("div", { class: "set" }, [r.e, r.r, r.c, r.l, ...(r.x || []).filter((x) => x !== "Foil"), r.q > 1 && "×" + r.q].filter(Boolean).join(" · "))))),
      h("td", { class: "num" }, h("b", { class: tone && cls }, eur(r.mine)), r.edited && h("small", { class: "sub2" }, T("era {p}", { p: eur(r.eur) }))),
      hasIt && h("td", { class: "num" }, eur(r.itmin), r.it && h("small", { class: "sub2", title: T("Le offerte italiane più economiche, stessa lingua, condizione uguale o migliore, stesso foil") + (r.itt ? " · " + T("lette il {d}", { d: new Date(r.itt).toLocaleString(LOC, { dateStyle: "short", timeStyle: "short" }) }) : "") },
        (r.it.length > 1 ? T("poi {p}", { p: r.it.slice(1).map((c) => (c / 100).toFixed(2)).join(" · ") }) + " · " : "") + T("{n} offerte", { n: r.itn >= 50 ? "50+" : num(r.itn) }))),
      h("td", { class: "num" }, eur(r.trend), h("small", { class: "sub2" }, T("1g {a} · 7g {b} · 30g {c}", { a: eur(r.avg1), b: eur(r.avg7), c: eur(r.avg30) }))),
      h("td", { class: "num" }, r.gap == null ? "–" : h("span", { class: cls }, (r.gap > 0 ? "+" : "") + pct1(r.gap * 100) + "%")),
      h("td", { class: "num" }, r.diff == null ? "–" : h("span", { class: cls,
        title: r.diff > 0 ? T("Sottoprezzo: sei sotto il riferimento, alza") : T("Sovraprezzo: sei sopra il riferimento, abbassa") }, (r.diff > 0 ? "↑ " : "↓ ") + eur(Math.abs(r.diff)))),
      h("td", { class: "num" }, pct(r.c7, r.c7 > 0 ? "up" : "")), h("td", { class: "num" }, pct(r.c30, r.c30 > 0 ? "up" : "")),
      h("td", {}, h("div", { class: "acts" }, input,
        h("button", { type: "button", class: "btn sm", title: T("Segna il prezzo come già cambiato su Cardmarket"), onclick: done }, T("Fatto")),
        r.edited && h("button", { type: "button", class: "btn sm ghost", title: T("Torna al prezzo dell'export"), onclick: () => { input.value = (r.eur / 100).toFixed(2); done(); } }, "↺"))));
    return tr;
  };
  const update = () => {
    const q = K.q.trim().toLowerCase();
    all.forEach(calc);
    const items = [...all.filter((r) => (K.show === "all" || (K.show === "todo" ? todo(r) : r.ref == null)) && (!q || r.n.toLowerCase().includes(q) || (r.url || "").toLowerCase().includes(q))
      && (!K.set || r.e === K.set) && foilOk(K, r.f))].sort(cmpBy(K.sort, K.dir));
    const tot = (k) => all.reduce((s, r) => s + (r[k] ?? 0) * r.q, 0);
    count.textContent = T("{n} carte mostrate · {t} da aggiornare su {a} articoli · {m} senza riferimento · stock: {v} ai tuoi prezzi, {w} al trend", {
      n: num(items.length), t: num(all.filter(todo).length), a: num(all.length), m: num(all.filter((r) => r.ref == null).length), v: eur(tot("mine")), w: eur(tot("trend")) })
      + (hasIt ? T(", {i} al minimo italiano", { i: eur(tot("itmin")) }) : "");
    head.replaceChildren(sortHead(K, cols, update, new Set(["name"])));
    pages(body, nav, items, (s) => s.map(row));
    if (!items.length) body.replaceChildren(h("tr", {}, h("td", { colspan: cols.length, class: "muted" }, T("Nessuna carta con questi filtri."))));
  };
  const page = h("section", {},
    h("h1", {}, T("Le mie carte Cardmarket")),
    h("p", { class: "sub" }, T("Il tuo stock Cardmarket confrontato con il trend del price guide ufficiale, per edizione, versione e foil esatti. In alto le carte il cui prezzo si è allontanato di più dal riferimento scelto.")),
    h("p", { class: "muted small" }, (hasIt ? T("Min Italia: offerta più bassa tra i venditori che spediscono dall'Italia, stessa lingua, condizione uguale o migliore e stesso foil, letta con lo snippet: si aggiorna rilanciandolo.") + " " : "")
      + T("In rosso le carte sottoprezzo (il tuo prezzo è sotto il riferimento), in verde quelle sovraprezzo, oltre le soglie di scarto scelte.") + " "
      + T("Export dello stock: {d}. Trend CM: aggiornato ogni giorno, unico per tutte le lingue e condizioni. Dopo aver cambiato un prezzo su Cardmarket premi «Fatto»: viene ricordato in questo browser fino al prossimo export.", {
      d: data.exported ? new Date(data.exported).toLocaleString(LOC, { dateStyle: "medium", timeStyle: "short" }) : "–" })),
    h("div", { class: "filters" },
      field(T("Nome"), inp(K, "q", { type: "search", placeholder: T("Cerca carta…") }, update)),
      hasIt && field(T("Confronta con"), sel(K, "ref", [["it", T("Minimo Italia")], ["trend", T("Trend Cardmarket")]], update)),
      field(T("Mostra"), sel(K, "show", [["todo", T("Da aggiornare")], ["all", T("Tutte")], ["none", T("Senza riferimento")]], update)),
      field(T("Scarto ≥ %"), inp(K, "pct", { type: "number", min: 0, step: "any" }, update)),
      field(T("Scarto ≥ €"), inp(K, "eur", { type: "number", min: 0, step: "any" }, update)),
      field(T("Espansione"), sel(K, "set", [["", T("Tutte")], ...sets], update)),
      field(T("Foil"), sel(K, "foil", [["", T("Tutte")], ["1", T("Solo foil")], ["0", T("Non foil")]], update))),
    count,
    h("div", { class: "tablewrap" }, h("table", { class: "deals" }, head, body)),
    nav);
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

// ---------- come funziona ----------
// testi lunghi: versione IT ed EN affiancate (i valori seguono le costanti di collector/logic.py)
const HOW = [
  { id: "zero", it: ["Cos'è CardTrader Zero",
    "Zero è il servizio di CardTrader che raccoglie gli acquisti da più venditori in un'unica spedizione. Il sito considera solo le offerte Zero, perché puoi metterle nello stesso pacco senza pagare una spedizione per ogni venditore."],
    en: ["What CardTrader Zero is",
    "Zero is CardTrader's service that bundles purchases from several sellers into one shipment. The site only looks at Zero listings, because they can go in the same parcel without paying shipping for each seller."] },
  { id: "deals", it: ["Come si trova un'offerta",
    "Per ogni carta (e versione foil o non foil) il sito confronta l'offerta Zero più economica con la seconda offerta Zero più economica, tra le lingue e le condizioni che scegli nei filtri. È un'offerta se:",
    ["risparmi almeno 2 € rispetto alla seconda offerta;",
     "lo sconto è almeno il 37% per una carta da 2 €, e la soglia scende fino al 15% per una carta da 50 € o più;",
     "ci sono almeno 10 copie Zero tra quelle confrontate (3 per i prodotti sigillati);",
     "la seconda offerta non costa più di 3 volte la media Cardmarket: così si escludono i prezzi messi a caso;",
     "la copia più economica costa almeno 0,50 €. Le copie sotto 0,50 € restano comunque nel confronto: se esiste una copia più economica, la carta non è un affare."],
    "Le carte senza prezzo Cardmarket non generano offerte."],
    en: ["How a deal is found",
    "For each card (and foil or non-foil version) the site compares the cheapest Zero listing with the next cheapest Zero listing, among the languages and conditions you pick in the filters. It is a deal if:",
    ["you save at least €2 compared with the next listing;",
     "the discount is at least 37% for a €2 card, and the threshold falls to 15% for a card of €50 or more;",
     "there are at least 10 Zero copies among those compared (3 for sealed products);",
     "the next listing costs no more than 3 times the Cardmarket average: this rules out random placeholder prices;",
     "the cheapest copy costs at least €0.50. Copies under €0.50 still count in the comparison: if a cheaper copy exists, the card is not a deal."],
    "Cards with no Cardmarket price never produce deals."] },
  { id: "hot", it: ["Hot right now",
    "La striscia in cima alla home mostra fino a 12 offerte scelte così:",
    ["offerta in inglese o italiano, in condizione NM o SP;",
     "prezzo di almeno 2 € e non sopra la media Cardmarket a 7 giorni;",
     "carta legale in almeno un formato (Standard, Pioneer, Modern, Legacy, Vintage, Pauper, Commander, Premodern): così si escludono playtest, 30th Anniversary, bordo oro e simili;",
     "carta ancora giocata: tra le prime 20.000 su EDHREC, oppure legale in Standard, Pioneer, Modern, Pauper o Premodern;",
     "una sola offerta per carta, ordinate per sconto."]],
    en: ["Hot right now",
    "The strip at the top of the home page shows up to 12 deals chosen like this:",
    ["English or Italian listing, in NM or SP condition;",
     "price of at least €2 and not above the Cardmarket 7-day average;",
     "card legal in at least one format (Standard, Pioneer, Modern, Legacy, Vintage, Pauper, Commander, Premodern): this rules out playtest cards, 30th Anniversary, gold border and the like;",
     "card still played: in the EDHREC top 20,000, or legal in Standard, Pioneer, Modern, Pauper or Premodern;",
     "one deal per card, sorted by discount."]] },
  { id: "reference", it: ["Prezzi Cardmarket",
    "Il sito usa il listino pubblico di Cardmarket, aggiornato ogni giorno.",
    ["CM 7 gg: la media dei prezzi di vendita degli ultimi 7 giorni per quella stampa (foil o non foil). Se manca, si usa il trend di Cardmarket.",
     "da: il prezzo più basso in vendita su Cardmarket, in qualsiasi lingua e condizione. Può essere una copia rovinata o in un'altra lingua, quindi è solo un riferimento.",
     "sotto Cardmarket: il prezzo Zero è sotto l'80% della media a 7 giorni."]],
    en: ["Cardmarket prices",
    "The site uses Cardmarket's public price guide, updated daily.",
    ["CM 7d: the average sale price over the last 7 days for that printing (foil or non-foil). If missing, the Cardmarket trend is used.",
     "from: the lowest price listed on Cardmarket, in any language and condition. It may be a damaged copy or another language, so it is only a reference.",
     "below Cardmarket: the Zero price is under 80% of the 7-day average."]] },
  { id: "table", it: ["Le colonne della tabella",
    "",
    ["Min: il prezzo dell'offerta Zero più economica e lo sconto sulla successiva.",
     "Prossima: il prezzo della seconda offerta Zero, quanto risparmi e di quanto è più cara in %. \"vs NM\" indica che la seconda offerta è in un'altra condizione.",
     "Paese venditore e Solo 1-Day Ready (filtri): il paese da cui spedisce il venditore e i venditori 1-Day Ready di CardTrader. Nella pagina Sigillati sono anche colonne, insieme alle copie disponibili al prezzo minimo.",
     "Margine: media CM 7 gg × (1 − commissione Cardmarket) − prezzo Zero × (1 + costi CT Zero). Le due percentuali si cambiano nei filtri.",
     "⚠ condizione peggiore: la copia più economica è MP o peggio, e in condizione peggiore della seconda."]],
    en: ["The table columns",
    "",
    ["Min: the price of the cheapest Zero listing and the discount on the next one.",
     "Next best: the price of the next Zero listing, how much you save and how much more it costs in %. \"vs NM\" means the next listing is in another condition.",
     "Seller country and 1-Day Ready only (filters): where the seller ships from, and CardTrader 1-Day Ready sellers. On the Sealed page they are also columns, together with the copies available at the minimum price.",
     "Margin: CM 7-day average × (1 − Cardmarket fee) − Zero price × (1 + CT Zero costs). Both percentages can be changed in the filters.",
     "⚠ worse condition: the cheapest copy is MP or worse, and in worse condition than the next one."]] },
  { id: "resale", it: ["Rivendibilità",
    "Un punteggio da 0 a 100 che dice quanto è facile rivendere la carta. Sotto il numero: i formati in cui è giocata (% dei mazzi e copie medie per mazzo), la posizione su EDHREC e le vendite stimate su CardTrader negli ultimi 7 giorni.",
    ["Competitivo: la % di mazzi che giocano la carta secondo le staples di MTGGoldfish (Standard, Pioneer, Modern, Legacy, Vintage, Pauper). Il 25% dei mazzi vale il massimo. I formati pesano in modo diverso: Modern e Standard 1, Pioneer e Legacy 0,8, Pauper 0,6, Vintage 0,4 (meno giocatori).",
     "Commander: posizione EDHREC. Le prime 200 carte valgono il massimo, la 2.000ª la metà, dalla 20.000ª in giù zero.",
     "Si prende il valore più alto tra competitivo e Commander: vale il 75% del punteggio. Il restante 25% sono le vendite stimate negli ultimi 7 giorni (20 o più = massimo). Le carte sotto 0,30 € non hanno vendite stimate e il punteggio usa solo la giocabilità.",
     "MTGGoldfish elenca solo le circa 150 carte più giocate di ogni formato e si legge una volta al giorno: una carta fuori da quelle liste vale \"non giocata\" in quel formato."]],
    en: ["Resale potential",
    "A score from 0 to 100 telling how easily the card resells. Under the number: the formats where it is played (% of decks and average copies per deck), its EDHREC rank and the estimated sales on CardTrader over the last 7 days.",
    ["Constructed: the % of decks playing the card according to MTGGoldfish staples (Standard, Pioneer, Modern, Legacy, Vintage, Pauper). 25% of decks scores the maximum. Formats weigh differently: Modern and Standard 1, Pioneer and Legacy 0.8, Pauper 0.6, Vintage 0.4 (fewer players).",
     "Commander: EDHREC rank. The top 200 cards score the maximum, rank 2,000 half, rank 20,000 and below zero.",
     "The higher of constructed and Commander counts for 75% of the score. The other 25% is the estimated sales over the last 7 days (20 or more = maximum). Cards under €0.30 have no estimated sales and the score uses playability only.",
     "MTGGoldfish lists only the ~150 most played cards of each format and is read once a day: a card outside those lists counts as \"not played\" in that format."]] },
  { id: "radar", it: ["Radar spike e vendite stimate",
    "Il radar raggruppa le ristampe di valore simile e dà a ogni gruppo un rischio di spike da 0 a 100, calcolato dopo 3 giorni di dati. I pesi sono: copertura dello stock 25, calo dello stock in 7 giorni 25, accelerazione delle vendite 20, distanza da Cardmarket 10, eventi (ban, unban, ristampe) 10, domanda in Commander (EDHREC) 10. Il rischio si calcola solo per i gruppi con almeno 20 copie negli ultimi 7 giorni: con meno copie una sola vendita sembra uno spike. Radar e Movers mostrano all'inizio solo questi gruppi (filtro \"Stock minimo\").",
    "Le vendite sono stimate dalle offerte: copie calate più metà delle copie delle offerte sparite. Sono stime, non vendite reali. La pagina Verifica controlla nel tempo se le carte ad alto rischio salgono davvero."],
    en: ["Spike radar and estimated sales",
    "The radar groups reprints of similar value and gives each group a spike risk from 0 to 100, computed after 3 days of data. The weights are: stock coverage 25, stock drop over 7 days 25, sales acceleration 20, gap with Cardmarket 10, events (bans, unbans, reprints) 10, Commander demand (EDHREC) 10. Risk is computed only for groups with at least 20 copies over the last 7 days: with fewer copies a single sale looks like a spike. Radar and Movers start by showing only these groups (\"Minimum stock\" filter).",
    "Sales are estimated from listings: copies that dropped plus half the copies of listings that vanished. They are estimates, not real sales. The Check page tracks over time whether high-risk cards actually rise."] },
  { id: "update", it: ["Aggiornamenti e avvisi",
    "Il sito legge tutte le espansioni Magic di CardTrader ogni ora, ma CardTrader aggiorna i dati del marketplace circa una volta al giorno. Un'offerta può essere già venduta quando la vedi.",
    "Il bot Telegram t.me/MTG_radar_bot manda le nuove migliori offerte e avvisi sulle carte che segui (/segui nome carta)."],
    en: ["Updates and alerts",
    "The site reads every Magic expansion on CardTrader every hour, but CardTrader refreshes marketplace data about once a day. A deal may already be sold when you see it.",
    "The Telegram bot t.me/MTG_radar_bot sends new top deals and alerts on the cards you follow (/segui card name). The bot speaks Italian."] },
  { id: "faq", it: ["Domande frequenti",
    "",
    ["Perché un'offerta è sparita? Qualcuno l'ha comprata, il venditore l'ha ritirata o ha cambiato prezzo. Migliori della settimana mostra che fine hanno fatto.",
     "È il prezzo più basso ovunque? No: è il prezzo Zero più basso su CardTrader. Confrontalo con Cardmarket usando le colonne CM.",
     "Cosa vuol dire ⚠? Che la copia più economica è in condizione peggiore (MP o peggio) della seconda: lo sconto è in parte dovuto alla condizione.",
     "Il sito è collegato a CardTrader? No, è un progetto indipendente. I link verso CardTrader contengono un codice referral che sostiene il sito senza costi per te."]],
    en: ["FAQ",
    "",
    ["Why did a deal disappear? Someone bought it, or the seller withdrew it or changed the price. Best of the week shows what happened to it.",
     "Is it the lowest price anywhere? No: it is the lowest Zero price on CardTrader. Compare it with Cardmarket using the CM columns.",
     "What does ⚠ mean? The cheapest copy is in worse condition (MP or worse) than the next one: part of the discount comes from the condition.",
     "Is the site linked to CardTrader? No, it is an independent project. Links to CardTrader carry a referral code that supports the site at no cost to you."]] },
];

function howPage() {
  const L = LANG_UI === "it" ? "it" : "en";
  return h("section", { class: "how" },
    h("h1", {}, T("Come funziona")),
    h("nav", { class: "toc" }, HOW.map((s) => h("a", { href: "#how/" + s.id }, s[L][0]))),
    HOW.map((s) => h("section", { id: "how-" + s.id },
      h("h2", {}, s[L][0]),
      s[L].slice(1).map((x) => (Array.isArray(x) ? h("ul", {}, x.map((li) => h("li", {}, li))) : x && h("p", {}, x))))));
}

// ---------- router & footer ----------
let token = 0, NEWDATA = false;
async function route() {
  const t = ++token;
  NEWDATA = false; document.querySelector("#stale .reload")?.remove();
  const stl = document.getElementById("stale"); stl.hidden = !stl.textContent.trim();
  const hash = location.hash.slice(1) || "deals";
  const [name, ...rest] = hash.split("/");
  const key = ["deals", "cheap", "sealed", "how", "week", "radar", "movers", "events", "verify", "card", "mkm"].includes(name) ? name : "deals";
  document.querySelectorAll("#nav a").forEach((a) => a.classList.toggle("on", a.dataset.r === (key === "card" ? "radar" : key)));
  charts.forEach((c) => c.destroy()); charts = []; pending = [];
  app.replaceChildren(h("p", { class: "msg" }, T("Caricamento…")));
  let view;
  try {
    view = await ({ deals: () => dealsPage(), cheap: () => dealsPage(true), sealed: sealedPage, how: howPage, week: weekPage, radar: radarPage, movers: moversPage, events: eventsPage, verify: verifyPage, mkm: mkmPage, card: () => cardPage(decodeURIComponent(rest.join("/"))) }[key])();
  } catch (e) {
    view = errBox(e.message || "dati");
  }
  if (t !== token) return;
  app.replaceChildren(view);
  pending.forEach((f) => f()); pending = [];
  window.scrollTo(0, 0);
  if (key === "how" && rest[0]) document.getElementById("how-" + rest[0])?.scrollIntoView();
}

// banner sotto l'header: età dei dati e prossimo aggiornamento (Worker Cloudflare al minuto 17 UTC)
let META_T = null, META_DUR = null;
function ago(t) {
  const rtf = new Intl.RelativeTimeFormat(LOC, { numeric: "auto" }), m = Math.round((t - Date.now()) / 60e3);
  return Math.abs(m) < 60 ? rtf.format(m, "minute") : Math.abs(m) < 2880 ? rtf.format(Math.round(m / 60), "hour") : rtf.format(Math.round(m / 1440), "day");
}
// la raccolta parte ogni ora (minuto 17 UTC) e dura `dur` (meta.finished − meta.updated): i dati nuovi arrivano dopo 60 min + dur
function upText() {
  if (META_T == null) return;
  const hm = { hour: "2-digit", minute: "2-digit" }, dur = META_DUR || 40 * 60e3;
  let next = META_T + 60 * 60e3 + dur;
  while (next <= Date.now()) next += 60 * 60e3;
  const age = Date.now() - META_T, okAge = 60 * 60e3 + dur + 30 * 60e3;
  document.getElementById("upbar").className = "upbar " + (age < okAge ? "ok" : age < STALE_H * 3600e3 ? "late" : "old");
  document.getElementById("updated").textContent =
    T("Dati aggiornati {ago} ({t})", { ago: ago(META_T), t: new Date(META_T).toLocaleString(LOC, { dateStyle: "short", timeStyle: "short" }) }) +
    " · " + (age < okAge ? "" : T("⚠ in ritardo: l'aggiornamento orario non è arrivato") + " · ") +
    T("prossimo aggiornamento verso le {n}", { n: new Date(next).toLocaleTimeString(LOC, hm) });
}
async function footer() {
  const u = document.getElementById("updated"), s = document.getElementById("stale");
  delete cache["meta.json"];  // la pagina resta aperta: si rilegge meta.json a ogni giro
  try {
    const m = await load("meta.json");
    // la pagina resta aperta: con dati nuovi si svuota la cache (le offerte vendute spariscono al prossimo caricamento)
    if (META_T != null && Date.parse(m.updated) !== META_T) {
      for (const k of Object.keys(cache)) if (k !== "meta.json") delete cache[k];
      NEWDATA = true;
    }
    META_T = Date.parse(m.updated);
    META_DUR = m.finished ? Date.parse(m.finished) - META_T : null;
    upText();
    const warn = [];
    if (Date.now() - META_T > STALE_H * 3600e3) warn.push(T("⚠ Dati non aggiornati da più di {h} ore: i prezzi potrebbero essere vecchi.", { h: STALE_H }));
    if (m.expansions_failed > 0) warn.push(T("⚠ {n} edizioni non aggiornate in questo giro.", { n: num(m.expansions_failed) }));
    s.hidden = !warn.length && !NEWDATA;
    s.replaceChildren(warn.join(" "), NEWDATA ? h("button", { type: "button", class: "btn sm reload", onclick: route }, T("Dati nuovi: aggiorna la pagina")) : "");
  } catch {
    META_T = null;
    document.getElementById("upbar").className = "upbar old";
    u.textContent = T("Ultimo aggiornamento: non disponibile");
    s.hidden = false; s.textContent = T("⚠ Impossibile leggere meta.json: i dati potrebbero non essere aggiornati.");
  }
}

// testi statici di index.html e cambio lingua
document.documentElement.lang = LANG_UI;
document.title = T("MTG Radar — Offerte CardTrader Zero e spike di prezzo");
document.querySelector('meta[name="description"]')?.setAttribute("content", T("Offerte CardTrader Zero sotto prezzo e radar degli spike di prezzo per le carte Magic."));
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
setInterval(upText, 60e3);
setInterval(footer, 5 * 60e3);
