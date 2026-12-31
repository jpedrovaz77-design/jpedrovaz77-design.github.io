#!/bin/bash
# Abre um aviso no GitHub quando o vigia encontra algo que nao consegue consertar,
# e fecha sozinho o aviso quando o problema some. Usado so pelo workflow do vigia.
set -u
STATUS=$(python3 -c "import json;print(json.load(open('curral/saude.json'))['status'])" 2>/dev/null || echo problema)
ABERTO=$(gh issue list --search "Vigia do Meu Gado in:title" --state open --json number --jq '.[0].number' 2>/dev/null || true)
[ -f /tmp/vigia-aviso.md ] || echo "O vigia nao conseguiu nem gerar o relatorio." > /tmp/vigia-aviso.md

if [ "$STATUS" = "problema" ]; then
  if [ -n "${ABERTO:-}" ]; then
    gh issue comment "$ABERTO" --body-file /tmp/vigia-aviso.md
  else
    gh issue create --title "Vigia do Meu Gado encontrou um problema" --body-file /tmp/vigia-aviso.md
  fi
  exit 1
fi
if [ -n "${ABERTO:-}" ]; then
  gh issue close "$ABERTO" --comment "Conferi de novo e esta tudo certo. Fechando sozinho."
fi
echo "tudo certo"
