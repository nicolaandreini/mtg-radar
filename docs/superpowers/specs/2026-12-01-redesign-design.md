# MTG Radar: nuova home, sigillati, EN/IT, "Come funziona" (01/12/2026)

## Perché
Nicola vuole che la home sia organizzata come quella di cardtraderdeals.com, con le sue funzioni utili, ma senza perdere quello che MTG Radar fa già:
- radar, movers, eventi, verifica e storico offerte;
- bot Telegram, margine, preferite, "Copia testo";
- menu a tendina.

Il font deve essere diverso. Prendiamo la struttura, non l'aspetto: il sito resta "MTG Radar", con nome, colori e testi propri.

## Obiettivi
1. **Hot right now**: striscia scorrevole di 12 carte in cima alla home, scelte con regole che escludono edizioni strane e carte che nessuno considera.
2. **Tabella offerte** sul modello della loro, unita alle nostre colonne.
3. **Cardmarket "a partire da"** accanto alla media a 7 giorni.
4. **Pagina Sigillati**: offerte Zero su buste, box, bundle, mazzi precostruiti, ecc.
5. **Cambio lingua EN/IT** per tutto il sito.
6. **Pagina "Come funziona"** con le FAQ.
7. **Nuovo font.**

## Non obiettivi
- Pokémon e altri giochi.
- Avvisi email.
- Account e login.
- Ricerca con sintassi Scryfall: resta la ricerca per nome.
- Tema scuro: non richiesto.
- Cambiare il bot Telegram: resta in italiano, con le sue regole attuali.

## Anti-obiettivi
- Perdere una qualsiasi funzione attuale.
- Filtri a chip al posto dei menu a tendina.
- Copiare loghi, testi o grafica di cardtraderdeals.com.
- Superare i limiti di GitHub Pages: `deals.json` pesa già circa 9 MB.

## Approcci
- **Scelto: estendere il sito attuale.** Resta HTML/JS senza build, con collector Python e GitHub Pages. Tutto funziona già così, e ogni cambiamento resta piccolo e verificabile.
- *Scartato: riscrivere con un framework (Svelte, Astro…).* Serve una build e si rischia di perdere funzioni. In cambio non si ottiene nulla che il sito richieda.
- *Scartato: due copie del sito, una /it e una /en.* Raddoppia il lavoro a ogni modifica. Un dizionario JS basta.

## Design

### Dati (collector)
- `cardmarket.py` restituisce anche `low` e `low-foil` ("a partire da", in centesimi). Ogni record e ogni offerta guadagna il campo `cm_low`.
  - **Attenzione:** il "da" di Cardmarket è il minimo in qualsiasi lingua e condizione. Va spiegato nel sito con un tooltip e in "Come funziona".
- **Hot right now**: funzione pura `hot_pick(deals, names)` in `logic.py`, scritta in `hot.json` (al massimo 12 elementi). Regola, decisa da Nicola:
  - offerta del profilo lingua "en+it" e condizione "nm-sp", quindi la più economica è NM o SP;
  - prezzo ≤ media Cardmarket 7 gg;
  - prezzo ≥ 2 €;
  - carta legale in almeno un formato tra standard, pioneer, modern, legacy, vintage, pauper, commander e premodern. Questo esclude Playtest, 30th Anniversary, bordo oro e Collectors' Edition;
  - "carta considerata": EDHREC tra le prime 20.000, **oppure** legale in Standard, Pioneer, Modern, Pauper o Premodern;
  - un solo elemento per nome, il migliore per sconto; ordine per sconto decrescente.
  - Si ricalcola a ogni raccolta.
- **Sigillati**: in `fetch_expansion` si tengono anche i blueprint delle categorie CardTrader:
  - 4 Booster Boxes, 5 Boosters, 6 Complete Sets, 7 Starter Decks;
  - 10 Theme & Extra Box Sets, 13 Boxed Set, 17 Preconstructed Decks;
  - 23 Bundles and Fat Packs, 24 Prerelease Packs, 271 Tins.

  Gli accessori sono esclusi. Si usa `find_deal` con:
  - `conds=None`, perché i sigillati non hanno condizione;
  - profili lingua come per le carte;
  - `min_copies = MIN_COPIES_SEALED = 3`;
  - stesso filtro sugli outlier con il prezzo Cardmarket (stesso listino, ID da `card_market_ids`).

  Le offerte vanno in `sealed.json`: nome, set, categoria, immagine CardTrader (`image_url`), prezzi, `qty`, paese, 1-day. Non entrano nel radar né nello storico prezzi.

### Sito
- **Font**: *Inter* per il testo e *Space Grotesk* per titoli e prezzi, da Google Fonts, con `display=swap` e font di sistema come ripiego.
- **Lingua**: `site/i18n.js` con un dizionario `{it, en}` e la funzione `t(key)`. Tutti i testi di `app.js` e `index.html` passano da `t()`.
  - Il cambio EN/IT è nell'header e resta salvato nel browser.
  - Il predefinito è IT; EN se il browser non è in italiano.
  - Numeri e valute seguono la lingua scelta.
  - "Copia testo" resta in italiano, perché è per il canale.
- **Menu**: Offerte (home) · Sigillati · Storico offerte · Radar spike · Movers · Eventi · Verifica · Come funziona · [IT|EN].
- **Home "Offerte"**, dall'alto:
  1. Titolo e una riga di spiegazione.
  2. **Hot right now**: 12 tessere con immagine, nome, prezzo, media CM 7 gg barrata e badge −NN%. Scorrimento orizzontale con frecce « » (CSS scroll-snap). Ogni tessera porta al link CardTrader con referral.
  3. **Filtri a tendina**, quelli attuali più:
     - paese del venditore;
     - "solo 1-Day Ready";
     - "nascondi ⚠ condizione peggiore".
  4. **Tabella**: 50 righe per pagina, con paginazione « Prec · Pagina N / M · Succ ». Le colonne si ordinano cliccando l'intestazione. Colonne:

     | Carta | Espansione | Min | Prossima | CM 7 gg · CM da (?) | Cond / Lingua | Copie al min | Spedizione | Margine | Azioni |
     |---|---|---|---|---|---|---|---|---|---|
     | ★, miniatura, nome, badge foil | nome set | prezzo, −NN% | prezzo, "+X € · +Y%", "vs NM/SP" se diversa | due valori; il (?) porta a "Come funziona" | SP · IT | `qty` | paese + ⚡1-Day | come oggi | Compra →, Copia testo |

  - La griglia "Le 10 migliori" esce dalla pagina, sostituita da Hot right now. "Migliori" resta come ordinamento predefinito della tabella (sconto più alto tra quelle sotto CM + 5%), quindi è la stessa lista di oggi. Il bot non cambia.
- **Sigillati**: stessa tabella senza colonne Cond e Margine, con categoria al posto di Espansione e filtri per lingua, categoria, set, prezzo e paese. Ha "Copia testo" senza le righe Foil e Condizione.
- **Come funziona**: una pagina statica con i testi IT ed EN nel dizionario. Contenuti:
  - cos'è CardTrader Zero;
  - come si calcola un'offerta (soglie, copie minime, outlier, regola dei 0,50 €);
  - regola di Hot right now;
  - CM 7 gg e CM "da";
  - margine;
  - rischio spike e i suoi pesi;
  - vendite stimate;
  - ogni quanto si aggiorna;
  - bot Telegram;
  - link referral (trasparenza);
  - FAQ: "perché un'offerta è sparita?", "è il prezzo più basso ovunque?", "cosa vuol dire ⚠?".
- **Restano uguali**: storico offerte, radar, movers, eventi, verifica, scheda carta, preferite, margine. Hanno solo i testi tradotti e il nuovo font.

### Test
- `test_logic.py`:
  - `hot_pick`: esclude una carta non legale, una con EDHREC oltre 20.000 legale solo in legacy, una MP e una sopra CM; ne tiene una per nome; massimo 12;
  - `find_deal` su un sigillato senza condizione.
- `test_collect.py`: un sigillato finisce in `sealed.json` e non nel radar; `cm_low` è presente nelle offerte.
- Sito: controllo a mano con screenshot headless in IT ed EN, su home, sigillati e come funziona.

## Lasciato a chi costruisce
Spaziature, colori di dettaglio, testo esatto delle FAQ e icone, nello stile attuale.

## Scelte fatte da Claude, da confermare
- Hot right now usa il profilo "Inglese + italiano".
- La griglia delle 10 migliori viene tolta dalla pagina, ma resta come ordinamento predefinito.
- Sigillati: almeno 3 copie, e le categorie elencate sopra.
- "Copia testo" sempre in italiano.
- Tabella con pagine da 50 al posto di "Mostra altri".
- Font Inter + Space Grotesk.
- I sigillati non entrano nello storico offerte né negli avvisi del bot: solo pagina Sigillati, per ora.
- Opzioni del filtro paese prese dai paesi presenti nei dati; le offerte senza prezzo Cardmarket restano escluse anche per i sigillati.
