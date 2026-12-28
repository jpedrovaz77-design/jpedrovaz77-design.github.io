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
    '<div><div style="font-size:21px;font-weight:650;letter-spacing:-.01em">Curral digital</div>'+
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

/* ---------- bloco extra dos Ajustes (só no app instalado) ---------- */
window.extraAjustes=function(g){
  const c=caixa('Este app no seu celular','memória no aparelho, funciona sem sinal');
  const linha=el('div','tools');
  if(window.podeInstalar&&window.podeInstalar()){
    linha.append(btn('Instalar na tela inicial',async()=>{await window.instalar();toast('Se aceitou, o ícone já está na tela inicial.')},'primary'));
  }
  linha.append(btn('Salvar backup em arquivo',async()=>{
    const d=new Blob([JSON.stringify(S,null,1)],{type:'application/json'});
    await (await window.claude.use('downloads')).save({filename:'curral-backup-'+hoje()+'.json',data:d});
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
};
})();
