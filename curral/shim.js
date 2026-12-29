/* Curral digital — ponte do app instalado (PWA).
   Dá à página, fora do Claude, as mesmas capacidades: IA, voz, fotos e download. */
(function(){
'use strict';
const KEY='curral-chave', MODELO='claude-sonnet-5-6';
const chave=()=>localStorage.getItem(KEY)||'';
window.APP_LOCAL=true;

/* ---------- fotos em IndexedDB ---------- */
const urls=new Map();
let bancoFotos=null;
function abrirDB(){
  return new Promise(res=>{
    try{
      const r=indexedDB.open('curral-fotos',1);
      r.onupgradeneeded=()=>{if(!r.result.objectStoreNames.contains('f'))r.result.createObjectStore('f',{keyPath:'id'})};
      r.onsuccess=()=>res(r.result); r.onerror=()=>res(null);
    }catch(e){res(null)}
  });
}
function tx(modo){return bancoFotos?bancoFotos.transaction('f',modo).objectStore('f'):null}
function precarregar(){
  return new Promise(res=>{
    const st=tx('readonly'); if(!st)return res();
    const q=st.getAll();
    q.onsuccess=()=>{(q.result||[]).forEach(r=>{try{urls.set(r.id,URL.createObjectURL(r.blob))}catch(e){}});res()};
    q.onerror=()=>res();
  });
}
window.FOTO_URL=id=>urls.get(id)||'';
const assets={
  async upload(blob){
    if(!bancoFotos)throw new Error('sem armazenamento de fotos neste aparelho');
    const id=(crypto.randomUUID?crypto.randomUUID():'f'+Date.now()+Math.random().toString(36).slice(2));
    await new Promise((ok,err)=>{const st=tx('readwrite');const p=st.put({id,blob});p.onsuccess=ok;p.onerror=()=>err(new Error('não consegui guardar a foto'))});
    urls.set(id,URL.createObjectURL(blob));
    return {id,url:urls.get(id),sizeBytes:blob.size,contentType:blob.type};
  },
  async list(){return{assets:[...urls.keys()].map(id=>({id})),usage:{}}},
  async delete(id){const st=tx('readwrite');if(st)st.delete(id);const u=urls.get(id);if(u)URL.revokeObjectURL(u);urls.delete(id)}
};

/* ---------- IA pela API da Anthropic ---------- */
function b64(blob){
  return new Promise(res=>{const f=new FileReader();f.onload=()=>res(String(f.result).split(',')[1]);f.readAsDataURL(blob)});
}
async function corpo(texto,opts){
  const parte=[];
  for(const im of (opts.images||[])){
    parte.push({type:'image',source:{type:'base64',media_type:(im.type&&im.type.startsWith('image/'))?im.type:'image/jpeg',data:await b64(im)}});
  }
  parte.push({type:'text',text:texto});
  const b={model:MODELO,max_tokens:2000,messages:[{role:'user',content:parte}]};
  if(opts.webSearch)b.tools=[{type:'web_search_20250305',name:'web_search',max_uses:4}];
  return b;
}
async function envia(b,onText){
  const r=await fetch('https://api.anthropic.com/v1/messages',{
    method:'POST',
    headers:{'content-type':'application/json','x-api-key':chave(),
      'anthropic-version':'2023-06-01','anthropic-dangerous-direct-browser-access':'true'},
    body:JSON.stringify(onText?{...b,stream:true}:b)
  });
  if(!r.ok){
    let m='';try{m=(await r.json()).error?.message||''}catch(e){}
    const err=new Error(m||('erro '+r.status));err.code=r.status;throw err;
  }
  if(!onText){
    const j=await r.json();
    const txt=(j.content||[]).filter(c=>c.type==='text').map(c=>c.text).join('');
    return {text:txt,sources:fontes(j.content||[])};
  }
  const rd=r.body.getReader(),dec=new TextDecoder();
  let buf='',txt='',fonte=[];
  for(;;){
    const {done,value}=await rd.read(); if(done)break;
    buf+=dec.decode(value,{stream:true});
    const linhas=buf.split('\n'); buf=linhas.pop();
    for(const l of linhas){
      if(!l.startsWith('data:'))continue;
      const d=l.slice(5).trim(); if(!d||d==='[DONE]')continue;
      let j;try{j=JSON.parse(d)}catch(e){continue}
      if(j.type==='content_block_delta'&&j.delta&&j.delta.type==='text_delta'){txt+=j.delta.text;onText({text:txt})}
      if(j.type==='content_block_start'&&j.content_block)fonte=fonte.concat(fontes([j.content_block]));
    }
  }
  return {text:txt,sources:fonte};
}
function fontes(blocos){
  const out=[];
  blocos.forEach(b=>{
    if(b.type==='web_search_tool_result'&&Array.isArray(b.content))
      b.content.forEach(x=>{if(x.url)out.push({url:x.url,title:x.title||x.url})});
  });
  return out;
}
const sample=async function(texto,opts){
  opts=opts||{};
  if(!chave())throw Object.assign(new Error('sem chave'),{code:'sem_chave'});
  let b=await corpo(texto,opts);
  try{return await envia(b,opts.onText)}
  catch(e){
    if(opts.webSearch){delete b.tools;return await envia(b,opts.onText)}
    throw e;
  }
};
sample.json=async function(texto,opts){
  const r=await sample(texto+'\n\nResponda apenas com o JSON, sem comentário e sem cercas de código.',opts||{});
  let t=(r.text||'').trim().replace(/^```(json)?/i,'').replace(/```$/,'');
  const a=t.indexOf('{'),z=t.lastIndexOf('}');
  if(a<0||z<a)throw new Error('a resposta não veio em JSON');
  return JSON.parse(t.slice(a,z+1));
};
sample.limits=async()=>({images:true,webSearch:true});

/* ---------- voz pelo reconhecimento do navegador ---------- */
const Rec=window.SpeechRecognition||window.webkitSpeechRecognition;
let rec=null,hP=null,hF=null,hS=null;
const dictation=Rec?{
  onPartial(f){hP=f},onFinal(f){hF=f},onState(f){hS=f},
  async start(){
    rec=new Rec();rec.lang='pt-BR';rec.continuous=true;rec.interimResults=true;
    rec.onresult=e=>{
      let fim='',par='';
      for(let i=e.resultIndex;i<e.results.length;i++){
        const t=e.results[i][0].transcript;
        if(e.results[i].isFinal)fim+=t;else par+=t;
      }
      if(par&&hP)hP({text:par});
      if(fim&&hF)hF({text:fim.trim()});
    };
    rec.onend=()=>{if(hS)hS({state:'idle'})};
    rec.onerror=()=>{if(hS)hS({state:'idle'})};
    rec.start();
    if(hS)hS({state:'listening'});
  },
  stop(){try{rec&&rec.stop()}catch(e){}}
}:null;

/* ---------- download ---------- */
const downloads={
  async save({filename,data}){
    const b=(data instanceof Blob)?data:new Blob([data],{type:'text/plain;charset=utf-8'});
    const u=URL.createObjectURL(b),a=document.createElement('a');
    a.href=u;a.download=filename||'curral.txt';document.body.append(a);a.click();a.remove();
    setTimeout(()=>URL.revokeObjectURL(u),4000);
    return {ok:true};
  }
};

window.claude={use:async n=>{
  if(n==='assets'){if(!bancoFotos){bancoFotos=await abrirDB();await precarregar()}return bancoFotos?assets:null}
  if(n==='sample')return chave()?sample:null;
  if(n==='dictation')return dictation;
  if(n==='downloads')return downloads;
  return null;
}};

/* ---------- instalar o app ---------- */
let convite=null;
window.addEventListener('beforeinstallprompt',e=>{e.preventDefault();convite=e});
window.podeInstalar=()=>!!convite;
window.instalar=async()=>{if(!convite)return false;convite.prompt();const r=await convite.userChoice;convite=null;return r&&r.outcome==='accepted'};

/* ---------- cofre: senha de abertura, dados embaralhados no aparelho ---------- */
const DADOS='curral-digital-v1', COFRE='curral-cofre-v1';
let senhaViva=null;
window.COFRE_ATIVO=()=>!!localStorage.getItem(COFRE);
const te=new TextEncoder(), td=new TextDecoder();
const b64e=b=>btoa(String.fromCharCode(...new Uint8Array(b)));
const b64d=t=>Uint8Array.from(atob(t),c=>c.charCodeAt(0));
async function derivar(senha,sal){
  const base=await crypto.subtle.importKey('raw',te.encode(senha),'PBKDF2',false,['deriveKey']);
  return crypto.subtle.deriveKey({name:'PBKDF2',salt:sal,iterations:310000,hash:'SHA-256'},
    base,{name:'AES-GCM',length:256},false,['encrypt','decrypt']);
}
async function cifrar(texto,senha,salExistente){
  const sal=salExistente||crypto.getRandomValues(new Uint8Array(16));
  const iv=crypto.getRandomValues(new Uint8Array(12));
  const k=await derivar(senha,sal);
  const ct=await crypto.subtle.encrypt({name:'AES-GCM',iv},k,te.encode(texto));
  return {v:1,sal:b64e(sal),iv:b64e(iv),ct:b64e(ct)};
}
async function decifrar(pac,senha){
  const k=await derivar(senha,b64d(pac.sal));
  const txt=await crypto.subtle.decrypt({name:'AES-GCM',iv:b64d(pac.iv)},k,b64d(pac.ct));
  return td.decode(txt);
}
window.COFRE_GRAVA=function(texto){
  if(!senhaViva)return false;
  const pac=JSON.parse(localStorage.getItem(COFRE)||'{}');
  cifrar(texto,senhaViva,pac.sal?b64d(pac.sal):null)
    .then(novo=>{try{localStorage.setItem(COFRE,JSON.stringify(novo))}catch(e){}});
  return true;
};
function aplica(texto){
  try{
    const o=JSON.parse(texto);
    COLS.forEach(c=>{if(Array.isArray(o[c]))S[c]=o[c]});
    if(o.config)S.config={...S.config,...o.config};
  }catch(e){}
  demo=false;
  if(typeof render==='function')render();
}

/* tela de bloqueio */
function telaBloqueio(){
  const d=document.createElement('div');
  d.id='trava';
  d.style.cssText='position:fixed;inset:0;z-index:2147483000;background:#161a13;color:#f3f1e9;display:flex;'+
    'flex-direction:column;align-items:center;justify-content:center;gap:16px;padding:28px 22px;'+
    'font-family:Archivo,system-ui,sans-serif;text-align:center';
  d.innerHTML='<img src="icone-192.png" alt="" width="76" height="76" style="border-radius:20px">'+
    '<div><div style="font-size:21px;font-weight:650;letter-spacing:-.01em">Meu Gado</div>'+
    '<div id="travaSub" style="font-size:14px;color:#a8ad9c;margin-top:4px">Digite a sua senha para entrar</div></div>';
  const f=document.createElement('form');
  f.style.cssText='display:flex;flex-direction:column;gap:10px;width:min(320px,100%)';
  const i=document.createElement('input');
  i.type='password';i.autocomplete='current-password';i.placeholder='Senha';i.setAttribute('aria-label','Senha');
  i.style.cssText='padding:13px 14px;border-radius:11px;border:1px solid rgba(255,255,255,.18);'+
    'background:rgba(255,255,255,.06);color:#f3f1e9;font-size:16px;text-align:center';
  const b=document.createElement('button');
  b.type='submit';b.textContent='Entrar';
  b.style.cssText='padding:13px 14px;border-radius:11px;border:0;background:#f2b705;color:#161a13;'+
    'font-size:16px;font-weight:700';
  const erro=document.createElement('div');
  erro.style.cssText='font-size:13.5px;color:#e4705f;min-height:18px';
  const sair=document.createElement('button');
  sair.type='button';sair.textContent='Esqueci a senha';
  sair.style.cssText='background:none;border:0;color:#a8ad9c;font-size:13px;text-decoration:underline;padding:6px';
  sair.onclick=()=>{
    if(!confirm('Sem a senha não há como abrir os lançamentos: eles ficam embaralhados neste aparelho. '+
      'Quer apagar tudo e começar do zero?'))return;
    if(!confirm('Tem certeza? Isto apaga os lançamentos deste aparelho e não tem volta.'))return;
    localStorage.removeItem(COFRE);localStorage.removeItem(DADOS);location.reload();
  };
  f.append(i,b,erro,sair);d.append(f);
  f.onsubmit=async ev=>{
    ev.preventDefault();
    b.disabled=true;b.textContent='Abrindo…';erro.textContent='';
    try{
      const pac=JSON.parse(localStorage.getItem(COFRE));
      const texto=await decifrar(pac,i.value);
      senhaViva=i.value;
      aplica(texto);
      d.remove();
      setTimeout(()=>{try{partidaNuvem()}catch(e){}},150);
    }catch(e){
      erro.textContent='Senha errada. Tente de novo.';
      b.disabled=false;b.textContent='Entrar';i.select();
    }
  };
  document.body.append(d);
  setTimeout(()=>i.focus(),120);
}
if(window.COFRE_ATIVO()){
  if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',telaBloqueio);
  else telaBloqueio();
}

window.LIGA_SENHA=async function(senha){
  try{
    const texto=JSON.stringify(S);
    const pac=await cifrar(texto,senha);
    localStorage.setItem(COFRE,JSON.stringify(pac));
    localStorage.removeItem(DADOS);
    senhaViva=senha;
    return true;
  }catch(e){return false}
};
window.TROCA_SENHA=async function(velha,nova){
  try{
    const pac=JSON.parse(localStorage.getItem(COFRE));
    const texto=await decifrar(pac,velha);
    localStorage.setItem(COFRE,JSON.stringify(await cifrar(texto,nova)));
    senhaViva=nova;return true;
  }catch(e){return false}
};
window.TIRA_SENHA=async function(velha){
  try{
    const pac=JSON.parse(localStorage.getItem(COFRE));
    const texto=await decifrar(pac,velha);
    localStorage.setItem(DADOS,texto);
    localStorage.removeItem(COFRE);
    senhaViva=null;return true;
  }catch(e){return false}
};

function marcaEstado(cls,txt){try{setSync(cls,txt)}catch(e){}}
const hora=()=>new Date().toLocaleTimeString('pt-BR',{hour:'2-digit',minute:'2-digit'});

/* ---------- o que vem de fora: só quando há internet ---------- */
const AUTO='curral-auto-v1';
const autoCfg=()=>{try{return JSON.parse(localStorage.getItem(AUTO)||'{"ligado":true}')}catch(e){return {ligado:true}}};
const porAuto=o=>{try{localStorage.setItem(AUTO,JSON.stringify({...autoCfg(),...o}))}catch(e){}};
window.AUTO_CFG=autoCfg;
window.AUTO_LIGA=v=>porAuto({ligado:!!v});

function semRede(){
  if(!navigator.onLine)marcaEstado('warn','sem internet · tudo salvo aqui');
}
async function comRede(){
  if(window.NUVEM_LOGADO&&window.NUVEM_LOGADO()){try{await window.NUVEM_SINCRONIZAR()}catch(e){}}
  else marcaEstado('ok','guardado no aparelho');
  atualizaExternas();
}
addEventListener('offline',semRede);
addEventListener('online',()=>setTimeout(comRede,1200));

async function atualizaExternas(forcado){
  const c=autoCfg();
  if(!forcado&&!c.ligado)return 0;
  if(!navigator.onLine)return 0;
  const horas=c.ultima?(Date.now()-Date.parse(c.ultima))/3600000:999;
  if(!forcado&&horas<6)return 0;
  let d=null;
  try{
    const r=await fetch('cotacao.json?t='+Date.now(),{cache:'no-store'});
    if(!r.ok)throw 0;
    d=await r.json();
  }catch(e){return 0}
  if(!d||!Array.isArray(d.serie)||!d.serie.length)return 0;
  porAuto({ultima:new Date().toISOString(),valor:d.serie[0].valor,dia:d.serie[0].data});
  const praca=(d.praca||'São Paulo')+' · CEPEA/ESALQ';
  let novas=0;
  d.serie.forEach(x=>{
    if(!x||!x.data||!isFinite(x.valor))return;
    const i=S.cotacoes.findIndex(y=>y.data===x.data&&/CEPEA/.test(y.praca||''));
    if(i>=0){if(Math.abs(Number(S.cotacoes[i].valor)-x.valor)>0.009){S.cotacoes[i].valor=x.valor;novas++}return}
    if(S.cotacoes.some(y=>y.data===x.data&&Math.abs(Number(y.valor)-x.valor)<0.01))return;
    S.cotacoes.push({id:'cepea'+x.data,data:x.data,valor:x.valor,praca:praca});
    novas++;
  });
  if(!novas)return 0;
  S.cotacoes.sort((a,b)=>String(a.data).localeCompare(String(b.data)));
  demo=false;saveLocal();
  if(typeof render==='function')render();
  const topo=d.serie[0];
  if(typeof toast==='function')toast('Arroba '+topo.data.split('-').reverse().join('/')+': R$ '+
    topo.valor.toFixed(2).replace('.',',')+' (CEPEA) — atualizada sozinha.');
  return novas;
}
window.ATUALIZA_EXTERNAS=atualizaExternas;
setTimeout(()=>{if(navigator.onLine)atualizaExternas();else semRede()},1500);

/* ---------- conta na nuvem (Supabase) ---------- */
const NUV='curral-nuvem-v1', SES='curral-sessao-v1', MARCO='curral-marco-v1';
window.LIGAR_COM=function(texto){
  const m=String(texto||'').match(/ligar=([A-Za-z0-9+/=_-]+)/)||String(texto||'').trim().match(/^([A-Za-z0-9+/=_-]{24,})$/);
  if(!m)return 'Esse texto não é um link de ligação. Copie o link inteiro.';
  try{
    const j=JSON.parse(decodeURIComponent(escape(atob(m[1].replace(/-/g,'+').replace(/_/g,'/')))));
    if(!j||!j.u||!j.k)return 'O link veio incompleto. Gere outro.';
    localStorage.setItem(NUV,JSON.stringify({url:String(j.u).replace(/\/+$/,''),chave:String(j.k)}));
    localStorage.removeItem('curral-so-aqui');
    return null;
  }catch(e){return 'Não consegui ler esse link. Copie de novo, inteiro.'}
};
function leLigar(){               /* link "ligar outro celular": #ligar=... */
  try{
    const h=location.hash||'';
    const m=h.match(/ligar=([A-Za-z0-9+/=_-]+)/);
    if(!m)return;
    const j=JSON.parse(decodeURIComponent(escape(atob(m[1].replace(/-/g,'+').replace(/_/g,'/')))));
    if(j&&j.u&&j.k){
      localStorage.setItem('curral-nuvem-v1',JSON.stringify({url:String(j.u).replace(/\/+$/,''),chave:String(j.k)}));
      localStorage.removeItem('curral-so-aqui');
      history.replaceState(null,'','#conta');
      setTimeout(()=>{try{toast('Celular ligado à sua conta. Agora é só entrar com e-mail e senha.')}catch(e){}},900);
      return true;
    }
  }catch(e){}
  return false;
}
leLigar();
addEventListener('hashchange',()=>{          /* o app ja estava aberto quando o link foi tocado */
  if(!leLigar())return;
  jaPerguntou=false;
  if(typeof render==='function')render();
  setTimeout(()=>{try{partidaNuvem()}catch(e){}},200);
});
let CFG_APP=null;          /* config.json publicado junto do app: nenhum celular precisa configurar nada */
(async()=>{try{const r=await fetch('config.json?t='+Date.now(),{cache:'no-store'});
  if(!r.ok)return;const c=await r.json();
  if(c&&c.supabaseUrl&&c.supabaseAnon){
    CFG_APP={url:String(c.supabaseUrl).replace(/\/+$/,''),chave:String(c.supabaseAnon)};
    if(typeof partidaNuvem==='function')partidaNuvem();
    if(typeof render==='function'&&typeof rota!=='undefined'&&rota==='conta')render();
  }
}catch(e){}})();
let fila=null, enviando=false;
const cfgNuvem=()=>{try{const m=JSON.parse(localStorage.getItem(NUV)||'null');
  if(m&&m.url&&m.chave)return m}catch(e){}
  return CFG_APP;};
window.NUVEM_PARTIDA=()=>{try{partidaNuvem()}catch(e){}};
const marco=()=>{try{return JSON.parse(localStorage.getItem(MARCO)||'{}')}catch(e){return {}}};
const porMarco=o=>{try{localStorage.setItem(MARCO,JSON.stringify({...marco(),...o}))}catch(e){}};
const sessao=()=>{try{return JSON.parse(localStorage.getItem(SES)||'null')}catch(e){return null}};
const guardaSessao=o=>{o?localStorage.setItem(SES,JSON.stringify(o)):localStorage.removeItem(SES)};
window.NUVEM_LIGADA=()=>!!cfgNuvem();
window.NUVEM_LOGADO=()=>{const s=sessao();return s&&s.user?s.user.email:null};

function erroDe(j,r){
  const m=(j&&(j.error_description||j.msg||j.message||j.error))||('erro '+r.status);
  const mapa={'Invalid login credentials':'E-mail ou senha não conferem.',
    'User already registered':'Esse e-mail já tem conta. Use Entrar.',
    'Email not confirmed':'Falta confirmar: abra o e-mail da Supabase, toque no link e volte aqui para entrar.',
    'Password should be at least 6 characters.':'A senha precisa de pelo menos 6 caracteres.'};
  return mapa[m]||m;
}
async function auth(caminho,corpo){
  const c=cfgNuvem();if(!c)throw new Error('Configure o endereço do projeto em Ajustes.');
  const r=await fetch(c.url+'/auth/v1/'+caminho,{method:'POST',
    headers:{'content-type':'application/json',apikey:c.chave},body:JSON.stringify(corpo)});
  let j=null;try{j=await r.json()}catch(e){}
  if(!r.ok)throw new Error(erroDe(j,r));
  return j;
}
function salvaLogin(j){
  if(!marco().sync)porMarco({sync:null});
  if(!j||!j.access_token){return false}
  guardaSessao({access_token:j.access_token,refresh_token:j.refresh_token,
    exp:Date.now()+((j.expires_in||3600)*1000)-60000,user:{id:j.user&&j.user.id,email:j.user&&j.user.email}});
  return true;
}
window.NUVEM_ENTRAR=async(email,senha)=>{
  const j=await auth('token?grant_type=password',{email,password:senha});
  if(!salvaLogin(j))throw new Error('A conta não voltou com sessão.');
  return true;
};
window.NUVEM_CRIAR=async(email,senha)=>{
  const j=await auth('signup',{email,password:senha});
  if(!salvaLogin(j))return 'confirme';   // projeto exige confirmar o e-mail
  return 'entrou';
};
window.NUVEM_SAIR=()=>{guardaSessao(null);marcaEstado('off','só neste aparelho')};
async function token(){
  const s=sessao();if(!s)return null;
  if(Date.now()<s.exp)return s.access_token;
  try{
    const j=await auth('token?grant_type=refresh_token',{refresh_token:s.refresh_token});
    salvaLogin(j);return j.access_token;
  }catch(e){return s.access_token}
}
async function rest(caminho,opc){
  const c=cfgNuvem(),t=await token();
  if(!c||!t)throw new Error('sem sessão');
  const r=await fetch(c.url+'/rest/v1/'+caminho,{...opc,
    headers:{'content-type':'application/json',apikey:c.chave,Authorization:'Bearer '+t,...(opc&&opc.headers||{})}});
  if(!r.ok){let j=null;try{j=await r.json()}catch(e){}
    const e=new Error((j&&(j.message||j.hint))||('a nuvem respondeu '+r.status));
    e.status=r.status;e.codigo=j&&j.code;throw e;}
  return r.status===204?null:r.json();
}


window.NUVEM_PUXAR=async()=>{
  const s=sessao();if(!s)return null;
  const linhas=await rest('curral?select=dados,atualizado_em&user_id=eq.'+s.user.id);
  return (linhas&&linhas[0])||null;
};
let retentar=null;
async function empurra(){
  const s=sessao();if(!s||enviando||!fila)return;
  enviando=true;
  const carga=fila;
  try{
    await rest('curral?on_conflict=user_id',{method:'POST',
      body:JSON.stringify([{user_id:s.user.id,dados:JSON.parse(carga)}]),
      headers:{Prefer:'resolution=merge-duplicates,return=minimal'}});
    if(fila===carga)fila=null;
    porMarco({sync:new Date().toISOString(),local:null});
    marcaEstado('ok','salvo na conta · '+hora());
  }catch(e){
    if(e&&e.status&&e.status!==408&&e.status<500){     /* o banco respondeu e recusou: nao adianta repetir */
      marcaEstado('crit','a conta recusou gravar');
      const dica=(e.codigo==='42P01')
        ?'O banco não tem a tabela do app. Rode o nuvem.sql no SQL Editor do Supabase.'
        :(e.status===401||e.status===403)
          ?'Entre de novo na aba Conta. Se continuar, rode o nuvem.sql no SQL Editor do Supabase.'
          :(e.message||'erro '+e.status);
      try{toast('Não consegui guardar na conta: '+dica)}catch(x){}
      enviando=false;return;
    }
    marcaEstado('warn','sem sinal · envio pendente');
    clearTimeout(retentar);retentar=setTimeout(()=>{enviando=false;empurra()},15000);
    enviando=false;return;
  }
  enviando=false;
  if(fila)setTimeout(empurra,400);
}
let tempo=null;
window.NUVEM_SALVOU=()=>{
  if(!window.NUVEM_LOGADO())return;
  try{fila=JSON.stringify(S)}catch(e){return}
  porMarco({local:new Date().toISOString()});
  marcaEstado('warn','salvando…');
  clearTimeout(tempo);tempo=setTimeout(empurra,1200);
};
addEventListener('online',()=>{if(fila)empurra()});

function aplicaNuvem(obj){
  try{
    COLS.forEach(c=>{if(Array.isArray(obj[c]))S[c]=obj[c]});
    if(obj.config)S.config={...S.config,...obj.config};
  }catch(e){}
  demo=false;
  try{saveLocal()}catch(e){}
  if(typeof render==='function')render();
}
const temCoisa=o=>o&&COLS.some(c=>Array.isArray(o[c])&&o[c].length);
window.NUVEM_SINCRONIZAR=async()=>{
  if(!window.NUVEM_LOGADO())return;
  marcaEstado('warn','buscando na conta…');
  let linha=null;
  try{linha=await window.NUVEM_PUXAR()}
  catch(e){marcaEstado('warn','sem conexão com a conta');return}
  const m=marco();
  const daqui=temCoisa(S)&&!demo, dela=linha&&temCoisa(linha.dados);
  const horaDela=linha&&linha.atualizado_em?Date.parse(linha.atualizado_em):0;
  const sinc=m.sync?Date.parse(m.sync):0;
  const pendente=!!m.local;
  if(!dela){ if(daqui){window.NUVEM_SALVOU()} else marcaEstado('ok','conta vazia · nada a trazer'); return; }
  if(!daqui){ aplicaNuvem(linha.dados);porMarco({sync:new Date().toISOString(),local:null});
    marcaEstado('ok','trazido da conta · '+hora());return; }
  if(!pendente){
    aplicaNuvem(linha.dados);porMarco({sync:new Date().toISOString(),local:null});
    marcaEstado('ok','em dia com a conta · '+hora());return;
  }
  if(horaDela>sinc+1500){
    const quando=new Date(horaDela).toLocaleString('pt-BR');
    const usarNuvem=confirm('Há lançamentos novos nos dois lados: na conta (de '+quando+') e neste aparelho.\n\n'+
      'OK = ficar com os da conta.\nCancelar = mandar os deste aparelho para a conta.');
    if(usarNuvem){aplicaNuvem(linha.dados);porMarco({sync:new Date().toISOString(),local:null});
      marcaEstado('ok','trazido da conta · '+hora());return}
  }
  window.NUVEM_SALVOU();
};

window.NUVEM_TESTE=async function(url,chave){
  const passos=[];
  const diz=(ok,txt,dica)=>passos.push({ok,txt,dica});
  url=(url||'').trim().replace(/\/+$/,'');
  chave=(chave||'').trim();
  if(!/^https:\/\/[a-z0-9.-]+\.supabase\.(co|in)$/i.test(url)&&!/^https?:\/\/localhost/.test(url)){
    diz(false,'Endereço do projeto','Copie o Project URL em Settings → API. Ele termina em .supabase.co');
    return passos;
  }
  diz(true,'Endereço do projeto');
  if(chave.length<30){diz(false,'Chave pública','Copie a chave publishable (ou anon public) em Settings → API.');return passos}
  let t;
  try{t=await fetch(url+'/rest/v1/curral?select=user_id&limit=1',{headers:{apikey:chave}})}
  catch(e){diz(false,'Alcançar o projeto','Sem internet, ou o endereço está errado.');return passos}
  let j=null;try{j=await t.clone().json()}catch(e){}
  const cod=j&&j.code;
  if(t.status===404||cod==='42P01'){
    diz(true,'Projeto responde');
    diz(false,'Tabela curral','Falta rodar o nuvem.sql: abra SQL Editor → New query, cole o arquivo e clique em Run.');
    return passos;
  }
  if(t.status===401&&!cod){
    diz(false,'Chave pública','A chave não foi aceita. Pegue a publishable (ou anon public) de novo.');
    return passos;
  }
  diz(true,'Projeto responde');
  diz(true,'Tabela curral existe');
  const txt=await t.text().catch(()=>'');
  if(t.status===200&&txt.trim()!=='[]'){
    diz(false,'Proteção por conta','A tabela devolveu linhas sem ninguém ter entrado. Rode o nuvem.sql inteiro: '+
      'é ele que liga o RLS e deixa cada conta ver só a própria.');
    return passos;
  }
  diz(true,'Protegida: sem login, ninguém lê');
  diz(true,'Tudo pronto. Agora é só entrar com e-mail e senha.');
  return passos;
};

/* ---------- tira os lançamentos de exemplo das versões antigas ---------- */
function limpaExemplo(){
  if(typeof dadosDemo!=='function'||typeof COLS==='undefined')return 0;
  let d;try{d=dadosDemo()}catch(e){return 0}
  const texto=x=>String(x.nome||x.descricao||x.produto||x.tipo||x.praca||x.brinco||'');
  let n=0;
  COLS.forEach(k=>{
    if(!Array.isArray(S[k])||!Array.isArray(d[k]))return;
    const porId={};d[k].forEach(x=>porId[x.id]=x);
    const antes=S[k].length;
    S[k]=S[k].filter(x=>{
      const m=porId[x && x.id];
      if(!m)return true;
      /* ids do exemplo sao fixos e curtos (l1, p3, a4...); o app gera ids longos,
         entao qualquer registro com um desses ids veio do exemplo */
      if(/^[a-z]{1,2}\d{1,2}$/.test(String(x.id)))return false;
      if(JSON.stringify(x)===JSON.stringify(m))return false;
      if(texto(x)&&texto(x)===texto(m)&&String(x.data||'')===String(m.data||''))return false;
      return true;
    });
    n+=antes-S[k].length;
  });
  if(S.config&&/exemplo/i.test(String(S.config.fazenda||''))){S.config.fazenda='';n++}
  if(n){
    demo=false;
    try{saveLocal()}catch(e){}
    if(window.ATUALIZA_EXTERNAS)window.ATUALIZA_EXTERNAS(true);   /* a arroba do CEPEA volta na hora */
    if(typeof render==='function')render();
    setTimeout(()=>{try{toast('Tirei os lançamentos de exemplo das versões antigas. O app está pronto para os seus.')}catch(e){}},1500);
  }
  return n;
}
window.LIMPA_EXEMPLO=limpaExemplo;
setTimeout(limpaExemplo,2500);
(function(){
  const antes=window.NUVEM_SINCRONIZAR;
  if(typeof antes!=='function')return;
  window.NUVEM_SINCRONIZAR=async function(){
    const r=await antes.apply(this,arguments);
    setTimeout(limpaExemplo,400);          /* se o exemplo veio da conta, sai daqui também */
    return r;
  };
})();

/* ===================== aba Conta ===================== */
/* atalho sempre visivel no topo */
function botaoConta(){
  let b=document.getElementById('btConta');
  const tema=document.getElementById('btnTema');
  if(!tema||!tema.parentElement)return;
  if(!b){
    b=document.createElement('button');b.id='btConta';b.type='button';b.className='ghostlink';
    b.style.cssText='display:inline-flex;align-items:center;gap:6px';
    b.onclick=()=>{if(typeof irPara==='function')irPara('conta')};
    tema.parentElement.insertBefore(b,tema);
  }
  const q=window.NUVEM_LOGADO&&window.NUVEM_LOGADO();
  b.textContent='';
  if(q){
    const bo=document.createElement('span');
    bo.style.cssText='width:22px;height:22px;border-radius:50%;background:var(--acc);color:#161a13;'+
      'display:grid;place-items:center;font-weight:800;font-size:12px';
    bo.textContent=(q[0]||'?').toUpperCase();
    b.append(bo);b.title='Minha conta · '+q;b.setAttribute('aria-label','Minha conta de '+q);
  }else{
    b.append(document.createTextNode('entrar'));b.title='Entrar na minha conta';b.setAttribute('aria-label','Entrar na minha conta');
  }
}
window.BOTAO_CONTA=botaoConta;

window.TOPO_CONTA=()=>{
  const q=window.NUVEM_LOGADO();
  return ['Minha conta',
    q?'Entrou como '+q+'. Os seus lançamentos vão para a conta e voltam em qualquer celular.'
     :'Entre com e-mail e senha para usar os seus lançamentos em qualquer celular.',
    {acoes:q?[btn('Sincronizar agora',async()=>{toast('Sincronizando…');await window.NUVEM_SINCRONIZAR();render()},'primary','nuvem')]:[]}];
};

window.TELA_CONTA=function(v){
  const g=el('div','cols');
  const logado=window.NUVEM_LOGADO();
  const pronto=window.NUVEM_LIGADA();

  if(logado){
    const c=caixa('Você está na sua conta', document.getElementById('syncTxt')?document.getElementById('syncTxt').textContent:'');
    const l=el('div');l.style.cssText='display:flex;align-items:center;gap:12px;margin:4px 0 10px';
    const bola=el('div');bola.style.cssText='width:44px;height:44px;border-radius:50%;background:var(--acc);color:#161a13;'+
      'display:grid;place-items:center;font-weight:800;font-size:18px';
    bola.textContent=(logado[0]||'?').toUpperCase();
    l.append(bola,el('div',null,logado));
    c.append(l);
    const m=marcoConta();
    c.append(el('p','hint','Tudo o que você lança entra primeiro no aparelho e sobe para a conta assim que há sinal'+
      (m?(' — último envio '+m):'')+'. Em outro celular, instale o app e entre com este mesmo e-mail e senha.'));
    const t=el('div','tools');
    t.append(btn('Sincronizar agora',async()=>{toast('Sincronizando…');await window.NUVEM_SINCRONIZAR();render()},'primary','nuvem'));
    t.append(btn('Sair da conta',()=>{
      if(!confirm('Sair da conta neste aparelho? Os lançamentos continuam salvos na conta.'))return;
      window.NUVEM_SAIR();location.reload();
    },'','sair'));
    c.append(t);
    g.append(c);
  }else{
    const c=caixa('Entrar', pronto?'é só e-mail e senha':'falta ligar a conta uma vez');
    if(pronto){
      const f=el('div','fields');
      const mk=(id,lab,tipo,ac)=>{const w=el('label');w.append(el('span',null,lab));
        const i=el('input');i.id=id;i.type=tipo;i.autocomplete=ac;w.append(i);f.append(w);return i};
      const em=mk('kEmail','Seu e-mail','email','username');
      const se=mk('kSenha','Sua senha','password','current-password');
      c.append(f);
      const aviso=el('p','hint');aviso.style.minHeight='18px';
      const roda=async(fn,txt)=>{
        aviso.style.color='';aviso.textContent=txt;
        try{
          const r=await fn();
          if(r==='confirme'){aviso.textContent='Conta criada. Abra o e-mail da Supabase, toque no link de confirmação '+
            'e volte aqui para entrar. Não importa qual página o link abrir.';return}
          localStorage.removeItem('curral-so-aqui');
          await window.NUVEM_SINCRONIZAR();toast('Pronto, você está na sua conta.');render();
        }catch(e){aviso.style.color='var(--crit)';aviso.textContent=e.message||'Não consegui agora.'}
      };
      const t=el('div','tools');
      t.append(btn('Entrar',()=>{
        if(!em.value.trim()||!se.value){aviso.textContent='Ponha o e-mail e a senha.';return}
        roda(()=>window.NUVEM_ENTRAR(em.value.trim(),se.value),'Entrando…');
      },'primary','nuvem'));
      t.append(btn('Criar a minha conta',()=>{
        if(!em.value.trim()||se.value.length<6){aviso.textContent='Ponha o e-mail e uma senha de 6 ou mais letras.';return}
        roda(()=>window.NUVEM_CRIAR(em.value.trim(),se.value),'Criando…');
      },'','mais'));
      c.append(t);c.append(aviso);
      c.append(el('p','hint','Mesmo sem entrar o app funciona inteiro neste aparelho. Entrando, os lançamentos passam a '+
        'abrir também em qualquer outro celular com este e-mail e senha.'));
    }else{
      c.append(el('p','hint','Este aparelho ainda não está ligado à sua conta. No iPhone, o app instalado tem memória '+
        'separada do navegador: se você já entrou pelo Safari, abra o app lá, vá em Conta, toque em Gerar link, '+
        'copie e cole aqui embaixo.'));
      const f3=el('div','fields');
      const w3=el('label');w3.append(el('span',null,'Cole aqui o link de ligação'));
      const i3=el('input');i3.id='kLink';i3.placeholder='https://...#ligar=...';i3.autocapitalize='off';
      i3.spellcheck=false;w3.append(i3);f3.append(w3);c.append(f3);
      const av3=el('p','hint');av3.style.minHeight='18px';
      const t5=el('div','tools');
      t5.append(btn('Ligar este aparelho',()=>{
        const erro=window.LIGAR_COM(i3.value);
        if(erro){av3.style.color='var(--crit)';av3.textContent=erro;return}
        toast('Aparelho ligado. Agora é só entrar.');render();
      },'primary','nuvem'));
      t5.append(btn('Colar',async()=>{
        try{i3.value=await navigator.clipboard.readText()}catch(e){av3.textContent='Toque no campo e use Colar do teclado.'}
      },''));
      c.append(t5);c.append(av3);
    }
    g.append(c);
  }

  if(pronto){
    const lc=caixa('Usar em outro celular','sem configurar nada lá');
    lc.append(el('p','hint','Toque em Gerar link, mande o link para você mesmo (WhatsApp, e-mail) e abra-o no outro '+
      'celular. Ele já abre ligado à sua conta: lá é só entrar com o mesmo e-mail e senha. '+
      'O link não leva nenhum lançamento seu, só o endereço do seu banco.'));
    const cx2=el('div');cx2.style.cssText='display:flex;flex-direction:column;gap:8px';
    const t3=el('div','tools');
    t3.append(btn('Gerar link',()=>{
      const c=cfgNuvem();if(!c){toast('A conta ainda não está ligada aqui.');return}
      const pac=btoa(unescape(encodeURIComponent(JSON.stringify({u:c.url,k:c.chave}))))
        .replace(/\+/g,'-').replace(/\//g,'_');
      const link=location.origin+location.pathname+'#ligar='+pac;
      cx2.textContent='';
      const i=el('input');i.readOnly=true;i.value=link;i.style.cssText='font-size:13px';
      i.onclick=()=>i.select();
      const t4=el('div','tools');
      t4.append(btn('Copiar link',async()=>{
        try{await navigator.clipboard.writeText(link);toast('Link copiado.')}
        catch(e){i.select();toast('Segure no campo e toque em copiar.')}
      },'primary','copiar'));
      if(navigator.share)t4.append(btn('Enviar',()=>navigator.share({title:'Meu Gado',url:link}).catch(()=>{}),'','mais'));
      cx2.append(i,t4);
    },'primary','nuvem'));
    lc.append(t3);lc.append(cx2);
    g.append(lc);
  }

  /* bloco técnico, fechado, para ligar ou trocar o projeto */
  const av=el('details');
  av.style.cssText='margin-top:4px';
  const sm=el('summary','hint');sm.textContent='Ajuste técnico da conta (só uma vez)';
  sm.style.cssText='cursor:pointer;padding:8px 0';
  av.append(sm);
  const cx=caixa('Projeto na nuvem', pronto?'ligado':'não ligado');
  const f2=el('div','fields');
  const c0=cfgManual()||{};
  const campo=(id,lab,val,ph)=>{const w=el('label');w.append(el('span',null,lab));
    const i=el('input');i.id=id;i.value=val||'';i.placeholder=ph||'';w.append(i);f2.append(w);return i};
  const iu=campo('nvurl','Endereço do projeto (Project URL)',c0.url,'https://xxxx.supabase.co');
  const ik=campo('nvkey','Chave pública (anon public)',c0.chave,'eyJhbGci...');
  cx.append(f2);
  const saida=el('div');saida.style.cssText='margin-top:10px;display:flex;flex-direction:column;gap:5px';
  const t2=el('div','tools');
  t2.append(btn('Testar a ligação',async()=>{
    saida.textContent='';saida.append(el('p','hint','Conferindo…'));
    const passos=await window.NUVEM_TESTE(iu.value,ik.value);
    saida.textContent='';
    passos.forEach(x=>{
      const l=el('div');l.style.cssText='display:flex;gap:8px;align-items:flex-start;font-size:13.5px';
      const m=el('span',null,x.ok?'✓':'✕');m.style.cssText='font-weight:700;color:'+(x.ok?'var(--ok)':'var(--crit)');
      const cc=el('span');cc.append(document.createTextNode(x.txt));
      if(x.dica){const d=el('div','hint');d.textContent=x.dica;d.style.marginTop='2px';cc.append(d)}
      l.append(m,cc);saida.append(l);
    });
  },''));
  t2.append(btn('Guardar',()=>{
    const u=(iu.value||'').trim().replace(/\/+$/,''), k=(ik.value||'').trim();
    if(!u||!k){toast('Faltou o endereço ou a chave.');return}
    localStorage.setItem('curral-nuvem-v1',JSON.stringify({url:u,chave:k}));
    toast('Guardado. Agora é só entrar.');render();
  },'primary'));
  if(cfgManual())t2.append(btn('Esquecer',()=>{localStorage.removeItem('curral-nuvem-v1');toast('Esquecido.');render()},'quiet'));
  cx.append(t2);cx.append(saida);
  const t6=el('div','tools');
  t6.append(btn('Copiar o SQL de reparo',async()=>{
    try{
      const sql=await (await fetch('nuvem.sql?t='+Date.now())).text();
      await navigator.clipboard.writeText(sql);
      toast('Copiado. Cole no SQL Editor do Supabase e clique em Run.');
    }catch(e){window.open('nuvem.sql','_blank')}
  },'','copiar'));
  cx.append(t6);
  cx.append(el('p','hint','Se algum dia o app disser que a conta recusou gravar, copie esse SQL, cole no SQL Editor do '+
    'seu projeto Supabase e clique em Run: ele recria as regras sem apagar nada. '+
    'A chave pública é pública de propósito: quem protege os lançamentos é a regra por conta do banco.'));
  av.append(cx);g.append(av);
  if(v&&v.append)v.append(g);
  return g;
};
const cfgManual=()=>{try{const m=JSON.parse(localStorage.getItem(NUV)||'null');return (m&&m.url&&m.chave)?m:null}catch(e){return null}};
const marcoConta=()=>{const m=marco();return m.sync?new Date(m.sync).toLocaleString('pt-BR'):''};

/* tela de entrada da conta */
function telaConta(){
  if(document.getElementById('travaConta')||document.getElementById('trava'))return;
  const d=document.createElement('div');d.id='travaConta';
  d.style.cssText='position:fixed;inset:0;z-index:2147482000;background:#161a13;color:#f3f1e9;display:flex;'+
    'flex-direction:column;align-items:center;justify-content:center;gap:14px;padding:28px 22px;'+
    'font-family:Archivo,system-ui,sans-serif;text-align:center';
  d.innerHTML='<img src="icone-192.png" alt="" width="76" height="76" style="border-radius:20px">'+
    '<div><div style="font-size:21px;font-weight:650">Meu Gado</div>'+
    '<div style="font-size:14px;color:#a8ad9c;margin-top:4px">Entre na sua conta para abrir os seus lançamentos</div></div>';
  const f=document.createElement('form');
  f.style.cssText='display:flex;flex-direction:column;gap:10px;width:min(330px,100%)';
  const est='padding:13px 14px;border-radius:11px;border:1px solid rgba(255,255,255,.18);'+
    'background:rgba(255,255,255,.06);color:#f3f1e9;font-size:16px';
  const em=document.createElement('input');em.type='email';em.placeholder='Seu e-mail';em.autocomplete='username';
  em.required=true;em.style.cssText=est;em.setAttribute('aria-label','E-mail');
  const se=document.createElement('input');se.type='password';se.placeholder='Sua senha';se.autocomplete='current-password';
  se.required=true;se.style.cssText=est;se.setAttribute('aria-label','Senha');
  const ok=document.createElement('button');ok.type='submit';ok.textContent='Entrar';
  ok.style.cssText='padding:13px 14px;border-radius:11px;border:0;background:#f2b705;color:#161a13;font-size:16px;font-weight:700';
  const novo=document.createElement('button');novo.type='button';novo.textContent='Criar a minha conta';
  novo.style.cssText='padding:12px;border-radius:11px;border:1px solid rgba(255,255,255,.22);background:none;color:#f3f1e9;font-size:15px';
  const msg=document.createElement('div');msg.style.cssText='font-size:13.5px;color:#e4705f;min-height:18px';
  const fora=document.createElement('button');fora.type='button';fora.textContent='Usar só neste aparelho';
  fora.style.cssText='background:none;border:0;color:#a8ad9c;font-size:13px;text-decoration:underline;padding:6px';
  fora.onclick=()=>{d.remove();localStorage.setItem('curral-so-aqui','1');
    marcaEstado('off','só neste aparelho');if(typeof render==='function'&&rota==='conta')render()};
  f.append(em,se,ok,novo,msg,fora);d.append(f);document.body.append(d);
  const trabalha=async(fn,rotulo)=>{
    msg.style.color='#e4705f';msg.textContent='';ok.disabled=novo.disabled=true;
    const antes=ok.textContent;ok.textContent=rotulo;
    try{
      const r=await fn();
      if(r==='confirme'){
        msg.style.color='#a8ad9c';
        msg.textContent='Conta criada. Abra o e-mail da Supabase e toque no link de confirmação. '+
          'Não importa que página abrir depois do link: volte para cá e toque em Entrar.';
      }else{
        d.remove();
        localStorage.removeItem('curral-so-aqui');
        await window.NUVEM_SINCRONIZAR();
        if(typeof render==='function')render();
      }
    }catch(e){msg.textContent=e.message||'Não consegui agora.'}
    ok.disabled=novo.disabled=false;ok.textContent=antes;
  };
  f.onsubmit=ev=>{ev.preventDefault();trabalha(()=>window.NUVEM_ENTRAR(em.value.trim(),se.value),'Entrando…')};
  novo.onclick=()=>{
    if(!em.value.trim()||se.value.length<6){msg.textContent='Ponha o e-mail e uma senha de 6 ou mais.';return}
    trabalha(()=>window.NUVEM_CRIAR(em.value.trim(),se.value),'Criando…');
  };
  setTimeout(()=>em.focus(),120);
}
window.NUVEM_TELA=telaConta;
let jaPerguntou=false;
function partidaNuvem(){
  if(!window.NUVEM_LIGADA())return;
  if(window.NUVEM_LOGADO()){marcaEstado('warn','abrindo a conta…');window.NUVEM_SINCRONIZAR();return}
  if(jaPerguntou)return;
  jaPerguntou=true;
  if(localStorage.getItem('curral-so-aqui')==='1'){marcaEstado('off','só neste aparelho');return}
  telaConta();
}
if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',()=>setTimeout(partidaNuvem,300));
else setTimeout(partidaNuvem,300);

/* ---------- bloco extra dos Ajustes (só no app instalado) ---------- */
window.extraAjustes=function(g){
  const z=caixa('Começar do zero','apaga os lançamentos deste app');
  z.append(el('p','hint','Limpa rebanho, animais, pesagens, nutrição, sanidade, reprodução, custos, cotações lançadas '+
    'à mão e leilões, e apaga o nome da fazenda. A sua conta continua, e a cotação da arroba volta sozinha pelo CEPEA. '+
    'Se estiver entrado, o vazio também vai para a conta — ou seja, zera em todos os seus celulares.'));
  const tz=el('div','tools');
  tz.append(btn('Zerar o app agora',()=>{
    if(!confirm('Apagar todos os lançamentos e começar do zero?\n\nIsto não dá para desfazer.'))return;
    if(!confirm('Tem certeza mesmo? Toque em OK para apagar tudo.'))return;
    COLS.forEach(k=>{if(Array.isArray(S[k]))S[k]=[]});
    S.config={fazenda:'',rendimento:52,metaPeso:540,precoDesejado:0};
    demo=false;
    try{salvaUi&&salvaUi()}catch(e){}
    saveLocal();
    if(window.ATUALIZA_EXTERNAS)window.ATUALIZA_EXTERNAS(true);
    render();
    toast('Zerado. Pode lançar o rebanho de verdade.');
  },'quiet','apagar'));
  z.append(tz);
  g.append(z);

  const c=caixa('Este app no seu celular','memória no aparelho, funciona sem sinal');
  const linha=el('div','tools');
  if(window.podeInstalar&&window.podeInstalar()){
    linha.append(btn('Instalar na tela inicial',async()=>{await window.instalar();toast('Se aceitou, o ícone já está na tela inicial.')},'primary'));
  }
  linha.append(btn('Salvar backup em arquivo',async()=>{
    const d=new Blob([JSON.stringify(S,null,1)],{type:'application/json'});
    await (await window.claude.use('downloads')).save({filename:'meugado-backup-'+hoje()+'.json',data:d});
    toast('Backup salvo nos seus arquivos.');
  },'','baixar'));
  c.append(linha);
  c.append(el('p','hint','Tudo o que você lança fica guardado neste aparelho, inclusive as fotos, e abre sem internet. '+
    'O backup em arquivo é a sua cópia de segurança: guarde no Drive ou mande para você mesmo de tempos em tempos.'));
  g.append(c);

  const k=caixa('Inteligência artificial','para lançar falando, ler nota fiscal e usar o consultor');
  const temChave=!!localStorage.getItem('curral-chave');
  const lab=el('label');lab.append(el('span',null,'Chave da API da Anthropic'));
  const i=el('input');i.type='password';i.placeholder=temChave?'chave guardada neste aparelho':'sk-ant-...';
  i.autocomplete='off';lab.append(i);
  const f=el('div','form');f.append(lab);c.append(document.createTextNode(''));k.append(f);
  const acs=el('div','tools');
  acs.append(btn('Guardar chave',()=>{
    const v=i.value.trim();
    if(!v){toast('Cole a chave antes de guardar.');return}
    localStorage.setItem('curral-chave',v);i.value='';
    toast('Chave guardada. Recarregando o app…');
    setTimeout(()=>location.reload(),700);
  },'primary'));
  if(temChave)acs.append(btn('Remover chave',()=>{
    localStorage.removeItem('curral-chave');toast('Chave removida.');setTimeout(()=>location.reload(),600);
  },'quiet'));
  k.append(acs);
  k.append(el('p','hint',(temChave?'A IA está ligada. ':'Sem a chave o app funciona inteiro, só sem os recursos de IA. ')+
    'A chave fica guardada só neste aparelho e é usada direto entre o seu celular e a Anthropic. '+
    'Você cria a sua em console.anthropic.com, e o uso é cobrado na sua conta de API.'));
  g.append(k);

  const seg=caixa('Senha de abertura', window.COFRE_ATIVO()?'ligada neste aparelho':'desligada');
  const campo=(rot,id)=>{const l=el('label');l.append(el('span',null,rot));
    const i=el('input');i.type='password';i.id=id;i.autocomplete='new-password';l.append(i);return l};
  if(!window.COFRE_ATIVO()){
    const fm=el('div','form');fm.append(campo('Nova senha','sen1'),campo('Repita a senha','sen2'));
    seg.append(fm);
    const t=el('div','tools');
    t.append(btn('Ligar a senha',async()=>{
      const a=document.getElementById('sen1').value, b=document.getElementById('sen2').value;
      if(a.length<4){toast('Use pelo menos 4 caracteres.');return}
      if(a!==b){toast('As duas senhas estão diferentes.');return}
      if(!confirm('Importante: sem esta senha não há como abrir os seus lançamentos neste aparelho, '+
        'porque eles passam a ficar embaralhados. Guarde a senha e salve um backup. Posso ligar?'))return;
      const ok=await window.LIGA_SENHA(a);
      toast(ok?'Senha ligada. Da próxima vez que abrir, ela será pedida.':'Não consegui ligar a senha.');
      render();
    },'primary'));
    seg.append(t);
    seg.append(el('p','hint','Com a senha ligada, os lançamentos são guardados embaralhados neste aparelho '+
      '(AES-256) e só abrem com ela. Ninguém, nem eu, consegue recuperá-la: salve um backup antes.'));
  }else{
    const t=el('div','tools');
    t.append(btn('Trocar a senha',async()=>{
      const v=prompt('Senha atual:');if(v==null)return;
      const n=prompt('Nova senha (mínimo 4):');if(n==null)return;
      if(n.length<4){toast('Use pelo menos 4 caracteres.');return}
      const ok=await window.TROCA_SENHA(v,n);
      toast(ok?'Senha trocada.':'Senha atual errada.');
    },'primary'));
    t.append(btn('Desligar a senha',async()=>{
      const v=prompt('Senha atual, para desligar:');if(v==null)return;
      const ok=await window.TIRA_SENHA(v);
      toast(ok?'Senha desligada. O app abre direto.':'Senha errada.');
      if(ok)render();
    },'quiet'));
    seg.append(t);
    seg.append(el('p','hint','A senha é pedida toda vez que o app abre. Os lançamentos ficam embaralhados '+
      'no aparelho enquanto ela está ligada.'));
  }
  g.append(seg);

  /* a conta mora na aba Conta */


  const ex=caixa('Informações de fora', navigator.onLine?'com internet agora':'sem internet agora');
  const lx=el('label');lx.style.cssText='flex-direction:row;align-items:center;gap:9px';
  const ck=el('input');ck.type='checkbox';ck.checked=!!autoCfg().ligado;ck.style.cssText='width:18px;height:18px';
  ck.onchange=()=>{window.AUTO_LIGA(ck.checked);toast(ck.checked?'Vai buscar sozinho.':'Só quando você pedir.')};
  lx.append(ck,el('span',null,'Atualizar a cotação da arroba sozinho quando tiver internet'));
  ex.append(lx);
  const te=el('div','tools');
  te.append(btn('Buscar agora',async()=>{
    if(!navigator.onLine){toast('Sem internet agora.');return}
    toast('Procurando a cotação…');
    const n=await window.ATUALIZA_EXTERNAS(true);
    if(!n)toast('Já está com a cotação mais nova.');
    else render();
  },'','web'));
  ex.append(te);
  const q=autoCfg().ultima;
  const q2=autoCfg();
  ex.append(el('p','hint','O app funciona inteiro sem internet: o que você lança no curral fica salvo no '+
    'aparelho na hora. A cotação da arroba é o Indicador do Boi Gordo CEPEA/ESALQ, que o app busca sozinho '+
    'quando pega sinal, várias vezes ao dia'+
    (q2.valor?(' — última: R$ '+Number(q2.valor).toFixed(2).replace('.',',')+' em '+
      String(q2.dia||'').split('-').reverse().join('/')):'')+'.'));
  g.append(ex);
};
})();
