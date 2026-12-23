/* Botão flutuante do WhatsApp: quando ficaria por cima de algum conteúdo (imagem, botão, texto, card),
   recolhe numa aba discreta na borda da tela; ao passar o mouse/focar volta ao tamanho normal.
   - Sem piscar: recolhe na hora, mas só volta depois de a área ficar livre por um tempo e a rolagem parar.
   - Sempre clicável: a aba recolhida tem área de toque >= 32 px; no toque, o 1º toque abre e o 2º leva ao WhatsApp.
   Usa as propriedades CSS independentes translate/scale para não brigar com a animação do framer-motion. */
(function () {
  if (window.__waDock) return; window.__waDock = 1;
  var st = document.createElement('style');
  st.textContent =
    '.wa-dock{transition:translate .42s cubic-bezier(.2,.8,.2,1),scale .42s cubic-bezier(.2,.8,.2,1),box-shadow .3s,border-radius .42s}' +
    '.wa-dock.is-docked{translate:calc(100% - 22px) 0;scale:.86;border-radius:999px 0 0 999px;box-shadow:-6px 8px 22px -10px rgba(0,0,0,.45)}' +
    '.wa-dock.is-docked>span{display:none}' +
    '.wa-dock.is-docked>svg{translate:-15px 0;scale:.8;transition:translate .42s,scale .42s}' +
    '.wa-dock>svg{transition:translate .42s,scale .42s}' +
    /* ao abrir a partir da aba, o botão encosta na borda da tela: continua sob o cursor/dedo (sem "fugir" e piscar) */
    '.wa-dock.is-docked:hover,.wa-dock.is-docked:focus-visible,.wa-dock.is-peek{translate:calc(var(--wa-r,20px) - 4px) 0;scale:1;border-radius:999px}' +
    '.wa-dock.is-docked:hover>svg,.wa-dock.is-docked:focus-visible>svg,.wa-dock.is-peek>svg{translate:0 0;scale:1}' +
    /* área de toque extra à esquerda da aba (invisível) */
    '.wa-dock.is-docked::after{content:"";position:absolute;inset:-6px -6px -6px -14px}' +
    '@media (prefers-reduced-motion:reduce){.wa-dock,.wa-dock>svg{transition:none}}';
  document.head.appendChild(st);
  var SEL = 'img,svg,canvas,video,button,input,select,textarea,[role=button],.brand-chip';
  var rng = document.createRange();
  /* texto: vale a área das linhas de texto, não a caixa inteira do parágrafo */
  function textHit(e, x, y) {
    for (var c = e.firstChild; c; c = c.nextSibling) {
      if (c.nodeType !== 3 || !/\S/.test(c.nodeValue)) continue;
      rng.selectNodeContents(c); var rs = rng.getClientRects();
      for (var k = 0; k < rs.length; k++) { var q = rs[k]; if (x >= q.left - 4 && x <= q.right + 4 && y >= q.top - 4 && y <= q.bottom + 4) return true; }
    }
    return false;
  }
  function fab() {
    var a = document.querySelectorAll('a[href*="wa.me"]');
    for (var i = 0; i < a.length; i++) { var n = a[i]; while (n && n !== document.body) { if (getComputedStyle(n).position === 'fixed') return a[i]; n = n.parentElement; } }
    return null;
  }
  var f = null, raf = 0, clearSince = 0, lastScroll = 0, unT = 0;
  var X = 0, Y = 0;
  function isContent(e) {
    if (e === f || f.contains(e) || e === document.documentElement || e === document.body) return false;
    if (e.closest && e.closest('[aria-hidden=true]') && !e.closest('img,button,a')) return false;
    var cs = getComputedStyle(e);
    if (cs.visibility === 'hidden' || +cs.opacity <= 0.15 || cs.pointerEvents === 'none' && !(e.matches && e.matches('img,canvas,video'))) return false;
    if (e.matches && e.matches(SEL)) return true;
    if (textHit(e, X, Y)) return true;
    /* blocos de conteúdo (cards, painéis): mais estreitos que a tela e com fundo ou borda próprios */
    var b = e.getBoundingClientRect();
    return b.width < window.innerWidth * 0.9 && (cs.backgroundColor !== 'rgba(0, 0, 0, 0)' || cs.backgroundImage !== 'none' || parseFloat(cs.borderTopWidth) > 0 || cs.boxShadow !== 'none');
  }
  function covers(x, y) {
    if (x < 0 || y < 0 || x >= window.innerWidth || y >= window.innerHeight) return false;
    X = x; Y = y; var els = document.elementsFromPoint(x, y);
    for (var i = 0; i < els.length; i++) {
      var e = els[i];
      if (e === f || f.contains(e)) continue;
      if (e === document.documentElement || e === document.body) return false;
      if (isContent(e)) return true;
      /* o primeiro elemento opaco que não é conteúdo encerra a busca (fundo de seção) */
      var cs = getComputedStyle(e);
      if (cs.backgroundColor !== 'rgba(0, 0, 0, 0)' && !/, 0\)$/.test(cs.backgroundColor)) return false;
    }
    return false;
  }
  function check() {
    raf = 0; if (!f || !f.isConnected) { f = fab(); if (!f) return; f.classList.add('wa-dock'); }
    var cs = getComputedStyle(f), w = parseFloat(cs.width) || 56, h = parseFloat(cs.height) || 56;
    f.style.setProperty('--wa-r', (parseFloat(cs.right) || 20) + 'px');
    var r = window.innerWidth - (parseFloat(cs.right) || 20) - w, t = window.innerHeight - (parseFloat(cs.bottom) || 20) - h;
    /* grade 4x4 sobre o botão + uma margem de 6 px: pega também cards que só tocam a borda do botão */
    var hit = false, m = 6;
    for (var a = 0; a < 4 && !hit; a++) for (var b = 0; b < 4 && !hit; b++) hit = covers(r - m + (w + 2 * m) * (a + 0.5) / 4, t - m + (h + 2 * m) * (b + 0.5) / 4);
    var now = Date.now(), docked = f.classList.contains('is-docked');
    if (hit) { clearSince = 0; clearTimeout(unT); if (!docked) f.classList.add('is-docked'); return; }
    if (!docked) return;
    /* só volta ao normal depois de ~0,7 s livre e sem rolagem (evita piscar entre linhas de texto e cards) */
    if (!clearSince) clearSince = now;
    var wait = Math.max(700 - (now - clearSince), 350 - (now - lastScroll));
    if (wait > 0) { clearTimeout(unT); unT = setTimeout(sched, wait + 20); return; }
    if (f.matches(':hover') || f.classList.contains('is-peek')) return;
    f.classList.remove('is-docked');
  }
  function sched() { if (!raf) raf = requestAnimationFrame(check); }
  window.addEventListener('scroll', function () { lastScroll = Date.now(); sched(); }, { passive: true });
  window.addEventListener('resize', sched);
  /* toque: primeiro toque na aba recolhida só abre; o segundo abre o WhatsApp */
  document.addEventListener('click', function (e) {
    if (!f || !f.classList.contains('is-docked') || !f.contains(e.target)) return;
    if (!f.classList.contains('is-peek') && matchMedia('(hover: none)').matches) {
      e.preventDefault(); f.classList.add('is-peek');
      setTimeout(function () { f && f.classList.remove('is-peek'); }, 3200);
    }
  }, true);
  setInterval(sched, 900);
  sched();
})();
