// Esporta il tuo stock di singole Cardmarket in stock.json, con i prezzi dei venditori italiani.
// Uso: loggato su Cardmarket apri https://www.cardmarket.com/it/Magic/Stock/Offers/Singles,
// premi F12 → Console, incolla tutto questo file e premi Invio. Prima legge lo stock (~4 minuti), poi i prezzi
// italiani, una carta ogni 5 secondi, dalla più cara. Quando Cardmarket blocca (errore 403/429) si ferma e scarica
// stock_italia.json con quello che ha: i prezzi letti restano salvati in questo browser e il giro dopo (rilancia
// tra un po') legge solo quelli mancanti o più vecchi di un giorno. Copia il file in SITO_MAGIC/mkm/stock.json.
// Cardmarket mostra al massimo 300 risultati senza filtri: per questo lo scorre un'espansione alla volta.
(async () => {
  console.log("%cSNIPPET PREZZI ITALIA (v3): stock + prezzi dei venditori italiani, riprende da dove si era fermato", "font-weight:bold;font-size:14px;color:#0a7");
  const base = location.origin + location.pathname.replace(/\/Stock\/Offers\/Singles.*$/, "/Stock/Offers/Singles");
  const exps = [...document.querySelectorAll("select[name=idExpansion] option")]
    .map((o) => [o.value, +((o.textContent.match(/\((\d+)\)\s*$/) || [])[1] || 0), o.textContent.trim()])
    .filter(([v, n]) => v !== "0" && n > 0);
  if (!exps.length) return console.error("Apri la pagina Stock → Offerte → Singles e riprova.");
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const BLOCK = [403, 429];  // limite di richieste di Cardmarket: ritentare subito allunga solo il blocco
  const get = async (url, retry = 5) => {
    for (let i = 1; i <= retry; i++) {
      const r = await fetch(url, { credentials: "include" });
      if (r.ok) return new DOMParser().parseFromString(await r.text(), "text/html");
      if (BLOCK.includes(r.status) && retry === 1) throw Object.assign(new Error(`HTTP ${r.status}`), { blocked: true });
      console.warn(`HTTP ${r.status}, riprovo tra ${10 * i}s`);
      await sleep(10000 * i);
    }
    throw new Error("Cardmarket non risponde: " + url);
  };
  const lab = (e) => e && (e.getAttribute("aria-label") || e.getAttribute("data-bs-original-title") || e.getAttribute("title") || "").trim();
  const txt = (e) => (e ? e.textContent.trim() : "");
  const cents = (s) => Math.round(parseFloat(s.replace(/[^\d,]/g, "").replace(",", ".")) * 100);
  const parse = (row) => {
    const pa = row.querySelector(".product-attributes");
    const a = row.querySelector(".col-seller a");
    const thumb = row.querySelector(".thumbnail-icon")?.getAttribute("data-bs-title") || row.querySelector(".thumbnail-icon")?.getAttribute("title") || "";
    const icons = [...pa.querySelectorAll("span.icon")].map(lab);  // [lingua, poi Foil / Firmata / Alterata …]
    return {
      a: +row.id.replace("stockRow", ""),
      p: +((thumb.match(/\/(\d+)\.(?:jpg|png|webp)/) || [])[1] || 0) || null,  // idProduct: lo stesso del price guide
      n: txt(a), url: a ? a.href.split("?")[0] : null,
      e: lab(pa.querySelector(".expansion-symbol")), r: lab(pa.querySelector("svg")),
      c: txt(pa.querySelector(".article-condition")), l: icons[0] || "", x: icons.slice(1),
      f: icons.includes("Foil"),
      q: +txt(row.querySelector(".col-offer .item-count") || row.querySelector(".item-count")) || 1,
      eur: cents(txt(row.querySelector(".col-offer .price-container .color-primary") || row.querySelector(".color-primary"))),
    };
  };
  const rows = [], short = [], expected = {};
  const out = () => {
    const blob = new Blob([JSON.stringify({ v: 3, exported: new Date().toISOString(), expected, rows }, null, 0)], { type: "application/json" });
    const link = Object.assign(document.createElement("a"), { href: URL.createObjectURL(blob), download: "stock_italia.json" });
    document.body.append(link); link.click(); link.remove();
  };
  for (const [k, [id, n, name]] of exps.entries()) {
    let got = 0;  // copie lette: il numero nel menu Espansione conta le copie, non gli articoli
    for (let site = 1; ; site++) {
      const doc = await get(`${base}?idExpansion=${id}&site=${site}`);
      const rs = [...doc.querySelectorAll("#UserOffersTable .article-row")];
      const ps = rs.map(parse);
      rows.push(...ps);
      got += ps.reduce((s, r) => s + r.q, 0);
      await sleep(1500);
      if (!rs.length || !doc.querySelector("a[data-direction=next]:not(.disabled)")) break;
    }
    expected[name.replace(/\s*\(\d+\)$/, "")] = n;
    if (got !== n) short.push(`${name}: ${got} copie lette`);
    console.log(`${k + 1}/${exps.length} ${name}: ${got}`);
  }
  const noId = rows.filter((r) => !r.p);
  console.log(`Fatto: ${rows.length} articoli, ${rows.reduce((s, r) => s + r.q, 0)} copie.`, noId.length ? `Senza idProduct: ${noId.map((r) => r.n).join(", ")}` : "");
  if (short.length) console.warn("Conteggi diversi da quelli del filtro (controlla):\n" + short.join("\n"));

  // Prezzi dei venditori che spediscono dall'Italia (sellerCountry 17), stessa lingua, condizione uguale o migliore, stesso foil.
  // Le offerte sono in ordine di prezzo: si tengono le prime 5 (it) e il numero di offerte lette (itn, max 50 per pagina).
  // Lingua, condizione, foil e paese si ricontrollano anche riga per riga, nel caso Cardmarket ignorasse un filtro dell'URL.
  const LANG = { Inglese: 1, Francese: 2, Tedesco: 3, Spagnolo: 4, Italiano: 5, "Cinese-S": 6, Giapponese: 7, Portoghese: 8, Russo: 9, Coreano: 10, "Cinese-T": 11 };
  const COND = { MT: 1, NM: 2, EX: 3, GD: 4, LP: 5, PL: 6, PO: 7 };
  const itPrices = (doc, r) => {
    const ps = [...doc.querySelectorAll(".article-row[id^=articleRow]")].filter((o) => {
      const icons = [...o.querySelectorAll(".product-attributes span.icon")].map(lab);
      return /Italia/.test(lab(o.querySelector(".seller-name .icon")) || "") && icons[0] === r.l && icons.includes("Foil") === r.f
        && (COND[txt(o.querySelector(".article-condition"))] || 9) <= (COND[r.c] || 7);
    }).map((o) => cents(txt(o.querySelector(".col-offer .price-container .color-primary") || o.querySelector(".color-primary"))));
    return { it: ps.slice(0, 5), itn: ps.length };
  };
  // cache in questo browser: {"url|lingua|cond|foil": {it, itn, t}}; si legge prima ciò che manca, poi il più vecchio, dalla carta più cara
  const CKEY = "mtgr-prezzi-it", DAY = 864e5;
  const cache = JSON.parse(localStorage.getItem(CKEY) || "{}");
  const keyOf = (r) => [r.url, r.l, r.c, r.f].join("|");
  const todo = [...new Map(rows.filter((r) => r.url && !(Date.now() - (cache[keyOf(r)]?.t || 0) < DAY))
    .sort((a, b) => (cache[keyOf(a)]?.t || 0) - (cache[keyOf(b)]?.t || 0) || b.eur - a.eur).map((r) => [keyOf(r), r])).values()];
  console.log(`Prezzi IT da leggere: ${todo.length} (gli altri sono in memoria da meno di un giorno).`);
  let n = 0;
  for (const r of todo) {
    const q = new URLSearchParams({ sellerCountry: 17, minCondition: COND[r.c] || 7, isFoil: r.f ? "Y" : "N" });
    if (LANG[r.l]) q.set("language", LANG[r.l]);
    try {
      const doc = await get(`${r.url}?${q}`, 1);
      // una pagina di verifica anti-bot non ha il filtro delle offerte: non è "zero offerte italiane"
      if (!doc.querySelector("#FilterForm")) throw Object.assign(new Error("pagina di verifica al posto della carta"), { blocked: true });
      cache[keyOf(r)] = { ...itPrices(doc, r), t: Date.now() };
      localStorage.setItem(CKEY, JSON.stringify(cache));
      if (++n % 10 === 0) console.log(`Prezzi IT: ${n}/${todo.length}`);
    } catch (e) {
      if (e.blocked) { console.warn(`Cardmarket ha bloccato le richieste (${e.message}) dopo ${n} carte: mi fermo. Rilancia lo snippet tra 15-30 minuti per continuare.`); break; }
      console.warn(`Prezzi IT non letti per ${r.n}: ${e.message}`);
    }
    await sleep(5000);
  }
  for (const r of rows) {
    const c = cache[keyOf(r)];
    Object.assign(r, c ? { it: c.it, itn: c.itn, itt: new Date(c.t).toISOString() } : { it: null, itn: null, itt: null });
  }
  console.log(`%cPrezzi IT disponibili per ${rows.filter((r) => r.it).length}/${rows.length} articoli.`, "font-weight:bold");
  out();
})();
