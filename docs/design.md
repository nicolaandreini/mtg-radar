# Sito MTG Deals & Spike Radar — Design

Data: 2026-11-30

## Perché
Nicola compra e rivende carte Magic su CardTrader. Vuole due cose:
1. vedere subito le offerte **CardTrader Zero** prezzate molto sotto il resto (come cardtraderdeals.com, ma più leggibile, sfondo bianco);
2. **anticipare gli spike di prezzo** guardando calo dello stock, vendite stimate, storico prezzi, confronto con Cardmarket ed eventi (ban/unban, ristampe).

Ogni link verso CardTrader porta il referral `share_code=nicolaninoandreini`
(`?share_code=...` se l'URL non ha `?`, altrimenti `&share_code=...`).

## Obiettivi
- Offerte Zero aggiornate ogni giorno su tutto il catalogo Magic.
- Radar spike: per ogni carta, raggruppando le ristampe di valore simile, mostra stock, vendite stimate, prezzi e un indicatore di rischio spike.
- Storico giornaliero: prezzo minimo Zero, trend Cardmarket, stock, vendite stimate.
- Feed eventi: ban/unban, ristampe annunciate, set in uscita.

## Non-obiettivi (v1)
- Altri giochi oltre Magic.
- Account utenti, avvisi Telegram/email, watchlist (aggiungibili dopo).
- Acquisti automatici, API ufficiale Cardmarket, scraping di siti.
- Storico Cardmarket precedente al primo giorno di raccolta (backfill MTGJSON: dopo, se serve).

## Anti-obiettivi
- Il token CardTrader **non** deve mai finire nel repo né nel sito pubblico: solo come Secret di GitHub. (`readmi.txt` contiene un token: va escluso con `.gitignore`.)
- Le vendite sono **stime**, non dati reali: vanno etichettate come tali.

## Vincoli verificati (test live, 30/11/2026)
- API CardTrader v2, Bearer token. Limiti: 200 req/10 s in totale, 10 req/s su `/marketplace/products`.
- `/marketplace/products?expansion_id=` è **in cache: si aggiorna circa una volta al giorno**. Raccogliere più spesso è inutile → la granularità è **giornaliera**.
- Restituisce **tutte** le offerte per blueprint, non solo le più economiche (Double Masters: 367 blueprint, 68k offerte, fino a 495 offerte per blueprint, 46 MB, 13 s). Lo stock totale è quindi visibile.
- Campi utili: `id`, `blueprint_id`, `quantity`, `price.cents`, `properties_hash` (`condition`, `mtg_language`, `mtg_foil`, `signed`, `altered`, `collector_number`, `mtg_rarity`), `graded`, `user.can_sell_via_hub` (= CardTrader Zero), `user.country_code`, `user.one_day_ready`.
- 802 espansioni Magic su CardTrader.
- Nessuna API espone le vendite di mercato → **stima** dalle variazioni giornaliere delle singole offerte.
- Il blueprint ha `scryfall_id` → join diretto con Scryfall.

## Approcci considerati
1. **GitHub Actions + sito statico su GitHub Pages** — scelto. Gratis con repo pubblico, nessun server, script semplice.
2. Actions + Supabase (Postgres gratis): query flessibili, ma 500 MB si riempiono con lo storico dell'intero catalogo.
3. Cloudflare Workers + D1: limiti di sotto-richieste e scritture del piano gratuito incompatibili con una scansione completa.

## Architettura
```
GitHub Actions (cron 2×/giorno, 05:00 e 17:00 UTC)
  collector/collect.py  (Python, solo libreria standard)
    1. CardTrader: expansions Magic → blueprints/export (cache per set) → marketplace/products per set (≤8 req/s)
    2. Scryfall bulk "default_cards" → prezzo trend Cardmarket (eur, eur_foil), legalità, stampe
    3. calcola offerte, gruppi, metriche, rischio, eventi
    4. scrive data/*.json
  stato tra un giorno e l'altro:
    - snapshot offerte di ieri (id→quantità) → actions/cache (pesante, non va in git)
    - storico giornaliero + stato Scryfall precedente → branch `data`, un solo commit riscritto ogni giorno (il repo non cresce)
  deploy: site/ + data/ → GitHub Pages
```

## Definizioni

**Variante** = blueprint × foil.

**Prezzo di riferimento della variante** = prezzo minimo Zero tra le offerte NM/Mint, inglesi, non graded/signed/altered. *(mia scelta: lingua e condizione cambiano molto il prezzo, l'inglese NM è lo standard.)*

**Stock** = somma di `quantity` su tutte le offerte della variante (tutte le lingue e condizioni); `stock_zero` = solo le offerte Zero.

**Vendite stimate (giorno)**, confrontando le offerte con lo stesso `id` tra ieri e oggi:
- `vendute` = cali di quantità di offerte ancora presenti
- `sparite` = quantità delle offerte scomparse (vendute *o* ritirate)
- stima = `vendute + 0.5 × sparite` *(ponytail: coefficiente euristico, da tarare guardando i dati)*
- Gli aumenti di quantità e le nuove offerte non contano.

**Versione (gruppo)**: le varianti con lo stesso nome carta e lo stesso foil vengono ordinate per prezzo di riferimento; due varianti consecutive finiscono nello stesso gruppo se `prezzo_alto / prezzo_basso ≤ 1.25` (costante `GROUP_RATIO`). In questo modo le ristampe dal valore simile si accorpano, mentre borderless, showcase, serialized, ecc. restano separate. Il gruppo somma stock e vendite; il suo prezzo è il minimo tra le varianti.
*(ponytail: soglia fissa; se raggruppa male si passa a un clustering per frame/finitura da Scryfall)*

Il Radar tiene solo i gruppi con prezzo ≥ 0,30 € (deciso da Nicola).

**Offerta Zero (deal)** — regola di cardtraderdeals, già collaudata:
- confronto tra l'offerta Zero più economica e la seconda più economica, a parità di variante e lingua (altrimenti qualsiasi lingua), qualunque sia la condizione; se la più economica è MP o peggio ed è in condizione peggiore della seconda → warning "condizione peggiore" (deciso da Nicola);
- esclusi graded/signed/altered e offerte sotto 0,50 €;
- deal se risparmio ≥ 2 € e sconto ≥ soglia (37% a ≤ 2 €, in calo logaritmico fino al 15% a ≥ 50 €);
- in più, badge **"sotto Cardmarket"** se il prezzo Zero < trend Cardmarket × 0,8.

**Indicatore rischio spike (0–100)**: somma pesata di segnali normalizzati, pesi in una sola costante `WEIGHTS`:

| segnale | cosa | direzione |
|---|---|---|
| copertura | stock ÷ media vendite stimate a 7 giorni (giorni prima di esaurire) | pochi giorni → rischio ↑ |
| calo stock | variazione % dello stock a 7 giorni | calo → ↑ |
| accelerazione | vendite medie 7 giorni ÷ 30 giorni | > 1 → ↑ |
| gap Cardmarket | trend Cardmarket ÷ prezzo Zero | CM molto sopra → ↑ |
| eventi | unban o nuova legalità +; ristampa annunciata − | ± |

L'indicatore parte dopo **3 giorni** di storico (deciso da Nicola): le medie "7 giorni" usano i giorni disponibili fino a 7, quelle "30 giorni" fino a 30. Prima dei 3 giorni il sito mostra "dati insufficienti".
*(ponytail: euristica trasparente, non un modello; da ricalibrare dopo 1–2 mesi di dati)*

**Eventi** (confronto tra il bulk Scryfall di oggi e quello di ieri):
- cambio di `legalities` in un formato → ban/unban/legale;
- nuova stampa di un nome già esistente (comprese le anteprime dei set in uscita) → "ristampa";
- set con `released_at` futuro da `/sets` → calendario.

## File di output (`data/`)
- `meta.json` — data dell'ultimo aggiornamento, conteggi
- `deals.json` — offerte Zero correnti
- `radar.json` — un record per gruppo: nome, set, foil, prezzo, trend CM, stock, vendite 7 gg, copertura, rischio, `scryfall_id`, `blueprint_id`, `history_shard`
- `history/<shard>.json` — per gruppo: record radar, serie giornaliere (ultimi 120 giorni) e membri; `shard = crc32(nome) % 512`, così il browser scarica solo quello che serve
- Stato (branch `data`): `history/NN.json.gz` (64 file, `crc32(variant_key) % 64`, 365 giorni), `names.json.gz`, `events.json`, `run.id`; snapshot + `snapshot.id` nella cache di Actions (aggiornamento post-revisione finale, vedi `docs/REPORT.md`)
- `events.json` — ultimi 90 giorni di eventi

## Sito (`site/`)
HTML, CSS e JS senza build; Chart.js da CDN per i grafici. Testi in italiano.
Sfondo bianco, un colore d'accento, tipografia pulita, immagini da Scryfall (`api.scryfall.com/cards/<id>?format=image&version=small`).

```
┌────────────────────────────────────────────────────────────┐
│ ◆ MTG Radar   Offerte Zero | Radar spike | Eventi      🔍  │
├────────────────────────────────────────────────────────────┤
│ Filtri: [set ▾] [foil ▾] [€ min–max] [sconto ≥ %] [ordina ▾]│
│ ┌──────┐ ┌──────┐ ┌──────┐ ┌──────┐                         │
│ │ img  │ │ img  │ │ img  │ │ img  │  card: nome, set,       │
│ │ 4,20€│ │ 9,90€│ │ ...  │ │      │  prezzo Zero, 2° prezzo,│
│ │ -42% │ │ -31% │ │      │ │      │  CM trend, Compra →     │
│ └──────┘ └──────┘ └──────┘ └──────┘                         │
└────────────────────────────────────────────────────────────┘
Radar spike: tabella ordinabile [rischio | carta/versione | prezzo | CM | stock | vend./g | copertura | sparkline]
Scheda carta (click): grafici prezzo Zero vs CM, stock, vendite; versioni del gruppo; eventi; link CardTrader con referral
Eventi: feed cronologico filtrabile per tipo/formato
```

Link CardTrader: `https://www.cardtrader.com/en/cards/<blueprint_id>` + referral, sempre tramite una sola funzione `withRef(url)`.

## Verifica
`collector/test_collect.py`: un solo file con assert su referral, raggruppamento, stima vendite, regola deal e rischio, su dati finti.

## Decisioni rimaste al builder
- Layout e stile esatti dentro i vincoli sopra.
- Ritentativi e backoff sui 429/503 (rispettare `Retry-After`, timeout ≥ 60 s).
- Formato compatto degli shard di storico.

## Deciso da Nicola
- Repo **pubblico** `nicolaandreini/mtg-radar` → https://nicolaandreini.github.io/mtg-radar
- Token come Secret `CARDTRADER_TOKEN`.
- Design approvato il 2026-11-30.

## Aggiornamento 30/11 (richieste di Nicola)
Offerte: pool per filtro di lingua, ≥ 10 copie Zero, seconda offerta ≤ 3× media CM 7 gg. Cardmarket = avg7 dal listino pubblico. Radar: variazione % 7 gg di stock e prezzo, nomi completi delle espansioni. Dettagli in `docs/REPORT.md`.
