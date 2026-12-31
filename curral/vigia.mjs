// Vigia do Meu Gado — confere o app publicado todo dia, conserta o que da para
// consertar sozinho e avisa quando nao da. Roda no GitHub Actions, sem ninguem olhando.
// Mexe apenas em arquivos da pasta curral/.
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { createRequire } from 'module';
const { chromium, devices } = createRequire(import.meta.url)('playwright');

const AQUI = path.dirname(fileURLToPath(import.meta.url));
const SITE = process.env.VIGIA_URL || 'https://jpedrovaz77-design.github.io/curral/';
const TELAS = ['painel','consultor','rebanho','animais','pesagens','nutricao','sanidade',
               'reproducao','custos','mercado','leiloes','conta','ajustes'];

const problemas = [];   // o que esta errado e nao consegui resolver
const consertos = [];   // o que arrumei sozinho
const falha = (t) => problemas.push(t);

/* ---------- 1. conferencia dos arquivos, antes de abrir o navegador ---------- */
function lerSw() { return fs.readFileSync(path.join(AQUI, 'sw.js'), 'utf8'); }

function conferirSw() {
  let sw = lerSw();
  const lista = (sw.match(/ARQUIVOS\s*=\s*\[([\s\S]*?)\]/) || [])[1] || '';
  const noCache = [...lista.matchAll(/'\.\/([^']*)'/g)].map(m => m[1]).filter(Boolean);
  const naPasta = fs.readdirSync(AQUI).filter(f =>
    !/^(sw\.js|saude\.json|vigia\.mjs|package.*\.json)$|\.(py|sh|md|mjs)$/.test(f) &&
    fs.statSync(path.join(AQUI, f)).isFile());
  const faltando = naPasta.filter(f => !noCache.includes(f) && f !== 'index.html');
  if (faltando.length) {                       /* conserto automatico */
    sw = sw.replace(/(ARQUIVOS\s*=\s*\[)/, `$1\n  ${faltando.map(f => `'./${f}'`).join(',')},`);
    const v = sw.match(/VERSAO\s*=\s*"meugado-v(\d+)"/);
    if (v) sw = sw.replace(v[0], `VERSAO="meugado-v${+v[1] + 1}"`);
    fs.writeFileSync(path.join(AQUI, 'sw.js'), sw);
    consertos.push(`arquivos que ficavam de fora do modo offline: ${faltando.join(', ')} (cache subiu de versao)`);
  }
}

function conferirCotacao() {
  const f = path.join(AQUI, 'cotacao.json');
  let j;
  try { j = JSON.parse(fs.readFileSync(f, 'utf8')); }
  catch (e) { falha('cotacao.json ilegivel: ' + e.message); return null; }
  if (!Array.isArray(j.serie) || !j.serie.length) { falha('cotacao.json sem nenhuma cotacao'); return null; }
  const v = j.serie[0].valor;
  if (!(v > 50 && v < 2000)) falha(`valor da arroba fora do pe: R$ ${v}`);
  const dias = Math.floor((Date.now() - new Date(j.serie[0].data + 'T12:00:00Z')) / 86400000);
  if (dias > 5) falha(`cotacao parada ha ${dias} dias (ultimo pregao ${j.serie[0].data}) — a fonte deve ter mudado`);
  return j;
}

function conferirSintaxe() {
  for (const f of ['shim.js', 'sw.js']) {
    const txt = fs.readFileSync(path.join(AQUI, f), 'utf8');
    try { new Function(txt); } catch (e) { falha(`${f} com erro de sintaxe: ${e.message}`); }
  }
}

/* ---------- 2. conferencia do app de verdade, no navegador ---------- */
async function conferirApp() {
  const b = await chromium.launch();
  const ctx = await b.newContext({ ...devices['iPhone 13'] });
  const p = await ctx.newPage();
  const erros = [];
  p.on('pageerror', e => erros.push('erro de script: ' + e.message));
  p.on('console', m => { if (m.type() === 'error') erros.push('console: ' + m.text().slice(0, 120)); });
  p.on('dialog', d => d.accept());
  try {
    const r = await p.goto(SITE, { waitUntil: 'load', timeout: 60000 });
    if (!r || r.status() >= 400) { falha(`o app nao abriu (HTTP ${r && r.status()})`); return; }
    await p.waitForTimeout(9000);

    /* todo arquivo que o app precisa esta mesmo publicado? */
    const lista = (lerSw().match(/ARQUIVOS\s*=\s*\[([\s\S]*?)\]/) || [])[1] || '';
    for (const arq of [...lista.matchAll(/'\.\/([^']*)'/g)].map(m => m[1]).filter(Boolean)) {
      const st = await p.evaluate(async u => (await fetch(u + '?v=' + Date.now())).status, arq);
      if (st >= 400) falha(`arquivo do app fora do ar: ${arq} (HTTP ${st})`);
    }

    /* a tela de entrar aparece e o app comeca limpo */
    if (!await p.evaluate(() => !!document.getElementById('travaConta')))
      falha('a tela de entrar na conta nao apareceu');
    await p.evaluate(() => { const d = document.getElementById('travaConta'); if (d) d.remove(); });

    /* a cotacao chega sozinha no app */
    const arroba = await p.evaluate(() => {
      const c = (typeof S !== 'undefined' && S.cotacoes || []).filter(x => /CEPEA/.test(x.praca || ''));
      return c.length ? c[c.length - 1].data + ' R$ ' + c[c.length - 1].valor : null;
    });
    if (!arroba) falha('o app abriu sem a cotacao da arroba');

    /* nenhuma tela quebrada */
    for (const t of TELAS) {
      await p.evaluate(k => irPara(k), t);
      await p.waitForTimeout(350);
      const n = await p.evaluate(() => (document.querySelector('#view')?.innerText || '').trim().length);
      if (n < 25) falha(`a tela "${t}" abriu vazia`);
    }
    if (await p.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 2))
      falha('a tela esta cortada de lado no celular');

    /* lancar, guardar e sobreviver a uma recarga sem internet */
    await p.evaluate(() => {
      S.lotes.push({ id: 'vigia' + Date.now(), nome: 'Conferencia do vigia', qtd: 7, categoria: 'Boi',
                     pasto: '', dataEntrada: '2026-01-01', pesoEntrada: 300, obs: '' });
      saveLocal(); render();
    });
    await ctx.setOffline(true);
    await p.reload({ waitUntil: 'load' }).catch(() => {});
    await p.waitForTimeout(5000);
    const offline = await p.evaluate(() =>
      (document.querySelector('#view')?.innerText || '').trim().length > 25 &&
      S.lotes.some(l => l.nome === 'Conferencia do vigia'));
    if (!offline) falha('o app nao abriu sem internet, ou perdeu o que estava lancado');
    await ctx.setOffline(false);

    const reais = erros.filter(e => !/INTERNET_DISCONNECTED|Failed to fetch|net::ERR/.test(e));
    if (reais.length) falha('erros dentro do app: ' + reais.slice(0, 3).join(' // '));
    if (arroba) consertos.push(`arroba vista no app: ${arroba}`);
  } catch (e) {
    falha('a conferencia no navegador parou: ' + e.message);
  } finally { await b.close(); }
}

/* ---------- 3. relatorio ---------- */
const j = conferirCotacao();
conferirSw();
conferirSintaxe();
await conferirApp();

const saude = {
  _leia: 'Relatorio do vigia do Meu Gado. Gerado sozinho, uma vez por dia.',
  conferido_em: new Date().toISOString().replace(/\.\d+Z$/, 'Z'),
  status: problemas.length ? 'problema' : 'tudo certo',
  arroba: j ? `${j.serie[0].data} R$ ${j.serie[0].valor}` : null,
  consertei_sozinho: consertos.filter(c => !c.startsWith('arroba vista')),
  preciso_de_ajuda: problemas,
};
fs.writeFileSync(path.join(AQUI, 'saude.json'), JSON.stringify(saude, null, 1));

/* aviso em texto, para virar o corpo do alerta quando sobrar problema */
const linhas = [
  `Conferência automática de ${saude.conferido_em} (horário de Greenwich).`, '',
  `Arroba no arquivo do app: ${saude.arroba || 'não consegui ler'}`, '',
];
if (saude.consertei_sozinho.length)
  linhas.push('**Consertei sozinho:**', ...saude.consertei_sozinho.map(c => `- ${c}`), '');
if (problemas.length)
  linhas.push('**Não consegui resolver:**', ...problemas.map(c => `- ${c}`), '');
if (process.env.GITHUB_SERVER_URL)
  linhas.push('', `Execução: ${process.env.GITHUB_SERVER_URL}/${process.env.GITHUB_REPOSITORY}/actions/runs/${process.env.GITHUB_RUN_ID}`);
fs.writeFileSync('/tmp/vigia-aviso.md', linhas.join('\n'));
console.log(JSON.stringify(saude, null, 1));
process.exit(problemas.length ? 1 : 0);
