/* Atalho discreto para o app Curral digital. Fica fora do React, no fim do body. */
(function(){
  if(document.getElementById('curral-atalho'))return;
  var base=(window.__REL||'/');
  function monta(){
    var a=document.createElement('a');
    a.id='curral-atalho';
    a.href=base+'curral/';
    a.title='Curral digital — gestão de gado';
    a.setAttribute('aria-label','Abrir o Curral digital');
    a.innerHTML='<span class="ca-ico" aria-hidden="true">'+
      '<svg viewBox="0 0 24 24" width="18" height="18"><rect x="3.5" y="6.5" width="17" height="11" rx="3" fill="#f2b705"/>'+
      '<circle cx="8" cy="12" r="1.9" fill="#161a13"/>'+
      '<text x="14.6" y="15.3" font-size="6.4" font-weight="700" fill="#161a13" text-anchor="middle" font-family="Arial, sans-serif">147</text>'+
      '</svg></span><span class="ca-txt">Curral digital</span>';
    a.style.cssText='position:fixed;left:14px;bottom:14px;z-index:2147483000;display:inline-flex;align-items:center;'+
      'gap:8px;padding:8px 13px 8px 9px;border-radius:999px;background:#161a13;color:#f3f1e9;'+
      'font:600 13px/1 system-ui,-apple-system,Segoe UI,Roboto,sans-serif;text-decoration:none;'+
      'box-shadow:0 6px 20px rgba(0,0,0,.28);border:1px solid rgba(242,183,5,.35)';
    a.onmouseenter=function(){a.style.borderColor='#f2b705'};
    a.onmouseleave=function(){a.style.borderColor='rgba(242,183,5,.35)'};
    document.body.appendChild(a);
  }
  if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',monta);else monta();
})();
