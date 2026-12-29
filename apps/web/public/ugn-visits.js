/* global document, location */
/* UGN public page-visit counter; no requests on local previews. */
(function(){
 const official=location.hostname==="webplay.universalgaming.us";
 const legacy=location.hostname==='universal-gaming.github.io'&&(location.pathname==="/UGN-Webplay"||location.pathname.startsWith("/UGN-Webplay/"));
 if(location.protocol!=='https:'||(!official&&!legacy))return;
 const counter=document.getElementById('ugn-visit-counter'),fallback=document.getElementById('ugn-visit-fallback'),badge=document.getElementById('ugn-visit-badge');
 if(!counter||!fallback||!badge||badge.hasAttribute('src'))return;
 counter.hidden=false;
 const unavailable=()=>{badge.hidden=true;fallback.hidden=false;fallback.textContent='Visits: —';counter.title='Visit counter unavailable';};
 const timeout=setTimeout(unavailable,10000);
 badge.onload=()=>{clearTimeout(timeout);badge.hidden=false;fallback.hidden=true;counter.title='Total page visits, including repeat visits';};
 badge.onerror=()=>{clearTimeout(timeout);unavailable();};
 badge.src="https://hits.sh/universal-gaming.github.io/UGN-Webplay.svg?view=total&style=flat-square&label=Visits&color=4b367f&labelColor=10162a";
})();
