# Meu Gado — como o app é feito e como atualizar

App de gestão de gado de corte. Funciona offline, instala como aplicativo no celular,
guarda tudo no aparelho e, com login, sincroniza entre celulares.

Endereço no ar: `https://jpedrovaz77-design.github.io/curral/`

> Esta pasta é um projeto separado. Nada aqui referencia o site de tintas que vive no
> restante do repositório, e nenhuma página daquele site referencia este app.

## Arquivos

| Arquivo | O que é |
|---|---|
| `index.html` | O app inteiro: telas, cálculos, gráficos, formulários. **Gerado** — não edite à mão. |
| `shim.js` | Tudo o que só existe fora do Claude: fotos, IA, voz, senha local, conta na nuvem, aba Conta, cotação automática. |
| `sw.js` | Service worker: cache do app para abrir sem internet e atualização automática. |
| `manifest.webmanifest` | Nome, ícones e atalhos do app instalado. |
| `cotacao.py` | Lê o Indicador do Boi Gordo CEPEA/ESALQ e grava `cotacao.json`. |
| `cotacao.json` | Série de preços que o app lê sozinho. **Gerado** pelo script. |
| `config.json` | Endereço e chave pública do projeto Supabase. Preenchido, nenhum celular precisa configurar nada. |
| `nuvem.sql` | Tabela e regras de acesso do banco. Roda uma vez no SQL Editor do Supabase. |
| `echarts.min.js`, `archivo.woff2` | Gráficos e fonte, servidos localmente para funcionar sem internet. |
| `icone-*.png` | Ícones do app. |

A fonte de verdade do `index.html` é `/home/user/gado/index.html` (o mesmo arquivo roda
como artifact dentro do Claude). `/home/user/gado/build-app.py` aplica as diferenças do
app instalável e grava `curral/index.html`. Cada substituição tem `assert`: se o trecho
original mudar, o build falha em vez de gerar um app quebrado.

## Como atualizar

1. Edite `/home/user/gado/index.html` (telas e regras) ou `curral/shim.js` (conta, nuvem, fotos, IA).
2. Rode `python3 /home/user/gado/build-app.py`.
3. Suba o número em `const VERSAO=` no `sw.js` — é isso que faz os celulares pegarem a versão nova.
4. Commit e push. O GitHub Pages publica em cerca de um minuto; os celulares se atualizam
   sozinhos ao abrir, quando a rede volta e de 3 em 3 horas, sem interromper quem está digitando.

## Dados

- **Sempre no aparelho primeiro.** `localStorage` em `curral-digital-v1`; com senha de abertura
  ligada, o mesmo conteúdo cifrado (AES-256-GCM, chave derivada por PBKDF2) em `curral-cofre-v1`.
- **Fotos** em IndexedDB, reduzidas antes de salvar.
- **Conta na nuvem**: Supabase Auth (e-mail e senha) e uma linha por usuário na tabela `curral`,
  protegida por RLS. O app envia o estado inteiro em fila: se faltar sinal, a carga fica
  guardada e sobe quando a rede volta.
- **Preço da arroba**: `cotacao.json`, mesmo domínio do app, buscado com rede-primeiro e com
  cópia em cache para funcionar sem sinal.

## Chaves e segredos

Nenhum segredo mora aqui. A chave `anon` do Supabase é pública por desenho; quem protege os
lançamentos é a regra por conta no banco (`nuvem.sql`). A chave da Anthropic, se usada para
ler nota fiscal por foto, fica só no aparelho do produtor.

## O vigia (conferencia automatica diaria)

`.github/workflows/vigia.yml` roda todo dia as 09:40 de Brasilia, sozinho:

1. `curral/cotacao.py` atualiza a arroba. Se o CEPEA falhar, ele tenta de novo tres
   vezes e depois tenta um espelho em texto da mesma pagina.
2. `curral/vigia.mjs` abre o app publicado num Chrome de verdade (tela de iPhone) e
   confere: todo arquivo do app responde, a tela de entrar aparece, a cotacao chega
   sozinha, as 13 telas abrem com conteudo, nada fica cortado de lado, um lancamento
   e guardado e o app ainda abre depois de uma recarga sem internet.
3. Conserta sozinho o que e deterministico: arquivo do app que ficou de fora da lista
   offline do `sw.js` (adiciona e sobe a versao do cache) e cotacao desatualizada.
4. Publica o que mudou com a mensagem `vigia: ...` e grava `curral/saude.json`.
5. Se sobrar algo que ele nao resolve, `curral/vigia-aviso.sh` abre um aviso (issue)
   no repositorio e fecha sozinho quando o problema some.

Para rodar na hora: aba Actions do repositorio, "Vigia do Meu Gado", Run workflow.
Nada fora de `curral/` e tocado.
