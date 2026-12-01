#!/usr/bin/env bash
# Aggiornamento manuale di MTG Radar: lancia la raccolta su GitHub Actions (o segue quella già in corso),
# aspetta la fine e controlla che il sito online abbia i dati nuovi. Uso: scripts/aggiorna.sh
set -euo pipefail
REPO=nicolaandreini/mtg-radar
SITE=https://nicolaandreini.github.io/mtg-radar
start=$(date -u +%Y-%m-%dT%H:%M:%SZ)

# una raccolta già in coda o in corso? allora si segue quella (un'altra aspetterebbe ~15 minuti in più)
run=$(gh run list -R $REPO -w collect.yml -L 10 --json databaseId,status,event \
      --jq '[.[] | select(.status != "completed" and .event != "push")][0].databaseId // empty')
if [ -n "$run" ]; then
  echo "Raccolta già in corso: la seguo (run $run)."
  start=$(gh run view -R $REPO "$run" --json createdAt --jq .createdAt)
else
  out=$(gh workflow run collect.yml -R $REPO 2>&1)
  run=$(grep -o 'runs/[0-9]*' <<<"$out" | cut -d/ -f2 || true)
  if [ -z "$run" ]; then  # gh più vecchi non stampano l'URL: si prende l'ultima esecuzione manuale
    sleep 5
    run=$(gh run list -R $REPO -w collect.yml -e workflow_dispatch -L 1 --json databaseId --jq '.[0].databaseId')
  fi
  echo "Raccolta lanciata (run $run). Dura circa 15-20 minuti."
fi
echo "https://github.com/$REPO/actions/runs/$run"

# un run appena creato può dare 404 per qualche secondo: si aspetta che l'API lo veda (al massimo 2 minuti)
for _ in $(seq 24); do gh run view -R $REPO "$run" --json status >/dev/null 2>&1 && break; sleep 5; done

if ! gh run watch -R $REPO "$run" --exit-status --interval 30 >/dev/null; then
  echo "ERRORE: la raccolta è fallita. Passaggi falliti:"
  gh run view -R $REPO "$run" --log-failed | tail -20
  exit 1
fi

# il sito online deve avere un meta.json più recente dell'avvio
meta=$(curl -sf "$SITE/data/meta.json?t=$(date +%s)")
updated=$(python3 -c 'import json,sys; print(json.loads(sys.argv[1])["updated"])' "$meta")
if [[ "$updated" < "$start" ]]; then
  echo "ATTENZIONE: raccolta riuscita ma il sito mostra ancora i dati del $updated (avvio $start)."
  exit 1
fi
count() { curl -sf "$SITE/data/$1?t=$(date +%s)" | python3 -c 'import json,sys; print(len(json.load(sys.stdin)))' 2>/dev/null || echo "?"; }
python3 -c 'import json,sys; m=json.loads(sys.argv[1]); print("Sito aggiornato: dati del %s UTC, %s set letti, %s falliti, %s offerte (tutte le lingue, NM+SP+MP)." % (m["updated"], m["expansions_ok"], m["expansions_failed"], m["deals"]))' "$meta"
echo "Hot right now: $(count hot.json) carte · sigillati: $(count sealed.json) offerte (tutti i profili di lingua)."
