# Rivendibilità nelle offerte, stock minimo nel radar, via lo Storico offerte

Approvato da Nicola il 2026-12-05 (opzione B). Le voci "(scelta mia)" sono dettagli decisi senza chiedere.

## Perché

Nicola compra offerte Zero per rivenderle (la tabella ha già margine e commissioni Cardmarket). Gli serve sapere
quanto è facile rivendere una carta. Nel radar e nei movers oggi in cima ci sono solo carte con 0-14 copie
(dati live del 5/12: le prime 50 per rischio), dove una vendita sembra un crollo dello stock. Lo Storico offerte
non gli interessa.

## Obiettivi

1. Offerte Zero e Sotto 2 €: colonna **Rivendibilità** (0-100) con i formati in cui la carta è giocata
   (% di mazzi e copie medie), posizione EDHREC e vendite stimate a 7 giorni; filtro "Rivendibilità ≥" e ordinamento.
2. Radar e Movers: solo gruppi con almeno 20 copie nello stock massimo degli ultimi 7 giorni, soglia modificabile dalla pagina.
3. Togliere la pagina Storico offerte e la parte del collector che la alimenta.

Non obiettivi: liste mazzi complete (opzione C), andamento della giocabilità nel tempo, rivendibilità nei sigillati,
nelle strisce Hot o nel radar.

## Approcci considerati (giocabilità)

- A. Solo dati già presenti (EDHREC, legalità, vendite stimate): nel competitivo si vede solo "legale", non "giocata".
- **B. A + staples di MTGGoldfish (scelta)**: 24 pagine al giorno, % mazzi e copie per le prime ~150 carte per formato.
- C. B + tutte le liste mazzi: copertura completa ma centinaia di pagine al giorno e fragile; le carte oltre le
  prime 150 pesano poco sulla rivendita.

## Design

### Dati di gioco (collector)
- Nuovo `collector/goldfish.py`: legge `https://www.mtggoldfish.com/format-staples/{fmt}/full/{all|creatures|spells|lands}`
  per standard, pioneer, modern, legacy, vintage, pauper (premodern su Goldfish è vuoto). Per ogni riga: nome
  (testo dell'`<a data-card-id>`), % di mazzi, copie medie. Una carta presente in più pagine dello stesso formato: valori massimi.
- Chiave della carta: prima faccia del nome, minuscolo (`"Wear // Tear"` → `"wear"`), così i nomi Scryfall/CardTrader
  a doppia faccia combaciano con quelli di Goldfish (scelta mia).
- Una volta al giorno: `state/staples.json` = `{"date": "AAAA-MM-GG", "cards": {chiave: {fmt: [quota, copie]}}}`.
  Se il file è di oggi non si rilegge. Se una pagina fallisce si tiene il file di ieri e si riprova al giro dopo
  (scelta mia; `ponytail:` se un formato restasse bloccato per sempre, i dati non si aggiornerebbero più).
- Una pausa di 1 s tra le pagine. User-Agent `mtg-radar/1.0`, come per Scryfall.

### Punteggio (logic.resale_score, scelta mia, pesi modificabili)
- Competitivo: `max(peso_formato × min(1, quota / 0,25))`, pesi modern 1, standard 1, pioneer 0,8, legacy 0,8,
  pauper 0,6, vintage 0,4 (un 30% in Vintage pesa meno di un 30% in Modern: meno giocatori).
- Commander: `clamp(1 − log(rank/200) / log(100))`: prime 200 = 1, rank 2.000 = 0,5, rank 20.000 = 0.
- Vendite: `min(1, vendite7 / 20)`, prese dal gruppo del radar della stessa versione (bp + foil).
- `rv = round(100 × (0,75 × max(competitivo, commander) + 0,25 × vendite))`; senza gruppo nel radar
  (carte sotto 0,30 €) `rv = round(100 × max(competitivo, commander))`.
- Ogni offerta in `deals.json` e `cheap.json` riceve `rv`, `meta` (`[[fmt, quota, copie], …]` per quota decrescente,
  solo se giocata), `edh`, `sales7`.

### Sito, pagine offerte
- Colonna "Rivendibilità" dopo Margine: numero colorato come il rischio (≥ 67 alto, ≥ 34 medio) e sotto, piccolo,
  `MOD 29% ×3,7 · LEG 18% · EDH #410 · 14 vend./7 gg`.
- Filtro "Rivendibilità ≥" e voce "Rivendibilità" in "Ordina per"; clic sull'intestazione per ordinare.
- Sezione "Rivendibilità" in Come funziona.

### Stock minimo
- Il radar ha la nuova colonna `stock_max7` (massimo dello stock del gruppo negli ultimi 7 giorni).
- `logic.risk_score` restituisce `None` se `stock_max7 < 20` (scelta mia: un solo controllo, così radar,
  pagina Verifica e avvisi Telegram del rischio restano coerenti senza codice in più).
- Radar e Movers: filtro "Stock minimo (7 gg)" con valore iniziale 20 su `stock_max7` (con i dati vecchi senza la
  colonna si usa `stock`). Nel radar, il rischio assente per stock basso mostra "stock basso" al posto di "dati insufficienti".
- Come funziona: una frase sulla soglia.

### Storico offerte
- Via dal sito: link nel menu, pagina, rotta, testi i18n e la riga della FAQ che la cita.
- Via dal collector: `update_deal_log`, `deal_log.json`, `week.json`, i prezzi `watch_pids` restituiti da
  `fetch_expansion`, i relativi test. Il collector cancella `state/deal_log.json` e `data/week.json` rimasti dai giri precedenti.
- `docs/REPORT.md` aggiornato.

## Lasciato a chi costruisce
- Ordine e testo esatto delle sigle dei formati, stile CSS della cella.
- Test: un parser Goldfish su un pezzo di HTML vero, `resale_score`, `risk_score` con stock basso.
