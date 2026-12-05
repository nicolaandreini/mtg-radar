# Rivendibilità, stock minimo, via lo Storico offerte: piano di implementazione

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Colonna Rivendibilità nelle offerte (Goldfish + EDHREC + vendite stimate), radar e movers senza i gruppi con poco stock, via lo Storico offerte.

**Architecture:** Il collector Python legge una volta al giorno le staples di MTGGoldfish (`collector/goldfish.py`, cache in `state/staples.json`), calcola `rv` con `logic.resale_score` e lo aggiunge a ogni offerta. `logic.risk_score` ignora i gruppi con poco stock; il radar ha la colonna `stock_max7`. Il sito statico (`site/app.js`) mostra colonna, filtri e ordinamento.

**Tech Stack:** Python 3.12 stdlib (urllib, re, html, json), JS modulo ES senza build, GitHub Actions.

**Spec:** `docs/superpowers/specs/2026-12-05-rivendibilita-stock-design.md`

## Global Constraints

- Solo stdlib Python, nessuna dipendenza nuova; nessun build step per il sito.
- Soglia stock: `MIN_STOCK = 20` (stock massimo del gruppo negli ultimi 7 giorni), lo stesso valore iniziale nel sito.
- Goldfish: formati `standard, pioneer, modern, legacy, vintage, pauper`; pagine `all, creatures, spells, lands`; URL `https://www.mtggoldfish.com/format-staples/{fmt}/full/{page}`; 1 s tra le pagine; User-Agent `mtg-radar/1.0`.
- Pesi formato: modern 1, standard 1, pioneer 0.8, legacy 0.8, pauper 0.6, vintage 0.4; quota piena a 0.25; EDH: prime 200 = 1, 20.000 = 0; vendite piene a 20/7 gg; mix 0.75 gioco + 0.25 vendite.
- Testi del sito in italiano come chiave di `T()`, traduzione inglese in `site/i18n.js` (EN).
- I log del collector non stampano mai testo di eccezioni di rete (solo `type(e).__name__`), come nel resto del codice.
- Test: `python3 collector/test_logic.py && python3 collector/test_collect.py && node site/ref.test.mjs` più i `node --check` del workflow.

## Review Focus

1. Goldfish blocca gli IP di GitHub Actions o non risponde: si tiene `state/staples.json` di ieri (o `{}` al primo giro) e il giro non si ferma. Test nel Task 3.
2. Goldfish cambia l'HTML e il parser trova 0 righe: va trattato come fallimento, non deve sovrascrivere i dati buoni con un file vuoto. Test nel Task 3.
3. Nomi a doppia faccia o split (`Delver of Secrets // Insectile Aberration` contro `Delver of Secrets` di Goldfish) e entità HTML (`Mishra&#39;s Bauble`): devono combaciare. Test nel Task 3.
4. Offerta senza dati (niente Goldfish, niente EDH, niente gruppo radar): `rv` = 0, nessun errore. Test nel Task 4.
5. Sito servito con dati vecchi (deploy su push senza raccolta: niente `rv`, niente `stock_max7`): niente errori in console, "–" nella colonna, filtro stock su `stock`. Verifica manuale nel Task 5.

---

### Task 1: Togliere lo Storico offerte

**Files:**
- Modify: `collector/collect.py` (WEEK_DAYS, PREF, KEEP, `update_deal_log`, `fetch_expansion`, `main`)
- Modify: `collector/test_collect.py` (stub `fetch_expansion` invariato; via la sezione "deal history")
- Modify: `site/index.html` (link `#week`), `site/app.js` (sezione "deal history", rotta `week`, FAQ), `site/i18n.js` (chiavi dello storico), `docs/REPORT.md`

**Interfaces:**
- Produces: `fetch_expansion(exp, cat, idx, tracked=frozenset(), cmk=None) -> (recs, snap, sealed)` (tre valori, niente più `prices`).

- [ ] **Step 1:** In `test_collect.py` togli la sezione `# ---- deal history ----` e, dopo il primo `collect.main(args)` (a), aggiungi:
```python
assert not os.path.exists(out + "/week.json") and not os.path.exists(st + "/deal_log.json")
open(st + "/deal_log.json", "w").write("{}"); open(out + "/week.json", "w").write("[]")  # leftovers of older runs
collect.main(args)
assert not os.path.exists(out + "/week.json") and not os.path.exists(st + "/deal_log.json")
```
(il `collect.main` in più va messo prima del blocco `qty[1] = 6`; la sezione (b) resta valida perché le vendite si accumulano per giorno: se fallisce, riassegna `qty[1] = 10` prima.)
- [ ] **Step 2:** `python3 collector/test_collect.py` → FAIL su `week.json`.
- [ ] **Step 3:** In `collect.py` togli `WEEK_DAYS`, `PREF`, `KEEP`, `update_deal_log`, `deal_log`/`watch_pids`/`prices`; `fetch_expansion` restituisce 3 valori; a fine `main` cancella `st("deal_log.json")` e `out("week.json")` se esistono (commento: residui dei giri prima della rimozione).
- [ ] **Step 4:** Sito: via `<a href="#week">`, il blocco `// ---------- deal history ----------` (W, STATUS, dur, fmtDur, weekPage: `fmtDur` è usato solo lì), `week` dalla lista e dalla mappa delle rotte; nella FAQ (IT/EN) togli la frase che cita lo Storico offerte. In `i18n.js` togli "Storico offerte" e il blocco `// storico offerte`. In `docs/REPORT.md` togli la riga dello Storico offerte.
- [ ] **Step 5:** Tutti i test (Global Constraints) → `ok`; `grep -n "week\|fmtDur\|deal_log" site collector -r` → nessun risultato.
- [ ] **Step 6:** Commit "Via lo Storico offerte (pagina e collector)".

### Task 2: Stock minimo nel radar e nei movers

**Files:**
- Modify: `collector/logic.py` (`MIN_STOCK`, `risk_score`), `collector/collect.py` (`RADAR_COLS`, record del radar)
- Modify: `collector/test_logic.py` (`test_risk`), `collector/test_collect.py` (radar)
- Modify: `site/app.js` (stato `R`, `M`, `radarRow`, `radarPage`, `moversPage`, HOW radar), `site/i18n.js`

**Interfaces:**
- Produces: `logic.MIN_STOCK = 20`; `risk_score(...)` restituisce `None` se `max(r[3] for r in series[-7:]) < MIN_STOCK`; colonna radar `stock_max7: int`.

- [ ] **Step 1:** In `test_risk`:
```python
assert risk_score(_s([3, 2, 1], [1, 1, 1]), [], "2026-01-10") is None  # 3 copies: one sale is not a spike
assert risk_score(_s([60, 30, 2], [0, 10, 10]), [], "2026-01-10") > 0  # real sell-out from 60 copies still scored
```
In `test_collect.py` sezione (a): `assert r0["Bolt"]["stock_max7"] == 10`.
- [ ] **Step 2:** Test → FAIL.
- [ ] **Step 3:** Implementa `MIN_STOCK` e il controllo in `risk_score` (dopo il controllo `len(series) < 3`); in `collect.py` aggiungi `"stock_max7"` in fondo a `RADAR_COLS` e `"stock_max7": max(x[3] for x in last7)` nel record.
- [ ] **Step 4:** Test → `ok`.
- [ ] **Step 5:** Sito: `R` e `M` ricevono `smin: "20"`; filtro `(S.smin === "" || (g.stock_max7 ?? g.stock) >= S.smin)` in `radarPage` e nella `base` di `moversPage`; campo `field(T("Stock minimo (7 gg)"), inp(..., { type: "number", min: 0, placeholder: "0" }, update))` in entrambe. In `radarRow`, rischio `null` con `(g.stock_max7 ?? g.stock) < 20` → etichetta `T("stock basso")` con title `T("Meno di 20 copie negli ultimi 7 giorni: una vendita sembrerebbe uno spike")`. HOW radar (IT/EN): aggiungi "Il rischio si calcola solo per i gruppi con almeno 20 copie negli ultimi 7 giorni." Traduzioni EN in `i18n.js`.
- [ ] **Step 6:** `node --check` dei due moduli (come nel workflow) → nessun errore.
- [ ] **Step 7:** Commit "Radar e movers: soglia di stock minimo (20 copie in 7 giorni)".

### Task 3: Staples di MTGGoldfish con cache giornaliera

**Files:**
- Create: `collector/goldfish.py`
- Modify: `collector/test_collect.py` (stub di rete in testa, test del modulo in fondo)

**Interfaces:**
- Produces:
  - `goldfish.key(name: str) -> str`: prima faccia, minuscolo (`"Wear // Tear"` → `"wear"`).
  - `goldfish.parse(html: str) -> list[tuple[str, float, float]]`: `(nome, quota 0-1, copie)` per riga della tabella; nome = testo dell'`<a data-card-id=...>`, `html.unescape`; quota = `"43%"` → 0.43; copie = `"3.5"` → 3.5.
  - `goldfish.fetch_staples() -> dict[str, dict[str, list[float]]]`: `{key: {fmt: [quota, copie]}}`, massimo per formato tra le pagine; solleva eccezione se una pagina fallisce o dà 0 righe.
  - `goldfish.daily(path: str, today: str) -> dict`: se il file ha `date == today` restituisce `cards`; altrimenti prova `fetch_staples()`, se riesce scrive `{"date": today, "cards": ...}` e lo restituisce; se fallisce stampa `goldfish failed: <TipoEccezione>` su stderr e restituisce le `cards` di prima (o `{}`).

- [ ] **Step 1:** In testa a `test_collect.py`, accanto a `ct.blueprint_products = _offline`: `import goldfish; goldfish.fetch_staples = lambda: {"bolt": {"modern": [0.26, 3.5]}}` (ripristina l'originale nei test del modulo). In fondo:
```python
# ---- MTGGoldfish staples ----
row = ("<tr><td class='text-end'>1</td><td class='col-card'><span><a data-card-id=\"Mishra's Bauble [BRO]\" href='/x'>"
       "Mishra&#39;s Bauble</a></span></td><td class='responsive-column'></td><td class='text-end'>25%</td><td class='text-end'>4.0</td></tr>")
assert goldfish.parse("<table>" + row + "</table>") == [("Mishra's Bauble", 0.25, 4.0)]
assert goldfish.parse("<html>nothing</html>") == []
assert goldfish.key("Delver of Secrets // Insectile Aberration") == goldfish.key("Delver of Secrets") == "delver of secrets"
p = D + "/staples.json"
goldfish.fetch_staples = lambda: {"x": {"modern": [0.3, 4.0]}}
assert goldfish.daily(p, "2026-12-05") == {"x": {"modern": [0.3, 4.0]}}
goldfish.fetch_staples = lambda: (_ for _ in ()).throw(ValueError("blocked"))
assert goldfish.daily(p, "2026-12-05") == {"x": {"modern": [0.3, 4.0]}}  # same day: cached, no fetch
assert goldfish.daily(p, "2026-12-06") == {"x": {"modern": [0.3, 4.0]}}  # fetch fails: yesterday's data
assert json.load(open(p))["date"] == "2026-12-05"  # not overwritten: retried next run
assert goldfish.daily(D + "/none.json", "2026-12-06") == {}
real_get, goldfish._get = goldfish._get, lambda url: "<html>changed</html>"
try:
    goldfish.FETCH(); raise AssertionError("0 rows must fail")
except ValueError:
    pass
goldfish._get = real_get
print("ok")
```
dove `goldfish.FETCH` è il riferimento alla vera `fetch_staples` salvato prima dello stub (`FETCH = goldfish.fetch_staples` subito dopo l'import, prima di sostituirla) e `goldfish._get(url) -> str` è l'unica funzione che va in rete; con `_get` finto, la pausa di 1 s va saltata (`goldfish.PAUSE = 0` nel test).
- [ ] **Step 2:** `python3 collector/test_collect.py` → FAIL (`No module named goldfish`).
- [ ] **Step 3:** Scrivi `collector/goldfish.py` con `FORMATS`, `PAGES`, `PAUSE = 1`, `_get`, `key`, `parse`, `fetch_staples`, `daily` come da Interfaces. Parser: per ogni `<tr>...</tr>`, nome con `re.search(r'<a data-card-id="[^"]*"[^>]*>([^<]+)</a>')`, numeri con `re.findall(r"<td class='text-end'>\s*([\d.]+)(%?)\s*</td>")` (il primo è il rank, poi quota con `%`, poi copie). Righe senza nome o senza i due valori: saltate. Commento `ponytail:` su `daily`: se un formato restasse bloccato per sempre i dati non si aggiornerebbero più; aggiornamento per formato se succede.
- [ ] **Step 4:** Test → `ok`. Prova reale (una tantum, non in CI): `cd collector && python3 -c "import goldfish; d=goldfish.fetch_staples(); print(len(d), d.get('thoughtseize'))"` → qualche centinaio di carte e una quota per modern/legacy.
- [ ] **Step 5:** Commit "Staples di MTGGoldfish con cache giornaliera".

### Task 4: Punteggio di rivendibilità nelle offerte

**Files:**
- Modify: `collector/logic.py` (`FORMAT_WEIGHTS`, `resale_score`), `collector/collect.py` (`main`: staples, vendite per versione, campi delle offerte)
- Modify: `collector/test_logic.py`, `collector/test_collect.py`

**Interfaces:**
- Consumes: `goldfish.daily(path, today)`, `goldfish.key(name)` (Task 3).
- Produces: `logic.resale_score(meta: dict | None, edh: int | None, sales7: float | None) -> int` (0-100); ogni offerta in `deals.json`/`cheap.json` ha `rv: int`, `meta: [[fmt, quota, copie], ...]` (quota decrescente, assente se vuota), `edh: int | None`, `sales7: float | None`.

- [ ] **Step 1:** In `test_logic.py` nuova `test_resale` (e chiamala nel `__main__`):
```python
assert resale_score(None, None, None) == 0
assert resale_score(None, 200, None) == 100 and resale_score(None, 2000, None) == 50 and resale_score(None, 20000, None) == 0
assert resale_score({"modern": [0.25, 4]}, None, None) == 100
assert resale_score({"vintage": [0.5, 4]}, None, None) == 40  # small format weighs less
assert resale_score({"modern": [0.125, 2]}, None, 20) == round(100 * (0.75 * 0.5 + 0.25))
assert resale_score(None, 50, 0) == 75  # known zero sales pull it down
```
In `test_collect.py` sezione (i), dopo `deals = ...`: `assert deals[0]["meta"] == [["modern", 0.26, 3.5]] and deals[0]["rv"] > 0 and "sales7" in deals[0] and "edh" in deals[0]`.
- [ ] **Step 2:** Test → FAIL.
- [ ] **Step 3:** `resale_score`: gioco = `max(meta_s, edh_s)` con le formule dello spec (`edh_s = clamp(1 - log(rank/200)/log(100))`, `meta_s = max(FORMAT_WEIGHTS.get(f, 0) * min(1, q / 0.25))`); con `sales7 is None` → `round(100 * gioco)`, altrimenti `round(100 * (0.75 * gioco + 0.25 * min(1, sales7 / 20)))`.
- [ ] **Step 4:** In `main`: `staples = goldfish.daily(st("staples.json"), today)` dopo l'indice Scryfall; nel ciclo del radar `vk_sales.update((v["vk"], sales7) for v in g)`; in `flat` aggiungi a ogni offerta `**play(r)` dove `play(r)` legge `staples.get(goldfish.key(r["name"]))`, `curr_names.get(r["name"], {}).get("edh")`, `vk_sales.get(r["vk"])` e restituisce `rv`, `edh`, `sales7` e `meta` (se non vuota).
- [ ] **Step 5:** Test → `ok`.
- [ ] **Step 6:** Commit "Punteggio di rivendibilità nelle offerte".

### Task 5: Colonna Rivendibilità nel sito

**Files:**
- Modify: `site/app.js` (`D`, `DEAL_COLS`, `dealRow`, `dealsPage`, `HOW`), `site/style.css`, `site/i18n.js`, `docs/REPORT.md`

**Interfaces:**
- Consumes: campi `rv`, `meta`, `edh`, `sales7` delle offerte (Task 4).

- [ ] **Step 1:** `D` riceve `rv: ""`. `DEAL_COLS`: dopo `margin` aggiungi `["rv", T("Rivendibilità"), 1]`. `dealRow`: nuova cella dopo il margine: se `d.rv == null` → "–"; altrimenti `h("span", { class: "risk" + (rv >= 67 ? " hi" : rv >= 34 ? " mid" : "") }, rv)` e sotto `h("small", { class: "sub2" }, ...)` con le parti unite da " · ": per ogni `meta` `"MOD 29% ×3,7"` (sigle `STD PIO MOD LEG VIN PAU`, % intera, copie con `num(c, 1)`), `"EDH #" + num(edh)`, `T("{n} vend./7 gg", { n: num(sales7, 1) })`.
- [ ] **Step 2:** `dealsPage`: filtro `(S.rv === "" || (d.rv != null && d.rv >= S.rv))`, campo `field(T("Rivendibilità ≥"), inp(S, "rv", { type: "number", min: 0, max: 100, placeholder: "0" }, update))` dopo "Sconto ≥ %", voce `["rv", T("Rivendibilità")]` in "Ordina per". `colspan` del messaggio vuoto usa già `DEAL_COLS.length`.
- [ ] **Step 3:** HOW: nuova sezione `{ id: "resale", ... }` dopo "table" (IT/EN): cosa entra nel punteggio (quota nei mazzi Goldfish per Standard, Pioneer, Modern, Legacy, Vintage, Pauper con i pesi; posizione EDHREC; vendite stimate a 7 giorni), la formula 75/25, che Goldfish elenca solo le ~150 carte più giocate per formato e si aggiorna una volta al giorno. Traduzioni EN di tutte le stringhe nuove in `i18n.js`. `docs/REPORT.md`: righe su Rivendibilità e stock minimo.
- [ ] **Step 4:** `node --check` dei moduli → ok. Verifica manuale: servi `site/` con i dati live scaricati (`python3 -m http.server` con `data/` = deals/cheap/radar live, che non hanno `rv` né `stock_max7`) e controlla che Offerte, Sotto 2 €, Radar e Movers si aprano senza errori in console (Review Focus 5); poi rigenera `deals.json` dal test (sezione i) e controlla la cella.
- [ ] **Step 5:** Commit "Colonna Rivendibilità nelle pagine offerte".
