# MTG Radar — report di lavoro (30/11/2026, aggiornato 01/12/2026)

Documento per riprendere il progetto e fare modifiche. Il progetto completo è in `docs/design.md`; il piano di implementazione in `docs/superpowers/plans/2026-11-30-mtg-radar.md`.

## Dove sta tutto
| Cosa | Dove |
|---|---|
| Sito | https://nicolaandreini.github.io/mtg-radar/ |
| Repo (pubblico) | https://github.com/nicolaandreini/mtg-radar |
| Cartella locale | `/home/nicola/SITO_MAGIC` |
| Token CardTrader | secret GitHub `CARDTRADER_TOKEN` (mai nel codice). In locale sta nella riga 62 di `readmi.txt`, escluso da git |
| Dati e storico | branch `data` del repo (riscritto con un solo commit a ogni giro) |
| Snapshot delle offerte di ieri | cache di GitHub Actions (`snap-*`) |
| Esecuzioni | tab *Actions* del repo, workflow `collect` |

## Come funziona
1. **Avvio ogni ora: Cloudflare Worker** `mtg-radar-cron` (cartella `worker/`) che al minuto 17 UTC chiama l'API `workflow_dispatch` e lancia `.github/workflows/collect.yml` su GitHub Actions; funziona anche a PC spento. Il cron interno di GitHub è stato tolto perché saltava le esecuzioni per ore. Si può lanciare anche a mano: *Actions → collect → Run workflow*, o `gh workflow run collect.yml`. Il file Scryfall è in cache e si scarica una volta al giorno.
2. Ripristina lo stato dal branch `data` e lo snapshot dalla cache, poi lancia i test offline.
3. `collector/collect.py` scarica le offerte di tutti gli 802 set Magic da CardTrader (in circa 9 minuti) e il file giornaliero di Scryfall (prezzi Cardmarket, legalità, stampe). Calcola offerte, storico, gruppi, rischio ed eventi.
4. Pubblica lo stato sul branch `data` e salva lo snapshot in cache.
5. Pubblica `site/` più i JSON su GitHub Pages.

Un push su `main` non raccoglie dati: ripubblica solo il sito con i dati esistenti. Quindi le modifiche grafiche sono online in circa 1 minuto.

**Nota:** CardTrader aggiorna i dati del marketplace circa una volta al giorno. Lanciare la raccolta più spesso non dà dati più freschi.

## File
| File | Cosa fa |
|---|---|
| `collector/logic.py` | Funzioni pure: `ref_price`, `deal_threshold`, `find_deal`, `estimate_sales`, `group_variants`, `group_series`, `risk_score`, `diff_events`. **Qui stanno le soglie da tarare.** |
| `collector/ct.py` | Client API CardTrader (limite 8 richieste/s, ritentativi) |
| `collector/scryfall.py` | Download del file Scryfall e dei set in uscita |
| `collector/cardmarket.py` | Listino prezzi pubblico Cardmarket: media 7 giorni (o trend se manca) e prezzo "da" (`low`) |
| `collector/collect.py` | Orchestrazione: legge lo stato, raccoglie, scrive JSON e stato |
| `collector/test_logic.py`, `test_collect.py` | Test offline (`python3 collector/test_logic.py` deve stampare `ok`) |
| `site/index.html`, `app.js`, `style.css` | Il sito: HTML/CSS/JS senza build, grafici con Chart.js da CDN, font Inter + Space Grotesk da Google Fonts |
| `site/i18n.js` | Lingua IT/EN: `T("testo italiano")` cerca la traduzione nel dizionario `EN`; se manca mostra l'italiano e scrive `i18n missing:` in console. La pagina "Come funziona" ha i testi IT/EN affiancati in `HOW` (`app.js`) |
| `site/ref.js` | `withRef(url)`: aggiunge `share_code=nicolaninoandreini` (`?` o `&`). Tutti i link CardTrader passano da qui |
| `site/shard.js` | Calcola in quale file di storico sta una carta |

## Regole implementate (valori attuali)
- **Variante** = carta × foil. **Prezzo di riferimento** = minimo Zero NM/Mint, inglese, non graded/signed/altered.
- **Offerta Zero** (modifiche del 30/11, pomeriggio): per ogni filtro di lingua si confronta la Zero più economica con la seconda Zero più economica tra le offerte di quelle lingue, in qualsiasi condizione. Se più annunci hanno lo stesso prezzo minimo, la seconda è la prima a prezzo più alto (dal 23/12): due copie uguali e basse sono entrambe affari.
  - Filtri di lingua: tutte, inglese + italiano (predefinito), e una per ogni lingua presente.
  - Filtri di condizione (`COND_PROFILES` in `logic.py`): NM + SP + MP (predefinito), NM + SP, solo NM/Mint, tutte. Il confronto avviene solo tra offerte nelle condizioni scelte.
  - Serve un minimo di **10 copie Zero** nel gruppo di offerte confrontato (`MIN_COPIES` in `logic.py`). Dal 23/12 con meno copie l'offerta vale lo stesso se il prezzo è ≤ media CM 7 gg.
  - Si scarta il confronto se la seconda offerta costa più di 3 volte la media Cardmarket a 7 giorni (`OUTLIER`): esclude i prezzi messi a caso tipo 9.999.999 €. Le carte senza prezzo Cardmarket non generano offerte.
  - È un'offerta se risparmi ≥ 2 € e lo sconto è ≥ 37% a 2 €, che scende in modo logaritmico fino al 15% a 50 € (dal 23/12 la soglia si legge sul prezzo della successiva, non della più economica).
  - Le offerte sotto 0,50 € sono escluse, ma le copie sotto 0,50 € restano nel confronto: se esiste una copia più economica, la carta non è un affare.
  - Badge "⚠ condizione peggiore" se la più economica è MP o peggio ed è in condizione peggiore della seconda.
  - Badge "sotto Cardmarket" se prezzo < 80% della media CM a 7 giorni.
- **Cardmarket**: media a 7 giorni (`avg7` / `avg7-foil`) dal listino pubblico di Cardmarket (`collector/cardmarket.py`), collegata tramite `card_market_ids` di CardTrader. Se manca si usa il trend di Cardmarket, poi quello di Scryfall. Il prezzo "da" (`cm_low`) è il minimo su Cardmarket in qualsiasi lingua e condizione.
- **Pagina offerte (home, dal 01/12)**: in cima la striscia **Hot right now**, poi i filtri a tendina e la tabella a pagine da 50.
  - **Hot right now** (`hot_pick` in `logic.py` → `hot.json`): al massimo 12 offerte, una per carta, ordinate per sconto. Profilo Inglese + italiano e NM/SP; prezzo ≥ 2 € e ≤ media CM 7 gg; carta legale in almeno un formato tracciato; EDHREC ≤ 20.000 oppure legale in Standard, Pioneer, Modern, Pauper o Premodern (`HOT_*` in `logic.py`).
  - Tabella: Carta · Espansione · Min · Prossima (+€ · +%, "vs NM") · CM 7 gg · da · Cond/Lingua · Copie al min · Spedizione (paese, ⚡1-Day) · Margine · Compra / Copia testo. Le intestazioni ordinano la tabella.
  - Ordinamento predefinito "Migliori": prima le offerte con prezzo ≤ media CM 7 gg + 5% (`CM_TOL` in `app.js` e in `notify.py`), poi sconto più alto. Il filtro "Rispetto a Cardmarket" (predefinito "sotto o in linea") resta.
  - Filtri nuovi: paese venditore, solo 1-Day Ready, nascondi ⚠ condizione peggiore.
  - Il bot usa la stessa regola per la sua top 10.
- **Sigillati** (`sealed.json`, pagina `#sealed`): stesse regole delle offerte sulle categorie CardTrader `SEALED_CATS` (`collect.py`: booster box, buste, set completi, starter, box a tema, boxed set, precostruiti, bundle, prerelease, tin), senza condizione, minimo 3 copie Zero (`MIN_COPIES_SEALED`), o meno se il prezzo è ≤ media CM. Non entrano nel radar, nello storico né negli avvisi del bot.
- **Lingua EN/IT**: pulsante in alto a destra, salvato nel browser; `?lang=en` o `?lang=it` nell'indirizzo la imposta. "Copia testo" resta sempre in italiano.
- **Sotto 2 €** (`#cheap`, dati `cheap.json`): stessa tabella delle Offerte Zero, per copie da 0,10 a 1,99 €, almeno il 37% sotto la successiva offerta Zero e almeno 0,30 € risparmiati (`logic.CHEAP`).
- **Strisce scorrevoli**: "Hot right now" e "New deals" in Offerte Zero, "Hot sotto 2 €" e "New deals sotto 2 €" in Sotto 2 € (file `hot.json`, `new.json`, `hot_cheap.json`, `new_cheap.json`). Stesse regole di Hot (`logic.hot_pick`; sotto 2 € senza il minimo di 2 €). New deals ordina per prima comparsa dell'annuncio come offerta (`state/first_seen.json`), poi per sconto; gli annunci già presenti al primo giro non contano come nuovi.
- **Ricontrollo in tempo reale**: il feed di CardTrader per espansione (`/marketplace/products?expansion_id=`) è una copia in cache che resta indietro di ore: gli annunci già venduti restano lì. Il feed per singola carta (`blueprint_id=`) è in tempo reale. Dopo la raccolta, ogni carta con un'offerta viene riletta dal feed per singola carta (prima inglese+italiano, poi tutte le lingue, migliori sconti prima) tutte, senza limite di tempo (`RECHECK_S = None`, circa 15.000 carte, ~30 minuti in più: una raccolta dura ~50 minuti); le offerte non più valide spariscono. `meta.json` → `rechecked: [ricontrollate, carte con offerte]`. I sigillati, il radar e lo storico usano ancora il feed per espansione.
- **Prezzi segnaposto**: una copia Zero sopra 10 volte la media CM a 7 giorni e più di 20 € sopra non conta come prezzo (`logic.is_placeholder`); vale anche per lo storico già salvato. Senza prezzo CM non si può distinguere.
- **Come funziona** (`#how`, sezioni `#how/reference` ecc.): spiegazione delle regole e FAQ. Se cambi una soglia in `logic.py`, aggiorna anche il testo in `HOW` (`app.js`).
- **Radar**: colonne "Prezzo 7 gg" e "Stock 7 gg" (variazione % tra il valore più vecchio e il più recente degli ultimi 7 giorni). Le espansioni sono mostrate con il nome per intero.
- **Vendite stimate**: cali di quantità + 0,5 × quantità delle offerte sparite. Se nello stesso giorno ci sono due giri, le vendite si sommano.
- **Gruppi (ristampe accorpate)**: stesso nome e stesso foil, prezzi consecutivi entro il rapporto `GROUP_RATIO = 1.25`.
- **Radar**: solo gruppi con prezzo ≥ 0,30 €. Il rischio parte dopo 3 giorni di dati.
- **Rischio spike (0–100)**, pesi in `WEIGHTS` dentro `logic.py`:
  - copertura (stock ÷ vendite medie) 30
  - calo stock in 7 giorni 25
  - accelerazione vendite (media 7 giorni vs 30) 20
  - gap con Cardmarket 15
  - eventi 10: unban/legale +, ristampa −
- **Eventi**: da Scryfall, confrontando oggi con ieri.
  - Ban, unban e nuova legalità nei formati standard, pioneer, modern, legacy, vintage, pauper, commander, premodern.
  - Nuove stampe cartacee di carte già esistenti; quelle digitali sono ignorate.
  - Set in uscita.
- **Storico**: nello stato si tengono 365 giorni; nel sito si mostrano gli ultimi 120 giorni (limite di 1 GB di GitHub Pages).

## Funzioni aggiunte il 30/11 (sera)
- **Bot Telegram** (`collector/notify.py`, bot t.me/MTG_radar_bot). Secret `TELEGRAM_TOKEN` e `TELEGRAM_CHAT_ID`; risponde solo a quell'ID. Gira a ogni raccolta, quindi risponde ai comandi entro un'ora.
  - Comandi: `/segui <carta>`, `/smetti <carta>`, `/lista`, `/soglia <0-100>`, `/aiuto`.
  - Avvisi:
    - nuove top 10 offerte (Inglese + italiano, NM + SP + MP);
    - carte seguite: rischio ≥ soglia, stock −20% o prezzo +15% in un giorno, offerte;
    - una volta al giorno, le tue carte in vendita su CardTrader: prezzo Zero +20% in 7 giorni, oppure il tuo prezzo sotto il minimo Zero;
    - una volta al giorno, le tue carte in vendita su Cardmarket con trend ≥ 1,15 × il tuo prezzo e almeno 0,50 € sopra (`MKM_UP`, `MKM_MIN`), al massimo 10, prima gli scarti più grandi. Usa `mkm/stock.json`: i prezzi cambiati dopo l'esportazione non si vedono.
  - Ogni avviso non si ripete per 7 giorni.
  - L'inventario non viene mai salvato. La lista delle carte seguite sta in `telegram.json` sul branch `data`, che è **pubblico**.
- **Copia testo** (offerte): copia negli appunti link CardTrader con share_code, prezzo e copie della più economica, prossima offerta, media CM 7 gg (etichetta "Trend Cardmarket"), lingua, foil, condizione. Formato in `tgText` (`site/app.js`).
- **Preferite** (stella ☆) su offerte e radar: filtro "Solo preferite". Restano salvate nel browser.
- **Margine su Cardmarket**: media CM 7 gg × (1 − commissione CM) − prezzo Zero × (1 + costi CT Zero). Commissioni modificabili nella pagina offerte (predefinite 5% e 0%). Si può ordinare per margine.
- **Variazioni di prezzo e storico**:
  - Variazione di prezzo di un gruppo = `logic.consensus` delle variazioni delle singole versioni (mediana, tra i due valori centrali quello più vicino a 0): una versione che si muove da sola non sposta il gruppo. Una versione con prezzo Zero oltre 3× Cardmarket (`logic.OUTLIER`) non conta: è rimasta una sola inserzione cara, non è un movimento di mercato.
  - Il feed per espansione di CardTrader si aggiorna poche volte al giorno: se un giro vede gli stessi prezzi e stock del giro prima (impronta in `state/feed.sig`), lo storico non si aggiorna. Così "24 ore" confronta sempre le ultime due letture diverse e non una copia di ieri.
- **EDHREC e formati**: posizione EDHREC (da Scryfall) come colonna e come segnale "domanda" nel rischio.
  - Pesi attuali: copertura 25, calo 25, accelerazione 20, gap 10, eventi 10, domanda 10.
  - Filtro per formato nel radar.
- **Offerte a scadenza** (`collect.DEAL_DAYS = 7`): un annuncio che è un'offerta da più di 7 giorni sparisce da Offerte Zero, Sotto 2 €, Sigillati, strisce e Telegram. La data di prima comparsa sta in `first_seen.json` finché l'annuncio esiste su CardTrader, così non rientra come nuovo. Formato `[data, prezzo]`: un ribasso di almeno il 10% (`logic.PRICE_CUT`) lo rende un'offerta nuova. Le carte con sole offerte scadute non vengono ricontrollate live.
- **Falsi spike** (`logic.market_risk`): il rischio di un gruppo è il più basso che si ottiene togliendo una versione alla volta; se il gruppo ha una sola versione si confronta con le altre della stessa carta (stessa finitura). Una versione che si esaurisce da sola non è uno spike. Il badge "CM +x%" accanto al rischio dice che anche Cardmarket sta salendo.
- **Punteggio combinato** (sito): ordina per posizione media in due classifiche a scelta (es. sconto + rivendibilità).
- **Le mie carte** (`mkm.json`, storico trend in `mkm_trend.json`): stock Cardmarket di Nicola da `mkm/stock.json` (snippet `mkm/snippet_prezzi_italia.js`) confrontato col trend del price guide.
- **Verifica del radar** (`verify.json`, stato in `risk_log.json.gz`):
  - ogni giorno annota 300 carte ad alto rischio e 300 a basso rischio;
  - "alto rischio" = ≥ 50 (`HIGH_RISK`, in `logic.py` e `app.js`; era 67);
  - dopo 7 e 14 giorni confronta i prezzi, così si possono tarare i pesi.
- **Radar più leggero**: `radar.json` è in formato colonne + righe.

## Prima raccolta (30/11/2026, 11:33 UTC)
802 set OK, 0 falliti, 155.243 varianti, 6.981 offerte Zero, 63.003 gruppi nel radar. Raccolta 8,5 minuti, memoria massima 3,6 GB. `radar.json` pesa 16 MB (3,4 MB compresso).

## Correzioni della revisione finale (in chiusura al momento della stesura)
- **Ripristino del branch `data`**: se GitHub non risponde il giro si ferma, invece di ripartire da zero e cancellare lo storico.
- **Set falliti**: se fallisce più del 5% dei set (minimo 10) il giro si ferma. Nel footer appare un avviso se qualche set non è stato aggiornato.
- **Storico diviso in più file** (64 file di stato, 512 file del sito) per restare sotto i limiti di GitHub.
- **Controllo di coerenza tra snapshot e storico**: se non combaciano, le vendite di quel giro valgono 0 invece di essere contate due volte.
- **Carte esaurite**: restano nel radar con "esaurito / prezzo ultimo noto" e il loro storico non sparisce.
- Ritentativi sugli errori 5xx di CardTrader, immagini da `cards.scryfall.io`, e la scheda carta non scarica più tutto il radar.

## Limiti noti e idee rimandate
- La scheda carta usa un ID che contiene il blueprint più basso del gruppo. Se il gruppo cambia composizione, un link salvato può non trovare più la carta.
- Le offerte delle ultime 24 ore dipendono dalla cache giornaliera di CardTrader.
- Ristampe "rumorose": The List, Secret Lair e promo contano come ristampe.
- Il coefficiente 0,5 per le offerte sparite e i pesi del rischio sono euristici: da ricalibrare dopo 1–2 mesi di dati.
- GitHub disattiva i workflow pianificati dei repo pubblici dopo 60 giorni senza attività sul repo. Se il footer segnala dati vecchi, riattivalo dalla tab *Actions*.
- Rifiniture del sito ancora da fare: favicon, asse date `gg/mm` ambiguo oltre i 30 giorni. (Le intestazioni ordinabili ora funzionano anche da tastiera: Tab, poi Invio o Spazio.)
- Idee non ancora fatte: watchlist, avvisi Telegram/email, storico Cardmarket dei 90 giorni precedenti (MTGJSON).

## Come fare modifiche
- **Tarare soglie o pesi**: modifica le costanti in `collector/logic.py`, poi lancia `python3 collector/test_logic.py`. Fai commit e push: i nuovi valori si applicano dal giro successivo.
- **Grafica**: modifica `site/style.css` o `site/app.js`, poi fai push su `main`. È online in circa 1 minuto.
- **Provare in locale con pochi set**:
  ```bash
  cd ~/SITO_MAGIC
  CARDTRADER_TOKEN=$(sed -n 62p readmi.txt) python3 collector/collect.py --state /tmp/st --out /tmp/st/data --limit 3
  mkdir -p site/data && cp -r /tmp/st/data/* site/data/ && python3 -m http.server -d site 8000   # http://localhost:8000
  rm -rf site/data
  ```
- **Cambiare il token**: `gh secret set CARDTRADER_TOKEN -R nicolaandreini/mtg-radar`, poi incolla il token.
- **Lanciare una raccolta subito (aggiornamento manuale)**: `scripts/aggiorna.sh`. Lancia la raccolta (o segue quella già in corso), aspetta la fine (15-20 minuti) e controlla che il sito online abbia i dati nuovi. In Claude Code basta chiedere "aggiorna il sito" (skill `aggiorna-mtg-radar`).
- **Timer Cloudflare** (`worker/`): token GitHub fine-grained (solo repo mtg-radar, Actions read/write) salvato come secret `GH_TOKEN` del Worker. Pubblicare modifiche: `cd worker && npx wrangler@4 deploy` (serve `npx wrangler@4 login`). Log in diretta: `npx wrangler@4 tail mtg-radar-cron`. Se il sito smette di aggiornarsi ogni ora, la causa più probabile è il token scaduto: rigeneralo su GitHub (*Settings → Developer settings → Fine-grained tokens → mtg-radar-cron → Regenerate*) e incollalo su Cloudflare (*Workers & Pages → mtg-radar-cron → Settings → Variables and Secrets → GH_TOKEN*).
- **Storia del cron di GitHub**: dal 30/11 non è quasi mai partito (una sola esecuzione, il 01/12 alle 09:23, poi di nuovo silenzio per ore); dal 01/12 l'avvio orario è passato al Worker Cloudflare.
- **Vedere se un giro è fallito**: `gh run list -w collect`, poi `gh run view <id> --log-failed`.

## Alternative al cron di GitHub
Scelta fatta il 01/12: Cloudflare Worker (token cifrato, codice nel repo). Le altre restano come riserva.
- **Avvio esterno del workflow** (consigliata): un servizio a orario fisso chiama l'API `workflow_dispatch` di GitHub con un token che ha solo il permesso Actions sul repo. Il resto (raccolta, Pages) non cambia. Esempi: un Cloudflare Worker con Cron Trigger (gratuito e puntuale) o cron-job.org.
- **Attività pianificata di Claude** (`/schedule`): un agente nel cloud lancia `gh workflow run` a orario fisso. Comodo, ma ogni esecuzione consuma utilizzo di Claude.
- **Cron sul PC** (WSL o Windows Utilità di pianificazione): gratis, ma solo quando il PC è acceso.
- **Spostare la raccolta fuori da GitHub** (una VM gratuita Oracle Cloud, Render o Railway cron): più lavoro, perché serve anche pubblicare i dati su Pages da lì.

## Funzioni aggiunte il 05/12
- **Rivendibilità** (colonna, filtro "Rivendibilità ≥" e ordinamento in Offerte Zero e Sotto 2 €; `#how/resale`): `logic.resale_score` dà 0-100.
  - Dati di gioco da MTGGoldfish (`collector/goldfish.py`): pagine staples (all, creature, magie, terre: prime 50 ciascuna) di Standard, Pioneer, Modern, Legacy, Vintage, Pauper. Lette una volta al giorno (24 pagine, 1 s di pausa) e tenute in `state/staples.json`. Se Goldfish non risponde o una pagina non ha righe si tengono i dati del giorno prima.
  - Pesi in `logic.FORMAT_WEIGHTS` (modern 1, standard 1, pioneer 0,8, legacy 0,8, pauper 0,6, vintage 0,4); 25% dei mazzi = massimo (`FULL_SHARE`). EDHREC: prime 200 = 1, 2.000 = 0,5, 20.000 = 0. Gioco = il più alto tra competitivo e Commander, 75%; vendite stimate del gruppo del radar a 7 giorni, 25% (20 = massimo, `FULL_SALES`). Senza gruppo (sotto 0,30 €) conta solo il gioco.
  - Ogni offerta in `deals.json` / `cheap.json` ha `rv`, `meta` (`[formato, quota, copie]`), `edh`, `sales7`, `first` (prima comparsa, colonna "Aggiunta" e filtro "Aggiunte nelle ultime"). I due file sono in formato `{cols, rows}` come `radar.json` (circa metà del peso); `load()` nel sito li riporta a oggetti.
  - Il sito rilegge `meta.json` ogni 5 minuti: se ci sono dati nuovi svuota la cache in memoria e mostra "Dati nuovi: aggiorna la pagina" (prima una scheda aperta mostrava per ore offerte già vendute).
- **Stock minimo nel radar** (`logic.MIN_STOCK = 20`): il rischio si calcola solo per i gruppi con almeno 20 copie nello stock massimo degli ultimi 7 giorni (colonna `stock_max7` del radar). Vale anche per Verifica e avvisi Telegram. Il radar ha il filtro "Stock minimo (7 gg)", che parte da 20.
- **Storico offerte tolto** (pagina, `week.json`, `deal_log.json`).

