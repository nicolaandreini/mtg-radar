// Lingua del sito: italiano (chiavi) e inglese (dizionario EN). Una chiave mancante mostra l'italiano.
const KEY = "mtgr-lang";
const q = new URLSearchParams(location.search).get("lang");
if (q === "it" || q === "en") localStorage.setItem(KEY, q);
export const LANG_UI = localStorage.getItem(KEY) || ((navigator.language || "").toLowerCase().startsWith("it") ? "it" : "en");
export const LOC = LANG_UI === "it" ? "it-IT" : "en-GB";

const seen = new Set();
// T("Ciao {n}", {n: 3}): testo tradotto, con le variabili {k} sostituite
export function T(it, vars) {
  let s = LANG_UI === "it" ? it : EN[it];
  if (s == null) {
    s = it;
    if (!seen.has(it)) { seen.add(it); console.warn("i18n missing:", it); }
  }
  return vars ? s.replace(/\{(\w+)\}/g, (_, k) => vars[k]) : s;
}

export function setLang(l) {
  localStorage.setItem(KEY, l);
  const u = new URL(location.href);
  if (u.searchParams.has("lang")) { u.searchParams.delete("lang"); location.replace(u); } else location.reload();
}

const EN = {
  // header, footer, generale
  "Offerte Zero": "Zero deals",
  "Sigillati": "Sealed",
  "Radar spike": "Spike radar",
  "Movers": "Movers",
  "Eventi": "Events",
  "Verifica": "Check",
  "Come funziona": "How it works",
  "Le mie carte": "My cards",
  "Migliori della settimana": "Best of the week",
  "Stato": "Status",
  "Attiva": "Active",
  "Attiva ✓": "Active ✓",
  "Non verificata": "Not verified",
  "Annuncio ricontrollato live su CardTrader durante l'ultimo aggiornamento: era ancora in vendita a questo prezzo":
    "Listing re-checked live on CardTrader during the last update: it was still for sale at this price",
  "Non è stato possibile ricontrollarla live: potrebbe essere già venduta": "It could not be re-checked live: it may already be sold",
  "Riprezzata": "Repriced",
  "Non più un affare": "No longer a deal",
  "Venduta o ritirata": "Sold or withdrawn",
  "dal {d}": "since {d}",
  "{n} min": "{n} min",
  "{h} h {m} min": "{h} h {m} min",
  "{d} g {h} h": "{d} d {h} h",
  "Vista il": "Seen on",
  "Durata": "Duration",
  "Viste di recente": "Recently seen",
  "Stato (prima le attive)": "Status (active first)",
  "Punteggio combinato": "Combined score",
  "Combinato: criterio 1": "Combined: criterion 1",
  "Combinato: criterio 2": "Combined: criterion 2",
  "Sconto %": "Discount %",
  "Prezzo più basso": "Lowest price",
  "{n} offerte mostrate · negli ultimi 7 giorni {t}, di cui {a} ancora attive e {g} vendute o ritirate":
    "{n} deals shown · {t} in the last 7 days, {a} still active and {g} sold or withdrawn",
  ", durata mediana {d}": ", median duration {d}",
  "Le offerte Zero degli ultimi 7 giorni e che fine hanno fatto: ancora attive, riprezzate, non più un affare o vendute (o ritirate), e quanto sono durate.":
    "Zero deals of the last 7 days and what happened to them: still active, repriced, no longer a deal or sold (or withdrawn), and how long they lasted.",
  "Lo stato si aggiorna a ogni giro del collector (ogni ora): un'offerta attiva potrebbe essere stata comprata nel frattempo.":
    "The status is refreshed at every collector run (hourly): an active deal may have been bought in the meantime.",
  "Sezioni": "Sections",
  "Lingua del sito": "Site language",
  "Caricamento…": "Loading…",
  "Ultimo aggiornamento: …": "Last update: …",
  "Sotto 2 €": "Under €2",
  "Hot sotto 2 €": "Hot under €2",
  "New deals sotto 2 €": "New deals under €2",
  "New deals": "New deals",
  "comparsa {t}": "listed {t}",
  "Nessuna offerta nuova per ora.": "No new deals for now.",
  "Carte NM o SP sotto 2 €, al prezzo di riferimento Cardmarket o sotto, e giocate in almeno un formato. Una per carta, in inglese o italiano.":
    "NM or SP cards under €2, at or below the Cardmarket reference price, and played in at least one format. One per card, in English or Italian.",
  "Le offerte sotto 2 € comparse per ultime, le più recenti prima, con le stesse regole di Hot.":
    "The latest deals under €2, newest first, with the same rules as Hot.",
  "Le offerte comparse per ultime, le più recenti prima, con le stesse regole di Hot right now.":
    "The latest deals, newest first, with the same rules as Hot right now.",
  "Offerte sotto 2 €": "Deals under €2",
  "Carte da 0,10 a 1,99 € su CardTrader Zero, almeno il 37% sotto la successiva offerta Zero e con almeno 0,30 € di risparmio, con almeno 10 copie Zero disponibili. Aggiornate ogni ora.":
    "Cards from €0.10 to €1.99 on CardTrader Zero, at least 37% below the next Zero listing and saving at least €0.30, with at least 10 Zero copies available. Updated every hour.",
  "Prezzo 24 h": "Price 24 h",
  "Prezzo 7 gg": "Price 7 d",
  "Stock 24 h": "Stock 24 h",
  "Stock 7 gg": "Stock 7 d",
  "Dati aggiornati {ago} ({t})": "Data updated {ago} ({t})",
  "prossimo aggiornamento verso le {n}": "next update around {n}",
  "⚠ in ritardo: l'aggiornamento orario non è arrivato": "⚠ late: the hourly update has not arrived",
  "Ultimo aggiornamento: non disponibile": "Last update: not available",
  "Vendite stimate dalle variazioni delle offerte: sono stime, non dati reali di vendita. I link verso CardTrader contengono il referral del sito.":
    "Sales are estimated from changes in listings: they are estimates, not real sales data. Links to CardTrader carry the site's referral code.",
  "⚠ Dati non aggiornati da più di {h} ore: i prezzi potrebbero essere vecchi.": "⚠ Data not updated for more than {h} hours: prices may be old.",
  "⚠ {n} edizioni non aggiornate in questo giro.": "⚠ {n} sets not updated in this run.",
  "⚠ Impossibile leggere meta.json: i dati potrebbero non essere aggiornati.": "⚠ Cannot read meta.json: data may be out of date.",
  "Non riesco a caricare i dati ({f}). Il collector potrebbe non aver ancora pubblicato i file: riprova tra qualche minuto.":
    "Cannot load the data ({f}). The collector may not have published the files yet: try again in a few minutes.",
  "Carica altri ({n})": "Load more ({n})",
  "Aggiungi/togli dalle preferite. Per gli avvisi Telegram scrivi /segui {name} al bot.": "Add to/remove from favourites. For Telegram alerts send /segui {name} to the bot.",

  // filtri
  "Nome": "Name",
  "Cerca carta…": "Search card…",
  "Edizione": "Set",
  "Tutte": "All",
  "Tutti": "All",
  "Foil": "Foil",
  "Solo foil": "Foil only",
  "Non foil": "Non-foil",
  "Prezzo €": "Price €",
  "Preferite": "Favourites",
  "Solo preferite ★": "Favourites only ★",
  "Lingua": "Language",
  "Condizioni": "Conditions",
  "Rispetto a Cardmarket": "Versus Cardmarket",
  "Sotto o in linea (≤ +5%)": "Below or in line (≤ +5%)",
  "Sconto ≥ %": "Discount ≥ %",
  "Sconto": "Discount",
  "Risparmio €": "Saving €",
  "Margine su CM": "Margin on CM",
  "Prezzo": "Price",
  "Comm. Cardmarket %": "Cardmarket fee %",
  "Costi CT Zero %": "CT Zero costs %",
  "Commissione CardTrader Zero + spedizione ripartita, in % del prezzo": "CardTrader Zero fee + shared shipping, as % of price",
  "NM + SP + MP": "NM + SP + MP",
  "NM + SP": "NM + SP",
  "Solo NM / Mint": "NM / Mint only",
  "Tutte le condizioni": "All conditions",
  "Tutte le lingue": "All languages",
  "Inglese + italiano": "English + Italian",
  "Solo inglese": "English only",
  "Solo italiano": "Italian only",
  "Solo francese": "French only",
  "Solo tedesco": "German only",
  "Solo spagnolo": "Spanish only",
  "Solo portoghese": "Portuguese only",
  "Solo giapponese": "Japanese only",
  "Solo coreano": "Korean only",
  "Solo russo": "Russian only",
  "Solo cinese (sempl.)": "Chinese (simpl.) only",
  "Solo cinese (trad.)": "Chinese (trad.) only",
  "Solo {l}": "{l} only",

  // offerte
  "Offerte CardTrader Zero": "CardTrader Zero deals",
  "Offerte Zero molto più economiche della successiva offerta Zero nelle lingue e condizioni scelte, con almeno 10 copie Zero disponibili. Aggiornate ogni ora.":
    "Zero listings much cheaper than the next Zero listing in the chosen languages and conditions, with at least 10 Zero copies available. Updated every hour.",
  "{n} offerte": "{n} deals",
  "Nessuna offerta con questi filtri.": "No deals with these filters.",
  "sotto Cardmarket": "below Cardmarket",
  "⚠ condizione peggiore": "⚠ worse condition",
  "Rivendibilità": "Resale",
  "Rivendibilità ≥": "Resale ≥",
  "{n} vend./7 gg": "{n} sales/7d",
  "Quanto è facile rivendere la carta (0-100): formati in cui è giocata, posizione EDHREC e vendite stimate. Clicca per i dettagli.": "How easily the card resells (0-100): formats where it is played, EDHREC rank and estimated sales. Click for details.",
  "L'offerta più economica è in condizione peggiore della seconda": "The cheapest listing is in worse condition than the next one",
  "CM media 7 gg": "CM 7-day avg",
  "Compra →": "Buy →",
  "Copia testo": "Copy text",
  "Copiato ✓": "Copied ✓",
  "Copia il testo da incollare su Telegram": "Copy the text to paste on Telegram",
  "Copia il testo:": "Copy the text:",
  "Carta": "Card",

  // radar
  "Rischio": "Risk",
  "Prezzo Zero": "Zero price",
  "Prezzo 7 gg": "Price 7d",
  "Stock": "Stock",
  "Stock 7 gg": "Stock 7d",
  "Vend. 7 gg (stima)": "Sales 7d (est.)",
  "Copertura (gg)": "Coverage (days)",
  "EDHREC #": "EDHREC #",
  "Stock 14 gg": "Stock 14d",
  "Stock: da {a} a {b}": "Stock: from {a} to {b}",
  "esaurito / prezzo ultimo noto": "sold out / last known price",
  "dati insufficienti": "not enough data",
  "stock basso": "low stock",
  "Meno di 20 copie negli ultimi 7 giorni: una vendita sembrerebbe uno spike": "Fewer than 20 copies over the last 7 days: a single sale would look like a spike",
  "Stock minimo (7 gg)": "Minimum stock (7d)",
  "Solo i gruppi con almeno queste copie negli ultimi 7 giorni": "Only groups with at least this many copies over the last 7 days",
  "{n} carte/versioni": "{n} cards/versions",
  " su {n}": " of {n}",
  "Nessuna carta con questi filtri.": "No cards with these filters.",
  "Rischio ≥": "Risk ≥",
  "Formato": "Format",
  "Carte raggruppate per versione di valore simile. Il rischio (0–100) è un'euristica su copertura dello stock, calo, accelerazione delle vendite stimate, gap con Cardmarket, eventi e domanda in Commander (EDHREC). Parte dopo 3 giorni di storico.":
    "Cards grouped by printings of similar value. Risk (0–100) is a heuristic on stock coverage, stock drop, acceleration of estimated sales, gap with Cardmarket, events and Commander demand (EDHREC). It starts after 3 days of history.",

  // scheda carta
  "Grafico non disponibile (Chart.js non caricato). Vedi la tabella dati sotto.": "Chart not available (Chart.js not loaded). See the data table below.",
  "Carta non trovata nel radar. Potrebbe essere uscita dal catalogo: ": "Card not found in the radar. It may have left the catalogue: ",
  "torna al radar": "back to the radar",
  "← Radar spike": "← Spike radar",
  "Copertura": "Coverage",
  "{n} gg": "{n} d",
  "Vedi su CardTrader →": "See on CardTrader →",
  "Storico": "History",
  "Storico non disponibile per questa carta.": "No history for this card.",
  "Prezzo Zero vs Cardmarket": "Zero price vs Cardmarket",
  "Prezzo minimo Zero e media Cardmarket a 7 giorni, in €.": "Lowest Zero price and Cardmarket 7-day average, in €.",
  "Cardmarket media 7 gg": "Cardmarket 7-day avg",
  "Copie totali in vendita (tutte le offerte).": "Total copies for sale (all listings).",
  "Vendite stimate al giorno": "Estimated sales per day",
  "Stima dalle variazioni delle offerte, non dati reali di vendita.": "Estimated from changes in listings, not real sales data.",
  "Vendite stimate": "Estimated sales",
  "Tabella dati": "Data table",
  "Data": "Date",
  "Versioni nel gruppo": "Printings in the group",
  "CardTrader →": "CardTrader →",
  "Eventi per questa carta": "Events for this card",
  "Nessun evento negli ultimi 90 giorni.": "No events in the last 90 days.",

  // eventi
  "Ban": "Ban",
  "Unban": "Unban",
  "Ora legale": "Now legal",
  "Ristampa": "Reprint",
  "Ristampe": "Reprints",
  "bandita": "banned",
  "tornata legale (unban)": "legal again (unban)",
  "ora legale": "now legal",
  "ristampata": "reprinted",
  "in {x}": "in {x}",
  "{n} eventi negli ultimi 90 giorni": "{n} events in the last 90 days",
  "Nessun evento con questi filtri.": "No events with these filters.",
  "Tipo": "Type",
  "Ban, unban, nuove legalità e ristampe rilevate confrontando Scryfall giorno per giorno.": "Bans, unbans, new legalities and reprints found by comparing Scryfall day by day.",
  "Set in uscita": "Upcoming sets",
  "Nessun set in uscita noto.": "No known upcoming sets.",

  // movers
  "Prezzo in salita · 24 ore": "Price rising · 24 hours",
  "Prezzo in salita · 7 giorni": "Price rising · 7 days",
  "Stock in calo · 24 ore": "Stock falling · 24 hours",
  "Stock in calo · 7 giorni": "Stock falling · 7 days",
  "Nessuna carta in questa lista con i filtri scelti.": "No cards in this list with the chosen filters.",
  "Cardmarket in salita · ieri vs media 7 gg": "Cardmarket rising · yesterday vs 7-day average",
  "CM ieri": "CM yesterday",
  "Media Cardmarket di ieri rispetto alla media a 7 giorni: conferma il movimento fuori da CardTrader":
    "Yesterday's Cardmarket average vs the 7-day average: confirms the move outside CardTrader",
  "Per le carte con più versioni conta la variazione condivisa dalla maggior parte delle versioni: una versione che si muove da sola non fa salire la carta. 24 ore = le ultime due letture diverse del listino CardTrader, che si aggiorna poche volte al giorno.":
    "For cards with several versions the change shared by most versions counts: one version moving alone does not move the card. 24 hours = the last two different readings of the CardTrader listings, which refresh a few times a day.",
  // offerte: data di aggiunta, dati nuovi
  "Aggiunta": "Added",
  "Aggiunte di recente": "Recently added",
  "Aggiunte nelle ultime": "Added in the last",
  "6 ore": "6 hours",
  "24 ore": "24 hours",
  "3 giorni": "3 days",
  "7 giorni": "7 days",
  "Già presente quando il sito ha iniziato a registrare le offerte": "Already listed when the site started recording deals",
  "Dati nuovi: aggiorna la pagina": "New data: refresh the page",
  "Le carte che si muovono di più: prezzo Zero in salita e stock in calo, nelle ultime 24 ore e negli ultimi 7 giorni.":
    "The cards moving the most: Zero price rising and stock falling, over the last 24 hours and the last 7 days.",
  "Prezzo minimo €": "Minimum price €",

  // verifica
  "Giorno del rischio": "Risk day",
  "Rischio alto: carte": "High risk: cards",
  "variazione mediana": "median change",
  "salite ≥ 20%": "up ≥ 20%",
  "Rischio basso: carte": "Low risk: cards",
  "Verifica del radar": "Radar check",
  "Ogni giorno si annotano rischio e prezzo di 300 carte ad alto rischio (≥ 67) e 300 a basso rischio (< 34). Dopo 7 e 14 giorni si confronta il prezzo: se il radar funziona, le carte ad alto rischio salgono più delle altre. Serve a tarare i pesi del rischio.":
    "Every day the risk and price of 300 high-risk (≥ 67) and 300 low-risk (< 34) cards are logged. After 7 and 14 days the price is compared: if the radar works, high-risk cards rise more than the others. This is used to tune the risk weights.",
  "{n} giorni annotati": "{n} days logged",
  "Dopo {n} giorni": "After {n} days",
  "Disponibile dopo {n} giorni di dati con il rischio calcolato.": "Available after {n} days of data with risk computed.",

  // home offerte (Hot right now, tabella)
  "Hot right now": "Hot right now",
  "Indietro": "Back",
  "Avanti": "Forward",
  "Espansione": "Expansion",
  "Min": "Min",
  "Prossima": "Next best",
  "CM 7 gg · da": "CM 7d · from",
  "Cond / Lingua": "Cond / Lang",
  "Copie al min": "# at min",
  "Spedizione": "Delivery",
  "Margine": "Margin",
  "Migliori": "Best",
  "Prossima offerta": "Next best price",
  "Ordina per": "Sort by",
  "Paese venditore": "Seller country",
  "Solo 1-Day Ready": "1-Day Ready only",
  "Nascondi ⚠ condizione peggiore": "Hide ⚠ worse condition",
  "Sì": "Yes",
  "No": "No",
  "vs {c}": "vs {c}",
  "da {p}": "from {p}",
  "Media Cardmarket a 7 giorni e prezzo più basso su Cardmarket (qualsiasi lingua e condizione). Clicca per i dettagli.":
    "Cardmarket 7-day average and lowest Cardmarket price (any language and condition). Click for details.",
  "« Prec": "« Prev",
  "Succ »": "Next »",
  "Pagina {p} / {n}": "Page {p} / {n}",

  // sigillati
  "Booster box": "Booster box",
  "Buste": "Boosters",
  "Set completi": "Complete sets",
  "Starter deck": "Starter deck",
  "Box a tema / extra": "Theme / extra box",
  "Boxed set": "Boxed set",
  "Mazzi precostruiti": "Precon decks",
  "Bundle / Fat pack": "Bundle / Fat pack",
  "Prerelease pack": "Prerelease pack",
  "Tin": "Tin",
  "Prodotto": "Product",
  "Categoria · Set": "Category · Set",
  "Categoria": "Category",
  "Prodotti sigillati": "Sealed products",
  "Buste, box, bundle, mazzi e prerelease su CardTrader Zero molto più economici della successiva offerta Zero, con almeno 3 copie Zero disponibili.":
    "Boosters, boxes, bundles, decks and prerelease packs on CardTrader Zero much cheaper than the next Zero listing, with at least 3 Zero copies available.",
  "Nessuna offerta sui sigillati al momento.": "No sealed deals right now.",
  "Cerca prodotto…": "Search product…",
  // rifiniture
  "MTG Radar — Offerte CardTrader Zero e spike di prezzo": "MTG Radar — CardTrader Zero deals and price spikes",
  "Offerte CardTrader Zero sotto prezzo e radar degli spike di prezzo per le carte Magic.": "Underpriced CardTrader Zero deals and a price-spike radar for Magic cards.",
  "Carte NM o SP da almeno 2 €, al prezzo di riferimento Cardmarket o sotto, e giocate in almeno un formato. Una per carta, in inglese o italiano.":
    "NM or SP cards from €2, at or below the Cardmarket reference price, and played in at least one format. One per card, in English or Italian.",
  "Riferimento Cardmarket (media 7 gg, o trend se manca)": "Cardmarket reference (7-day average, or trend if missing)",
};
