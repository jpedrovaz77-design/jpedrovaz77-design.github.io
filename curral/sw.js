/* Curral digital — service worker: o app abre sem internet. */
const VERSAO="meugado-v14";
const ARQUIVOS=['./','./index.html','./shim.js','./echarts.min.js','./manifest.webmanifest',
  './icone-192.png','./icone-512.png','./icone-maskable.png','./nuvem.sql','./archivo.woff2','./cotacao.json','./config.json'];
self.addEventListener('install',e=>{
  e.waitUntil(caches.open(VERSAO).then(c=>c.addAll(ARQUIVOS)).then(()=>self.skipWaiting()));
});
self.addEventListener('activate',e=>{
  e.waitUntil(caches.keys().then(ks=>Promise.all(ks.filter(k=>k!==VERSAO).map(k=>caches.delete(k))))
    .then(()=>self.clients.claim()));
});
self.addEventListener('fetch',e=>{
  const u=new URL(e.request.url);
  if(e.request.method!=='GET'||u.origin!==location.origin)return;
  if(u.pathname.endsWith('/cotacao.json')||u.pathname.endsWith('/config.json')){            /* preco: rede primeiro, cache so se faltar sinal */
    e.respondWith(fetch(e.request).then(r=>{
      if(r&&r.ok)caches.open(VERSAO).then(c=>c.put(e.request,r.clone()));
      return r;
    }).catch(()=>caches.match(e.request,{ignoreSearch:true})));
    return;
  }
  e.respondWith(
    caches.match(e.request,{ignoreSearch:true}).then(c=>{
      const rede=fetch(e.request).then(r=>{
        if(r&&r.ok)caches.open(VERSAO).then(ca=>ca.put(e.request,r.clone()));
        return r;
      }).catch(()=>c||caches.match('./index.html'));
      return c||rede;
    })
  );
});
