/* Private content arrives only from the existing authenticated Invnote frame. */
'use strict';
const appRelease=JSON.parse(document.getElementById('app-release').textContent);
let personalStocks=[],personalPositions=[],positionMeta={},researchHash='',syncTime=0;
let directoryQuery='',directorySort='default',directoryMarket='all';
let priorityBriefings=null;
let recentNewsSnapshot=null;
function priorityNewsRows(rows){
 if(!priorityBriefings&&!recentNewsSnapshot)return rows;
 const merged=new Map(rows.map(n=>[n.id,n]));
 for(const n of [...(recentNewsSnapshot?.entries||[]),...(priorityBriefings?.entries||[])]){const old=merged.get(n.id);if(!old||(n.updatedAt||n.date)>=(old.updatedAt||old.date))merged.set(n.id,n);}
 return [...merged.values()];
}
function receiveRecentNews(packet){
 if(!/^[a-f0-9]{64}$/.test(packet.revision||'')||!Number.isFinite(packet.edited)||!Number.isFinite(Date.parse(packet.receivedAt))||!Array.isArray(packet.entries)||packet.entries.length>3000||!packet.entries.every(n=>n&&['id','date','category','headline'].every(k=>typeof n[k]==='string')&&/^\d{4}-\d{2}-\d{2}$/.test(n.date)&&['body','actions','codes','sources'].every(k=>Array.isArray(n[k]))))return false;
 if(recentNewsSnapshot&&(recentNewsSnapshot.edited>packet.edited||recentNewsSnapshot.edited===packet.edited&&!recentNewsSnapshot.cached&&packet.cached))return false;
 recentNewsSnapshot=packet;
 const briefings=packet.entries.filter(n=>n.category==='MARKET BRIEFING');
 if(briefings.length)receivePriorityBriefings({...packet,entries:briefings});
 return true;
}
function receivePriorityBriefings(packet){
 if(!/^[a-f0-9]{64}$/.test(packet.revision||'')||!Number.isFinite(packet.edited)||!Number.isFinite(Date.parse(packet.receivedAt))||!Array.isArray(packet.entries)||packet.entries.length>100||!packet.entries.every(n=>n&&n.category==='MARKET BRIEFING'&&/^market-briefing-\d{4}-\d{2}-\d{2}-/.test(n.id||'')&&n.date===n.id.slice(16,26)&&typeof n.headline==='string'&&['body','actions','codes','sources'].every(k=>Array.isArray(n[k]))))return false;
 if(priorityBriefings&&priorityBriefings.edited>packet.edited)return false;
 priorityBriefings=packet;return true;
}

// Arrival time and content time are deliberately separate; cached data is not a live success.
let newsArrival='unconfirmed',newsUpdated=0,newsDate='',marketArrival=null,briefingDate='',briefingUpdated=0;
let researchSyncProgress=null;
let syncStartedAt=0,syncDurationMs=0;
function renderHeaderSync(){
 const el=document.getElementById('workspace-sync-time');if(!el)return;
 const last=syncTime?'同期 '+freshnessTime(syncTime):'同期 未確認';
 const state=newsArrival==='loading'?'同期中…':newsArrival==='failed'?'同期未完了':newsArrival==='locked'?'未登録':syncDurationMs?'完了 '+Math.max(1,Math.round(syncDurationMs/1000))+'秒':'';
 el.textContent=last+(state?' · '+state:'');
 el.title='この端末の最終同期成功日時（日本時間）'+(syncProgressLabel()?' · '+syncProgressLabel():'');
 el.dataset.state=newsArrival;
}
function syncProgressLabel(){
 const p=researchSyncProgress;if(!p||newsArrival!=='loading')return '';
 const phase={head:'最新版を確認中',briefings:'朝刊を受信中',download:'研究資料を受信中',assemble:'受信データを確認中',personal:'メモ・保有を照合中',save:'端末へ保存中',upload:'変更を保存先と照合中',retry:'通信を再試行中'}[p.phase];
 return phase+(p.total?' '+p.done+'/'+p.total:'')+(Date.now()-p.at>60000?' · 応答待ち':'');
}
function freshnessTime(value){if(!value)return '未確認';const d=new Date(value);return Number.isFinite(+d)?d.toLocaleString('ja-JP',{timeZone:'Asia/Tokyo',month:'numeric',day:'numeric',hour:'2-digit',minute:'2-digit',hour12:false}):'未確認';}
function renderFreshness(){
 renderHeaderSync();
 const box=document.getElementById('data-freshness');if(!box)return;
 if(recentNewsSnapshot){const latest=recentNewsSnapshot.entries.map(n=>n.date).sort().at(-1);if(latest&&latest>=newsDate){newsDate=latest;newsUpdated=Math.max(newsUpdated||0,recentNewsSnapshot.edited);}}
 const priorityLatest=priorityBriefings?.entries.slice().sort((a,b)=>(b.updatedAt||b.date).localeCompare(a.updatedAt||a.date))[0];
 if(priorityLatest&&(priorityLatest.updatedAt||priorityLatest.date)>=(briefingUpdated||briefingDate)){briefingDate=priorityLatest.date;briefingUpdated=priorityLatest.updatedAt||priorityLatest.date;}
 const newsLabel=newsArrival==='success'?'同期成功':recentNewsSnapshot?(recentNewsSnapshot.cached?'保存済みの記事を表示':'最新記事を受信済み'):({loading:'同期中',failed:'同期失敗・保存分を表示',unconfirmed:'今回の同期は未確認',locked:'未登録'})[newsArrival]||'未確認';
 const marketLabel=!marketArrival?'確認中':marketArrival.failed?'取得失敗':marketArrival.partial?'一部未取得・保存値あり':marketArrival.stale?'更新が古い':'読込成功';
 box.innerHTML=`<div><b>News：${esc(newsLabel)}</b><span>最新記事 ${esc(newsDate||'未確認')} · データ更新 ${esc(freshnessTime(newsUpdated))}</span></div><div><b>市場解説：${esc(briefingDate||'未受信')}</b><span>記事作成 ${esc(freshnessTime(briefingUpdated))} · 指標更新とは別</span></div><div><b>Market指標：${esc(marketLabel)}</b><span>データ更新 ${esc(freshnessTime(marketArrival?.updated))}</span></div><details><summary>反映日時の詳細（日本時間）</summary><p>News 最終同期成功：${esc(freshnessTime(syncTime))}<br>Market この端末での読込：${esc(freshnessTime(marketArrival?.received))}</p><p>更新日時は配信データの作成時刻です。各指標の観測日はMarket内に表示します。同期成功だけでは新しい記事の作成や全指標の最新値を保証しません。</p></details>`;
 box.insertAdjacentHTML('beforeend',`<div class="freshness-operations"><b>${esc(morningEditionState().label)}</b><a href="#today/update-status">更新状況・予定を見る →</a></div>`);
 if(priorityBriefings?.entries.length)box.insertAdjacentHTML('beforeend',`<p class="muted">市場記事の受信確認 ${esc(freshnessTime(priorityBriefings.receivedAt))} · 研究全体の同期とは別に確認</p>`);
 if(syncProgressLabel())box.insertAdjacentHTML('beforeend',`<p role="status">${esc(syncProgressLabel())}<br><small>受信済みの資料は保存され、再試行時に再利用されます。</small></p>`);
 if(recentNewsSnapshot)box.insertAdjacentHTML('beforeend',`<p class="muted">News保存済み · 前回受信 ${esc(freshnessTime(recentNewsSnapshot.receivedAt))} · 研究全体：${esc(({success:'同期成功',loading:'同期中',failed:'未完了・再試行できます'})[newsArrival]||'今回未確認')}</p>`);
}
const updatePanel=document.createElement('section');updatePanel.id='workspace-update-panel';updatePanel.hidden=true;updatePanel.setAttribute('aria-label','更新状況');document.querySelector('header').after(updatePanel);
const freshnessBox=document.createElement('section');freshnessBox.id='data-freshness';freshnessBox.setAttribute('aria-label','情報の更新・同期状況');updatePanel.append(freshnessBox,status);renderFreshness();
function setUpdatePanel(open){
 updatePanel.hidden=!open;
 document.getElementById('workspace-update-toggle')?.setAttribute('aria-expanded',String(open));
}
updatePanel.addEventListener('click',e=>{if(e.target.closest('a[href="#today/update-status"]'))setUpdatePanel(false);});
document.addEventListener('keydown',e=>{if(e.key==='Escape'&&!updatePanel.hidden){setUpdatePanel(false);document.getElementById('workspace-update-toggle')?.focus();}});
function refreshUpdateStatus(){
 if(location.hash!=='#today/update-status')return;
 const opened=new Set(Array.from(document.querySelectorAll('.operations-schedule')).filter(d=>d.open).map(d=>d.querySelector('summary')?.textContent));
 const top=window.scrollY;
 document.getElementById('update-health')?.remove();renderUpdateHealth();
 for(const d of document.querySelectorAll('.operations-schedule'))d.open=opened.has(d.querySelector('summary')?.textContent);
 window.scrollTo(0,top);
}
setInterval(()=>{renderFreshness();refreshUpdateStatus();},60000);

let companyMemos=[],memoDialog=null,memoCode='',memoEditing=null,memoRequest='',memoBusy=false;
function memoDate(ts){return new Date(ts).toLocaleString('ja-JP',{timeZone:'Asia/Tokyo',year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit'});}
function renderCompanyMemos(){
 if(!memoDialog)return;
 const list=memoDialog.querySelector('[data-memo-list]');list.replaceChildren();
 for(const n of companyMemos.filter(n=>n.code===memoCode).sort((a,b)=>b.ts-a.ts)){
  const card=document.createElement('article');card.className='card';
  const date=document.createElement('small');date.textContent='作成 '+memoDate(n.ts)+(n.edited>n.ts?' · 更新 '+memoDate(n.edited):'')+'（日本時間）';card.append(date);
  const text=document.createElement('p');text.style.whiteSpace='pre-wrap';text.textContent=n.memoDeleted?'削除済みのメモ':n.text;card.append(text);
  const actions=document.createElement('div');actions.className='workspace-setting-actions';card.append(actions);
  const add=(label,fn)=>{const b=document.createElement('button');b.type='button';b.className='action';b.textContent=label;b.disabled=memoBusy;b.onclick=fn;actions.append(b);};
  if(n.memoDeleted)add('復元',()=>sendCompanyMemo('restore',n));
  else{add('編集',()=>{memoEditing=n;memoDialog.querySelector('textarea').value=n.text;memoDialog.querySelector('textarea').focus();});add('削除',()=>sendCompanyMemo('delete',n));}
  list.append(card);
 }
 if(!list.children.length){const p=document.createElement('p');p.textContent='まだメモはありません。';list.append(p);}
}
function openCompanyMemo(code,initialText=''){
 if(!memoDialog){
  memoDialog=document.createElement('dialog');memoDialog.className='company-memo-dialog';memoDialog.setAttribute('aria-labelledby','company-memo-title');
  memoDialog.innerHTML='<h2 id="company-memo-title"></h2><p>自分用メモ · 日付は自動記録</p><form><label for="company-memo-text">メモ</label><textarea id="company-memo-text" rows="5" maxlength="20000" required></textarea><div class="workspace-setting-actions"><button class="action primary" type="submit">メモを保存</button><button class="action" type="button" data-new>新しいメモ</button><button class="action" type="button" data-close>閉じる</button></div><p role="status"></p></form><div data-memo-list></div>';
  document.body.append(memoDialog);memoDialog.querySelector('form').onsubmit=e=>{e.preventDefault();sendCompanyMemo('save',memoEditing);};
  memoDialog.querySelector('[data-new]').onclick=()=>{memoEditing=null;memoDialog.querySelector('textarea').value='';};
  memoDialog.querySelector('[data-close]').onclick=()=>memoDialog.close();
 }
 memoCode=code;memoEditing=null;memoDialog.querySelector('textarea').value=initialText;memoDialog.querySelector('h2').textContent=code+' '+(notes[code]?.name||personalStocks.find(x=>x.code===code)?.name||'')+' のメモ';memoDialog.querySelector('[role=status]').textContent='';renderCompanyMemos();memoDialog.showModal();
}
function heldCompanyRows(positions,stocks){
 const result=new Map();
 for(const p of positions||[]){
  if(!/^[0-9A-Z]{4,5}$/.test(p.code||'')||!Number.isFinite(p.shares)||p.shares<=0)continue;
  const row=result.get(p.code)||{code:p.code,name:stocks.find(x=>x.code===p.code)?.name||p.code,shares:0,accounts:[],price:null,priceDate:''};
  if(Number.isFinite(p.price)&&p.price>0&&/^\d{4}-\d{2}-\d{2}$/.test(p.priceDate||'')&&(!row.priceDate||p.priceDate>row.priceDate)){row.price=p.price;row.priceDate=p.priceDate;}
  row.shares+=p.shares;if(p.acct&&!row.accounts.includes(p.acct))row.accounts.push(p.acct);result.set(p.code,row);
 }
 return [...result.values()].sort((a,b)=>a.code.localeCompare(b.code));
}
function holdingMemoHTML(code){
 const list=companyMemos.filter(n=>n.code===code&&!n.memoDeleted).sort((a,b)=>(b.edited||b.ts)-(a.edited||a.ts));
 return list.length?list.map(n=>`<details><summary>自分のメモ · ${esc(memoDate(n.edited||n.ts))}</summary><p class="detail-body">${esc(n.text)}</p></details>`).join(''):'<p class="muted">買い増しのタイミング・条件はまだ記録されていません。</p>';
}
function watchedCompanyRows(localWatch){
 return [...localWatch].filter(code=>Object.hasOwn(notes,code)).sort((a,b)=>a.localeCompare(b,'en',{numeric:true}))
  .map(code=>({code,name:notes[code].name,status:'監視',source:'この端末'}));
}
function directoryKey(value){
 return normalizeCompanyQuery(value).replace(/[ぁ-ゖ]/g,c=>String.fromCharCode(c.charCodeAt(0)+96))
  .replace(/[\s.・･'’‐‑–—\-]/g,'').replace(/ニッポン|ニホン/g,'日本');
}
function usDirectoryNames(r){
 return [r.name,...r.aliases.split(/\s+/)].map(directoryKey).filter(Boolean);
}
function directoryMatch(r,q){
 if(!q||r.codeKey===q)return 0;
 if(r.names.includes(q))return 1;
 if(r.codeKey.startsWith(q))return 2;
 if(r.names.some(n=>n.startsWith(q)))return 3;
 return r.codeKey.includes(q)||r.names.some(n=>n.includes(q))?4:-1;
}
function stockDirectory(){
 const business=businessRankedRows(businessCompanyRows()),domestic=boardRows(false);
 const short=savedRankedRows(domestic,'short'),long=savedRankedRows(domestic,'long');
 const buy=currentCandidateData(),buyRows=new Map(buy.rows.map(x=>[x.code,x]));
 const jp=business.rows.map(r=>{
  return {...r,market:'JP',names:[directoryKey(r.name)],codeKey:directoryKey(r.code),overall:business.ranks.get(r.code),
   buy:buyRows.get(r.code)?.rank,short:short.ranks.get(r.code),long:long.ranks.get(r.code)};
 });
 const us=D.usResearch?.rows||[];
 const rows=jp.concat(us.map(r=>({market:'US',code:r.code,codeKey:directoryKey(r.code),name:r.name,
  ja:r.aliases.split(/\s+/)[0],names:usDirectoryNames(r),pending:usPending(r),depth:r.depth,
  businessLong:usPending(r)?null:usMeasures.business[2](r)})));
 const byCode=new Map(rows.slice(jp.length).map(r=>[r.code,r]));
 for(const [field,metric] of [['overall','business'],['screen','screen'],['short','short'],['long','long']]){
  for(const {r,rank} of usSorted(us,metric))byCode.get(r.code)[field]=rank;
 }
 const path=r=>r.market==='US'?'stocks/us/'+encodeURIComponent(r.code):'company/'+r.code;
 const columns=[['overall','企業'],['buy','Buy 50'],['short','3か月'],['long','12か月']];
 const usColumns=[columns[0],['screen','長期比較'],...columns.slice(2)];
 const methods=[['kiyohara','清原・調査'],['cand','清原・抽出'],['reb','逆張り'],['cs','CAN-SLIM']];
 app.innerHTML=`<section class="stock-directory"><div class="directory-tools">
 <input type="search" id="directory-query" placeholder="社名・コード・ティッカーで検索" aria-label="日本株・米国株を社名、コード、ティッカーで検索" autocomplete="off" autocapitalize="off" spellcheck="false" enterkeyhint="search" value="${esc(directoryQuery)}">
 <div class="directory-markets" role="group" aria-label="市場で絞り込み">
 ${[['all','すべて'],['JP','日本株'],['US','米国株']].map(([k,label])=>`<button type="button" data-market="${k}">${label}</button>`).join('')}</div>
 <select aria-label="表示順"></select></div>
 <div class="directory-summary"><strong role="status"></strong><details><summary>順位の見方</summary>
 <p>順位は日本株と米国株で別々に集計し、検索後も各市場の順位を表示します。コードやティッカーの完全一致を最優先し、次に社名の完全一致を表示します。</p>
 <p>日本株の企業順位は四季報全体の30点評価。米国株は収録銘柄内の企業評価と長期比較を表示します。3か月・12か月は各市場の投資評価です。</p>
 <p>Buy 50 ${buy.available?esc(buy.date)+' 終値':'価格確認待ち'} · 企業点23点以上が対象。保留は算定条件が未確認、— は順位なし。</p>
 <p>手法別は各タブに掲載された順位のみ表示。逆張りは進行順です。未取得や保存分だけの手法は全件比較できません。</p><div id="directory-dates"></div></details></div>
 <div class="directory-us-link"><a href="#ranking/us">US Stock Ranking →</a>
 ${!jp.length||!us.length?'<a href="#settings">'+(!rows.length?'日米の銘柄':!us.length?'米国株':'日本株')+'を同期</a>':''}</div>
 <div id="directory-rows"></div></section>`;
 const host=document.getElementById('directory-rows'),input=document.getElementById('directory-query');
 const sortBox=app.querySelector('.directory-tools select'),count=app.querySelector('.directory-summary strong');
 const indices=new Map(),markets=app.querySelectorAll('.directory-markets button');
 function updateControls(){
  for(const btn of markets)btn.setAttribute('aria-pressed',String(btn.dataset.market===directoryMarket));
  const choices=directoryMarket==='US'?usColumns:directoryMarket==='JP'?columns:columns.filter(([key])=>key!=='buy');
  if(directorySort!=='code'&&!choices.some(([k])=>k===directorySort))directorySort='default';
  sortBox.innerHTML='<option value="default">標準</option>'+[['code','コード'],...choices].map(([k,label])=>`<option value="${k}">${label}順</option>`).join('');
  sortBox.value=directorySort;
 }
 let matches=[];
 function paint(){
  const q=directoryKey(directoryQuery);
  const rank=r=>typeof r[directorySort]==='number'?r[directorySort]:Infinity;
  matches=rows.filter(r=>{
   if(directoryMarket!=='all'&&directoryMarket!==r.market)return false;
   r.match=directoryMatch(r,q);return r.match>=0;
  });
  matches.sort((a,b)=>a.match-b.match||rank(a)-rank(b)||a.code.localeCompare(b.code,'en',{numeric:true}));
  // Alternate equally relevant hits so one market cannot bury the other.
  if(q&&directoryMarket==='all'&&directorySort==='default'){
   const positions=new Map();
   for(const r of matches){
    const group=r.market+r.match;
    r.place=positions.get(group)||0;positions.set(group,r.place+1);
   }
   matches.sort((a,b)=>a.match-b.match||a.place-b.place);
  }
  const n=matches.filter(r=>r.market==='US').length;
  count.textContent=[directoryMarket!=='US'&&'日本株 '+(matches.length-n)+'社',directoryMarket!=='JP'&&'米国株 '+n+'社'].filter(Boolean).join(' · ');
  host.innerHTML=matches.map(r=>{
   const isUS=r.market==='US';
   const tags=isUS?'':methods.map(([k,label])=>{const n=indices.get(k)?.get(r.code);return n?`<span>${label} ${n}位</span>`:'';}).join('');
   return `<a class="directory-row" href="#${esc(path(r))}"><div><small><span class="directory-market">${r.market}</span> ${esc(r.code)}</small><b>${esc(r.ja||r.name)}</b><em>${r.pending?'再評価待ち':r.businessLong==null?'未採点':r.businessLong+' / 30'}</em></div>
   ${isUS?`<small>${r.ja?esc(r.name)+' · ':''}調査度 ★${r.depth}</small>`:''}
   <div class="directory-ranks">${(isUS?usColumns:columns).map(([k,label])=>`<span>${label}<strong>${r[k]!=null?r[k]+'位':k==='buy'&&buyRows.has(r.code)?'保留':'—'}</strong></span>`).join('')}</div>
   ${tags?`<div class="directory-tags">${tags}</div>`:''}</a>`;
  }).join('')||'<p class="empty">'+(!rows.length||(directoryMarket==='US'&&!us.length)||(directoryMarket==='JP'&&!jp.length)?'銘柄データは未同期です。':'一致する銘柄がありません。社名の一部やコードで検索してください。')+'</p>';
 }
 updateControls();
 for(const btn of markets)btn.onclick=()=>{directoryMarket=btn.dataset.market;updateControls();paint();};
 sortBox.onchange=()=>{directorySort=sortBox.value;paint();};
 input.oninput=()=>{directoryQuery=input.value;paint();};
 input.onkeydown=e=>{
  if(e.key!=='Enter'||e.isComposing||!directoryQuery.trim())return;
  if(!directoryKey(directoryQuery))return;
  const row=matches[0];
  if(row&&(matches.length===1||row.match<=1&&matches[1].match>row.match)){e.preventDefault();location.hash=path(row);}
 };
 paint();
 if(!jp.length)return;
 Promise.resolve().then(loadMethodInputs).then(({feed,ranking,rebound,canslim})=>{
  if(!host.isConnected)return;
  const inputs={cand:feed,reb:rebound,cs:canslim},saved=D.kiyoharaRanking;
  const dates=methods.map(([k,label])=>{
   const group=Array.isArray(ranking?.groups)&&ranking.groups.find(g=>g.route===k);
   const data=k==='kiyohara'?saved:group&&fullMethodRanking(group,inputs[k]);
   if(!Array.isArray(data?.rows))return label+' 未取得';
   const list=k==='kiyohara'?kiyoharaEvaluatedRows(data.rows,feed,data.orderPolicy):data.rows;
   indices.set(k,new Map(list.map((r,i)=>[r.code,i+1])));
   return label+' '+(data.priceDate||'日付未確認')+(data.summaryOnly?' 保存分':'');
  });
  document.getElementById('directory-dates').textContent=dates.join(' ／ ');
  paint();
 });
}
function watchlistPage(){
 priorView='today/watchlist';
 const rows=watchedCompanyRows(watch);
 app.innerHTML=title('WATCHLIST','監視銘柄','四季報で「監視に追加」した銘柄をこの端末に保存します。')+`<p class="muted">${rows.length}銘柄 · 以前の登録銘柄は自動で追加しません。</p>`;
 if(!rows.length){app.innerHTML+='<p class="empty">監視銘柄はありません。四季報の会社ページから追加できます。</p><a class="action" href="#stocks">銘柄一覧を開く</a>';return;}
 app.innerHTML+=`<div class="line-table-scroll personal-line-scroll" role="region" aria-label="監視銘柄の1行一覧" tabindex="0"><table class="line-table personal-line-table watchlist-line-table"><colgroup><col class="personal-col-code"><col class="personal-col-name"><col class="personal-col-score"><col class="personal-col-score"><col class="personal-col-status"><col class="personal-col-source"></colgroup><thead><tr><th scope="col">コード</th><th scope="col">銘柄名</th><th scope="col">3か月</th><th scope="col">12か月</th><th scope="col">登録状態</th><th scope="col">保存先</th></tr></thead><tbody>${rows.map(s=>{const r=ratings[s.code];return `<tr><td>${esc(s.code)}</td><td><a class="line-company-link" href="#company/${esc(s.code)}${notes[s.code]?'':'/personal'}" title="${esc(s.name)}">${esc(s.name)}</a></td><td class="line-number">${esc(r?.short_3m??'—')}</td><td class="line-number">${esc(r?.long_12m??'—')}</td><td>${esc(s.status)}</td><td>${esc(s.source)}</td></tr>`}).join('')}</tbody></table></div>`;
}
function holdingReviewHTML(code){
 if(!invReady||invLocked)return '';
 const p=heldCompanyRows(personalPositions,personalStocks).find(x=>x.code===code);if(!p)return '';
 const n=notes[code],r=ratings[code];
 const positions=personalPositions.filter(x=>x.code===code&&x.shares>0).map(x=>`${esc(x.acct||'口座未設定')} ${esc(x.shares.toLocaleString('ja-JP'))}株`).join(' / ');
 return `<section class="holding-review" aria-label="保有の確認"><h2>保有の確認</h2><p>${positions}<br><small>保有記録 ${esc(positionMeta.date||'基準日未記録')} · ${positionMeta.complete?'全保有として登録':'確認範囲は未確定'}</small></p><p>登録株価：${p.price==null?'未取得':`<strong class="price-accent">${esc(p.price.toLocaleString('ja-JP'))}円</strong> · ${esc(p.priceDate)}`}</p><div class="holding-actions"><a class="action" href="#today/inv:vPf">ポートフォリオへ</a><button class="action" data-holding-memo="${esc(code)}">メモを書く・編集</button><a class="action" href="#company/${esc(code)}/personal">個人メモ・登録情報</a></div>${holdingMemoHTML(code)}<details><summary>投資理由・判断・次の確認</summary><h3>利益につながる仮説</h3><p>${esc(n?.hypothesis||'研究本文は未収録です。自分の投資理由はメモへ記録できます。')}</p><h3>最新の保存評価</h3><p>${r?`3か月 ${esc(r.short_3m)} / 10 · 12か月 ${esc(r.long_12m)} / 10<br>確認 ${esc(r.assessment_date||R.assessment_date)}`:'未採点・未同期'}</p><h3>次の確認</h3><p>${esc(n?.next||'未記録')}</p><h3>見立てが変わる条件</h3><p>${esc(r?.change_conditions||n?.counter||'未記録')}</p></details>${!n?'<p class="muted">決算予定・研究本文は未収録です。</p>':''}</section>`;
}
function sendCompanyMemo(action,n){
 if(memoBusy)return;
 const output=memoDialog.querySelector('[role=status]');if(!invReady){output.textContent='データの読み込み完了を待ってください。';return;}
 memoBusy=true;memoRequest=crypto.randomUUID();memoDialog.querySelectorAll('button').forEach(b=>b.disabled=true);output.textContent='保存中…';
 frames.inv.contentWindow.postMessage({type:'workspace:memo',request:memoRequest,action,code:memoCode,id:n?.id,expected:n?(n.edited||n.ts):undefined,text:memoDialog.querySelector('textarea').value},location.origin);
 const request=memoRequest;setTimeout(()=>{if(memoBusy&&request===memoRequest){memoBusy=false;memoDialog.querySelectorAll('button').forEach(b=>b.disabled=false);output.textContent='保存の応答を確認できません。入力は残しています。同期後に一覧を確認してください。';}},15000);
}
let ninePriceSyncRequested=false;
let appearanceMode=null,invReady=false,syncTimer,featureMeta='',syncPending=false,invLocked=false;
let transferDialog=null,transferSubmitting=false;
function openTransferDialog(){
 if(!transferDialog){
  transferDialog=document.createElement('dialog');transferDialog.className='workspace-transfer-dialog';transferDialog.setAttribute('aria-labelledby','transfer-dialog-title');
  transferDialog.innerHTML='<h2 id="transfer-dialog-title">引き継ぎコードを入力</h2><p>新しいアイコンで、発行されたコードを入力してください。</p><form><label>この端末の名前<input name="deviceName" value="自分のiPhone" maxlength="60" autocomplete="off"></label><label>引き継ぎコード<input name="transferCode" required autocomplete="off" autocapitalize="none" spellcheck="false"></label><p role="status"></p><div class="workspace-setting-actions"><button class="action" type="submit">この端末に引き継ぐ</button><button class="action" type="button" data-close>戻る</button></div><p class="muted">登録に成功するまで、今の登録とデータを保持します。</p></form>';
  document.body.append(transferDialog);
  transferDialog.querySelector('[data-close]').onclick=()=>{if(!transferSubmitting)transferDialog.close();};
  transferDialog.addEventListener('cancel',e=>{if(transferSubmitting)e.preventDefault();});
  transferDialog.addEventListener('close',()=>{transferDialog.querySelector('[name=transferCode]').value='';});
  transferDialog.querySelector('form').onsubmit=async e=>{
   e.preventDefault();if(transferSubmitting)return;
   transferSubmitting=true;transferDialog.querySelectorAll('button').forEach(b=>b.disabled=true);transferDialog.querySelector('[role=status]').textContent='登録を確認しています…（最大45秒）';
   try{
    await window.SuiteTransfer.register(window.SuiteDeviceConfig,transferDialog.querySelector('[name=transferCode]').value,transferDialog.querySelector('[name=deviceName]').value);
    // Restart the app with the saved credential; its existing restore flow loads cloud data first.
    transferDialog.querySelector('[name=transferCode]').value='';
    location.reload();
   }catch(err){
    transferDialog.querySelector('[role=status]').textContent=({invalid_invite:'コードが違うか、有効期限が切れています。',storage_error:'登録を保存できません。Safariの保存設定をご確認ください。',server_update_required:'登録先の応答を確認できませんでした。更新を確認してください。',device_limit:'登録端末数の上限です。管理端末でご確認ください。'})[err.message]||'通信を確認できませんでした。同じコードで再試行できます。今の登録とデータは保持しています。';
   }finally{transferSubmitting=false;transferDialog.querySelectorAll('button').forEach(b=>b.disabled=false);}
  };
 }
 transferDialog.querySelector('[role=status]').textContent='';transferDialog.querySelector('[type=submit]').disabled=false;
 if(!transferDialog.open)transferDialog.showModal();
}
try{const saved=localStorage.getItem('invnote-workspace-appearance');if(['light','dark','system'].includes(saved))appearanceMode=saved;else{const last=localStorage.getItem('invnote-workspace-resolved-theme');if(['light','dark'].includes(last))appearanceMode=last;}}catch{}
const systemAppearance=matchMedia('(prefers-color-scheme: dark)');
const effectiveAppearance=()=>appearanceMode==='system'||!appearanceMode?(systemAppearance.matches?'dark':'light'):appearanceMode;
const paletteKey='invnote-workspace-colors-v1';
const paletteFields=[
 ['cardline','銘柄カード上の線','--custom-cardline','#b63832','#f17c73'],
 ['updates','最近の研究更新','--custom-updates','#315f97','#8fb7ed'],
 ['short','3か月の点数','--custom-short','#866019','#efc35b'],
 ['long','12か月の点数','--custom-long','#23715c','#70c9ad'],
 ['bodycount','本文ありの件数','--custom-bodycount','#70c9ad','#70c9ad'],
 ['registered','登録の件数','--custom-registered','#70c9ad','#70c9ad'],
 ['accent','選択中のタブ・ボタン','--green','#245e49','#6e9bd6'],
 ['icons','上の操作アイコン','--custom-icons','#243b35','#e6eaee'],
 ['heading','通常の見出し','--custom-heading','#b63832','#f17c73'],
 ['tag','テーマの文字','--custom-tag','#315f97','#8fb7ed'],
 ['tagbg','テーマの背景','--custom-tagbg','#edf3fa','#202e3e'],
 ['bg','画面の背景','--bg','#f5f4ef','#12171c'],
 ['card','カードの背景','--paper','#ffffff','#1b2229'],
 ['text','本文の文字','--ink','#243b35','#e6eaee'],
 ['muted','補足の文字','--sub','#64716b','#a9b5c2'],
 ['border','境界線','--line','#dce2db','#2b343d'],
 ['hero','Todayの先頭カード背景','--custom-hero','#245e49','#232c35'],
 ['herotext','Todayの先頭カード文字','--custom-herotext','#f2f5ee','#e6eaee'],
 ['herolabel','Todayの先頭カード小見出し','--custom-herolabel','#efc35b','#efc35b']
];
let palettePrefs={};try{const p=JSON.parse(localStorage.getItem(paletteKey)||'{}');if(p&&typeof p==='object'&&!Array.isArray(p))palettePrefs=p;}catch{}
function colorValue(field,mode=effectiveAppearance()){const value=palettePrefs[mode]?.[field[0]];return /^#[0-9a-f]{6}$/i.test(value||'')?value:field[mode==='dark'?4:3];}
function paintPalette(){
 const style=document.documentElement.style;
 for(const field of paletteFields)style.setProperty(field[2],colorValue(field));
 style.setProperty('--sur',style.getPropertyValue('--paper'));style.setProperty('--mut',style.getPropertyValue('--sub'));
 document.querySelectorAll('[data-palette]').forEach(input=>{const field=paletteFields.find(f=>f[0]===input.dataset.palette);if(field)input.value=colorValue(field);});
 const mode=document.getElementById('palette-mode');if(mode)mode.textContent=effectiveAppearance()==='dark'?'ダークの配色':'ライトの配色';
}
function savePalette(){try{localStorage.setItem(paletteKey,JSON.stringify(palettePrefs));return true;}catch{document.getElementById('palette-result').textContent='保存できませんでした。端末の保存容量・設定を確認してください。';return false;}}
function renderPaletteSettings(){
 const panel=document.createElement('section');panel.className='workspace-setting';panel.innerHTML=`<h2>配色</h2><p><b id="palette-mode"></b>を編集。変更はすぐ反映され、この端末に保存します。ライトとダークは別々に設定できます。</p><details open><summary>線・見出し・数字</summary>${paletteFields.slice(0,11).map(colorRow).join('')}</details><details><summary>背景・文字</summary>${paletteFields.slice(11).map(colorRow).join('')}</details><article class="card company-card palette-preview"><small>配色のプレビュー</small><p>銘柄カードの本文</p><div class="score">3か月 <b>6</b> / 12か月 <b>7</b></div><span class="pill">テーマ</span></article><button class="action" id="palette-reset">このモードの配色を標準に戻す</button><p id="palette-result" role="status"></p>`;
 app.append(panel);paintPalette();
 panel.querySelectorAll('[data-palette]').forEach(input=>input.addEventListener('input',()=>{const mode=effectiveAppearance();palettePrefs[mode]={...palettePrefs[mode],[input.dataset.palette]:input.value};paintAppearance();if(savePalette())document.getElementById('palette-result').textContent='保存しました。';}));
 document.getElementById('palette-reset').onclick=()=>{delete palettePrefs[effectiveAppearance()];paintAppearance();if(savePalette())document.getElementById('palette-result').textContent='標準の配色に戻しました。';};
 function colorRow(f){return `<label class="palette-row"><span>${esc(f[1])}</span><input type="color" data-palette="${f[0]}" aria-label="${esc(f[1])}" value="${colorValue(f)}"></label>`;}
}
function paintAppearance(){
 const resolved=effectiveAppearance();document.documentElement.dataset.theme=resolved;
 paintPalette();
 document.documentElement.style.colorScheme=resolved;
 document.querySelector('meta[name=theme-color]')?.setAttribute('content',document.documentElement.style.getPropertyValue('--bg'));
 try{localStorage.setItem('invnote-workspace-resolved-theme',resolved);}catch{}
 document.querySelector('meta[name=color-scheme]')?.setAttribute('content',resolved);
 for(const f of Object.values(frames))f.contentWindow?.postMessage({type:'workspace:theme',theme:resolved},location.origin);
 const button=document.getElementById('workspace-theme');if(button){button.setAttribute('aria-label',resolved==='dark'?'ライトモードにする':'ダークモードにする');button.setAttribute('aria-pressed',String(resolved==='dark'));}
 document.querySelectorAll('[data-appearance]').forEach(b=>b.setAttribute('aria-pressed',String(b.dataset.appearance===(appearanceMode||'system'))));
}
function setAppearance(mode){appearanceMode=mode;try{localStorage.setItem('invnote-workspace-appearance',mode)}catch{status.textContent='配色を保存できませんでした。';}paintAppearance();}
systemAppearance.addEventListener('change',()=>{if(appearanceMode==='system')paintAppearance()});
// Resume checks are event-driven, not a polling loop. Never open registration automatically.
let resumeSyncAttempt=0;
function resumeWorkspaceSync(){
 const now=Date.now();
 if(document.hidden||navigator.onLine===false||!invReady||invLocked||newsArrival==='loading'||syncPending)return;
 if(now-Math.max(syncTime,resumeSyncAttempt)<60000)return;
 resumeSyncAttempt=now;syncWorkspace(true);
}
document.addEventListener('visibilitychange',resumeWorkspaceSync);
window.addEventListener('pageshow',e=>{if(e.persisted)resumeWorkspaceSync();});
window.addEventListener('online',resumeWorkspaceSync);
window.addEventListener('focus',resumeWorkspaceSync);
function syncWorkspace(quiet=false){
 const b=document.getElementById('workspace-sync');
 if(!invReady){
  if(invLocked){status.textContent='この画面では端末登録を確認できません。引き継ぎコードで登録してください。';openTransferDialog();return;}
  syncPending=true;b.disabled=true;status.textContent='データ画面の読み込み後に同期します…';
  frames.inv?.contentWindow.postMessage({type:'workspace:refresh'},location.origin);
  clearTimeout(syncTimer);syncTimer=setTimeout(()=>{syncPending=false;b.disabled=false;status.textContent='データ画面を読み込めませんでした。画面を再読み込みしてください。';},15000);return;
 }
 syncPending=false;
 b.disabled=true;status.textContent='同期中…';frames.inv.contentWindow.postMessage({type:'workspace:sync',quiet:quiet===true},location.origin);
 clearTimeout(syncTimer);syncTimer=setTimeout(()=>{b.disabled=false;status.textContent='記事を取得中です。通信状況により時間がかかるため、アプリを開いたままお待ちください。';},45000);
}
const initialData=JSON.parse(JSON.stringify(D));
function validBundle(d){
 if(d?.usResearch!==undefined){
  const u=d.usResearch, codes=new Set(), day=s=>typeof s==='string'&&/^\d{4}-\d\d-\d\d$/.test(s);
  const scale=(n,max)=>Number.isInteger(n)&&n>0&&n<=max;
  if(u?.schema!==1||!Array.isArray(u.rows)||!u.rows.length||!day(u.asOf))return false;
  if(u.daily&&(!day(u.daily.session)||typeof u.daily.checked!=='string'||!day(u.daily.checked.slice(0,10))))return false;
  for(const r of u.rows){
   if(u.daily&&(!r?.live||!Array.isArray(r.pending)||!r.pending.every(s=>typeof s==='string')))return false;
   if(r?.live){
    const a=r.live;
    if((a.day&&(!day(a.day)||!/^https:\/\/finance\.yahoo\.com\/quote\//.test(a.url)))||
       (a.end&&(!day(a.end)||!/^https:\/\/stockanalysis\.com\/stocks\//.test(a.quarterUrl)))||
       (a.firstPass&&typeof a.detected!=='string'))return false;
   }
   if(!r||!(/^[A-Z][A-Z0-9.-]{0,11}$/).test(r.code)||codes.has(r.code)||!scale(r.depth,5)||!day(r.date)||!day(r.depthDate))return false;
   codes.add(r.code);
   if(!['name','sector','task','priceDate','aliases'].every(k=>typeof r[k]==='string')||!Number.isFinite(r.price)||r.price<=0)return false;
   if(![r.links,r.reports].every(v=>Array.isArray(v)&&v.every(p=>Array.isArray(p)&&p.length===2&&p.every(s=>typeof s==='string'))))return false;
   if(!r.links.every(p=>/^https:\/\/[^\s<>]+$/.test(p[1]))||(r.nextDate!=null&&!day(r.nextDate)))return false;
   if(r.axes||r.values){
    if(!Array.isArray(r.axes)||r.axes.length!==6||!r.axes.every(v=>scale(v,5)))return false;
    if(r.values==null){if(!r.valuePending)return false;}
    else if(!Array.isArray(r.values)||r.values.length!==3||!r.values.every((v,i,a)=>Number.isFinite(v)&&v>=0&&(!i||v>=a[i-1])))return false;
   }
   if(r.short!=null||r.long!=null){if(!scale(r.short,10)||!scale(r.long,10)||!day(r.ratingDate))return false;}
   if(r.screen&&(!Array.isArray(r.screen.rev)||!Array.isArray(r.screen.period)||r.screen.k!==r.code))return false;
   if(r.screen?.score!=null&&(!Number.isFinite(r.screen.score)||r.screen.score<0||r.screen.score>100||!Array.isArray(r.screen.factors)||r.screen.factors.length!==5))return false;
  }
 }
 if(d?.portfolioProposal!=null&&!validPortfolioProposal(d.portfolioProposal))return false;
 if(d?.buy50Lab!==undefined){
  const l=d.buy50Lab,arr=a=>Array.isArray(a)&&a.length===5&&a.every(Number.isFinite);
  if(l?.schema!==1||!l.names||l.asOf!==d.purchaseCompanyQuotes?.date||!Array.isArray(l.runs)||!arr(l.study?.weights)||!Array.isArray(l.study.missingFinancialDays))return false;
  for(const h of [63,126,252]){
   const v=l.study.horizons?.[h];
   if(!v?.stocks||![v.train,v.test].every(x=>arr(x?.edge)&&arr(x.wins)&&arr(x.topMissing)&&arr(x.topN)))return false;
   if(!Object.values(v.stocks).every(r=>Array.isArray(r)&&arr(r[2])&&arr(r[3])))return false;
  }
  for(const r of l.runs){
   if(!r||!['legacy','score','evidence-min3-v1','score23-evidence-min3-v1'].includes(r.policy)||typeof r.captured!=='string'||!Number.isInteger(r.age)||!r.results||!/^[a-f0-9]{64}$/.test(r.id))return false;
   if(r.members&&!Array.isArray(r.members)||r.curve&&(!Array.isArray(r.curve)||!r.curve.every(p=>Array.isArray(p)&&p.length===2)))return false;
   if(r.members&&!r.members.every(p=>Array.isArray(p)&&Number.isInteger(p[1])&&(p[2]===null||Number.isInteger(p[2]))))return false;
   if(!Object.values(r.results).every(x=>x&&(!r.members||Array.isArray(x.returns)&&r.members.length===x.returns.length)&&(!x.blend||arr(x.blend))))return false;
  }
 }
 if(d?.purchaseCompanyHistory!==undefined){
  const h=d.purchaseCompanyHistory,valid=s=>s&&typeof s.capturedAt==='string'&&Number.isFinite(Date.parse(s.capturedAt))&&typeof s.fingerprint==='string'&&s.fingerprint.length===64&&Array.isArray(s.rows)&&s.rows.length<=1000&&new Set(s.rows.map(r=>r.code)).size===s.rows.length&&s.rows.every(r=>r&&/^[0-9A-Z]{4,5}$/.test(r.code)&&(r.rank===null||(Number.isInteger(r.rank)&&r.rank>0))&&(r.price===null||(Number.isFinite(r.price)&&r.price>0)));
  if(!h||h.schema!==1||!valid(h.current)||(h.previous!==null&&!valid(h.previous)))return false;
 }
 if(d?.operationsStatus!==undefined){
  const s=d.operationsStatus;
  if(!s||s.schema!==1||!Number.isFinite(Date.parse(s.observedAt))||!Array.isArray(s.jobs)||s.jobs.length>50||!s.jobs.every(j=>j&&['frequency','time','label','note','status','engine'].every(k=>typeof j[k]==='string')))return false;
  const r=s.buy50Review;
  const v=s.volumeDiscovery;
  if(v!=null){
   if(v.schema!==1||!/^\d{4}-\d{2}-\d{2}$/.test(v.asOf)||!Number.isFinite(Date.parse(v.generatedAt))||!['complete','partial'].includes(v.status)||!v.quality||!Array.isArray(v.signals)||v.signals.length>6000)return false;
   if(!['trend20','quiet2'].every(k=>v.quality[k]&&Object.values(v.quality[k]).every(n=>Number.isInteger(n)&&n>=0)))return false;
   if(!v.signals.every(x=>x&&/^[0-9A-Z]{4}$/.test(x.code)&&typeof x.name==='string'&&Array.isArray(x.labels)&&x.labels.length>0&&x.labels.every(k=>['trend20','quiet2'].includes(k)&&x.metrics?.[k]&&Object.values(x.metrics[k]).every(n=>Array.isArray(n)?n.every(Number.isFinite):Number.isFinite(n)))&&Number.isFinite(x.return2dPct)&&x.event&&['earnings_related','other_event','no_event_found','unchecked'].includes(x.event.kind)&&Array.isArray(x.event.events)&&x.event.events.every(e=>e&&['title','source','published','time','reactionSession'].every(k=>typeof e[k]==='string'))))return false;
   if(!Array.isArray(v.followups)||!v.followups.every(x=>x&&typeof x.code==='string'&&typeof x.signalDate==='string'&&Number.isInteger(x.observedSessions)&&['sustained','faded','pending'].includes(x.state)&&(x.ratio===null||Number.isFinite(x.ratio))))return false;
  }
  if(r!=null&&(r.schema!==1||!Number.isInteger(r.total)||r.total<0||!Number.isInteger(r.completed)||r.completed<0||r.completed>r.total||!Array.isArray(r.tasks)||r.tasks.length>20000||!r.tasks.every(t=>t&&typeof t.code==='string'&&typeof t.name==='string'&&['pending','running','deferred','complete'].includes(t.status)&&(t.dueAt===null||Number.isFinite(Date.parse(t.dueAt))))))return false;
 }
 if(d?.companyEvaluations!==undefined){
  const object=x=>x&&typeof x==='object'&&!Array.isArray(x);
  const text=x=>typeof x==='string'&&!!x.trim();
  const day=x=>typeof x==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(x)&&Number.isFinite(Date.parse(x))&&new Date(x).toISOString().slice(0,10)===x;
  const fields=['cash','finance','earnings','business','growth','allocation'];
  const evidence=d.companyEvaluations;
  if(!object(evidence)||evidence.schema!==1||!object(evidence.companies))return false;
  for(const [code,value] of Object.entries(evidence.companies)){
   if(!/^\d[0-9A-Z]{3}$/.test(code)||!Object.hasOwn(d.notes||{},code)||!object(value)||!day(value.asOf)||!object(value.axes))return false;
   if(!Array.isArray(value.sources)||!value.sources.length||!value.sources.every(text))return false;
   if(!Object.entries(value.axes).every(([key,axis])=>fields.includes(key)&&object(axis)&&Number.isInteger(axis.score)&&axis.score>=1&&axis.score<=5&&text(axis.reason)))return false;
   if(value.missing!==undefined&&(!object(value.missing)||!Object.entries(value.missing).every(([key,reason])=>fields.includes(key)&&!Object.hasOwn(value.axes,key)&&text(reason))))return false;
  }
 }
 for(const [key,quoteKey] of [['purchasePilot','purchasePilotQuotes'],['purchaseTop','purchaseTopQuotes'],['purchaseCompany','purchaseCompanyQuotes']]){
  const p=d?.[key],q=d?.[quoteKey],original=key==='purchasePilot';
  if(p===undefined&&q===undefined)continue;
  const object=x=>x&&typeof x==='object'&&!Array.isArray(x);
  const text=x=>typeof x==='string'&&!!x.trim();
  const day=x=>typeof x==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(x)&&Number.isFinite(Date.parse(x))&&new Date(x).toISOString().slice(0,10)===x;
  const label=x=>object(x)&&['high','medium','low'].includes(x.level)&&text(x.reason);
  const band=x=>Array.isArray(x)&&x.length===2&&x.every(v=>Number.isFinite(v)&&v>0)&&x[0]<=x[1];
  if(!object(p)||p.schema!==1||p.horizonMonths!==12||(original&&!day(p.reviewedOn))||!Array.isArray(p.companies)||(original&&!p.companies.length)||p.companies.length>500)return false;
  if(p.method!==undefined&&(key!=='purchaseCompany'||p.method!=='calendar-upside-v1'||!object(p.earningsPeriod)))return false;
  const codes=new Set();
  for(const r of p.companies){
   if(!object(r)||!/^\d[0-9A-Z]{3}$/.test(r.code||'')||codes.has(r.code)||!Object.hasOwn(d.notes||{},r.code)||!text(r.name))return false;
   if(key!=='purchaseCompany'&&[r.quality,r.growth].some(x=>original||x!==null ? !label(x) : false))return false;
   if((original||r.watch!==undefined)&&!text(r.watch))return false;
   if((original||r.source!==undefined)&&(!object(r.source)||!text(r.source.path)||!day(r.source.date)))return false;
   if(r.comparisonReview!==undefined){
    const x=r.comparisonReview,b=x?.basis,m=x?.metrics,c=x?.companyBasis;
    if(key!=='purchaseCompany'||!object(x)||!day(x.reviewedOn)||!text(x.source)||!object(b)||!day(b.assessment_date)||!day(b.baseline_price_date)||!Number.isFinite(b.baseline_close)||b.baseline_close<=0||![b.short_3m,b.long_12m].every(v=>Number.isInteger(v)&&v>=1&&v<=10)||![b.short_reason,b.long_reason].every(text))return false;
    if(!object(c)||!day(c.asOf)||!object(c.axes)||!['cash','finance','earnings','business','growth','allocation'].every(k=>object(c.axes[k])&&Number.isInteger(c.axes[k].score)&&c.axes[k].score>=1&&c.axes[k].score<=5&&text(c.axes[k].reason)))return false;
    if(!object(m)||!day(m.price_date)||m.price_date!==b.baseline_price_date||m.price!==b.baseline_close||!band(m.normal)||!band(m.weak)||(m.sustainedQuality!==undefined&&!band(m.sustainedQuality)))return false;
    for(const k of ['company_eps','bps','annual_dividend','remaining_fy_dividend'])if(m[k]!==undefined&&!Number.isFinite(m[k]))return false;
    if(m.bps_date!==undefined&&!day(m.bps_date))return false;
   }
   codes.add(r.code);
   if(r.evidenceReview!==undefined){
    const e=r.evidenceReview;
    if(key!=='purchaseCompany'||!object(e)||e.schema!==1||e.method!=='buy50-evidence-v1'||e.code!==r.code||!day(e.reviewedOn)||!object(e.modelBasis)||!object(e.modelBasis.common)||!Array.isArray(e.sources)||!e.sources.length||!e.sources.every(text))return false;
    if(!['earnings','per'].every(k=>object(e[k])&&Number.isInteger(e[k].score)&&e[k].score>=1&&e[k].score<=5&&['reason','missing','next'].every(t=>text(e[k][t]))))return false;
   }
   if(r.diagnosis!==undefined){
    const z=r.diagnosis,fields=['alpha_now','alpha_history','growth','dividend','earnings','structural','correlation','safety','profitability','size','risk','summary'];
    if(key!=='purchaseCompany'||!object(z)||z.schema!==1||z.method!=='diagnosis-pilot-v1'||z.code!==r.code||!day(z.asOf)||(z.priceDate!==null&&!day(z.priceDate))||!day(z.periodStart)||!day(z.periodEnd)||!day(z.financialDate)||!object(z.items)||Object.keys(z.items).length!==12||!fields.every(k=>object(z.items[k])&&['〇','△','✕','－'].includes(z.items[k].grade)&&text(z.items[k].label)&&text(z.items[k].detail)))return false;
    if(!Array.isArray(z.sources)||!z.sources.every(text)||z.forecast10y!==null||z.items.summary.value!==null||!object(z.valueTrap)||![true,false,null].includes(z.valueTrap.flag))return false;
    const risk=z.items.risk.value;
    if(!object(risk)||!['count','checked','unknown','notApplicable'].every(k=>Number.isInteger(risk[k])&&risk[k]>=0)||risk.checked+risk.unknown+risk.notApplicable!==12||!Array.isArray(risk.checks)||risk.checks.length!==12||!risk.checks.every(x=>object(x)&&text(x.label)&&text(x.detail)&&['checked','unknown','not_applicable'].includes(x.status)&&[true,false,null].includes(x.hit)))return false;
    if(new Set(risk.checks.map(x=>x.key)).size!==12||risk.checked!==risk.checks.filter(x=>x.status==='checked').length||risk.unknown!==risk.checks.filter(x=>x.status==='unknown').length||risk.count!==risk.checks.filter(x=>x.hit===true).length||!risk.checks.every(x=>x.status==='checked'?typeof x.hit==='boolean':x.hit===null))return false;
   }
   if(p.method==='calendar-upside-v1'){
    const v=r.commonValuation,c=v?.common;
    if(r.valuation!==null||!day(p.earningsPeriod.start)||!day(p.earningsPeriod.end))return false;
    if(v!==null){
     if(!object(v)||!object(c)||!day(v.asOf)||!day(v.priceBasisDate)||!band(v.normal)||!band(v.weak)||!Number.isFinite(v.normalMid)||!band(c.eps)||!band(c.per)||c.period?.start!==p.earningsPeriod.start||c.period?.end!==p.earningsPeriod.end)return false;
     if(typeof c.eligible!=='boolean'||(!c.eligible&&!text(c.excludeReason))||!text(c.perReason)||!text(c.earningsSource)||!text(c.risks)||c.stress?.epsDecline!==.2||c.stress?.perDecline!==.2)return false;
     if(!Array.isArray(c.flags)||!c.flags.every(text)||!Array.isArray(c.perSources)||!c.perSources.every(text)||!Array.isArray(c.normalization)||!c.normalization.every(x=>text(x)||object(x)))return false;
     if(!Array.isArray(c.peers)||!c.peers.every(x=>object(x)&&text(x.code)&&(x.current_per===null||(Number.isFinite(x.current_per)&&x.current_per>0)))||!Array.isArray(c.bridge)||!c.bridge.length||!c.bridge.every(x=>day(x.fiscal_end)&&band(x.eps)&&Number.isFinite(x.calendar_weight)&&x.calendar_weight>0&&text(x.kind)&&text(x.source)))return false;
    }
   }
   const v=r.valuation;
   if(v!==null&&(!object(v)||!day(v.asOf)||(v.priceBasisDate!==undefined&&(!day(v.priceBasisDate)||v.priceBasisDate>v.asOf))||!text(v.period)||!text(v.reason)||!band(v.normal)||!band(v.weak)||v.weak[0]>v.normal[0]||v.weak[1]>v.normal[1]))return false;
  }
  if(!object(q)||q.provider!=='J-Quants'||!object(q.rows)||!Array.isArray(q.sessions))return false;
  if(q.date===null){if(q.calendarThrough!==null||q.sessions.length||Object.keys(q.rows).length)return false;}
  else if(!day(q.date)||!day(q.calendarThrough)||q.date>q.calendarThrough||!q.sessions.includes(q.date)||!q.sessions.every((s,i)=>day(s)&&s<=q.calendarThrough&&(!i||s>q.sessions[i-1]))||!/^[a-f0-9]{64}$/.test(q.panelSha256||''))return false;
  for(const [code,r] of Object.entries(q.rows)){
   if(!codes.has(code)||!object(r)||r.date!==q.date||!Number.isFinite(r.close)||r.close<=0||!['ok','basis_unverified','corporate_action'].includes(r.valuationCheck))return false;
  }
 }
 if(d?.demandMaps?.foresight!==undefined){
  const f=d.demandMaps.foresight,obj=x=>x&&typeof x==='object'&&!Array.isArray(x),txt=x=>typeof x==='string'&&!!x.trim();
  const day=x=>typeof x==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(x)&&Number.isFinite(Date.parse(x))&&new Date(x).toISOString().slice(0,10)===x;
  const texts=x=>Array.isArray(x)&&x.every(txt),url=x=>typeof x==='string'&&/^https:\/\/[^\s/@?#]+(?:[/?#]|$)/.test(x);
  const states=['accounted_for','unclassified'],ids=new Set();
  if(!obj(f)||f.schema!==1||!day(f.asOf)||!states.includes(f.classificationStatus)||!Array.isArray(f.entries)||!Array.isArray(f.leads))return false;
  const lead=x=>obj(x)&&txt(x.id)&&txt(x.title)&&day(x.savedDate)&&day(x.firstSeenOn)&&x.savedDate<=f.asOf&&x.firstSeenOn<=f.asOf&&texts(x.themeIds)&&Array.isArray(x.sourceUrls)&&x.sourceUrls.length>0&&x.sourceUrls.every(url)&&x.status==='unreviewed'&&x.direction==='unknown';
  for(const r of f.entries){
   if(!obj(r)||!/^[a-z0-9-]+$/.test(r.id||'')||ids.has(r.id)||!['hypothesis','policy','pilot','commercial','earnings','paused','rejected'].includes(r.stage))return false;
   ids.add(r.id);
   if(!['title','sector','horizon','thesis','whyNow','bottleneck','earningsGate','expectations','change','researchStatus'].every(k=>txt(r[k]))||!day(r.reviewedOn)||r.reviewedOn>f.asOf||!day(r.nextReviewOn)||r.nextReviewOn<=r.reviewedOn||!states.includes(r.classificationStatus))return false;
   if(!['chain','risks','nextChecks'].every(k=>texts(r[k])&&r[k].length)||!Array.isArray(r.sources)||!r.sources.length||!Array.isArray(r.claims)||!r.claims.length||!Array.isArray(r.indicators)||!r.indicators.length||!Array.isArray(r.companies)||!Array.isArray(r.recentLeads)||!r.recentLeads.every(lead)||!Array.isArray(r.volumeLeads))return false;
   const refs=new Set();
   for(const s of r.sources){if(!obj(s)||!txt(s.id)||refs.has(s.id)||!txt(s.publisher)||!url(s.url)||!day(s.publishedOn)||!day(s.checkedOn)||s.publishedOn>s.checkedOn||s.checkedOn>r.reviewedOn||!txt(s.readScope))return false;refs.add(s.id);}
   if(!r.claims.every(c=>obj(c)&&txt(c.text)&&['fact','hypothesis','attributed_forecast','non_prediction'].includes(c.kind)&&texts(c.sourceIds)&&c.sourceIds.length&&c.sourceIds.every(id=>refs.has(id))))return false;
   if(!r.indicators.every(i=>obj(i)&&['metric','positive','negative','nextCheck'].every(k=>txt(i[k]))&&refs.has(i.sourceId)))return false;
   if(!r.companies.every(c=>obj(c)&&/^[0-9A-Z]{4,5}$/.test(c.code||'')&&txt(c.role)&&txt(c.check)&&c.status==='relation_candidate'&&day(c.basisDate)))return false;
   if(r.catalystDate!==undefined&&(!day(r.catalystDate)||!refs.has(r.catalystSourceId)))return false;
   if(r.marketObservation!==null&&(!obj(r.marketObservation)||!day(r.marketObservation.asOf)||r.marketObservation.asOf>f.asOf||!txt(r.marketObservation.scope)||!['excess20Pct','excess60Pct','breadth20'].every(k=>r.marketObservation[k]===null||Number.isFinite(r.marketObservation[k]))))return false;
   if(!r.volumeLeads.every(v=>obj(v)&&/^[0-9A-Z]{4,5}$/.test(v.code||'')&&day(v.asOf)&&v.asOf<=f.asOf&&Array.isArray(v.labels)&&v.labels.every(x=>['trend20','quiet2'].includes(x))&&txt(v.eventKind)))return false;
  }
  if(!f.leads.every(x=>lead(x)&&x.themeIds.every(id=>ids.has(id))))return false;
  if(f.eventResearch!==undefined){
   const x=f.eventResearch,paths=a=>Array.isArray(a)&&a.every(p=>obj(p)&&txt(p.stage)&&txt(p.question));
   if(!obj(x)||x.schema!==1||!day(x.asOf)||x.asOf>f.asOf||!Array.isArray(x.events)||!Array.isArray(x.playbooks)||!x.playbooks.every(p=>obj(p)&&txt(p.title)&&paths(p.paths))||!txt(x.scope))return false;
   const seen=new Set();
   for(const e of x.events){
    if(!obj(e)||!/^event-[a-f0-9]{20}$/.test(e.id||'')||seen.has(e.id)||!txt(e.title)||!day(e.newsDate)||e.newsDate>x.asOf||!day(e.firstSeenOn)||e.firstSeenOn>x.asOf||(e.eventDate!==null&&!day(e.eventDate))||!['pending','triaged','deepened','deferred','dismissed','merged'].includes(e.state))return false;
    seen.add(e.id);
    if(!paths(e.paths)||!texts(e.questions)||!texts(e.triggerExcerpts)||!texts(e.affectedCodes)||!e.affectedCodes.every(c=>/^[0-9A-Z]{4,5}$/.test(c))||!Array.isArray(e.sourceUrls)||!e.sourceUrls.length||!e.sourceUrls.every(url)||!Array.isArray(e.companies)||!e.companies.every(c=>obj(c)&&/^[0-9A-Z]{4,5}$/.test(c.code||'')&&txt(c.name)&&txt(c.role)&&c.status==='relation_candidate'))return false;
    if(e.review!==null){
     const r=e.review;
     if(!obj(r)||r.eventId!==e.id||r.inputHash!==e.inputHash||!day(r.reviewedOn)||r.reviewedOn>x.asOf||!day(r.nextReviewOn)||r.nextReviewOn<=r.reviewedOn||!['summary','eventAssessment','nearTerm','demandPath','profitConditions','counterevidence','priceAssessment'].every(k=>txt(r[k]))||!texts(r.nextChecks))return false;
     if(!Array.isArray(r.companyFindings)||!r.companyFindings.every(c=>obj(c)&&/^[0-9A-Z]{4,5}$/.test(c.code||'')&&txt(c.conclusion)&&txt(c.next))||!Array.isArray(r.sources)||!r.sources.length||!r.sources.every(s=>obj(s)&&url(s.url)&&day(s.checkedOn)&&txt(s.readScope)))return false;
    }
   }
  }
 }
 if(d?.demandMaps?.sectors!==undefined){
  const p=d.demandMaps,object=x=>x&&typeof x==='object'&&!Array.isArray(x),text=x=>typeof x==='string'&&!!x.trim();
  const day=x=>typeof x==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(x)&&x.slice(0,4)!=='0000'&&Number.isFinite(Date.parse(x+'T00:00:00.000Z'))&&new Date(x+'T00:00:00.000Z').toISOString().slice(0,10)===x;
  if(p.taxonomyVersion!==1||!Array.isArray(p.sectors)||!p.sectors.length||!Array.isArray(p.maps)||!object(d.notes)||!day(p.updated))return false;
  const ids=new Set(),used=new Set(),mapIds=new Set();
  for(const s of p.sectors){
   if(!object(s)||!['id','title','description'].every(k=>text(s[k]))||ids.has(s.id))return false;
   ids.add(s.id);
  }
  for(const m of p.maps){
   if(!object(m)||!text(m.id)||mapIds.has(m.id)||!Array.isArray(m.branches))return false;
   mapIds.add(m.id);const branchIds=new Set();
   for(const b of m.branches){
    if(!object(b)||!text(b.id)||branchIds.has(b.id)||!Array.isArray(b.sectorIds)||!b.sectorIds.length||new Set(b.sectorIds).size!==b.sectorIds.length||!b.sectorIds.every(id=>ids.has(id)))return false;
    branchIds.add(b.id);b.sectorIds.forEach(id=>used.add(id));
    if(!Array.isArray(b.codes)||!b.codes.every(c=>typeof c==='string'&&Object.hasOwn(d.notes,c)))return false;
    if(b.researchDates!==undefined){
     const codes=new Set(b.codes),sameCodes=x=>object(x)&&Object.keys(x).length===codes.size&&Object.keys(x).every(c=>codes.has(c));
     if(!sameCodes(b.researchDates)||!sameCodes(b.researchRecords)||!Object.values(b.researchDates).every(x=>day(x)&&x<=p.updated)||!Object.values(b.researchRecords).every(text))return false;
     if(!Array.isArray(b.sources)||!b.sources.length||!b.sources.every(s=>typeof s==='string'&&/^https:\/\//.test(s)))return false;
    }
   }
  }
  if(used.size!==ids.size)return false;
 }
 if(d?.researchLibrary!==undefined){
  const l=d.researchLibrary,hash=x=>typeof x==='string'&&/^[a-f0-9]{64}$/.test(x),object=x=>x&&typeof x==='object'&&!Array.isArray(x);
  if(!object(l)||l.schema!==1||!object(l.documents)||!object(l.companies)||!object(l.archive))return false;
  const a=l.archive;
  if(a.encoding==='objects-v1'){
   if(!hash(a.revision)||!object(a.entries))return false;
   const ids=[...Object.keys(l.documents),...Object.keys(l.excerpts||{})];
   if(Object.keys(a.entries).length!==ids.length||ids.some(id=>!Object.hasOwn(a.entries,id)))return false;
   for(const ref of Object.values(a.entries))if(!object(ref)||!hash(ref.id)||!hash(ref.rawSha256)||!Number.isInteger(ref.bytes)||ref.bytes<0||ref.bytes>32000000||!Number.isInteger(ref.packedBytes)||ref.packedBytes<1||ref.packedBytes>3200000)return false;
  }else if(a.encoding!=='gzip-base64-json'||!Number.isInteger(a.bytes)||a.bytes<2||a.bytes>50000000||!hash(a.sha256)||typeof a.body!=='string'||a.body.length>20000000||!/^[A-Za-z0-9+/]+={0,2}$/.test(a.body))return false;
  for(const [id,x] of Object.entries(l.documents)){
   if(!/^[a-f0-9]{24}$/.test(id)||!object(x)||!['path','title','scope','format'].every(k=>typeof x[k]==='string')||!x.path.startsWith('research/method-lab/')||!hash(x.sourceSha256)||!hash(x.textSha256)||!Number.isInteger(x.bytes)||x.bytes<1||x.bytes>2000000||!Number.isInteger(x.characters)||x.characters<1)return false;
  }
  if(l.excerpts!==undefined){
   if(!object(l.excerpts))return false;
   for(const [id,x] of Object.entries(l.excerpts))if(!/^[a-f0-9]{24}$/.test(id)||!object(x)||!hash(x.textSha256)||!Number.isInteger(x.bytes)||x.bytes<0||x.bytes>2000000)return false;
  }
  for(const [code,x] of Object.entries(l.companies)){
   if(!/^[0-9A-Z]{4,5}$/.test(code)||!object(x)||!Array.isArray(x.documents)||!x.documents.every(id=>Object.hasOwn(l.documents,id))||new Set(x.documents).size!==x.documents.length||!object(x.earnings_dates))return false;
   for(const date of Object.values(x.earnings_dates))if(!object(date)||(date.date&&!/^\d{4}-\d{2}-\d{2}$/.test(date.date)))return false;
  }
 }
 if(d?.ratingContext!==undefined){
  const c=d.ratingContext;
  if(!c||c.schema!==1||!/^\d{4}-\d{2}-\d{2}$/.test(c.date)||!c.companies||typeof c.companies!=='object'||Array.isArray(c.companies))return false;
  for(const [code,p] of Object.entries(c.companies)){
   if(!/^[A-Z0-9][A-Z0-9.-]{0,11}$/.test(code)||!p||!['type','risk','regime','next'].every(k=>typeof p[k]==='string')||!Array.isArray(p.sources)||!p.sources.every(s=>typeof s==='string'))return false;
   if(p.review!==undefined){const r=p.review,b=r?.basis;
    if(!r||!['reason','resolve'].every(k=>typeof r[k]==='string')||!b||!['assessmentDate','priceDate','longReason'].every(k=>typeof b[k]==='string')||!Number.isFinite(b.close)||!['short','long'].every(k=>Number.isInteger(b[k])&&b[k]>=1&&b[k]<=10))return false;
   }
  }
  function validPriorityComparison(c){
   const day=x=>typeof x==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(x),text=x=>typeof x==='string'&&!!x.trim();
   const list=x=>Array.isArray(x)&&x.length>0&&x.every(text),code=x=>typeof x==='string'&&/^[A-Z0-9][A-Z0-9.-]{0,11}$/.test(x);
   const source=s=>s&&text(s.title)&&typeof s.url==='string'&&/^https:\/\/[^\s/@]+(?:[/:?#]|$)/.test(s.url)&&!/^https:\/\/[^/]*@/.test(s.url);
   if(!c||!['id','title','scope','summary','ratingSource'].every(k=>text(c[k]))||!day(c.date)||!day(c.priceDate)||c.priceDate>c.date||c.horizon!=='long'||!Number.isInteger(c.score)||c.score<1||c.score>10||!['method','reviewConditions','caveats'].every(k=>list(c[k])))return false;
   if(!Array.isArray(c.rows)||c.rows.length<2||c.rows.length>500||!Array.isArray(c.cohortCodes)||c.cohortCodes.length!==c.rows.length||!c.cohortCodes.every(code)||new Set(c.cohortCodes).size!==c.rows.length||new Set(c.rows.map(x=>x?.code)).size!==c.rows.length)return false;
   return c.rows.every((x,i)=>x&&x.rank===i+1&&code(x.code)&&c.cohortCodes.includes(x.code)&&['name','companyPeriod','profitBasis','valuation','rationale','tradeoff','evidenceLimit'].every(k=>text(x[k]))&&Number.isFinite(x.close)&&x.close>0&&x.currency==='JPY'&&x.priceDate===c.priceDate&&(x.companyEps===null||Number.isFinite(x.companyEps))&&(x.annualDividend===null||(Number.isFinite(x.annualDividend)&&x.annualDividend>=0))&&list(x.reviewConditions)&&Array.isArray(x.sources)&&x.sources.length>0&&x.sources.every(source)&&x.basis&&day(x.basis.assessmentDate)&&x.basis.assessmentDate<=c.date&&x.basis.long===c.score&&Number.isInteger(x.basis.short)&&x.basis.short>=1&&x.basis.short<=10);
  }
  if(c.priorityComparisons!==undefined){
   if(!Array.isArray(c.priorityComparisons)||new Set(c.priorityComparisons.map(x=>x?.id)).size!==c.priorityComparisons.length||!c.priorityComparisons.every(validPriorityComparison))return false;
  }
  if(c.comparisons!==undefined){
   const day=x=>typeof x==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(x),text=x=>typeof x==='string'&&!!x.trim();
   const list=x=>Array.isArray(x)&&x.length>0&&x.every(text),code=x=>typeof x==='string'&&/^[A-Z0-9][A-Z0-9.-]{0,11}$/.test(x),ids=new Set();
   if(!Array.isArray(c.comparisons))return false;
   for(const p of c.comparisons){
    if(!p||!['id','title','scope','summary'].every(k=>text(p[k]))||ids.has(p.id)||!day(p.date)||!day(p.priceDate)||p.priceDate>p.date||!['reasons','reviewConditions','caveats'].every(k=>list(p[k])))return false;
    if(!Array.isArray(p.companies)||p.companies.length!==2||new Set(p.companies.map(x=>x?.code)).size!==2)return false;
    if(!p.companies.every(x=>x&&code(x.code)&&text(x.name)&&Number.isFinite(x.close)&&x.close>0&&['JPY','USD','EUR','GBP','CHF','SEK'].includes(x.currency)&&x.priceDate===p.priceDate&&text(x.companyPeriod)&&(x.companyEps===null||Number.isFinite(x.companyEps))&&(x.annualDividend===null||(Number.isFinite(x.annualDividend)&&x.annualDividend>=0))&&x.basis&&day(x.basis.assessmentDate)&&x.basis.assessmentDate<=p.date&&['short','long'].every(k=>Number.isInteger(x.basis[k])&&x.basis[k]>=1&&x.basis[k]<=10)))return false;
    if(!p.companies.some(x=>x.code===p.preferredCode)||!Array.isArray(p.sources)||!p.sources.length||!p.sources.every(s=>s&&text(s.title)&&typeof s.url==='string'&&/^https:\/\/[^\s/@]+(?:[/:?#]|$)/.test(s.url)&&!/^https:\/\/[^/]*@/.test(s.url)))return false;
    ids.add(p.id);
   }
  }
 }
 if(d?.kiyoharaRanking!=null){
  const p=d.kiyoharaRanking;
  if(!p||!['date','priceDate','scope','caution'].every(k=>typeof p[k]==='string')||!Array.isArray(p.rows)||p.rows.length>20)return false;
  const codes=new Set();for(const x of p.rows){if(!x||!/^[0-9A-Z]{4,5}$/.test(x.code)||codes.has(x.code)||!['name','reason','detail','counter','next','evidence_confidence'].every(k=>typeof x[k]==='string')||![x.short_3m,x.long_12m].every(v=>v===null||(Number.isInteger(v)&&v>=1&&v<=10)))return false;codes.add(x.code);}
 }
 if(d?.purchaseRanking!=null){
  const p=d.purchaseRanking;
  if(!p||typeof p.date!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(p.date)||!['scope','caution'].every(k=>typeof p[k]==='string')||!Array.isArray(p.rows))return false;
  const codes=new Set();for(const row of p.rows){if(!row||!/^[0-9A-Z]{4,5}$/.test(row.code)||typeof row.reason!=='string'||codes.has(row.code))return false;codes.add(row.code);}
 }
 if(d?.crossMarketRanking!=null){
  const p=d.crossMarketRanking, day=x=>typeof x==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(x);
  if(!p||!day(p.date)||!day(p.priceDate)||!['scope','allocation'].every(k=>typeof p[k]==='string')||!Array.isArray(p.rows))return false;
  const codes=new Set();
  for(const row of p.rows){
   if(!row||typeof row.code!=='string'||!/^[A-Z0-9][A-Z0-9.-]{0,11}$/.test(row.code)||codes.has(row.code))return false;
   if(!['name','reason','valuation'].every(k=>typeof row[k]==='string')||!['JPY','USD','EUR','GBP','CHF','SEK'].includes(row.currency))return false;
   if(!Number.isFinite(row.close)||row.close<=0||![row.short,row.long].every(v=>Number.isInteger(v)&&v>=1&&v<=10))return false;
   if(row.priorRank!=null&&(!Number.isInteger(row.priorRank)||row.priorRank<1))return false;
   codes.add(row.code);
  }
 }
 if(d?.purchasePriority!==undefined){
  const p=d.purchasePriority, day=x=>typeof x==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(x);
  const band=x=>Array.isArray(x)&&x.length===2&&x.every(n=>Number.isFinite(n)&&n>0)&&x[0]<=x[1];
  const priceCases=v=>v&&['JPY','USD','EUR','GBP','CHF','SEK'].includes(v.currency)&&band(v.normal)&&band(v.weak);
  if(!p||!day(p.priceDate)||!p.rows||typeof p.rows!=='object'||Array.isArray(p.rows))return false;
  for(const [code,r] of Object.entries(p.rows)){
   if(!/^[A-Z0-9][A-Z0-9.-]{0,11}$/.test(code)||!r||!['buy','price','evidence'].includes(r.status))return false;
   if(!Number.isFinite(r.close)||r.close<=0||![r.short,r.long].every(n=>Number.isFinite(n)&&n>=1&&n<=10))return false;
   if(!['downside','upside','check'].every(k=>typeof r[k]==='string'&&r[k].trim()))return false;
   if(r.technical!==undefined&&(!r.technical||
    !['primary','secondary','confirmation','detail'].every(k=>typeof r.technical[k]==='string'&&r.technical[k].trim())))return false;
   if(r.priceCases!==undefined){
    if(!priceCases(r.priceCases))return false;
   }
  }
  if(p.referenceCases!==undefined){
   if(!p.referenceCases||typeof p.referenceCases!=='object'||Array.isArray(p.referenceCases))return false;
   for(const [code,r] of Object.entries(p.referenceCases)){
    if(!/^[0-9A-Z]{4,5}$/.test(code)||!priceCases(r)||!day(r.date)||
     !['normalDetail','weakDetail'].every(k=>typeof r[k]==='string'&&r[k].trim()))return false;
   }
  }
  if(p.valuationGaps!==undefined){
   if(!p.valuationGaps||typeof p.valuationGaps!=='object'||Array.isArray(p.valuationGaps))return false;
   for(const [code,reason] of Object.entries(p.valuationGaps)){
    if(!/^[A-Z0-9][A-Z0-9.-]{0,11}$/.test(code)||typeof reason!=='string'||!reason.trim())return false;
   }
  }
  if(p.technicals!==undefined){
   if(!p.technicals||typeof p.technicals!=='object'||Array.isArray(p.technicals))return false;
   for(const [code,t] of Object.entries(p.technicals)){
    if(!/^[A-Z0-9][A-Z0-9.-]{0,11}$/.test(code)||!t||!Number.isFinite(t.close)||t.close<=0||
     !['primary','secondary','confirmation','detail'].every(k=>typeof t[k]==='string'&&t[k].trim()))return false;
   }
  }
 }
 if(d?.companyProfiles!==undefined){
  const ps=d.companyProfiles,day=x=>typeof x==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(x),url=x=>typeof x==='string'&&/^https:\/\//.test(x);
  if(!ps||typeof ps!=='object'||Array.isArray(ps))return false;
  for(const [c,p] of Object.entries(ps)){
   if(!/^[0-9A-Z]{4,5}$/.test(c)||!p||typeof p.market!=='string'||typeof p.marketAsOf!=='string'||!url(p.marketSource))return false;
   if(p.marketCap!==null&&(!p.marketCap||!Number.isFinite(p.marketCap.oku)||p.marketCap.oku<=0||!day(p.marketCap.asOf)||typeof p.marketCap.basis!=='string'||!url(p.marketCap.source)))return false;
   if(!p.indices||!['nikkei225','topix','growth250'].every(k=>{const x=p.indices[k];return x&&[true,false,null].includes(x.member)&&typeof x.asOf==='string'&&typeof x.source==='string'&&(x.member===null||(day(x.asOf)&&url(x.source)));}))return false;
   if(p.demand!==undefined){
    const x=p.demand,groups=['digital','factory','consumer','ip','people','health','finance','infrastructure','transport','materials','software','electronics'];
    if(!x||x.schema!==1||!day(x.asOf)||!Array.isArray(x.groups)||x.groups.length<1||x.groups.length>3||new Set(x.groups).size!==x.groups.length||!x.groups.every(g=>groups.includes(g))||!['label','industry','reason'].every(k=>typeof x[k]==='string'&&x[k].trim().length>0)||x.label.length>40||!Array.isArray(x.sources)||!x.sources.length||!x.sources.every(s=>typeof s==='string'&&s.length>0))return false;
   }
  }
 }
 if(d?.researchProgress!==undefined){
  const p=d.researchProgress;
  if(!p||!p.companies||typeof p.companies!=='object'||Array.isArray(p.companies))return false;
  for(const [c,r] of Object.entries(p.companies)){
   if(!/^[0-9A-Z]{4,5}$/.test(c)||!r||r.code!==c||!(r.stars===null||(Number.isInteger(r.stars)&&r.stars>=1&&r.stars<=5)))return false;
   if(!['label','reason','assessed_on','record_basis','next_action'].every(k=>typeof r[k]==='string')||typeof r.needs_reassessment!=='boolean')return false;
   if(!Array.isArray(r.blocking_work)||!r.blocking_work.every(x=>typeof x==='string')||!Array.isArray(r.documents)||!Array.isArray(r.records))return false;
   if(r.stars===5&&(r.blocking_work.length||typeof r.completion_basis!=='string'||!r.completion_basis.trim()))return false;
   if(!r.documents.every(x=>x&&typeof x.id==='string'&&typeof x.status==='string'&&(x.evidence===undefined||(Array.isArray(x.evidence)&&x.evidence.every(s=>typeof s==='string')))))return false;
   if(!r.records.every(x=>x&&typeof x.path==='string'&&Array.isArray(x.coverage)&&x.coverage.every(z=>z&&typeof z.field==='string'&&typeof z.scope==='string')))return false;
   if(!r.records.every((x,i)=>x.excerpt_ref===undefined||
    (Number.isInteger(x.excerpt_ref)&&x.excerpt_ref>=0&&x.excerpt_ref<i&&x.excerpt===undefined&&
     ((typeof r.records[x.excerpt_ref]?.excerpt==='string'&&r.records[x.excerpt_ref].excerpt.length>0)||d.researchLibrary?.excerpts?.[r.records[x.excerpt_ref]?.excerpt_key]))))return false;
   if(!r.records.every(x=>x.excerpt_key===undefined||(x.excerpt===undefined&&d.researchLibrary?.excerpts?.[x.excerpt_key])))return false;
  }
 }
 if(d?.news!==undefined){
  if(!d.news||!Array.isArray(d.news.entries))return false;
  const ids=new Set();
  for(const n of d.news.entries){
   if(!n||!['id','date','category','headline','summary','caution','asOf'].every(k=>typeof n[k]==='string')||!/^\d{4}-\d{2}-\d{2}$/.test(n.date)||ids.has(n.id))return false;
   if(!['actions','body','codes'].every(k=>Array.isArray(n[k])&&n[k].every(x=>typeof x==='string'))||!n.codes.every(c=>/^[0-9A-Z]{4,5}$/.test(c)))return false;
   if(!Array.isArray(n.sources)||!n.sources.every(s=>s&&typeof s.title==='string'&&typeof s.url==='string'&&/^https:\/\//.test(s.url)))return false;
   ids.add(n.id);
  }
 }

 if(!d||!d.notes||typeof d.notes!=='object'||Array.isArray(d.notes)||!d.ratings||!Array.isArray(d.ratings.rows)||!d.coverage)return false;
 if(!['body_notes','registered','legacy_references'].every(k=>Number.isInteger(d.coverage[k])&&d.coverage[k]>=0))return false;
 if(!d.ratings.horizons?.['3m']||!d.ratings.horizons?.['12m']||!Array.isArray(d.ratings.evaluation_rules))return false;
 return Object.entries(d.notes).every(([c,n])=>/^[0-9A-Z]{4,5}$/.test(c)&&n&&['name','updated','summary','change','business','facts','hypothesis','counter','next','valuation','source_period','stage'].every(k=>typeof n[k]==='string')&&['themes','sources','related'].every(k=>Array.isArray(n[k])&&n[k].every(x=>typeof x==='string'))&&(n.introduction===undefined||(n.introduction&&typeof n.introduction.business==='string'&&typeof n.introduction.earnings==='string'&&Array.isArray(n.introduction.sources)&&n.introduction.sources.every(s=>typeof s==='string'&&/^https:\/\//.test(s)))))
 &&d.ratings.rows.every(r=>/^[0-9A-Z]{4,5}$/.test(r.code)&&[r.short_3m,r.long_12m].every(n=>typeof n==='number'&&n>=0&&n<=10));
}
function validPortfolioProposal(p){
 const text=x=>typeof x==='string'&&x.trim().length>0&&x.length<12000;
 const day=x=>typeof x==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(x);
 const weight=x=>Number.isFinite(x)&&x>=0&&x<=100;
 if(!p||![1,2].includes(p.schema)||!day(p.asOf)||!day(p.priceDate)||!text(p.title)||!text(p.method)||!text(p.scope)||!text(p.changeReason))return false;
 if(!Array.isArray(p.rows)||p.rows.length!==7||!weight(p.cashWeight)||!weight(p.previousCashWeight))return false;
 if(!Array.isArray(p.cautions)||!p.cautions.length||!p.cautions.every(text)||!Array.isArray(p.previousRows)||p.previousRows.length!==7)return false;
 const seen=new Set(),old=new Set();
 for(const r of p.rows){
  if(!r||!/^\d{4}$/.test(r.code)||seen.has(r.code)||!weight(r.weight)||r.weight<=0||!['name','demand','reason','watch'].every(k=>text(r[k])))return false;
  if(![r.price,r.fairValue].every(v=>Number.isFinite(v)&&v>0))return false;
  if(!['eps','per'].every(k=>Array.isArray(r[k])&&r[k].length===2&&r[k].every(v=>Number.isFinite(v)&&v>0)&&r[k][0]<=r[k][1]))return false;
  if(Math.abs(r.fairValue-((r.eps[0]+r.eps[1])/2)*((r.per[0]+r.per[1])/2))>0.01)return false;
  seen.add(r.code);
 }
 for(const r of p.previousRows){if(!r||!/^\d{4}$/.test(r.code)||old.has(r.code)||!text(r.name)||!text(r.reason)||!weight(r.weight)||r.weight<=0)return false;old.add(r.code);}
 if(p.schema===2){
  if(!day(p.rankAsOf)||!text(p.groupBasis)||!Array.isArray(p.groups)||p.groups.length!==7||!Array.isArray(p.alternatives)||!Array.isArray(p.revisionChanges)||!p.revisionChanges.length||!p.revisionChanges.every(text))return false;
  const candidates=new Map(p.rows.map(r=>[r.code,r]));
  for(const r of p.alternatives){
   if(!r||!/^\d{4}$/.test(r.code)||candidates.has(r.code)||!['name','demand','reason','watch'].every(k=>text(r[k]))||![r.price,r.fairValue].every(v=>Number.isFinite(v)&&v>0))return false;
   if(!['eps','per'].every(k=>Array.isArray(r[k])&&r[k].length===2&&r[k].every(v=>Number.isFinite(v)&&v>0)&&r[k][0]<=r[k][1]))return false;
   if(Math.abs(r.fairValue-((r.eps[0]+r.eps[1])/2)*((r.per[0]+r.per[1])/2))>0.01)return false;
   candidates.set(r.code,r);
  }
  if(![...candidates.values()].every(r=>Number.isInteger(r.buy50Rank)&&r.buy50Rank>0&&r.buy50Rank<=p.rankUniverse)||!Number.isInteger(p.rankUniverse)||p.rankUniverse<7)return false;
  const assigned=new Set(),ids=new Set();
  for(const g of p.groups){
   if(!g||!text(g.id)||ids.has(g.id)||!text(g.label)||!text(g.reason)||!weight(g.weight)||g.weight<=0||!Array.isArray(g.recommended)||g.recommended.length<1||!Array.isArray(g.reserves))return false;
   ids.add(g.id);
   for(const c of [...g.recommended,...g.reserves]){if(!candidates.has(c)||assigned.has(c))return false;assigned.add(c);}
   const representatives=p.rows.filter(r=>g.recommended.includes(r.code));
   if(representatives.length!==1||representatives[0].weight!==g.weight)return false;
   if(g.reserves.some(c=>p.rows.some(r=>r.code===c)))return false;
  }
  if(assigned.size!==candidates.size||Math.abs(p.groups.reduce((s,g)=>s+g.weight,0)+p.cashWeight-100)>1e-8)return false;
 }
 if(p.attributes!=null&&(p.schema!==2||!validPortfolioAttributes(p)))return false;
 return Math.abs(p.rows.reduce((s,r)=>s+r.weight,0)+p.cashWeight-100)<1e-8&&Math.abs(p.previousRows.reduce((s,r)=>s+r.weight,0)+p.previousCashWeight-100)<1e-8;
}
function portfolioProposalHTML(p){
 if(!validPortfolioProposal(p))return '<section class="workspace-setting"><h2>配分案は未同期です</h2><p>登録済みの保存先から研究データを同期すると表示されます。</p><button class="action" data-proposal-sync>今すぐ同期</button></section>';
 if(p.schema===2)return portfolioGroupedHTML(p);
 const num=n=>n.toLocaleString('ja-JP',{maximumFractionDigits:1}),pct=n=>(n>0?'＋':n<0?'−':'')+Math.abs(n).toFixed(1)+'％';
 const old=Object.fromEntries(p.previousRows.map(r=>[r.code,r]));
 const all=[...p.rows.map(r=>({...r,previous:old[r.code]?.weight||0,change:old[r.code]?.reason||r.reason})),...p.previousRows.filter(r=>!p.rows.some(n=>n.code===r.code)).map(r=>({...r,previous:r.weight,weight:0,change:r.reason}))];
 return `<section class="proposal-plan"><details class="ranking-options proposal-info"><summary>Info <small>基準日・配分の考え方</small></summary><span class="eyebrow">MODEL PORTFOLIO</span><h2>${esc(p.title)}</h2><p>案の作成 ${esc(p.asOf)} · 株価基準 ${esc(p.priceDate)}</p><p>${esc(p.scope)}</p></details><div class="proposal-totals"><div><small>株式 · ${p.rows.length}銘柄</small><strong>${num(100-p.cashWeight)}％</strong></div><div><small>現金</small><strong>${num(p.cashWeight)}％</strong></div></div><p class="muted">${esc(p.method)}</p><div class="proposal-list">${p.rows.map(r=>`<details class="proposal-company"><summary><span><b>${esc(r.name)} <span class="proposal-code">(${esc(r.code)})</span></b><small>${esc(r.code)} · ${esc(r.demand)}</small></span><strong>${num(r.weight)}<small>％</small></strong></summary><div class="proposal-price"><span>基準株価 <b>${num(r.price)}円</b></span><span>比較価値 <b>${num(Math.round(r.fairValue))}円</b></span><span>価格差 <b>${pct((r.fairValue/r.price-1)*100)}</b></span></div><div class="proposal-detail"><h3>選んだ理由</h3><p>${esc(r.reason)}</p><h3>確認する前提</h3><p>${esc(r.watch)}</p><p class="muted">2027暦年EPS ${r.eps.map(num).join('〜')}円 × 通常PER ${r.per.map(num).join('〜')}倍。比較価値はそれぞれの中央から計算。</p><a class="action" href="#company/${esc(r.code)}">会社の詳細</a></div></details>`).join('')}</div><details class="proposal-changes"><summary>前の案からの変更</summary><p>${esc(p.changeReason)}</p><div class="proposal-change-list">${all.map(r=>`<div><b>${esc(r.name)} <span class="proposal-code">(${esc(r.code)})</span></b><strong>${num(r.previous)}％ → ${num(r.weight)}％</strong><p>${esc(r.change)}</p></div>`).join('')}<div><b>現金</b><strong>${num(p.previousCashWeight)}％ → ${num(p.cashWeight)}％</strong><p>現値で評価余地のある候補へ5ポイントを配分。</p></div></div></details><details class="proposal-changes"><summary>この案の前提と注意点</summary><ul>${p.cautions.map(x=>`<li>${esc(x)}</li>`).join('')}</ul></details><p class="muted">価格と評価は作成時点の記録です。最新の比較は <a href="#ranking/candidates">Buy 50</a> へ。株価更新だけで配分案を変更することはありません。</p></section>`;
}
function allocationReviewHTML(p){
 if(!validPortfolioProposal(p)||p.schema!==2)return '';
 const data=currentCandidateData(),byCode=new Map(data.rows.map(row=>[row.code,row]));
 const items=[...p.rows,...p.alternatives];
 const lines=items.map(r=>{
  const current=byCode.get(r.code);
  const rank=!data.available?'価格確認待ち':!current?'対象外':current.rank==null?'算定保留':current.rank+'位';
  return `<a href="#company/${esc(r.code)}"><span>${esc(r.name)}</span><b>${rank}</b><small>${current?.rank!=null?boardMoney(current.quote.close,'JPY'):'—'}</small></a>`;
 }).join('');
 return `<section class="allocation-review"><b>配分案 · ${esc(p.asOf)}</b>
 <p>${esc(p.reviewNote||'配分の見直しは週次。下の順位は同期したデータで再計算します。')}</p>
 <details><summary>候補の現在地 · Buy 50 ${data.available?esc(data.date)+' 終値':'価格確認待ち'}</summary>
 ${lines}<p>次点を含む全候補。対象外は企業点23点以上の範囲外です。以下の配分案の株価・順位は作成時点の記録です。</p></details></section>`;
}
function portfolioProposalPage(){
 app.innerHTML=title('PORTFOLIO','セクター別の配分案','各枠から1社を選ぶ研究用の案です。')+allocationReviewHTML(D.portfolioProposal)+portfolioProposalHTML(D.portfolioProposal);
 app.querySelector('[data-proposal-sync]')?.addEventListener('click',syncWorkspace);
 bindPortfolioChart(D.portfolioProposal);
}

function validPortfolioAttributes(p){
 const a=p.attributes,t=x=>typeof x==='string'&&x.trim().length>0&&x.length<3000;
 const source=x=>x&&t(x.title)&&typeof x.url==='string'&&/^https:\/\/[^\s<>"']+$/.test(x.url);
 if(!a||a.schema!==1||a.status!=='qualitative_hypothesis'||!/^\d{4}-\d{2}-\d{2}$/.test(a.asOf)||!['note','cycleNote','priceNote','overlap','bankNote'].every(k=>t(a[k]))||!source(a.bankSource))return false;
 if(!Array.isArray(a.cycleLabels)||a.cycleLabels.length!==4||!a.cycleLabels.every(t)||!Array.isArray(a.buckets)||!a.buckets.length||a.buckets.length>12)return false;
 if(!a.buckets.every(b=>b&&t(b.id)&&t(b.label)))return false;
 const ids=new Set(a.buckets.map(b=>b.id)),codes=[...p.rows,...p.alternatives].map(r=>r.code);
 if(ids.size!==a.buckets.length||!a.profiles||typeof a.profiles!=='object'||Array.isArray(a.profiles)||Object.keys(a.profiles).length!==codes.length)return false;
 return codes.every(c=>{const r=a.profiles[c];return r&&ids.has(r.bucket)&&Array.isArray(r.tags)&&r.tags.length===2&&r.tags.every(t)&&['demand','cycle','fx','rates','driver','bank','evidence','limit'].every(k=>t(r[k]))&&Array.isArray(r.phases)&&r.phases.length===4&&r.phases.every(t)&&Array.isArray(r.sources)&&r.sources.length>0&&r.sources.length<=8&&r.sources.every(source);});
}
function portfolioAttributeWeights(p){
 // One selection per group; alternatives create a range and reserves never enter it.
 return p.attributes.buckets.map(b=>{
  let min=0,max=0;
  for(const g of p.groups){const matches=g.recommended.map(c=>p.attributes.profiles[c].bucket===b.id);if(matches.every(Boolean))min+=g.weight;if(matches.some(Boolean))max+=g.weight;}
  return {...b,min,max};
 });
}
// Display-only grouping of the already synced qualitative business attributes.
function portfolioChartData(p,mode='style'){
 const a=p.attributes;if(!a)return null;
 const style=[{id:'attack',label:'Cyclical / Growth',color:'attack'},{id:'defensive',label:'Defensive',color:'defensive'},{id:'market',label:'Market-linked',color:'market'}];
 const mapping={training:'attack',consumer:'attack',investment:'attack',defensive:'defensive',market:'market'};
 const groups=mode==='demand'?a.buckets.map((b,i)=>({...b,label:({training:'Corporate budgets',consumer:'Consumer & brands',defensive:'Healthcare',investment:'Capex & components',market:'Market activity'})[b.id]||'Other demand',color:'demand'+(i%6)})):style;
 const slices=[...groups.map(g=>({...g,value:0,companies:[]})),{id:'cash',label:'Cash',color:'cash',value:p.cashWeight,companies:[]},{id:'unknown',label:'Unclassified',color:'unknown',value:0,companies:[]}];
 for(const r of p.rows){
  const bucket=a.profiles[r.code]?.bucket,id=mode==='demand'?bucket:mapping[bucket];
  const slice=slices.find(s=>s.id===id)||slices.find(s=>s.id==='unknown');
  slice.value+=r.weight;slice.companies.push({code:r.code,name:r.name,weight:r.weight});
 }
 const get=id=>slices.find(s=>s.id===id)?.value||0;
 const stance=mode==='demand'?'Demand mix':get('unknown')>0?'Unclassified':get('attack')>50?'Offensive':get('defensive')+get('cash')>50?'Defensive':'Balanced';
 return {slices:slices.filter(s=>s.value>0),stance,attack:get('attack'),defensive:get('defensive'),cash:get('cash'),unknown:get('unknown')};
}
function portfolioChartHTML(p,mode='style'){
 const data=portfolioChartData(p,mode);if(!data)return '';
 const fmt=n=>Number(n.toFixed(2)).toLocaleString('en-US');
 let offset=0;
 const segments=data.slices.map(s=>{const arc=`<circle class="allocation-color-${s.color}" cx="60" cy="60" r="48" pathLength="100" stroke-dasharray="${s.value} ${100-s.value}" stroke-dashoffset="${-offset}"/>`;offset+=s.value;return arc;}).join('');
 const description=data.slices.map(s=>s.label+' '+fmt(s.value)+'%').join(', ');
 const main=mode==='style'?data.stance:'Demand mix';
 const sub=mode==='style'&&data.attack>50?fmt(data.attack)+'% incl. growth':mode==='style'&&data.defensive+data.cash>50?fmt(data.defensive+data.cash)+'% incl. cash':'100% allocated';
 return `<section class="allocation-chart" aria-label="Portfolio allocation by attribute"><div class="allocation-chart-controls" role="group" aria-label="Chart view"><button type="button" data-proposal-chart-mode="style" aria-pressed="${mode==='style'}">Style</button><button type="button" data-proposal-chart-mode="demand" aria-pressed="${mode==='demand'}">Demand</button><small>Model · incl. cash</small></div><div class="allocation-chart-body"><div class="allocation-donut"><svg viewBox="0 0 120 120" role="img" aria-label="${esc(description)}"><title>${esc(description)}</title><g transform="rotate(-90 60 60)" fill="none" stroke-width="16">${segments}</g></svg><div class="allocation-donut-center" aria-hidden="true"><b>${esc(main)}</b><small>${esc(sub)}</small></div></div><div class="allocation-chart-legend">${data.slices.map(s=>`<details><summary><span class="allocation-key allocation-color-${s.color}"></span><span>${esc(s.label)}</span><b>${fmt(s.value)}%</b></summary><p>${s.companies.length?s.companies.map(r=>esc(r.name)+' ('+esc(r.code)+') '+fmt(r.weight)+'%').join(' / '):'Cash allocation'}</p></details>`).join('')}</div></div><details class="allocation-chart-basis"><summary>Basis & definitions</summary><p>Based on one saved company per allocation slot. Alternatives and reserves are excluded. Open a legend item to see its companies.</p><p>Style: corporate budgets, consumption and capital investment are grouped as Cyclical / Growth; healthcare as Defensive; trading activity as Market-linked. Cash and Unclassified remain separate.</p><p>Consumer brands are included for their growth and consumer-spending exposure; this does not classify every company as a traditional cyclical. Domestic / overseas demand is a separate geographic axis. 内需・外需は販売先、景気循環性は需要の変動という別の軸です。消費・ブランド企業をすべて設備投資型の景気循環株とみなす分類ではありません。</p><p>Offensive means Cyclical / Growth exceeds 50% of the total. Defensive means Defensive plus Cash exceeds 50%; otherwise, Balanced. Any unclassified allocation suspends the label. This is a qualitative business mix, not a measure of drawdown protection or investment performance.</p></details></section>`;
}
function bindPortfolioChart(p){
 const host=app.querySelector('[data-proposal-chart]');if(!host)return;
 host.addEventListener('click',e=>{const button=e.target.closest('[data-proposal-chart-mode]');if(!button||!host.contains(button))return;
  const mode=button.dataset.proposalChartMode;if(!['style','demand'].includes(mode))return;
  host.innerHTML=portfolioChartHTML(p,mode);host.querySelector(`[data-proposal-chart-mode="${mode}"]`)?.focus({preventScroll:true});
 });
}

function portfolioAttributeOverview(p){
 if(!p.attributes)return '';
 const a=p.attributes;
 return `<details class="proposal-changes proposal-attributes-overview"><summary>Attributes <small>配分の偏り・銀行との違い</small></summary><p class="muted">属性確認 ${esc(a.asOf)} · 定性分類</p><div class="proposal-exposures">${portfolioAttributeWeights(p).map(b=>`<div><span>${esc(b.label)}</span><b>${b.min===b.max?b.min:b.min+'〜'+b.max}％</b></div>`).join('')}<div><span>現金</span><b>${p.cashWeight}％</b></div></div><p>各枠を主な収益要因で1分類した配分比率です。売上構成比や損益の感応度ではありません。代替候補はどちらか1社、次点は未算入。分類が違っても共通リスクは残ります。</p><p>${esc(a.overlap)}</p><h3>Bank comparison</h3><p>${esc(a.bankNote)}</p><a href="${esc(a.bankSource.url)}" target="_blank" rel="noopener noreferrer">${esc(a.bankSource.title)} ↗</a><p class="muted">${esc(a.note)}</p></details>`;
}
function portfolioAttributeHTML(p,c){
 if(!p.attributes)return '';
 const a=p.attributes,r=a.profiles[c];
 return `<section class="proposal-attributes"><p class="muted">定性仮説 · ${esc(a.asOf)}</p><dl>${[['Demand · 需要','demand'],['Cycle · 景気','cycle'],['FX · 円高／円安','fx'],['Rates · 金利','rates'],['Driver · 収益要因','driver']].map(([label,k])=>`<div><dt>${label}</dt><dd>${esc(r[k])}</dd></div>`).join('')}</dl><details class="proposal-changes"><summary>Market cycle <small>局面別の業績・株価</small></summary><p>${esc(a.cycleNote)}</p>${r.phases.map((v,i)=>`<div class="proposal-phase"><b>${esc(a.cycleLabels[i])}</b><p>業績：${esc(v)}</p></div>`).join('')}<p>株価：${esc(a.priceNote)}</p></details><details class="proposal-changes"><summary>Evidence <small>根拠・銀行との比較・未確認</small></summary><h3>確認した事実</h3><p>${esc(r.evidence)}</p><ul>${r.sources.map(v=>`<li><a href="${esc(v.url)}" target="_blank" rel="noopener noreferrer">${esc(v.title)} ↗</a></li>`).join('')}</ul><h3>銀行との比較（仮説）</h3><p>${esc(r.bank)}</p><h3>分類の限界</h3><p>${esc(r.limit)}</p></details></section>`;
}

function portfolioGroupedHTML(p){
 const n=x=>x.toLocaleString('ja-JP',{maximumFractionDigits:1}),pct=x=>(x>=0?'＋':'−')+Math.abs(x).toFixed(1)+'％';
 const rows=Object.fromEntries([...p.rows,...p.alternatives].map(r=>[r.code,r]));
 const candidate=(c,reserve)=>{const r=rows[c];return `<details class="proposal-candidate"${p.attributes&&!reserve?' open':''}><summary><span class="proposal-tier">${reserve?'次点':'推奨候補'}</span><b>${esc(r.name)} <span class="proposal-code">(${esc(r.code)})</span></b><small>${esc(r.demand)}</small><span class="proposal-comparison">価格差 ${pct((r.fairValue/r.price-1)*100)} · Buy 50参照 ${r.buy50Rank}位</span></summary><div class="proposal-detail">${portfolioAttributeHTML(p,c)}<div class="proposal-price"><span>基準株価 <b>${n(r.price)}円</b></span><span>比較価値 <b>${n(Math.round(r.fairValue))}円</b></span></div><h3>${reserve?'次点とした理由':'選ぶ理由'}</h3><p>${esc(r.reason)}</p><h3>確認する前提</h3><p>${esc(r.watch)}</p><p class="muted">2027暦年EPS ${r.eps.map(n).join('〜')}円 · 通常PER ${r.per.map(n).join('〜')}倍</p><a class="action" href="#company/${esc(c)}">会社の詳細</a></div></details>`;};
 return `<section class="proposal-plan"><details class="ranking-options proposal-info"><summary>Info <small>基準日・配分の考え方</small></summary><span class="eyebrow">SECTOR ALLOCATION</span><h2>${esc(p.title)}</h2><p>案の作成 ${esc(p.asOf)} · 株価基準 ${esc(p.priceDate)}</p><p>${esc(p.scope)}</p><p>各枠から1社で7銘柄。</p><p>${esc(p.groupBasis)}</p></details>${p.attributes?`<div data-proposal-chart>${portfolioChartHTML(p)}</div>`:`<div class="proposal-totals"><div><small>株式</small><strong>${n(100-p.cashWeight)}％</strong></div><div><small>現金</small><strong>${n(p.cashWeight)}％</strong></div></div>`}${portfolioAttributeOverview(p)}<div class="proposal-groups">${p.groups.map(g=>`<details class="proposal-sector"><summary><span class="proposal-group-names">${p.attributes?g.recommended.map(c=>`<span class="proposal-name"><b>${esc(rows[c].name)} <span class="proposal-code">(${esc(c)})</span></b><small>${p.attributes.profiles[c].tags.map(esc).join(' · ')}${g.recommended.length>1?' · どちらか1社':''}</small></span>`).join(''):`<b>${esc(g.label)}</b><small>${g.recommended.length>1?'どちらか1社 · ':''}${g.recommended.map(c=>esc(rows[c].name)+' ('+esc(c)+')').join(' ／ ')}</small>`}</span><strong>${n(g.weight)}<small>％</small></strong></summary><p class="proposal-choice">${esc(g.label)} · ${g.recommended.length>1?`推奨候補のどちらか1社で合計${n(g.weight)}％。各社に${n(g.weight)}％ずつではありません。`:`この枠の推奨候補を${n(g.weight)}％。`}</p><p>${esc(g.reason)}</p>${g.recommended.map(c=>candidate(c,false)).join('')}${g.reserves.length?'<p class="muted">次点は現在の配分に含めません。採用する場合はこの枠の入れ替えとして再評価します。</p>'+g.reserves.map(c=>candidate(c,true)).join(''):''}</details>`).join('')}</div><p class="muted">Buy 50参照順位：${esc(p.rankAsOf)}保存、${p.rankUniverse}社、株価${esc(p.priceDate)}。価格差の順とPFでの採用優先度は別です。「どちらでも」は収益やリスクが同じという意味ではありません。</p><details class="proposal-changes"><summary>直前の7銘柄案からの変更</summary><ul>${p.revisionChanges.map(x=>`<li>${esc(x)}</li>`).join('')}</ul></details><details class="proposal-changes"><summary>銀行を含めた旧案からの変更</summary><p>${esc(p.changeReason)}</p><div class="proposal-change-list">${p.previousRows.filter(r=>!p.rows.some(x=>x.code===r.code)).map(r=>`<div><b>${esc(r.name)} <span class="proposal-code">(${esc(r.code)})</span></b><strong>${n(r.weight)}％ → 0％</strong><p>${esc(r.reason)}</p></div>`).join('')}${p.rows.filter(r=>!p.previousRows.some(x=>x.code===r.code)).map(r=>`<div><b>${esc(r.name)} <span class="proposal-code">(${esc(r.code)})</span></b><strong>0％ → ${n(r.weight)}％</strong></div>`).join('')}<div><b>現金</b><strong>${n(p.previousCashWeight)}％ → ${n(p.cashWeight)}％</strong></div></div></details><details class="proposal-changes"><summary>評価方法・前提・注意点</summary><p>${esc(p.method)}</p><ul>${p.cautions.map(x=>`<li>${esc(x)}</li>`).join('')}</ul></details><p class="muted">最新の比較は <a href="#ranking/candidates">Buy 50</a> へ。株価更新だけで、この配分や候補の位置づけを自動変更しません。</p></section>`;
}

function replaceResearch(d){
 D=d;notes=D.notes;R=D.ratings;ratings=Object.fromEntries(R.rows.map(x=>[x.code,x]));all=Object.entries(notes);themes=[...new Set(all.flatMap(([,n])=>n.themes))].sort((a,b)=>a.localeCompare(b,'ja'));
 try{const saved=JSON.parse(localStorage.getItem(KEY)||'[]');watch=new Set((Array.isArray(saved)?saved:[]).filter(c=>Object.hasOwn(notes,c)));}catch{watch=new Set([...watch].filter(c=>Object.hasOwn(notes,c)));}
}
// Background packets can arrive in any order after the reader has started
// scrolling. Do not navigate, recreate the calendar frame or reset the tabs.
function refreshMarketBriefing(){
 const box=document.getElementById('market-briefing');
 if(!box)return false;
 const next=box.cloneNode(false);
 next.innerHTML=marketNewsBriefing();
 const openStories=new Set(Array.from(box.querySelectorAll('details.news-story[open]'),el=>el.dataset.newsId));
 for(const el of next.querySelectorAll('details.news-story'))if(openStories.has(el.dataset.newsId))el.open=true;
 const key=el=>el.classList.contains('brief-full')?'brief-full':el.dataset.topic||el.querySelector('summary')?.textContent;
 const panels=new Set(Array.from(box.querySelectorAll('details[open]'),key));
 next.querySelectorAll('details').forEach(el=>{if(panels.has(key(el)))el.open=true;});
 if(box.querySelector('.brief-full[open]')&&!box.querySelector('.market-briefing-section:not([open])')){
  next.querySelectorAll('.market-briefing-section').forEach(el=>el.open=true);
 }
 updateBriefCover(next);
 updateBriefToggle(next);
 if(box.isEqualNode(next))return true;

 // A correction or a new paragraph may shift the section currently in view.
 const sections=el=>Array.from(el.querySelectorAll('.market-briefing-section'));
 const line=Math.min(160,window.innerHeight/3);
 const anchor=sections(box).find(el=>el.getBoundingClientRect().bottom>line);
 const top=anchor?.getBoundingClientRect().top;
 const matching=top<=line?sections(next).find(el=>el.firstElementChild.textContent===anchor.firstElementChild.textContent):null;
 box.replaceChildren(...next.childNodes);
 if(matching){
  const delta=matching.getBoundingClientRect().top-top;
  if(delta)window.scrollBy({top:delta,behavior:'instant'});
 }
 return true;
}
function companyTools(code,mode){
 if(!/^[0-9A-Z]{4,5}$/.test(code||''))return;
 const p=personalStocks.find(s=>s.code===code);
 if(!notes[code]&&!app.querySelector('[data-ranked-company-prices]'))app.innerHTML=title(esc(code),esc(p?.name||code),'この会社の調査本文はまだありません。既存の個人メモを確認・編集できます。');
 if(mode==='personal'){app.innerHTML=`<a class="action" href="#company/${esc(code)}">← 銘柄の詳細へ</a>`+title(esc(code),esc(notes[code]?.name||p?.name||code),'個人メモ・登録情報');app.style.paddingBottom='12px';embedded('inv','stock/'+code);}
 else if(notes[code]){const b=document.createElement('button');b.type='button';b.className='action';b.style.marginLeft='8px';b.textContent='メモ';b.onclick=()=>openCompanyMemo(code);document.getElementById('watch-toggle')?.after(b);}
 if(mode!=='personal'){
  const panel=holdingReviewHTML(code);
  if(panel){const heading=app.querySelector('.section-top');if(heading)heading.insertAdjacentHTML('afterend',panel);else app.insertAdjacentHTML('afterbegin',panel);
   app.querySelector('[data-holding-memo]')?.addEventListener('click',()=>openCompanyMemo(code));}
 }
}
const baseNotebook=notebook;
notebook=function(){baseNotebook();
 const el=document.createElement('p');el.className='muted';el.innerHTML='<a href="#notebook/inv:vStocks">個人の登録銘柄を管理する</a>';app.append(el);
};
window.addEventListener('message',e=>{
 const kind=Object.keys(frames).find(k=>e.source===frames[k].contentWindow);
 if(e.origin!==location.origin||!kind)return;
 if(kind==='inv'&&e.data?.type==='workspace:transfer-dialog'){openTransferDialog();return;}
 if(e.data?.type==='workspace:height'){
  if(frames[kind].dataset.registering==='true')return;
  const h=e.data.height;if(!frameHost.hidden&&!frames[kind].hidden&&Number.isFinite(h)&&h>=100&&h<100000)frames[kind].style.height=Math.ceil(h)+'px';return;
 }
 if(e.data?.type==='workspace:meta'&&kind==='scr'){featureMeta=String(e.data.text||'');const el=document.getElementById('feature-meta');if(el)el.textContent=featureMeta;return;}
 if(e.data?.type==='workspace:painted'){frames[kind].style.visibility='visible';return;}
 if(e.data?.type==='workspace:ready'){
  const tab=frames[kind].dataset.workspaceTab;if(tab)frames[kind].contentWindow.postMessage({type:'workspace:navigate',tab},location.origin);
  frames[kind].contentWindow.postMessage({type:'workspace:theme',theme:effectiveAppearance()},location.origin);return;
 }
 if(kind==='inv'&&e.data?.type==='workspace:registration-open'){frames.inv.dataset.registering='true';frames.inv.style.height=Math.max(380,window.innerHeight-90)+'px';frames.inv.style.minHeight='380px';frameHost.scrollIntoView({block:'start'});return;}
 if(kind==='inv'&&e.data?.type==='workspace:registration-close'){delete frames.inv.dataset.registering;frames.inv.style.minHeight='540px';frames.inv.contentWindow.postMessage({type:'workspace:measure'},location.origin);return;}
 if(kind==='inv'&&e.data?.type==='workspace:restore-status'){status.textContent=typeof e.data.message==='string'?e.data.message:'';return;}
 if(kind==='inv'&&e.data?.type==='workspace:freshness'){newsArrival=e.data.state;researchSyncProgress=null;if(newsArrival==='loading')syncStartedAt=Date.now();if(newsArrival==='success'){syncTime=e.data.at;syncDurationMs=syncStartedAt?Date.now()-syncStartedAt:0;}if(newsArrival==='success'||newsArrival==='failed'){clearTimeout(syncTimer);document.getElementById('workspace-sync').disabled=false;}renderFreshness();return;}
 if(kind==='inv'&&e.data?.type==='workspace:sync-progress'){
  const p=e.data;if(!['head','briefings','download','assemble','personal','save','upload','retry'].includes(p.phase)||!Number.isInteger(p.done)||!Number.isInteger(p.total)||p.done<0||p.total<p.done||!Number.isFinite(p.at))return;
  researchSyncProgress=p;renderFreshness();return;
 }
 if(kind==='inv'&&e.data?.type==='workspace:sync-result'){clearTimeout(syncTimer);document.getElementById('workspace-sync').disabled=false;status.textContent=String(e.data.message||'同期を確認してください。');return;}
 if(kind==='inv'&&e.data?.type==='invnote:navigate'&&e.data.route==='notebook/inv:vStocks'){location.hash=e.data.route;return;}
 if(e.origin===location.origin&&e.source===frames.scr?.contentWindow&&e.data?.type==='screener:company'&&/^[0-9A-Z]{4,5}$/.test(e.data.code)){location.hash='company/'+e.data.code;return;}
 if(e.origin!==location.origin||e.source!==frames.inv?.contentWindow)return;
 const m=e.data;
 if(m?.type==='workspace:recent-news'){
  if(receiveRecentNews(m)){renderFreshness();if(['#today/updates','#notebook/news'].includes(location.hash))route();else refreshMarketBriefing();refreshUpdateStatus();}return;
 }
 if(m?.type==='workspace:briefings'){
  if(receivePriorityBriefings(m)){renderFreshness();refreshMarketBriefing();refreshUpdateStatus();}return;
 }
 if(m?.type==='workspace:memo-result'&&m.request===memoRequest){memoBusy=false;memoDialog.querySelectorAll('button').forEach(b=>b.disabled=false);memoDialog.querySelector('[role=status]').textContent=String(m.message||'');if(m.ok){memoEditing=null;memoDialog.querySelector('textarea').value='';}renderCompanyMemos();return;}
 if(m?.type==='invnote:company'&&/^[0-9A-Z]{4,5}$/.test(m.code)){location.hash='company/'+m.code;return;}
 if(m?.type==='invnote:locked'){recentNewsSnapshot=null;priorityBriefings=null;newsArrival='locked';newsUpdated=0;newsDate='';briefingDate='';briefingUpdated=0;syncTime=0;renderFreshness();companyMemos=[];memoDialog?.close();invReady=false;invLocked=true;syncPending=false;clearTimeout(syncTimer);document.getElementById('workspace-sync').disabled=false;replaceResearch(initialData);personalStocks=[];personalPositions=[];positionMeta={};researchHash='';if(!['#settings','#import'].includes(location.hash))route();status.textContent='設定から引き継ぎコードを入力してください。';return;}
 if(m?.type!=='invnote:state')return;
 const previousMemos=JSON.stringify(companyMemos);
 companyMemos=Array.isArray(m.companyMemos)?m.companyMemos.filter(n=>n.kind==='company-memo-v1'&&typeof n.text==='string'&&/^[0-9A-Z]{4,5}$/.test(n.code)&&Number.isFinite(n.ts)):[];if(memoDialog?.open)renderCompanyMemos();
 invReady=true;invLocked=false;if(syncPending){syncPending=false;clearTimeout(syncTimer);queueMicrotask(syncWorkspace);}if(!appearanceMode&&['light','dark'].includes(m.theme))appearanceMode=m.theme;paintAppearance();
 const nextStocks=Array.isArray(m.stocks)?m.stocks.filter(s=>/^[0-9A-Z]{4,5}$/.test(s.code)&&typeof s.name==='string'&&typeof s.status==='string'):[];
 const nextPositions=Array.isArray(m.positions)?m.positions.filter(p=>/^[0-9A-Z]{4,5}$/.test(p.code)&&Number.isFinite(p.shares)&&p.shares>0):[];
 const nextMeta={date:typeof m.holdingsAsOf==='string'?m.holdingsAsOf:'',complete:m.holdingsComplete===true};
 const changed=(location.hash.startsWith('#company/')&&!location.hash.endsWith('/personal')&&previousMemos!==JSON.stringify(companyMemos))||m.researchHash!==researchHash||JSON.stringify(nextStocks)!==JSON.stringify(personalStocks)||JSON.stringify(nextPositions)!==JSON.stringify(personalPositions)||JSON.stringify(nextMeta)!==JSON.stringify(positionMeta);
 personalPositions=nextPositions;positionMeta=nextMeta;
 personalStocks=nextStocks;syncTime=m.lastSync||0;newsUpdated=validBundle(m.bundle)?m.researchUpdatedAt:0;newsDate=validBundle(m.bundle)?(m.bundle.news?.entries||[]).map(n=>n.date).filter(Boolean).sort().at(-1)||'':'';const newestBriefing=validBundle(m.bundle)?(m.bundle.news?.entries||[]).filter(n=>n.category==='MARKET BRIEFING').sort((a,b)=>(b.updatedAt||b.date).localeCompare(a.updatedAt||a.date))[0]:null;briefingDate=newestBriefing?.date||'';briefingUpdated=newestBriefing?.updatedAt||0;renderFreshness();
 if(validBundle(m.bundle)){replaceResearch(m.bundle);researchHash=m.researchHash;status.textContent=`四季報 ${all.length}社 · ${syncTime?'Invnote 最終同期 '+new Date(syncTime).toLocaleString('ja-JP'):'端末の保存データ'}`;}
 else {replaceResearch(initialData);researchHash='';status.textContent=m.bundle?'四季報の形式を確認できませんでした。設定・同期を確認してください。':'四季報はまだ同期されていません。設定・同期から読み込めます。';}
 // Keep active search text and personal edits intact when only sync time changed.
 renderFreshness();
 if(changed&&!['#settings','#import'].includes(location.hash)){
  renderTodayRelative();
  if(refreshMarketBriefing())window.InvnoteMarketCalendar?.setHoldings(personalPositions,notes,invReady&&!invLocked);
  else route();
 }
 if(validBundle(m.bundle)&&!ninePriceSyncRequested&&!Object.values(m.bundle.notes).some(n=>n.ninePointPrice)){ninePriceSyncRequested=true;queueMicrotask(syncWorkspace);}
});
// A single header owns appearance, sync, import and settings for all four areas.
utilities.remove();document.querySelector('header .private')?.remove();
const versionLink=document.createElement('a');versionLink.className='workspace-version';versionLink.href='#settings';versionLink.textContent='ver'+appRelease.version;versionLink.setAttribute('aria-label','アプリのバージョン ver'+appRelease.version);document.querySelector('header b').append(versionLink);
const headerSync=document.createElement('a');headerSync.id='workspace-sync-time';headerSync.href='#today/update-status';headerSync.setAttribute('aria-label','この端末の同期状況');document.querySelector('header b').append(headerSync);renderHeaderSync();
const icons={sync:'<path d="M20 12a8 8 0 0 1-13.7 5.6"/><path d="M4 12a8 8 0 0 1 13.7-5.6"/><path d="M17.7 3v3.4h-3.4"/><path d="M6.3 21v-3.4h3.4"/>',import:'<path d="M12 3v12m-4-4 4 4 4-4M4 16v5h16v-5"/>',theme:'<path d="M20 14A8 8 0 0 1 10 4a8 8 0 1 0 10 10Z"/>',settings:'<circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z"/>'};
const svg=k=>`<svg viewBox="0 0 24 24" aria-hidden="true">${icons[k]}</svg>`;
const actions=document.createElement('div');actions.className='workspace-actions';actions.innerHTML=`<button id="workspace-update-toggle" aria-label="更新状況" title="更新状況" aria-controls="workspace-update-panel" aria-expanded="false"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 12h4l3-8 4 16 3-8h4"/></svg></button><button id="workspace-sync" aria-label="同期" title="同期">${svg('sync')}</button><a href="#import" aria-label="取り込み" title="取り込み">${svg('import')}</a><button id="workspace-theme" aria-label="ダークモードにする" title="配色を切り替え">${svg('theme')}</button><a href="#settings" aria-label="設定" title="設定">${svg('settings')}</a>`;document.querySelector('header').append(actions);
document.getElementById('workspace-update-toggle').onclick=()=>setUpdatePanel(updatePanel.hidden);
document.getElementById('workspace-sync').onclick=syncWorkspace;
document.getElementById('workspace-theme').onclick=()=>setAppearance(effectiveAppearance()==='dark'?'light':'dark');
frameHost.className='workspace-frame-host';frameHost.removeAttribute('style');
sections.notebook=sections.notebook.filter(([id])=>!['inv:vSet','inv:vImport'].includes(id));
const defaultSections=JSON.parse(JSON.stringify(sections));
const defaultAreaLabels={today:'Today',ranking:'Ranking',discover:'Explore',stocks:'Stocks',notebook:'Note',review:'Review'};
const tabSettingsKey='invnote-workspace-tabs-v1';
let tabSettings={};
try{const value=JSON.parse(localStorage.getItem(tabSettingsKey)||'{}');if(value&&typeof value==='object'&&!Array.isArray(value))tabSettings=value;}catch{}
for(const id of ['ranking','method-ranking']){const old='today/'+id,next='ranking/'+id;if(tabSettings[old]&&!tabSettings[next])tabSettings[next]={...tabSettings[old]};}
if(tabSettings['discover/inv:vHot']&&!tabSettings['notebook/inv:vHot'])tabSettings['notebook/inv:vHot']=tabSettings['discover/inv:vHot'];
function tabOption(key,label){
 const value=tabSettings[key],name=typeof value?.label==='string'?value.label.trim().slice(0,30):'';
 const legacySearch=key==='discover'&&name==='Search';
 const legacyJapan=(key==='ranking/all'&&name==='Rank')||(key==='ranking/sectors'&&name==='Sectors');
 const legacyPortfolio=key==='today/inv:vPf'&&['ポートフォリオ','PF','P/F'].includes(name.normalize('NFKC'));
 const legacyPilot=key==='ranking/candidates'&&['買い優先(試用)','買い優先(使用)','最優先(試用)','最優先(使用)'].includes(name.normalize('NFKC'));
 const japaneseLabel=/[\u3040-\u30ff\u3400-\u9fff\uff66-\uff9f]/.test(name);
 return {label:!name||legacySearch||legacyJapan||legacyPortfolio||legacyPilot||japaneseLabel?label:name,hidden:typeof value?.hidden==='boolean'?value.hidden:key==='today/inv:vTodos'};
}
function applyTabSettings(){
 for(const [area,items] of Object.entries(defaultSections)){
  sections[area]=items.filter(([id])=>!tabOption(area+'/'+id,'').hidden).map(([id,label])=>[id,tabOption(area+'/'+id,label).label]);
  if(!sections[area].length)sections[area]=[items[0]];
 }
 const allHidden=Object.keys(defaultAreaLabels).every(area=>tabOption(area,'').hidden);
 document.querySelectorAll('nav a[data-view]').forEach(a=>{const area=a.dataset.view,option=tabOption(area,defaultAreaLabels[area]);a.hidden=option.hidden&&!(allHidden&&area==='today');a.querySelector('span').textContent=option.label;});
}
function renderTabSettings(){
 const row=(key,label)=>{const value=tabOption(key,label);return `<div class="workspace-tab-row"><label><input type="checkbox" data-tab-visible="${esc(key)}" ${value.hidden?'':'checked'}> 表示</label><label class="workspace-tab-name">${esc(label)}<input aria-label="${esc(label)}の表示名" data-tab-name="${esc(key)}" value="${esc(value.label)}" maxlength="30"></label></div>`;};
 const panel=document.createElement('section');panel.className='workspace-setting';panel.innerHTML='<h2>タブの名前・表示</h2><p class="muted">下のメニューと各画面の上のタブを変更できます。この端末に保存します。非表示にしても記録は消えません。</p><form id="workspace-tab-form"><details open><summary>下のメニュー</summary>'+Object.entries(defaultAreaLabels).map(([area,label])=>row(area,label)).join('')+'</details>'+Object.entries(defaultSections).filter(([area])=>area!=='stocks').map(([area,items])=>`<details><summary>${esc(tabOption(area,defaultAreaLabels[area]).label)} の上のタブ</summary>${items.map(([id,label])=>row(area+'/'+id,label)).join('')}</details>`).join('')+'<p id="workspace-tab-result" role="status"></p><div class="workspace-setting-actions"><button class="action primary" type="submit">タブ設定を保存</button><button class="action" type="button" id="workspace-tab-reset">標準に戻す</button></div></form>';app.append(panel);
 panel.querySelector('form').onsubmit=e=>{
  e.preventDefault();const next={};panel.querySelectorAll('[data-tab-name]').forEach(input=>{const key=input.dataset.tabName;next[key]={label:input.value.trim().slice(0,30),hidden:!Array.from(panel.querySelectorAll('[data-tab-visible]')).find(el=>el.dataset.tabVisible===key).checked};});
  const result=panel.querySelector('#workspace-tab-result');
  if(Object.keys(defaultAreaLabels).every(key=>next[key].hidden)||Object.entries(defaultSections).some(([area,items])=>area!=='stocks'&&items.every(([id])=>next[area+'/'+id].hidden))){result.textContent='下のメニューと各画面のタブは、それぞれ1つ以上表示してください。';return;}
  try{localStorage.setItem(tabSettingsKey,JSON.stringify(next));tabSettings=next;applyTabSettings();result.textContent='タブ設定を保存しました。';}catch{result.textContent='保存できませんでした。';}
 };
 panel.querySelector('#workspace-tab-reset').onclick=()=>{try{localStorage.removeItem(tabSettingsKey);tabSettings={};applyTabSettings();route();}catch{panel.querySelector('#workspace-tab-result').textContent='保存できませんでした。';}};
}
applyTabSettings();
const tabPositions=new Map();
app.addEventListener('scroll',e=>{const bar=e.target;if(bar.matches?.('.workspace-tabs'))tabPositions.set(bar.dataset.area,bar.scrollLeft);},true);
function restoreTabPosition(){
 const bar=app.querySelector('.workspace-tabs');if(!bar)return;
 bar.scrollLeft=tabPositions.get(bar.dataset.area)||0;
 const active=bar.querySelector('[aria-current=page]');if(!active)return;
 const bounds=bar.getBoundingClientRect(), item=active.getBoundingClientRect();
 if(item.left<bounds.left)bar.scrollLeft-=bounds.left-item.left+8;
 else if(item.right>bounds.right)bar.scrollLeft+=item.right-bounds.right+8;
 tabPositions.set(bar.dataset.area,bar.scrollLeft);
}
function swipeFeature(direction){
 const [area,sub]=location.hash.slice(1).split('/'),list=sections[area||'today'];if(!list)return;
 // Review contains wide tables and dense records. Horizontal finger drift must
 // not move to another review tab; use the visible tab buttons explicitly.
 if(area==='review')return;
 const active=area==='ranking'&&sub==='method-ranking'?(location.hash.split('/')[2]||'cand'):sub;
 const index=Math.max(0,list.findIndex(([id])=>id===active)),next=index+direction;
 if(next>=0&&next<list.length)location.hash=(area||'today')+'/'+list[next][0];
}
window.addEventListener('message',e=>{if(e.origin===location.origin&&Object.values(frames).some(f=>e.source===f.contentWindow&&!f.hidden)&&e.data?.type==='workspace:swipe'&&[-1,1].includes(e.data.direction))swipeFeature(e.data.direction);});
let updateHealth=null;
function renderUpdateHealth(){
 const hash=location.hash.slice(1);
 if(!['today/update-status'].includes(hash)||document.getElementById('update-health'))return;
 const box=document.createElement('section');box.id='update-health';box.className='workspace-setting';
 const title=document.createElement('h2');title.textContent='データ更新状況';box.append(title);
 if(!updateHealth){const p=document.createElement('p');p.textContent='更新状況を確認中…';box.append(p);}
 else if(updateHealth.unavailable){const p=document.createElement('p');p.textContent='更新状況を取得できませんでした。';box.append(p);}
 else{
 for(const key of ['daily','weekly','monthly','performance']){
   const job=updateHealth.jobs?.[key];if(!job)continue;
   const p=document.createElement('p');
   const label={complete:'配信確認済み',running:'更新中',failed:'未完・再確認が必要',partial:'一部未完',unverified:'未確認'}[job.status]||'未確認';
   const due=operationsDueDay(key),late=due&&job.period&&job.period<due;
   p.textContent=job.label+'：'+(late?'予定対象 '+due+' への更新未確認／前回 ':'')+label+'（対象 '+(job.period||'未確認')+'／確認 '+freshnessTime(job.updatedAt)+'）';box.append(p);
  }
  const p=document.createElement('p');p.className='muted';p.textContent='確認時点：'+(updateHealth.asOf||'未確認')+'。四季報の研究日・採点基準日とは別です。';box.append(p);
 }
 box.insertAdjacentHTML('afterbegin',operationsStatusHTML());
 app.append(box);
}
fetch('screener/data/update-health.json',{cache:'no-store'}).then(r=>{if(!r.ok)throw Error();return r.json()}).then(data=>{updateHealth=data;document.getElementById('update-health')?.remove();renderUpdateHealth();}).catch(()=>{updateHealth={unavailable:true};document.getElementById('update-health')?.remove();renderUpdateHealth();});
const workspaceRoute=route;
route=function(){
 document.getElementById('feature-reload-help')?.remove();
 const oldBar=app.querySelector('.workspace-tabs');if(oldBar)tabPositions.set(oldBar.dataset.area,oldBar.scrollLeft);
 const h=location.hash.slice(1);
 if(h==='today/holdings-plan'){location.replace('#today/inv:vPf');return;}
 if(['today/ranking','today/method-ranking'].includes(h)){location.replace('#ranking/'+h.split('/')[1]);return;}
 if(h==='today/inv:vCal'){location.replace('#today/market');return;}
 if(h==='discover/scr:catalyst'||h==='discover/scr:macro'){location.replace('#review/'+h.split('/')[1]);return;}
 if(h==='discover/inv:vHot'){location.replace('#notebook/inv:vHot');return;}
 if(h==='notebook/inv:vSet'){location.replace('#settings');return;}
 if(h==='notebook/inv:vImport'){location.replace('#import');return;}
 if(h==='settings'||h==='import'){
  frameHost.hidden=true;app.style.paddingBottom='12px';
  app.innerHTML=`<div class="workspace-back"><a class="action" href="#${priorView}">← 戻る</a></div>`+title(h==='settings'?'SETTINGS':'IMPORT',h==='settings'?'設定':'取り込み',h==='settings'?'表示とデータの管理':'メモ・銘柄・保有情報を取り込む');
  if(h==='settings'){
   app.insertAdjacentHTML('beforeend',`<section class="workspace-setting workspace-release"><h2>アプリのバージョン</h2><p><b>ver${esc(appRelease.version)}</b></p><small>更新日 ${esc(appRelease.date)} · ビルド ${esc(appRelease.build)}</small><ul>${appRelease.changes.map(change=>`<li>${esc(change)}</li>`).join('')}</ul><p class="muted">この端末で読み込んでいる画面のバージョンです。決算データや同期の日時とは別です。</p></section>`);
   app.insertAdjacentHTML('beforeend','<section class="workspace-setting"><h2>アプリの表示</h2><div class="appearance-options"><button class="action" data-appearance="light">ライト</button><button class="action" data-appearance="dark">ダーク</button><button class="action" data-appearance="system">端末に合わせる</button></div><p class="muted">すべてのタブに共通の配色です。</p></section><section class="workspace-setting"><h2>同期</h2><p class="muted">登録済みの端末と、メモ・日記・四季報を同期します。</p><div class="workspace-setting-actions"><button class="action" id="settings-sync">今すぐ同期</button><a class="action" href="#import">取り込み</a></div></section>');
   app.querySelectorAll('[data-appearance]').forEach(b=>b.onclick=()=>setAppearance(b.dataset.appearance));document.getElementById('settings-sync').onclick=syncWorkspace;
   const transfer=document.createElement('section');transfer.className='workspace-setting';transfer.innerHTML='<h2>ホーム画面への引き継ぎ</h2><p>この端末で同期してから、Safariの共有メニューでホーム画面に追加してください。</p><p class="muted">追加したアイコンを開き、端末登録が表示されたら同じ保存先の登録コードで登録します。同期済みのメモ・保有・四季報・Newsを自動で読み込みます。完了まで旧アイコンは残してください。</p><button class="action" id="transfer-sync">引き継ぎ前に同期</button><p class="muted">未同期の変更は、旧アプリ側で同期が必要です。配色・監視リストなど端末内だけの設定は別管理です。</p>';app.append(transfer);document.getElementById('transfer-sync').onclick=syncWorkspace;
   const enterTransfer=document.createElement('button');enterTransfer.className='action';enterTransfer.textContent='引き継ぎコードを入力';enterTransfer.onclick=openTransferDialog;transfer.append(enterTransfer);
   const transferHelp=document.createElement('p');transferHelp.className='muted';transferHelp.textContent='新しいホーム画面アイコンで登録画面が出ない場合は、このボタンから入力できます。すでに管理端末として使えている場合は再入力不要です。';transfer.append(transferHelp);
   renderPaletteSettings();renderTabSettings();
  }
  embedded('inv',h==='settings'?'vSet':'vImport');
  document.querySelectorAll('nav a').forEach(a=>a.removeAttribute('aria-current'));
 }else{workspaceRoute();
  if(h==='notebook/inv:vHot'){
   const entry=document.createElement('section');entry.className='workspace-setting';entry.innerHTML='<p>購入前に確認したい銘柄を、自分でまとめるリストです。保有中の銘柄も追加できます。</p><p class="muted">登録銘柄を開く →「個人メモ・登録情報」→「購入前リストに追加」を押してください。未登録なら「＋ 銘柄を追加」からコード・名前を登録できます。</p><a class="action" href="#notebook/inv:vStocks">登録銘柄から選ぶ・新しく登録する</a>';app.append(entry);
  }
  if(h==='today/inv:vCal'){app.querySelector('.section-top')?.remove();app.querySelector('.eyebrow')?.remove();app.querySelector('h1')?.remove();}
  if(h.includes('/scr:')){const heading=app.querySelector('.section-top');if(heading){const meta=document.createElement('p');meta.id='feature-meta';meta.className='muted';meta.style.fontSize='12px';meta.textContent=featureMeta;heading.append(meta);const help=document.createElement('details');help.id='feature-reload-help';help.style.cssText='font-size:12px;margin-top:24px';const summary=document.createElement('summary');summary.textContent='表示がおかしいとき';help.append(summary);const note=document.createElement('p');note.textContent='公開済みデータを読み直します。株価の取得や銘柄の再計算は行いません。';help.append(note);const b=document.createElement('button');b.className='action';b.textContent='表示を再読み込み';b.onclick=()=>frames.scr.contentWindow.postMessage({type:'workspace:reload'},location.origin);help.append(b);frameHost.append(help);}}
 }
 for(const f of Object.values(frames)){f.setAttribute('scrolling','no');if(!f.hidden)f.contentWindow?.postMessage({type:'workspace:measure'},location.origin);}
 actions.querySelectorAll('a').forEach(a=>{if(a.hash===location.hash)a.setAttribute('aria-current','page');else a.removeAttribute('aria-current')});
 restoreTabPosition();
 paintAppearance();
 renderUpdateHealth();
 window.InvnoteMarketCalendar?.setHoldings(personalPositions,notes,invReady&&!invLocked);
 renderNewsMacro();
 renderMarketRisk();
 renderTodayThemes();
 window.scrollTo(0,0);
};
// Replace the original event listener; otherwise an old route can overwrite settings.
window.removeEventListener('hashchange',workspaceRoute);window.addEventListener('hashchange',route);
paintAppearance();embedded('inv','vPf');route();

function installFeatureSwipe(root,onSwipe){
 let start=null,suppressUntil=0;
 root.addEventListener('touchstart',e=>{
  start=null;if(e.touches.length!==1||e.target.closest('input,textarea,select,[contenteditable="true"],[data-no-feature-swipe],canvas'))return;
  for(let el=e.target;el&&el!==root;el=el.parentElement){if(el.scrollWidth>el.clientWidth+2&&['auto','scroll'].includes(getComputedStyle(el).overflowX))return;}
  const t=e.touches[0];start={x:t.clientX,y:t.clientY,time:Date.now()};
 },{passive:true});
 root.addEventListener('touchend',e=>{
  if(!start)return;const initial=start;start=null;const t=e.changedTouches[0];if(!t)return;
  const dx=t.clientX-initial.x,dy=t.clientY-initial.y;
  if(Date.now()-initial.time<700&&Math.abs(dx)>65&&Math.abs(dx)>Math.abs(dy)*1.8){suppressUntil=Date.now()+400;onSwipe(dx<0?1:-1);}
 },{passive:true});
 root.addEventListener('touchcancel',()=>{start=null;},{passive:true});
 root.addEventListener('click',e=>{if(Date.now()<suppressUntil){e.preventDefault();e.stopPropagation();}},true);
}

installFeatureSwipe(app,swipeFeature);

// Never lift the navigation by the keyboard height: Safari already moves fixed UI.
const mainNavigation=document.querySelector('nav[aria-label="メインナビゲーション"]');
function navigationEditing(){
 let el=document.activeElement;
 try{while(el?.tagName==='IFRAME')el=el.contentDocument?.activeElement;}catch{}
 return !!el&&(el.isContentEditable||el.matches('textarea,select,input:not([type="button"]):not([type="submit"]):not([type="checkbox"]):not([type="radio"]):not([type="range"]):not([type="color"]):not([type="file"])'));
}
function measureNavigation(){
 const viewport=window.visualViewport;
 const touch=window.matchMedia('(pointer: coarse)').matches||navigator.maxTouchPoints>0;
 const keyboardGap=viewport&&viewport.scale===1?window.innerHeight-viewport.height:0;
 const hidden=touch&&(navigationEditing()||keyboardGap>140);
 mainNavigation.hidden=hidden;
 document.documentElement.style.setProperty('--workspace-nav-offset','0px');
 document.documentElement.style.setProperty('--workspace-nav-space',(hidden?24:mainNavigation.getBoundingClientRect().height+24)+'px');
}
new ResizeObserver(measureNavigation).observe(mainNavigation);
window.addEventListener('resize',measureNavigation);
window.visualViewport?.addEventListener('resize',measureNavigation);
window.visualViewport?.addEventListener('scroll',measureNavigation);
document.addEventListener('focusin',measureNavigation);
document.addEventListener('focusout',()=>setTimeout(measureNavigation,0));
window.addEventListener('message',e=>{if(e.origin===location.origin&&Object.values(frames).some(f=>f.contentWindow===e.source)&&e.data?.type==='workspace:focus')measureNavigation();});
measureNavigation();

// Warm the shared Screener renderer without changing the visible route or frame.
function preloadScreener(){
 if(frames.scr)return;
 const f=document.createElement('iframe');
 f.title='Screenerの既存機能';f.hidden=true;f.dataset.workspaceTab='ideal';f.setAttribute('scrolling','no');
 f.style.cssText='display:none;visibility:hidden;width:100%;border:0';
 const url=new URL('screener/index.html',location.href);
 const version=new URL(frames.inv.src).searchParams.get('v');
 url.searchParams.set('workspace','1');if(version)url.searchParams.set('v',version);
 f.src=url.href;frames.scr=f;frameHost.insertBefore(f,document.getElementById('feature-reload-help'));
}
if('requestIdleCallback' in window)requestIdleCallback(preloadScreener,{timeout:1200});
else setTimeout(preloadScreener,300);

function marketPulse(r,late){
 if(late)return {level:0,label:'更新待ち',message:'データの更新を確認するまで、現在の状態は判定しません。'};
 if(r.severe)return {level:5,label:'強い警戒',message:'企業の資金調達環境に強いストレス。リスクの取り方を慎重に点検する局面。'};
 if(r.color==='red')return {level:4,label:'警戒',message:'信用不安に他の悪化も重なっています。相場の不安定化に注意する局面。'};
 if(r.color==='yellow')return {level:3,label:'注意',message:'一部の指標に逆風。強気一辺倒にせず、材料と価格を選ぶ局面。'};
 if(r.missing?.length)return {level:0,label:'判定保留',message:'必要な指標が不足しています。落ち着いているとは判断できません。'};
 if(r.label.includes('緩和方向'))return {level:1,label:'追い風含み',message:'金利・信用環境は緩和方向。企業利益と日本株への波及は別途確認。'};
 return {level:2,label:'落ち着き',message:'接続済みのマクロ指標に目立つ警戒条件はありません。株価の上昇を保証するものではありません。'};
}
// Display rules are provisional monitoring thresholds, not estimated crisis probabilities.
function pulseUsable(item,now=Date.now()){
 const age=(now-Date.parse(item?.date))/86400000,fetchAge=(now-Date.parse(item?.fetched_at))/3600000;
 return !!item&&Number.isFinite(item.value)&&item.status==='fresh'&&!item.stale&&Number.isFinite(age)&&age>=0&&age<=(item.frequency==='quarterly'?150:item.frequency==='monthly'?75:10)&&(!item.fetched_at||(Number.isFinite(fetchAge)&&fetchAge>=0&&fetchAge<=36));
}
function pulseSignal(item,now=Date.now(),late=false){
 if(late||!pulseUsable(item,now))return {color:'gray',label:'判定保留',reason:'未取得・保存値・期限切れは安全と判定しません。',level:0};
 const id=item.id,v=item.value,change=item.changes?.['1m']?.value;
 let level=1,reason='';
 if(id==='BAMLH0A0HYM2'||id==='BAMLC0A4CBBB'){
  const hy=id==='BAMLH0A0HYM2',yellow=hy?3:1.5,red=hy?5:2.5,dy=hy?.5:.2,dr=hy?1:.4;
  level=v>=red?3:v>=yellow?2:1;
  if(Number.isFinite(change))level=Math.max(level,change>=dr?3:change>=dy?2:1);
  // A low level with no change data cannot establish a green signal.
  if(!Number.isFinite(change)&&level===1)return {color:'gray',label:'変化未確認',reason:'水準は低いものの急拡大を確認できません。',level:0};
  reason=`水準 ${yellow}%未満は緑、${yellow}〜${red}%未満は黄、${red}%以上は赤。1か月拡大 +${dy.toFixed(2)}%ptで黄、+${dr.toFixed(2)}%ptで赤へ引上げ。`;
 }else if(id==='VIXCLS'){
  level=v>=30?3:v>=20?2:1;reason='20未満は緑、20〜30未満は黄、30以上は赤。表示単位はVIX指数のpt。';
 }else if(id==='DGS2'||id==='DGS10'){
  if(!Number.isFinite(change))return {color:'gray',label:'変化未確認',reason:'金利は1か月の上昇速度で判定します。',level:0};
  level=change>=.5?3:change>=.25?2:1;reason='1か月上昇 +0.25%pt未満は緑、+0.25〜0.50%pt未満は黄、+0.50%pt以上は赤。低下は景気悪化でも起きるため買い信号ではありません。';
 }else if(id==='T10Y2Y'){
  level=v<0?2:1;reason='逆イールドは黄。解消やスティープニングだけで景気回復・安全と判断しません。';
 }
 return {color:['gray','green','yellow','red'][level],label:['判定保留','基準内','注意','警戒'][level],reason,level};
}
// Credit level badges intentionally exclude speed; the legacy combined signal
// remains available to the existing five-stage overview.
function pulseLevelSignal(item,now=Date.now(),late=false){
 if(!['BAMLH0A0HYM2','BAMLC0A4CBBB'].includes(item?.id))return pulseSignal(item,now,late);
 if(late||!pulseUsable(item,now))return {color:'gray',label:'水準未判定',level:0,reason:'未取得・保存値・期限切れ'};
 const hy=item.id==='BAMLH0A0HYM2',yellow=hy?3:1.5,red=hy?5:2.5;
 const level=item.value>=red?3:item.value>=yellow?2:1;
 return {level,color:['gray','green','yellow','red'][level],label:['未判定','水準内','水準注意','水準警戒'][level],reason:`水準のみ：${yellow}%未満は緑、${yellow}〜${red}%未満は黄、${red}%以上は赤。上昇速度は別欄。`};
}
function pulseSpeedContext(items,banks,now=Date.now(),late=false){
 const speeds=[['BAMLH0A0HYM2','HY',.5],['BAMLC0A4CBBB','BBB',.2]].map(([id,label,threshold])=>{
  const item=items.find(x=>x.id===id),change=item?.changes?.['1m']?.value;
  const known=!late&&pulseUsable(item,now)&&Number.isFinite(change);
  return {id,label,threshold,known,change:known?change:null,date:item?.date||'未取得',hit:known&&change>=threshold};
 });
 const primary=speeds.some(x=>x.hit)?2:speeds.every(x=>x.known)?1:0;
 const bankHit=banks.broadLevel>=2||banks.regionalLevel>=2,bankKnown=banks.broadLevel>0&&banks.regionalLevel>0;
 const bothCredit=speeds.every(x=>x.hit);
 const level=primary===2?(bankHit?(bothCredit?4:3):2):primary;
 const label=level===4?'信用警戒拡大':level===3?'警戒強化':level===2?'一次警戒':level===1?'速度基準未満':'速度未判定';
 const detail=level===4?'HY・BBBの両方が急拡大し、銀行株の弱さも重なっています。投資適格社債を含む信用不安の広がりを警戒します。':primary===2?(bankHit?'信用の急拡大に銀行株下落も重なっています。':bankKnown?'信用が急拡大。銀行株下落を待たず一次警戒します。':'信用が急拡大。銀行側は一部未判定ですが、一次警戒は維持します。'):primary===1?(bankHit?'銀行株に弱さはありますが、信用の上昇速度は一次警戒基準未満です。':'信用の上昇速度は一次警戒基準未満です。'):bankHit?'銀行株に弱さがあります。信用の速度データ不足で段階は未判定です。':'信用の速度データが不足しています。';
 return {speeds,primary,bankHit,bankKnown,level,label,detail};
}
function pulseVixMacdHTML(items,speed,banks,now=Date.now(),late=false){
 const item=items.find(x=>x.id==='VIXCLS'),m=item?.macd_daily;
 const known=!late&&pulseUsable(item,now)&&m?.status==='ok'&&m.date===item.date&&m.value===item.value&&m.timeframe==='daily'&&JSON.stringify(m.parameters)==='[12,26,9]'&&m.count>=100&&[m.macd,m.signal,m.histogram].every(Number.isFinite)&&typeof m.above==='boolean'&&m.above===(m.macd>m.signal)&&Math.abs(m.histogram-(m.macd-m.signal))<1e-8;
 const signed=v=>(v>0?'+':'')+v.toFixed(3);
 const compare=(label,valid,hit,date)=>{
  const text=!known||!valid?'未判定':m.above&&hit?'警戒方向で一致':m.above?'MACDのみ警戒方向':hit?'警戒継続・MACDは不一致':'双方とも該当なし';
  return `<div class="pulse-bank"><span>${esc(label)}</span><b>${text}</b><p>基準日 ${esc(date||'未取得')}</p></div>`;
 };
 const rows=speed.speeds.map(x=>compare(`${x.label}の上昇速度`,x.known,x.hit,x.date)).join('')+compare('銀行セクター・KBE',banks.broadLevel>0,banks.broadLevel>=2,banks.banks?.to)+compare('地銀・KRE',banks.regionalLevel>0,banks.regionalLevel>=2,banks.regional?.to);
 return `<section class="pulse-credit pulse-vix-macd" aria-label="VIXの日足MACD補助情報"><h3>VIX 日足MACD <small>12・26・9 ／ 補助情報</small></h3><p><b>${known?(m.above?'シグナル線より上：警戒方向':'シグナル線以下：警戒方向の確認なし'):'未判定：データ不足・保存値・更新待ち'}</b></p>${known?`<p>MACD ${signed(m.macd)} ／ シグナル ${signed(m.signal)}<br>ヒストグラム ${signed(m.histogram)} pt<br>VIX基準日 ${esc(m.date)}</p>`:''}<div class="pulse-speed-values">${rows}</div><small>各指標の最新判定を比較しています。基準日・比較期間は異なります。一致は危機の確定ではなく、不一致も既存警戒の解除や買い信号ではありません。MACDは警戒度の加点・減点には使いません。VIXの20・30の信号は補助表示です。過去検証ではMACDの必須追加で有効警告を失う例がありました。</small></section>`;
}
function pulseSpeedHTML(s){
 const colors=['gray','green','yellow','red','red'];
 const rows=s.speeds.map(x=>`<div class="pulse-bank"><span>${x.label}の1か月変化</span><strong class="pulse-signal is-${x.known?(x.hit?'yellow':'green'):'gray'}">${x.known?(x.hit?'急拡大':'基準未満'):'未判定'}</strong><p>${x.known?`${x.change>0?'+':''}${x.change.toFixed(2)}%pt`:'—'} ／ 一次警戒 +${x.threshold.toFixed(2)}%pt以上<br>${esc(x.date)}までの比較${x.known?'':' · 現在の判定に使えません'}</p></div>`).join('');
 return `<section class="pulse-credit pulse-speed" aria-label="信用の上昇速度と警戒段階"><h3>信用の上昇速度 <strong class="pulse-signal is-${colors[s.level]}">${s.label}</strong></h3><p>${esc(s.detail)}</p><div class="pulse-speed-values">${rows}</div><p>① HYかBBBが急拡大 → 一次警戒<br>② さらにKBEかKREが下落基準に到達 → 警戒強化<br>③ HY・BBBの両方が急拡大＋銀行株の弱さ → 信用警戒拡大（4/4）</p>${s.speeds.some(x=>!x.known)||!s.bankKnown?'<p>一部データは未判定です。確認できた悪化は表示し、欠測を安全とは扱いません。</p>':''}<small>冒頭の4段階警戒度と同じ判定です。水準の信号とは別です。HY・BBBの両方が急拡大しても銀行株の下落基準未到達なら2/4です。4/4と3/4の暴落頻度の差は未検証です。銀行の下落基準と日付は下欄に表示。速度は各系列の1か月変化を使います。過去検証では誤報や見逃しが残り、銀行条件で警告が遅れる例もありました。暴落予測・売買指示ではありません。</small></section>`;
}
function pulseAlertSnapshot(speed,banks){
 return {level:speed.level,label:speed.label,primary:speed.primary,bankKnown:speed.bankKnown,speeds:speed.speeds.map(x=>({...x})),banks:[
  {label:'銀行セクター KBE',level:banks.broadLevel,value:banks.bankReturn,relative:banks.relative,from:banks.banks?.from||null,to:banks.banks?.to||null},
  {label:'地銀 KRE',level:banks.regionalLevel,value:banks.regionalReturn,relative:banks.regionalRelative,from:banks.regional?.from||null,to:banks.regional?.to||null}
 ]};
}
function pulseAlertHTML(current,feed,now=Date.now()){
 if(current.level===0)return '';
 const fresh=feed&&Number.isFinite(Date.parse(feed.generated_at))&&now-Date.parse(feed.generated_at)>=0&&now-Date.parse(feed.generated_at)<=36*3600000;
 const event=fresh&&feed.current?.level===current.level&&Array.isArray(feed.events)?feed.events.at(-1):null;
 const matched=event?.snapshot?.level===current.level&&Number.isFinite(Date.parse(event.confirmedAt))&&Array.isArray(event.snapshot.speeds)&&Array.isArray(event.snapshot.banks);
 const improving=matched&&['ease','clear'].includes(event.kind),eventAge=matched?now-Date.parse(event.confirmedAt):Infinity;
 const recentImprovement=improving&&eventAge>=0&&eventAge<=7*86400000;
 if(current.level===1&&!recentImprovement)return '';
 const snapshot=matched?event.snapshot:current;
 const label=current.level===4?'信用警戒拡大':current.level===3?'警戒強化':'一次警戒';
 const title=matched?(event.kind==='initial'?`${label}を初回確認`:event.kind==='ease'?`${label}へ低下`:`${label}へ変化`):`現在：${label}（変化履歴未確認）`;
 const stamp=matched?new Intl.DateTimeFormat('ja-JP',{timeZone:'Asia/Tokyo',year:'numeric',month:'numeric',day:'numeric',hour:'2-digit',minute:'2-digit',hour12:false}).format(new Date(event.confirmedAt)):null;
 const signed=x=>Number.isFinite(x)?`${x>0?'+':''}${x.toFixed(2)}`:'—';
 if(recentImprovement){
  const before=event.before,baseDate=event.beforeConfirmedAt?String(event.beforeConfirmedAt).slice(0,10):'未記録';
  const previousLabel=before?.label||['未判定','速度基準未満','一次警戒','警戒強化','信用警戒拡大'][event.fromLevel]||'前の警戒段階';
  const creditRows=snapshot.speeds.map(x=>{
   const prior=before?.speeds?.find(y=>(x.id&&y.id===x.id)||y.label===x.label),valid=x.known&&prior?.known&&Number.isFinite(x.change)&&Number.isFinite(prior.change);
   const delta=valid?Math.round((x.change-prior.change)*1e6)/1e6:null;
   const direction=delta===null?'改善幅は未確認':delta<0?`拡大速度が${Math.abs(delta).toFixed(2)}%pt低下`:delta>0?`拡大速度は${delta.toFixed(2)}%pt上昇`:'拡大速度は横ばい';
   return `<li><b>${esc(x.label)}：1か月変化 ${prior?.known?signed(prior.change):'—'} → ${x.known?signed(x.change):'—'}%pt</b><br>${direction}。${x.known?(x.hit?'急拡大基準には引き続き到達':'急拡大基準未満'):'現在は未判定'}<br><small>観測日 ${esc(prior?.date||'未記録')} → ${esc(x.date)}。差はスプレッド水準そのものの下落幅ではありません。</small></li>`;
  }).join('');
  const bankRows=snapshot.banks.map(x=>{
   const prior=before?.banks?.find(y=>y.label===x.label),valid=x.level>0&&prior?.level>0&&Number.isFinite(x.value)&&Number.isFinite(prior.value);
   const delta=valid?Math.round((x.value-prior.value)*1e6)/1e6:null;
   const direction=delta===null?'改善幅は未確認':delta>0?`月次騰落率が${delta.toFixed(2)}%pt改善`:delta<0?`月次騰落率は${Math.abs(delta).toFixed(2)}%pt悪化`:'月次騰落率は横ばい';
   return `<li><b>${esc(x.label)}：1か月 ${prior?.level?signed(prior.value):'—'} → ${x.level?signed(x.value):'—'}%</b><br>${direction}。S&P500比 ${prior?.level?signed(prior.relative):'—'} → ${x.level?signed(x.relative):'—'}%pt。${x.level===1?'下落基準未満':x.level>=2?'下落基準には引き続き到達':'現在は未判定'}<br><small>前回期間 ${esc(prior?.from||'未記録')} → ${esc(prior?.to||'未記録')} ／ 今回 ${esc(x.from||'未確認')} → ${esc(x.to||'未確認')}</small></li>`;
  }).join('');
  return `<section class="news-credit-alert is-improving" aria-label="市場の警戒改善"><span class="news-category">市場の重要変化</span><h2>${current.level===1?'信用の速度警戒を解除':esc(previousLabel+'から'+label+'へ低下')}</h2><p>${esc(stamp)} 日本時間に確認${event.afterGap?'（欠測後の再確認）':''}。${esc(event.beforeBasis||'前回確認')}（${esc(baseDate)}）との比較：</p><ul>${creditRows}${bankRows}</ul><p>${current.level===1?'HY・BBBの急拡大がともに基準未満となり、この速度警戒を解除しました。銀行株の弱さが残る場合は別途注意します。':current.level===3?'HY・BBBの同時急拡大が解消しました。一方の信用の急拡大と銀行株の弱さによる警戒強化は続いています。':'銀行株の下落基準が解消し、一次警戒へ下げました。信用の急拡大による一次警戒は続いています。'}</p><small>改善通知は確認から7日間表示。同じ状態の再取得で日時を更新しません。水準の警戒や他の市場リスクがなくなった意味ではなく、買い信号でもありません。比較期間が移るため月次騰落率の改善は、その間の株価上昇率とは異なります。最新値は下のMarket Pulseへ。</small></section>`;
 }
 const credit=snapshot.speeds.filter(x=>x.hit).map(x=>`<li><b>${esc(x.label)}：1か月 ${signed(x.change)}%pt</b>（一次警戒 +${Number(x.threshold).toFixed(2)}%pt以上）<br><small>${esc(x.date)}時点</small></li>`).join('');
 const bank=current.level>=3?snapshot.banks.filter(x=>x.level>=2).map(x=>`<li><b>${esc(x.label)}：1か月 ${signed(x.value)}%</b> ／ S&P500比 ${signed(x.relative)}%pt<br><small>${esc(x.from)} → ${esc(x.to)}。下落−5%以下、または下落かつ市場比−3%pt以下で確認。</small></li>`).join(''):'';
 return `<section class="news-credit-alert is-${current.level>=3?'red':'yellow'}" aria-label="市場の警戒変化"><span class="news-category">市場の重要変化</span><h2>${esc(improving?label+'が継続':title)}</h2><p>${stamp?`${esc(stamp)} 日本時間に確認${event.afterGap?'（欠測後の再確認）':''}。変化時の根拠：`:'現在の取得値に基づく警告です。初回点灯日時は未確認です。'}</p><ul>${credit}${bank}</ul><p>${current.level===4?'HY・BBBの両方の急拡大に銀行株の弱さが重なっています。投資適格社債まで含む信用不安の広がりを警戒します。':current.level===3?'信用の急拡大に銀行株の弱さが重なっています。':'信用が急拡大しています。銀行株下落を待たず一次警戒します。'}</p><small>現在も${label}。確認日時は当アプリの更新時刻で、市場での発生時刻とは異なります。同じ段階の再取得は新しい変化として記録しません。最新値と未判定項目は下のMarket Pulseへ。</small></section>`;
}
function pulseScoreContext(items,banks,now=Date.now(),late=false){
 const parts=[['BAMLH0A0HYM2','HY',3,.5],['BAMLC0A4CBBB','BBB',1.5,.2]].map(([id,label,threshold,speedThreshold])=>{
  const x=items.find(x=>x.id===id),valueKnown=!late&&pulseUsable(x,now),change=x?.changes?.['1m']?.value,speedKnown=valueKnown&&Number.isFinite(change);
  const levelPoint=valueKnown?(x.value>=threshold?.5:0):null,speedPoint=speedKnown?(change>=speedThreshold?.5:0):null;
  return {id,label,threshold,speedThreshold,value:valueKnown?x.value:null,change:speedKnown?change:null,date:x?.date||'未取得',levelPoint,speedPoint,known:valueKnown&&speedKnown,points:(levelPoint??0)+(speedPoint??0)};
 });
 const bankKnown=banks.broadLevel>0&&banks.regionalLevel>0,bankPoints=Math.max(0,(Math.max(banks.broadLevel,banks.regionalLevel)-1)/2);
 parts.push({id:'BANK',label:'銀行',known:bankKnown,points:bankPoints});
 const complete=parts.every(x=>x.known),confirmed=parts.reduce((s,x)=>s+x.points,0),score=complete?confirmed:null;
 return {model:'credit-bank-v3',score,confirmed,complete,parts,warning:confirmed>=1.5,label:complete?(score>=1.5?'早期警戒':'警戒基準未満'):confirmed>=1.5?'早期警戒・一部未判定':'判定保留',banks:[
  {label:'KBE',level:banks.broadLevel,value:banks.bankReturn,relative:banks.relative,from:banks.banks?.from||null,to:banks.banks?.to||null},
  {label:'KRE',level:banks.regionalLevel,value:banks.regionalReturn,relative:banks.regionalRelative,from:banks.regional?.from||null,to:banks.regional?.to||null}
 ]};
}
function pulseScoreRows(s,before=null){
 const signed=v=>Number.isFinite(v)?`${v>0?'+':''}${v.toFixed(2)}`:'未判定';
 const credit=s.parts.filter(x=>x.id!=='BANK').map(x=>{
  const p=before?.parts?.find(y=>y.id===x.id);
  return `<li><b>${x.label} ${x.known?x.points+' / 1点':'更新待ち（採点保留）'}</b>：水準 ${signed(x.value)}%（${x.threshold}%以上で0.5点）、1か月差 ${signed(x.change)}%pt（+${x.speedThreshold.toFixed(2)}以上で0.5点）<small>基準日 ${esc(x.date)}${p?` ／ 前回 水準 ${signed(p.value)}%・月差 ${signed(p.change)}%pt → 今回。水準差 ${signed(Number.isFinite(p.value)&&Number.isFinite(x.value)?x.value-p.value:null)}%pt、拡大速度差 ${signed(Number.isFinite(p.change)&&Number.isFinite(x.change)?x.change-p.change:null)}%pt` :''}</small></li>`;
 }).join('');
 const bank=s.banks.map(x=>{
  const p=before?.banks?.find(y=>y.label===x.label);
  return `<li><b>${x.label}</b>：1か月 ${signed(x.value)}% ／ S&P500比 ${signed(x.relative)}%pt<small>${esc(x.from||'未取得')} → ${esc(x.to||'未取得')}${p?` ／ 前回 ${signed(p.value)}% → 今回。月次騰落率差 ${signed(Number.isFinite(p.value)&&Number.isFinite(x.value)?x.value-p.value:null)}%pt`:''}</small></li>`;
 }).join('');
 return `<ul>${credit}${bank}</ul><p>銀行 ${s.parts[2].known?s.parts[2].points+' / 1点':'更新待ち（採点保留）'}：KBE・KREの悪い方のみ。月間−5%以下、または下落かつ市場比−3%pt以下で0.5点。−10%以下、または下落かつ市場比−7%pt以下で1点。</p>`;
}
function pulseScoreHeadlineHTML(s,metrics,signals,feed=null){
 const extras=metrics.map((x,i)=>({name:x.label,s:signals[i]})).filter(x=>x.s.level>=2||!x.s.level).map(x=>`${x.name}：${x.s.label}`);
 const previous=feed?.model===s.model&&feed.lastConfirmed?.complete&&Number.isFinite(feed.lastConfirmed.score)?feed.lastConfirmed:null;
 const basis=previous?[...new Set([...(previous.parts||[]).map(x=>x.date),...(previous.banks||[]).map(x=>x.to)].filter(x=>x&&x!=='未取得'))].sort():[];
 const waiting=!s.complete?`<p><b>データ更新待ち：${esc(s.parts.filter(x=>!x.known).map(x=>x.label).join('・'))}</b>。取得できない指標は0点にせず採点を保留しています。警戒解除・改善の判定ではありません。${s.warning?'確認できた指標だけでも早期警戒基準に達しています。':''}</p>${previous?`<p>前回確定：<b>${previous.score} / 3 · ${esc(previous.label)}</b><small>観測日 ${esc(basis.join('・'))}。過去の判定であり、現在のスコアではありません。</small></p>`:''}`:'';
 const bank=s.parts.find(x=>x.id==='BANK'),falling=(s.banks||[]).filter(x=>Number.isFinite(x.value)&&x.value<0);
 const bankNote=bank?.known&&bank.points===0&&falling.length?`<p>銀行株は下落中（${esc(falling.map(x=>x.label+' '+x.value.toFixed(2)+'%').join('、'))}／1か月）。現在の加点基準には未到達です。0点は横ばい・上昇を意味しません。</p>`:'';
 return `<div class="pulse-summary"><b>警戒スコア ${s.complete?s.score+' / 3 · '+esc(s.label):'更新待ち · 判定保留'}</b>${waiting}<p class="pulse-score-parts">${s.parts.map(x=>`<span>${x.label} ${x.known?x.points+'/1':'更新待ち'}</span>`).join('')}</p>${bankNote}<small>1.5点以上で早期警戒。点数は条件の重なりで、暴落確率ではありません。欠測や0点も安全を意味しません。</small>${extras.length?`<p class="pulse-other">補助情報：${esc(extras.join(' ／ '))}</p>`:''}</div>`;
}
function pulseScoreHTML(s){
 return `<section class="pulse-credit"><h3>3点の内訳：水準＋上昇速度＋銀行</h3>${pulseScoreRows(s)}<small>信用の水準と速度を各0.5点、銀行を最大1点。VIX・日本株信用需給は二段階目の絞り込みに使い、3点には加減点しません。日足MACDは補助情報です。1.5点は早めに気づくための基準で、点数が上がるほど的中率が必ず上がるとは確認できていません。</small></section>`;
}
function pulseScoreAlertHTML(s,feed,now=Date.now()){
 const fresh=feed?.model===s.model&&Number.isFinite(Date.parse(feed.generated_at))&&now-Date.parse(feed.generated_at)>=0&&now-Date.parse(feed.generated_at)<=36*3600000;
 const e=fresh&&s.complete&&feed.current?.score===s.score?feed.events?.at(-1):null;
 const matched=e?.snapshot?.model===s.model&&e.snapshot.score===s.score;
 const recent=matched&&now-Date.parse(e.confirmedAt)>=0&&now-Date.parse(e.confirmedAt)<=7*86400000;
 // The headline already shows current risk. Reserve this card for real, recent changes.
 if(!recent||e.kind==='method-change')return '';
 const title=recent?(e.kind==='method-change'?'警戒スコアを新方式へ変更':e.kind==='clear'?'早期警戒の基準を下回りました':e.kind==='ease'?'警戒スコアが低下':e.kind==='rise'?'警戒スコアが上昇':'早期警戒を初回確認'):`現在：${s.label}`;
 const stamp=recent?new Intl.DateTimeFormat('ja-JP',{timeZone:'Asia/Tokyo',month:'numeric',day:'numeric',hour:'2-digit',minute:'2-digit'}).format(new Date(e.confirmedAt)):'';
 return `<section class="news-credit-alert is-${recent&&['ease','clear'].includes(e.kind)?'improving':s.confirmed>=2?'red':'yellow'}"><span class="news-category">市場の重要変化</span><h2>${esc(title)} · ${s.complete?s.score:'確認分 '+s.confirmed}/3</h2><p>${recent?esc(stamp)+' 日本時間に確認。':'変化日時は未確認。'}${recent&&e.kind==='method-change'?'旧4段階との点数差は市場の改善・悪化ではありません。':recent&&e.before?`前回 ${e.before.score}/3 → 今回 ${s.score}/3。`:''}</p><details><summary>指標の値と変化を見る</summary>${pulseScoreRows(recent?e.snapshot:s,recent?e.before:null)}<small>HY・BBBの水準差はマイナスが縮小、拡大速度差はマイナスが鈍化。銀行の月次騰落率差はプラスが改善ですが、その間の株価上昇率とは異なります。基準変更と市場変化を区別し、欠測では解除しません。確認日時は観測日・市場発生時刻とは異なります。</small></details></section>`;
}
function pulseResearchHTML(){
 return `<section class="pulse-credit"><h3>検証からの使い方</h3><p>早期発見を優先して1.5/3点を採用。2016〜2025年の価格10%下落局面は日経3/4・ダウ4/5を事前検知しましたが、新規警告後63営業日以内に10%追加下落しなかった例も日経65/80・ダウ72/80あります。局面の検知と警告後の追加下落は別の集計です。</p><p>VIX20以上や日足MACDを必須にすると有効な警告も失いました。信用倍率・買い残との組合せを二段階目に表示します。特異度は上がりましたが感度は低下し、期間でも不安定でした。高得点まで待つ運用や、点数から将来確率を出す運用は採用しません。</p><h3>下落後の回復を見る視点</h3><p>下落後にHY・BBBが縮小し、銀行全体・地銀が上昇し、VIXが低下するかを確認します。10%下落後20営業日の同時改善群は半年後の回復が多かった一方、20%下落では再現しませんでした。回復予測への加点はしません。</p><p>この研究の回復は、下落到達から126営業日後に警告前価格へ戻ること。高値回復とは異なります。表示している月次指標は現在の観察用で、暴落起点の20営業日判定ではありません。</p><small>同じ暴落の反復警告、少数事例、探索済みの歴史を含むため、普遍的な最適方法・校正済み確率・半年で戻る保証ではありません。2026/10/20比較に基づく監視方法です。</small></section>`;
}

function pulseConfirmationContext(score,items,margin,now=Date.now(),late=false){
 const x=items.find(x=>x.id==='VIXCLS'),vk=!late&&pulseUsable(x,now);
 const age=now-Date.parse(margin?.generated_at),observationAge=now-Date.parse(margin?.date);
 const mk=margin?.status==='fresh'&&age>=0&&age<=36*3600000&&observationAge>=0&&observationAge<=15*86400000&&Date.parse(margin?.published)<=now;
 const rk=mk&&Number.isFinite(margin.ratio),bk=mk&&margin.baselineCount===156&&Number.isFinite(margin.normalized)&&Number.isFinite(margin.normMedian156)&&margin.normMedian156>0;
 const base=score.complete?score.warning:score.warning?true:null,vix=vk?x.value>=20:null,ratio=rk?margin.ratio>=3:null,buy=bk?margin.normalized>=margin.normMedian156:null;
 // Unknown inputs remain unknown, rather than looking like an improvement.
 const joint=(...xs)=>xs.some(v=>v===null)?null:xs.every(v=>v);
 return {model:'vix-margin-confirm-v1',base,vix,ratio,buy,ratioJoint:joint(base,vix,ratio),buyJoint:joint(base,vix,buy),
  vixValue:vk?x.value:null,vixDate:x?.date||null,ratioValue:rk?margin.ratio:null,buyNormalized:bk?margin.normalized:null,buyMedian:bk?margin.normMedian156:null,
  marginDate:margin?.date||null,published:margin?.published||null,turnoverDate:margin?.turnoverDate||null,buyMillion:mk?margin.buyMillion:null};
}
function pulseConfirmationHTML(c,feed,now=Date.now()){
 const text=v=>v===null?'未判定':v?'成立':'未成立';
 const fresh=feed&&now-Date.parse(feed.generated_at)>=0&&now-Date.parse(feed.generated_at)<=36*3600000;
 const e=fresh?feed.confirmationEvents?.at(-1):null;
 const recent=e&&e.snapshot?.model===c.model&&['base','vix','ratio','buy'].every(k=>e.snapshot[k]===c[k])&&now-Date.parse(e.confirmedAt)>=0&&now-Date.parse(e.confirmedAt)<=7*86400000;
 const label=c.buyJoint===true?'VIX＋買い残の追加確認あり':c.ratioJoint===true?'VIX＋信用倍率の追加確認あり':c.buyJoint===null||c.ratioJoint===null?'追加確認は一部未判定':'追加確認は未成立';
 const n=(x,d=2)=>Number.isFinite(x)?x.toFixed(d):'未判定';
 const changed=recent&&e.before?['base','vix','ratio','buy'].filter(k=>e.before[k]!==c[k]).map(k=>`${{base:'基本警戒',vix:'VIX20以上',ratio:'信用倍率3倍以上',buy:'規模調整買い残多'}[k]} ${text(e.before[k])} → ${text(c[k])}`).join(' ／ '):'';
 return `<section class="pulse-credit pulse-confirmation" aria-label="VIXと日本株信用の二段階確認"><h3>二段階確認 · ${label}</h3><p>基本警戒 ${text(c.base)} → VIX＋信用倍率 ${text(c.ratioJoint)} ／ VIX＋買い残 ${text(c.buyJoint)}</p>${recent?`<p><b>${e.kind==='initial'?'追加確認の監視を開始':'追加確認条件が変化'}</b> · ${esc(new Intl.DateTimeFormat('ja-JP',{timeZone:'Asia/Tokyo',month:'numeric',day:'numeric',hour:'2-digit',minute:'2-digit'}).format(new Date(e.confirmedAt)))} 日本時間<br>${esc(changed)}</p>`:''}<details><summary>追加条件の値・検証結果を見る</summary>${recent&&e.before?`<p>前回確認 → 今回：VIX ${n(e.before.vixValue)} → ${n(c.vixValue)}、信用倍率 ${n(e.before.ratioValue)} → ${n(c.ratioValue)}倍、規模調整買い残 ${n(e.before.buyNormalized,3)} → ${n(c.buyNormalized,3)}。観測日・比較基準の更新を含みます。</p>`:''}<p>VIX ${n(c.vixValue)}（${esc(c.vixDate||'未取得')}）／20以上：${text(c.vix)}<br>日本株信用倍率 ${n(c.ratioValue)}倍／3倍以上：${text(c.ratio)}<br>規模調整買い残 ${n(c.buyNormalized,3)}／過去156週中央値 ${n(c.buyMedian,3)}以上：${text(c.buy)}</p><p>信用残高 ${esc(c.marginDate||'未取得')}申込分、${esc(c.published||'未確認')}公表。買い残 ${Number.isFinite(c.buyMillion)?(c.buyMillion/1e6).toFixed(2)+'兆円':'未判定'}。売買代金 ${esc(c.turnoverDate||'未取得')}月末分。</p><p>基本1.5点以上に「VIX20以上＋信用倍率3倍以上」、または別条件の「VIX20以上＋規模調整買い残多」を重ね、警告を絞り込む確認です。3点には加点せず、未成立でも基本の早期警戒は解除しません。</p><p>2016〜2025年の日経・63営業日10%追加下落の同一既知日比較：特異度は基本72.4% → VIX＋倍率87.2%／VIX＋買い残95.2%。一方、感度は26.2% → 15.6%／5.5%。特異度は暴落しなかった日を警告なしとできた割合で、的中率ではありません。絞り込みには見逃しとの交換条件があり、将来保証ではありません。</p><small>倍率は株数の買残÷売残。規模調整は買残金額÷直近公表済み東証月間平均売買代金。過去156週中央値と比較し、現在値は中央値に含めません。残高と売買代金の市場範囲は完全一致せず、換金日数ではありません。週次データ・日次VIXの基準日は異なります。未取得・保存値・期限切れは未判定。<a href="https://www.jpx.co.jp/markets/statistics-equities/margin/04.html" target="_blank" rel="noopener">JPX信用残高</a></small></details></section>`;
}
function pulseMetric(items,id,label,digits,unit,changePeriod=''){
 const item=items.find(x=>x.id===id),value=item?.value,change=item?.changes?.[changePeriod]?.value;
 return {id,item,label,value:Number.isFinite(value)?value.toFixed(digits):'—',unit,date:item?.date||'未取得',saved:item?.status&&item.status!=='fresh',change:Number.isFinite(change)?change:null};
}
function pulseCreditContext(items,extra,engine,now=Date.now()){
 // Filter each source's freshness before common-date comparison. No missing=zero.
 const combined=[...items,...(extra?.items||[])].filter(x=>pulseUsable(x,now));
 const credit=engine.aligned(combined,['BAMLH0A0HYM2','BAMLC0A4CBBB'],30,now);
 const banks=engine.aligned(combined,['KBE','SP500'],30,now);
 const regional=engine.aligned(combined,['KRE','SP500'],30,now);
 const bankQuarter={KBE:engine.aligned(combined,['KBE','SP500'],90,now),KRE:engine.aligned(combined,['KRE','SP500'],90,now)};
 const transmission=engine.aligned(combined,['KBE','KRE','SP500','BAMLC0A4CBBB'],30,now);
 const rates=engine.aligned(combined,['DGS10','DGS2'],30,now);
 const percent=x=>x&&x.before>0?100*x.change/x.before:null;
 const bankReturn=percent(banks?.values.KBE),marketReturn=percent(banks?.values.SP500);
 const relative=Number.isFinite(bankReturn)&&Number.isFinite(marketReturn)?bankReturn-marketReturn:null;
 const bankSignal=(value,rel)=>!Number.isFinite(value)||!Number.isFinite(rel)?0:value<=-10||(value<0&&rel<=-7)?3:value<=-5||(value<0&&rel<=-3)?2:1;
 const broadLevel=bankSignal(bankReturn,relative),regionalReturn=percent(regional?.values.KRE),regionalMarket=percent(regional?.values.SP500);
 const regionalRelative=Number.isFinite(regionalReturn)&&Number.isFinite(regionalMarket)?regionalReturn-regionalMarket:null;
 const regionalLevel=bankSignal(regionalReturn,regionalRelative),bankLevel=Math.max(broadLevel,regionalLevel);
 let transmissionText='銀行セクター・地銀・BBBの共通日比較は未判定';
 if(transmission){
  const v=transmission.values,kbe=percent(v.KBE),kre=percent(v.KRE),sp=percent(v.SP500),b=v.BAMLC0A4CBBB;
  const weak=bankSignal(kbe,kbe-sp)>=2||bankSignal(kre,kre-sp)>=2,bbbWidening=b.change>=.2;
  transmissionText=weak&&bbbWidening?'銀行株の弱さとBBB拡大が同時進行（信用不安の広がりを警戒）':weak?'銀行株に弱さ、BBBへの広がりは急拡大基準未満':bbbWidening?'BBBは拡大、銀行株下落との同時悪化は未確認':'銀行株とBBBの同時悪化は基準未満';
 }
 const hy=credit?.values.BAMLH0A0HYM2,bbb=credit?.values.BAMLC0A4CBBB;
 const hyBad=!!hy&&(hy.value>=3||hy.change>=.5),bbbBad=!!bbb&&(bbb.value>=1.5||bbb.change>=.2);
 const rateBad=!!rates&&(rates.values.DGS10.change>=.25||rates.values.DGS2.change>=.25);
 const rateKnown=!!rates,creditKnown=!!credit;
 let kind='接続指標は警戒基準内';
 if((hyBad||bbbBad)&&rateBad)kind='金利上昇と信用不安が併存';
 else if(hyBad||bbbBad)kind=bankLevel>=2&&bbbBad?'銀行株とBBBに警戒材料':'信用リスク型の警戒';
 else if(rateBad)kind=creditKnown?'金利上昇型の候補':'金利上昇・信用側は未判定';
 else if(bankLevel>=2)kind='銀行株が弱い・原因は未特定';
 else if(!creditKnown||!rateKnown||!broadLevel||!regionalLevel)kind='一部未判定';
 const spreadText=!credit?'HY・BBBの共通日比較は未確認':hy.change>=.5&&bbb.change>=.2?'HY・BBBが同時拡大（信用不安の広がりを警戒）':bbb.change>=.2?'BBBも拡大（HYとの因果関係は未確定）':hy.change>=.5?'HY拡大、BBBへの広がりは基準未満':'HY・BBBの同時急拡大は基準未満';
 return {bankQuarter,kind,credit,banks,rates,bankReturn,marketReturn,relative,bankLevel,broadLevel,regional,regionalReturn,regionalRelative,regionalLevel,transmission,transmissionText,spreadText};
}
function pulseBankTrend(month,quarter){
 if(!Number.isFinite(month)||!Number.isFinite(quarter))return '期間比較は未判定（データ不足）';
 if(month<0&&quarter<0)return '1か月・3か月とも下落';
 if(month>0&&quarter<0)return '3か月では下落、直近1か月は持ち直し';
 if(month<0&&quarter>0)return '3か月では上昇、直近1か月は悪化';
 if(month>0&&quarter>0)return '1か月・3か月とも上昇';
 return '一方または両期間で横ばい';
}
function pulseCreditHTML(context,extra,now=Date.now()){
 const c=context,signed=(x,d=2)=>Number.isFinite(x)?(x>0?'+':'')+x.toFixed(d):'—';
 const names=['判定保留','基準内','注意','警戒'],colors=['gray','green','yellow','red'];
 const bankRow=(label,pair,value,relative,level,id)=>{
  const q=c.bankQuarter?.[id],v=q?.values?.[id],sp=q?.values?.SP500;
  const qr=v?.before>0?100*v.change/v.before:null,sr=sp?.before>0?100*sp.change/sp.before:null;
  const sameEnd=!!pair&&!!q&&pair.to===q.to;
  return `<div class="pulse-bank"><span>${label}</span><strong class="pulse-signal is-${colors[level]}">1か月判定：${names[level]}</strong><p>${pair?`1か月 ${signed(value)}% ／ S&P500比 ${signed(relative)}%pt（${esc(pair.from)} → ${esc(pair.to)}）`:'1か月：共通日のETF・S&P500データ不足'}</p><p>${q?`3か月 ${signed(qr)}% ／ S&P500比 ${signed(Number.isFinite(qr)&&Number.isFinite(sr)?qr-sr:null)}%pt（${esc(q.from)} → ${esc(q.to)}）`:'3か月：共通日のETF・S&P500データ不足'}</p><p><b>${esc(sameEnd?pulseBankTrend(value,qr):pair&&q?'期間比較は未判定（観測日が異なります）':'期間比較は未判定（データ不足）')}</b></p></div>`;
 };

 const t=c.transmission,tv=t?.values,pct=x=>100*x.change/x.before;
 const transmissionDetail=t?`共通期間 ${esc(t.from)} → ${esc(t.to)}：KBE ${signed(pct(tv.KBE))}%、KRE ${signed(pct(tv.KRE))}%、地銀−銀行セクター ${signed(pct(tv.KRE)-pct(tv.KBE))}%pt、BBB ${signed(tv.BAMLC0A4CBBB.change)}%pt。`:'';
 const items=extra?.items||[],row=(id,label,quarterly=false)=>{
  const x=items.find(x=>x.id===id),valid=pulseUsable(x,now),value=Number.isFinite(x?.value)?x.value.toFixed(2)+'%':'未取得',change=x?.changes?.[quarterly?'3m':'1m']?.value;
  return `<div><span>${esc(label)}</span><b>${esc(value)}</b><small>${esc(x?.date||'未取得')}${quarterly?'対象期':''}${valid?'':' · 現在の判定には使いません'}${Number.isFinite(change)?` ／ ${quarterly?'前期差':'1か月'} ${signed(change)}%pt`:''}</small></div>`;
 };
 return `<section class="pulse-credit" aria-label="銀行と信用リスク"><h3>${esc(c.kind)}</h3><p>${esc(c.spreadText)}${c.credit?`。共通期間 ${esc(c.credit.from)} → ${esc(c.credit.to)}：HY ${signed(c.credit.values.BAMLH0A0HYM2.change)}%pt、BBB ${signed(c.credit.values.BAMLC0A4CBBB.change)}%pt。`:''}</p>${bankRow('米銀行セクター・KBE',c.banks,c.bankReturn,c.relative,c.broadLevel,'KBE')}${bankRow('米地銀・KRE',c.regional,c.regionalReturn,c.regionalRelative,c.regionalLevel,'KRE')}<p><b>${esc(c.transmissionText)}</b><br>${transmissionDetail}</p><small>1か月は約30日前、3か月は約90日前の共通営業日との比較です。採点と信号色は従来の1か月条件を使用し、3か月と状態説明は補助表示です。持ち直しは下落リスクの解消や今後の上昇を意味しません。KBEは銀行セクターの代理で全銀行を網羅せず、地銀も多く含みます。KREと構成銘柄が重複します。日次終値・配当なしで比較。株価下落とBBB拡大の同時発生は、波及の因果を証明しません。</small><details class="pulse-reference"><summary>借換え環境・貸出基準を見る</summary><div class="pulse-refinance">${row('BAMLH0A0HYM2EY','HY社債利回り')}${row('BAMLC0A4CBBBEY','BBB社債利回り')}${row('DRTSCIS','小企業向け貸出基準・厳格化超',true)}${row('DRTSCILM','大中企業向け貸出基準・厳格化超',true)}</div><p>借換えは金利とスプレッドの両方が重要。社債利回りは既発債市場の参考値で、個社の借換え金利ではありません。旧借入金利・今後の満期額・発行量/発行中止・利払い余力は別途確認します。</p><p>貸出基準は「厳格化した銀行−緩和した銀行」の純割合。プラスは厳格化超、マイナスは緩和超。四半期調査で速報性は低く、日付は対象期です。貸出減少には需要減もあるため、供給制約と区別します。</p><p>地銀は預金流出・商業用不動産・債券評価損も確認。米地銀専用の<a href="https://www.ssga.com/us/en/intermediary/etfs/state-street-spdr-sp-regional-banking-etf-kre" target="_blank" rel="noopener">KRE</a>を自動取得し、銀行セクターの<a href="https://www.ssga.com/us/en/intermediary/etfs/state-street-spdr-sp-bank-etf-kbe" target="_blank" rel="noopener">KBE</a>と別表示。日本の地銀とは区別します。</p><p>銀行株安＋HY/BBB拡大＋貸出厳格化が重なるほど信用収縮を警戒しますが、ここで因果やクレジットクランチを確定しません。</p><p><a href="https://finance.yahoo.com/quote/KBE/history/" target="_blank" rel="noopener">KBE価格</a> · <a href="https://finance.yahoo.com/quote/KRE/history/" target="_blank" rel="noopener">KRE価格</a> · <a href="https://fred.stlouisfed.org/series/DRTSCIS" target="_blank" rel="noopener">貸出基準</a> · <a href="https://fred.stlouisfed.org/series/BAMLH0A0HYM2EY" target="_blank" rel="noopener">HY利回り</a> · <a href="https://fred.stlouisfed.org/series/BAMLC0A4CBBBEY" target="_blank" rel="noopener">BBB利回り</a></p></details></section>`;
}
function pulseCurve(r){
 const curve=r?.curve,a=curve?.values?.DGS10?.change,b=curve?.values?.DGS2?.change,label=r?.curveLabel||'';
 if(!curve||!Number.isFinite(a)||!Number.isFinite(b))return {label:'判定保留',detail:'共通日の金利データ不足'};
 const names=[['Bull Steepening','ブル・スティープニング'],['Bull Flattening','ブル・フラットニング'],['Bear Steepening','ベア・スティープニング'],['Bear Flattening','ベア・フラットニング']];
 let ja=names.find(x=>label.includes(x[0]))?.[1];
 if(!ja&&label.includes('概ね横ばい'))ja=a>0&&b>0?'ベア・パラレル':a<0&&b<0?'ブル・パラレル':'長短差は概ね横ばい';
 if(!ja)ja='金利の方向が混在';
 const signed=v=>(v>0?'+':'')+v.toFixed(2);
 return {label:ja,detail:`1か月変化：2年 ${signed(b)}%pt ／ 10年 ${signed(a)}%pt`};
}
function pulseHeadlineHTML(speed,metrics,signals,banks){
 const signed=v=>(v>0?'+':'')+v.toFixed(2);
 const credit=speed.speeds.map(x=>`${x.label} ${x.known?signed(x.change)+'%pt':'未判定'}`).join(' ／ ');
 const dates=[...new Set(speed.speeds.filter(x=>x.known).map(x=>x.date))].join('・');
 const bankNames=['未判定','基準内','注意','警戒'];
 const other=metrics.map((x,i)=>({name:x.label,signal:signals[i]})).filter(x=>x.signal.level>=2||!x.signal.level).map(x=>`${x.name}：${x.signal.label}`);
 return `<div class="pulse-summary"><b>${speed.level?'警戒度 '+speed.level+' / 4 · ':''}${esc(speed.label)}</b><p>${esc(credit)}（1か月差）${dates?`<small>基準日 ${esc(dates)}</small>`:''}<br>銀行 ${bankNames[banks.broadLevel]} ／ 地銀 ${bankNames[banks.regionalLevel]}</p><p>${esc(speed.detail)}</p>${other.length?`<p class="pulse-other">別の注意点：${esc(other.join(' ／ '))}</p>`:''}<small>速度・銀行による警戒度。1でも安全や買いの判定ではありません。</small></div>`;
}
function marginPressureHTML(d){
 const f=v=>typeof v==='number'&&Number.isFinite(v)?(v>=0?'+':'')+v.toFixed(1)+'%':'未取得';
 const p=d?.pressure;
 if(!p)return '<section class="japan-market"><strong>信用取引の圧力</strong><p>追加データ未取得 · 3点スコアへの加点なし</p></section>';
 const old=d.status!=='fresh'||Date.now()-Date.parse(d.date+'T00:00:00+09:00')>14*86400000;
 let context='株価との組み合わせは未判定';
 if(Number.isFinite(p.topix4wPct)&&Number.isFinite(p.buy4wPct))context=p.buy4wPct>0?(p.topix4wPct<0?'株価下落と買い残増加が重なる':'買い残増加・同期間の株価は下落せず'):(p.topix4wPct<0?'株価下落と買い残減少が重なる':'買い残は減少または横ばい');
 return `<section class="japan-market"><strong>信用取引の圧力 <small>補助・加点なし</small></strong><p>買い残4週 ${f(p.buy4wPct)} ／ TOPIX同期間 ${f(p.topix4wPct)}</p><details><summary>信用残高・評価損益率を見る</summary><p>${esc(context)}${old?'（保存値・更新確認が必要）':''}。買い残減少だけで投げ売り完了とは判断しません。</p><p>買い残 ${Number.isFinite(d.buyMillion)?(d.buyMillion/1e6).toFixed(2)+'兆円':'未取得'}、前週比 ${f(p.buy1wPct)}。残高基準 ${esc(d.date)}、公表 ${esc(d.published)}。4週比較 ${esc(p.fromDate)}〜${esc(p.toDate)}。株価は同じ両日の終値を確認できた場合のみ表示。</p><p>市場全体の信用評価損益率：外部掲載値 ${f(p.reportedPnl?.value)}${p.reportedPnl?.date?'（'+esc(p.reportedPnl.date)+'対象週）':''}。4週変化 ${Number.isFinite(p.reportedPnl?.change4wPp)?esc(p.reportedPnl.change4wPp.toFixed(2))+'ポイント':'未取得'}。${p.reportedPnl?.status!=='fresh'?'最新値は未確認。':''}<br>当アプリ独自推計は未実施。${esc(p.reportedPnl?.note||'')} 信用残高と指数だけから追証発生水準は算出できません。${/^https:\/\//.test(p.reportedPnl?.source||'')?'<br><a href="'+esc(p.reportedPnl.source)+'" target="_blank" rel="noopener">評価損益率の掲載元</a>':''}</p><p>${esc(d.note||'')}</p>${/^https:\/\//.test(d.source||'')?`<a href="${esc(d.source)}" target="_blank" rel="noopener">JPX公表資料</a>`:''}</details></section>`;
}
function holdingFactors(n){
 const themes=(n?.themes||[]).join(' '),business=n?.business||'',out=[];
 if(/半導体|電子基板/.test(themes+' '+business))out.push('半導体の投資・生産');
 if(/AI|データセンター/.test(themes))out.push('AI・データセンター需要');
 if(/電力|電気設備|空調|自動制御/.test(themes+' '+business))out.push('電力・建物設備の投資更新');
 if(/航空|防衛/.test(themes))out.push('航空・防衛需要');
 if(/食品|飲料|製粉/.test(themes))out.push('食品・飲料需要と製造費');
 if(/道路|橋|河川|自治体/.test(business))out.push('公共インフラ整備');
 if(/薬局/.test(themes))out.push('薬局のIT投資・利用');
 if(/クリーンエネルギー/.test(themes))out.push('クリーンエネルギー設備投資');
 return out;
}
function portfolioExposure(positions,ns){
 const groups={},unknown=[],valid=[],unpriced=[];let total=0,credit=0;
 for(const p of positions){
  const priced=Number.isFinite(p.price)&&p.price>0&&Number.isFinite(p.shares)&&p.shares>0;
  const amount=priced?p.price*p.shares:null;
  if(!priced){unpriced.push(p);continue;}
  const row={...p,amount};valid.push(row);total+=amount;if(/信用/.test(p.acct||''))credit+=amount;
  const factors=holdingFactors(ns[p.code]);if(!factors.length)unknown.push(row);
  for(const label of factors){const g=groups[label]||(groups[label]={label,amount:0,credit:0,rows:[]});g.amount+=amount;if(/信用/.test(p.acct||''))g.credit+=amount;g.rows.push(row);}
 }
 return {total,credit,valid,unpriced,unknown,groups:Object.values(groups).sort((a,b)=>b.amount-a.amount)};
}
function portfolioImpactHTML(positions,ns,rs,meta){
 if(!positions.length)return '<section class="japan-market"><strong>自分の保有への影響</strong><p>保有情報の同期・登録後に表示します。</p></section>';
 const e=portfolioExposure(positions,ns),money=v=>(v/10000).toLocaleString('ja-JP',{maximumFractionDigits:1})+'万円';
 const lead=e.groups[0];const today=new Date().toLocaleDateString('sv-SE',{timeZone:'Asia/Tokyo'});
 const priceDates=[...new Set(e.valid.map(p=>p.priceDate||'日付不明'))].sort();
 const allRows=positions.map(p=>{const n=ns[p.code],r=rs[p.code],date=n?.earnings_dates?.next?.date;return `<li><a href="#company/${esc(p.code)}">${esc(n?.name||p.code)}</a> · ${esc(p.acct||'口座区分不明')} · ${Number.isFinite(p.price)&&p.price>0?money(p.price*p.shares):'時価未取得'}<br>決算：${date?esc(date)+(date<today?'（予定日経過・再確認）':'（保存された予定）'):'次回予定未確認'}／確認 ${esc(n?.earnings_dates?.checked_on||'不明')}<br>見直す条件：${esc(r?.change_conditions||n?.counter||'調査条件未登録')}<br><small>研究 ${esc(n?.updated||'未登録')} · ${esc(n?.business||'事業の確認待ち')}</small></li>`;}).join('');
 return `<section class="japan-market"><strong>自分の保有への影響 <small>端末内で集計</small></strong><p>${lead?`${esc(lead.label)}に関係 ${money(lead.amount)}（評価可能時価の${(lead.amount/e.total*100).toFixed(1)}%）`:'共通要因は分類待ち'} ／ 信用保有 ${money(e.credit)}</p><details><summary>共通要因ごとの保有額・決算・見直し条件</summary><p>保有基準 ${esc(meta.date||'不明')} · ${meta.complete?'全保有として登録':'全量確認なし・登録分のみ'}。株価基準 ${esc(priceDates.join(' / '))}。現在値の再取得や証券会社残高との照合ではありません。</p><p>評価可能な株式時価 ${money(e.total)}、うち信用 ${money(e.credit)}。時価欠測 ${e.unpriced.length}口座行、分類待ち ${e.unknown.length}口座行。現金・借入・保証金を含む純資産比率ではありません。口座区分不明は信用額へ推測算入しません。</p><ul>${e.groups.map(g=>`<li><b>${esc(g.label)}：${money(g.amount)}</b> ／ 信用 ${money(g.credit)}<br>${[...new Set(g.rows.map(p=>ns[p.code]?.name||p.code))].map(esc).join('・')}</li>`).join('')}</ul><p>保存された研究のテーマ・事業説明から抽出した「共通要因への関係候補」です。関係する銘柄の全時価を表示し、当該事業への売上配分や損失予測を意味しません。複数要因に重複するため各行は合算できません。半導体でも装置は設備投資、材料は生産量・工程・採用に左右され、感応度は同じではありません。</p><ul>${allRows}</ul><p><a href="#today/inv:vPf">保有情報・株価を確認する</a></p></details></section>`;
}
function japanMarketHTML(d, now=Date.now()) {
 const num=(v,n=1)=>typeof v==='number'&&Number.isFinite(v)?v.toFixed(n):'未判定';
 if(!d||!d.asOf||!d.evaluated)return '<section class="japan-market"><strong>日本株の広がり・売られ方</strong><p>データ未取得（3点スコアとは別）</p></section>';
 const age=now-Date.parse(d.asOf+'T15:30:00+09:00'),old=!Number.isFinite(age)||age>96*3600000;
 return `<section class="japan-market"><strong>日本株の広がり・売られ方 <small>補助情報・加点なし</small></strong><p>下落 ${num(d.downPct)}%の銘柄 ／ 売買代金 ${num(d.turnoverRatio20,2)}倍<span>（直前20営業日平均比）</span></p><small>${esc(d.asOf)} 終値 · ${esc(d.evaluated)}/${esc(d.universe)}社${old?' · 保存値が古いため最新状況は未確認':''}</small><details><summary>広がり・売買の内訳を見る</summary><p>上昇 ${esc(d.up)}社 ／ 下落 ${esc(d.down)}社 ／ 横ばい ${esc(d.unchanged)}社。騰落率中央値 ${num(d.medianReturnPct,2)}%。3%以上下落 ${esc(d.sharpDown)}社。</p><p>下落銘柄の売買代金は集計全体の ${num(d.downTurnoverPct)}%（${esc(d.turnoverEvaluated)}社）。これは売り注文の割合ではありません。</p><p>売買代金 ${num(d.turnoverYen===null?null:d.turnoverYen/1e12,2)}兆円、直前20日平均比 ${num(d.turnoverRatio20,2)}倍。比較期間 ${esc(d.baselineFrom)}〜${esc(d.baselineTo)}、全21日を揃えた ${esc(d.turnoverCohort)}社で比較。</p><p>値動きの内訳：2%以上の下窓 ${d.priceAction?esc(d.priceAction.gapDown2)+'社':'未取得'} ／ 日中値幅5%以上 ${d.priceAction?esc(d.priceAction.wideRange5)+'社':'未取得'}（OHLC判定 ${d.priceAction?esc(d.priceAction.evaluated):'未取得'}社）。始値の前日比中央値 ${num(d.priceAction?.medianGapPct,2)}%、日中値幅中央値 ${num(d.priceAction?.medianRangePct,2)}%。分割補正前日終値で比較。2%/5%は表示用の区切りです。</p><p>売買代金・窓・値幅は売られ方の観測です。板の厚さやスプレッドの直接測定ではなく、投げ売り・買い手不在の原因は確定できません。</p><p>対象は全市場の国内普通株。ETF・REITを除外し、前日比は株式分割を補正。価格欠測・権利等で ${esc(d.excluded)}社を除外。売買代金の比較には追加の履歴・正値条件があり、対象数は異なります。終値ベースで平日夜に更新、場中の情報ではありません。</p><p>下落の広がりと商いの増減を観測する欄です。低商いでも下落は続き得ます。これだけで投げ売り・底打ち・今後の下落確率は判定しません。</p><small>${esc(d.source)}</small></details></section>`;
}
function marketRiskHTML(d,now=Date.now()){
 const n=d?.items?.nikkei,v=d?.items?.vix,a=d?.items?.nasdaq;
 const age=now-Date.parse(d?.generatedAt),usable=x=>x?.status==='fresh'&&!x.stale&&Number.isFinite(age)&&age>=0&&age<36*3600000;
 const pct=x=>Number.isFinite(x)?(x>0?'+':'')+x.toFixed(2)+'%':'未取得';
 if(!usable(n))return '<h2>株価の下落速度 · 判定保留</h2><p>最新の終値を確認できません。補助警告の解除や安全の意味ではありません。</p>';
 const active=n.active,cor=d.corroborated;
 const title=n.raw?'下落速度に注意':active?'速度は鈍化・警告は継続':'下落速度は基準未満';
 const label=x=>x===true?'該当':x===false?'基準未満':'未確認';
 const prior=n.previous;const change=!prior?'前日比較未確認':n.raw!==prior.raw?(n.raw?'下落速度が基準に到達':'下落速度が基準未満へ'):n.active!==prior.active?'5日間の改善条件を満たし補助警告を解除':'前の取引日から警告区分の変化なし';
 return `<div class="pulse-header"><strong>市場の読み方</strong><span>3点スコアに加点しない補助情報</span></div><h2>${esc(title)}</h2><p><b>${esc(change)}</b></p><p>日経平均：5営業日 ${pct(n.return5)} · 20営業日 ${pct(n.return20)}<br><small>${esc(n.date)} 終値基準 · 前の取引日 ${esc(prior?.date||'未確認')}</small></p><p>信用の3点スコアは資金調達不安を見ます。株価の急落とは別軸なので、低い点数でも株式市場の下落リスクは残ります。</p><p><b>追加の裏付け：${cor===true?'VIXまたは米国株の悪化あり':cor===false?'今回の基準には該当せず':'一部未確認'}</b>。${active?'警告継続中は、信用建玉・余力と同じ需要に依存する保有の重なりを先に点検。買い増しは業績の悪化有無と許容損失を確認し、段階的に判断します。':'基準未満は底打ちの確認ではありません。重要イベントの結果と保有理由の変化を確認します。'}</p><details><summary>判定根拠・警告を弱める条件</summary><ul><li>日経平均：5営業日で−3%以下、または20営業日で−7%以下で注意。</li><li>VIX水準20以上：${label(usable(v)?d.flags.vixLevel:null)}（${usable(v)?esc(v.value):'未確認'}、${esc(v?.date||'未取得')}）</li><li>VIXの5米営業日変化＋30%以上：${label(usable(v)?d.flags.vixSpeed:null)}（${pct(v?.return5)}）</li><li>NASDAQの5米営業日変化−3%以下：${label(usable(a)?d.flags.nasdaqSpeed:null)}（${pct(a?.return5)}、${esc(a?.date||'未取得')}）</li></ul><p>速度が基準未満、かつ終値が20日平均より上の状態が5営業日続いたときだけ、この補助警告を解除します。現在の連続改善 ${esc(n.recoveryDays)}日。信用スコアの警告解除とは別です。</p><p>過去の終値から再計算した試行表示で、当時配信した警告履歴ではありません。長く警告が続きやすい方式です。回避率・上昇確率・売買指示ではなく、需給だけが原因とも断定しません。日本と米国の観測日は異なります。</p><p>取得処理 ${esc(d.generatedAt)}<br>${[n,v,a].filter(x=>/^https:\/\//.test(x?.source||'')).map(x=>`<a href="${esc(x.source)}" target="_blank" rel="noopener">${esc(x.date)} データ出典</a>`).join(' · ')}</p></details>`;
}
async function renderMarketRisk(){
 const el=document.getElementById('market-risk');if(!el)return;
 try{const r=await fetch('screener/data/market-risk.json',{cache:'no-store'});if(!r.ok)throw Error();const d=await r.json();if(el.isConnected){el.innerHTML=marketRiskHTML(d);renderTodaySpeed(d);}}
 catch{if(el.isConnected)renderTodaySpeed(null);if(el.isConnected)el.innerHTML='<h2>下落速度 · 取得待ち</h2><p>補助情報を取得できませんでした。3点スコアとは別に確認が必要です。</p>';}
}

function updateBriefCover(box){
 const cover=box.querySelector('.brief-cover'),full=box.querySelector('.brief-full');
 if(!cover||!full)return;
 cover.setAttribute('aria-expanded',String(full.open));
 cover.querySelector('.brief-hint').textContent=full.open?'タップで要約に戻る':'タップで全文を読む';
}
function updateBriefToggle(box){
 const button=box.querySelector('[data-brief-toggle]');
 if(!button)return;
 const text=box.querySelector('.market-briefing-section:not([open])')?'すべて開く':'すべて閉じる';
 if(button.textContent!==text)button.textContent=text;
}
function todayBreadth(d){
 const missing='<span>騰落データを取得できません</span>';
 if(!d||!/^\d{4}-\d{2}-\d{2}$/.test(d.asOf)||!Number.isInteger(d.evaluated)||d.evaluated<1||
    ![d.up,d.down,d.unchanged].every(n=>Number.isInteger(n)&&n>=0)||d.up+d.down+d.unchanged!==d.evaluated)return missing;
 const count=n=>n.toLocaleString('ja-JP'),share=n=>n/d.evaluated*100;
 const slices=[['上昇',d.up,'#59e1c2'],['下落',d.down,'#ff8c87'],['横ばい',d.unchanged,'#92a9cc']];
 let offset=0;
 const arcs=slices.map(([,n,color])=>{
  const size=share(n),gap=Math.min(size*.1,.85);
  const arc=n?`<circle cx="56" cy="56" r="49" pathLength="100" stroke="${color}" stroke-dasharray="${size-gap} 100" stroke-dashoffset="${-offset}"/>`:'';
  offset+=size;return arc;
 }).join('');
 const median=Number.isFinite(d.medianReturnPct)?(d.medianReturnPct>0?'+':'')+d.medianReturnPct.toFixed(2)+'%':'—';
 const value=Number.isFinite(d.turnoverRatio20)?d.turnoverRatio20.toFixed(2)+'倍':'—';
 return `<header><b>日本株の騰落</b><time>${esc(d.asOf)} 引け</time></header>
 <div class="breadth-body"><div class="breadth-dial"><svg viewBox="0 0 112 112" aria-hidden="true">${arcs}</svg><small>上昇比率</small><b>${share(d.up).toFixed(1)}<small>%</small></b></div>
 <div class="breadth-key">${slices.map(([label,n,color])=>`<div><i style="background:${color}"></i>${label}<b>${count(n)}</b><small>銘柄</small></div>`).join('')}</div></div>
 <footer><div><small>騰落率の中央値</small><strong>${median}</strong></div><div><small>売買代金 / 20日平均</small><strong>${value}</strong></div></footer>`;
}
async function renderNewsMacro(){
 const creditFeed=()=>fetch('screener/data/credit-alerts.json',{cache:'no-store'}).then(r=>r.ok?r.json():null).catch(()=>null);
 const el=document.getElementById('news-macro')||document.getElementById('news-market-alerts');if(!el)return;
 const fmt=v=>{const d=new Date(v);return Number.isFinite(+d)?new Intl.DateTimeFormat('ja-JP',{timeZone:'Asia/Tokyo',month:'numeric',day:'numeric',hour:'2-digit',minute:'2-digit',hour12:false}).format(d):'未取得';};
 const alertRequest=creditFeed();
 try{
  const [data,engine,configModule,extra,alertFeed,marginFeed,japanFeed]=await Promise.all([fetch('screener/data/macro.json',{cache:'no-store'}).then(r=>{if(!r.ok)throw Error();return r.json();}),import('./screener/macro-engine.js?v=2.18'),import('./screener/macro-config.js?v=2.18'),fetch('screener/data/credit-monitor.json',{cache:'no-store'}).then(r=>{if(!r.ok)throw Error();return r.json();}).catch(()=>null),alertRequest,fetch('screener/data/margin-monitor.json',{cache:'no-store'}).then(r=>{if(!r.ok)throw Error();return r.json();}).catch(()=>null),fetch('screener/data/japan-market.json',{cache:'no-store'}).then(r=>{if(!r.ok)throw Error();return r.json();}).catch(()=>null)]);
  const breadth=el.id==='news-macro'&&document.getElementById('today-breadth');
  if(el.isConnected&&breadth)breadth.innerHTML=todayBreadth(japanFeed);
  marketArrival={updated:data.generated_at,received:Date.now(),partial:!extra||!alertFeed||!marginFeed||!japanFeed||(data.items||[]).some(x=>x.status!=='fresh'),stale:!Number.isFinite(Date.parse(data.generated_at))||Date.now()-Date.parse(data.generated_at)>36*3600000};renderFreshness();
  if(!el.isConnected)return;
  let config=configModule.DEFAULTS;try{const v=localStorage.getItem('screener_macro_config_v2');if(v)config=configModule.validateConfig(JSON.parse(v));}catch{}
  const r=engine.classifyRegime(data.items,Date.now(),config),dates=data.items.filter(x=>x.frequency==='daily'&&x.date).map(x=>x.date).sort(),monthly=data.items.filter(x=>x.frequency==='monthly'&&x.date).map(x=>x.date.slice(0,7)),bad=data.items.filter(x=>x.status!=='fresh');
  const age=Date.now()-Date.parse(data.generated_at),late=!Number.isFinite(age)||age>36*3600000;
   const labels=['速度基準未満','一次警戒','警戒強化','信用警戒拡大'];
   const metrics=[pulseMetric(data.items,'DGS2','米2年金利',2,'%','1m'),pulseMetric(data.items,'DGS10','米10年金利',2,'%','1m'),pulseMetric(data.items,'T10Y2Y','10年−2年',2,'%pt'),pulseMetric(data.items,'VIXCLS','VIX',2,'pt'),pulseMetric(data.items,'BAMLH0A0HYM2','HY社債・水準',2,'%','1m'),pulseMetric(data.items,'BAMLC0A4CBBB','BBB社債・水準',2,'%','1m')],curve=pulseCurve(r);
   const signals=metrics.map(x=>pulseLevelSignal(x.item,Date.now(),late));
   const context=pulseCreditContext(late?[]:data.items,extra,engine);
   const speed=pulseSpeedContext(data.items,context,Date.now(),late);
   const score=pulseScoreContext(data.items,context,Date.now(),late);
   score.confirmation=pulseConfirmationContext(score,data.items,marginFeed,Date.now(),late);
  el.dataset.pulse=String(!score.complete?0:score.score>=2?5:score.warning?3:1);
   if(el.id==='news-macro'&&typeof renderTodayCredit==='function')renderTodayCredit(score,alertFeed,curve,r,late);
   if(el.id==='news-market-alerts'){el.innerHTML=pulseScoreAlertHTML(score,alertFeed);return;}
   el.innerHTML=`${pulseScoreAlertHTML(score,alertFeed)}<div class="pulse-header"><strong>Market Pulse</strong><span>DAILY DIGEST · 毎朝更新</span></div>${pulseScoreHeadlineHTML(score,metrics,signals,alertFeed)}${japanMarketHTML(japanFeed)}${marginPressureHTML(marginFeed)}${portfolioImpactHTML(personalPositions,notes,ratings,positionMeta)}${pulseConfirmationHTML(score.confirmation,alertFeed)}<section class="pulse-details"><h3>指標・判定の詳細</h3><div class="pulse-metrics" aria-label="主要な市場指標">${metrics.map((x,i)=>`<div><span>${esc(x.label)}</span><strong class="pulse-signal is-${signals[i].color}" title="${esc(signals[i].reason)}">${signals[i].label}</strong><b>${esc(x.value)}${x.value==='—'?'':`<small>${esc(x.unit)}</small>`}</b><em>${esc(x.date)}${x.saved?' · 保存値':''}${x.change===null?'':` · <i class="${x.change>0?'is-wider':x.change<0?'is-narrower':''}">1か月 ${x.change>0?'+':''}${x.change.toFixed(2)}%pt</i>`}</em></div>`).join('')}</div><p class="pulse-legend">緑＝基準内 ／ 黄＝注意 ／ 赤＝警戒 ／ 灰＝未判定。HY・BBBの色は水準のみ。上昇速度は下欄で別判定します。値は国債に対する上乗せ幅（社債利回りではありません）。</p>${pulseScoreHTML(score)}${pulseVixMacdHTML(data.items,speed,context,Date.now(),late)}<div class="pulse-curve"><span>米国イールドカーブ</span><b>${esc(curve.label)}</b><small>${esc(curve.detail)}</small></div>${pulseCreditHTML(context,extra)}${pulseResearchHTML()}<details class="news-story"><summary><span class="news-category">判定の背景</span><span class="news-headline">指標ごとの基準と更新日</span><span class="news-expand">＋</span></summary><div class="news-body"><p>金利・信用スプレッド（企業の資金調達への警戒）・VIX（相場への不安の目安）などを、決めた条件で自動分類しています。社債スプレッドは拡大が警戒、縮小が改善の方向です。個別信号は今回の暫定監視基準で、公式な危機判定や検証済み売買ルールではありません。HY：3%未満緑／3〜5%未満黄／5%以上赤、BBB：1.5%未満緑／1.5〜2.5%未満黄／2.5%以上赤。</p><h4>警戒スコアの加点条件（合計3点）</h4><ul><li><b>HY：最大1点</b><br>水準が3%以上で＋0.5点。<br><b>速度：1か月前より＋0.50ポイント以上で＋0.5点。</b></li><li><b>BBB：最大1点</b><br>水準が1.5%以上で＋0.5点。<br><b>速度：1か月前より＋0.20ポイント以上で＋0.5点。</b></li><li><b>銀行：最大1点</b>。KBE・KREの悪い方を採用します。</li></ul><p><b>速度＝現在のスプレッド − 約1か月前のスプレッド。</b>当日だけの上昇幅や、何％増えたかという変化率ではありません。<br>例：HYが2.70%→3.20%なら＋0.50ポイントで、速度に＋0.5点。BBBが0.90%→1.10%なら＋0.20ポイントで、速度に＋0.5点。</p><p>水準と速度の両方を満たすと、その指標は1点です。合計1.5点以上で早期警戒します。水準色は速度で変更しません。欠測は採点を保留し、前回確定値があれば現在値と区別して示します。</p><h4>その他の指標の色分け</h4><p>VIX：20未満緑／20〜30未満黄／30以上赤。米2年・10年金利：1か月上昇+0.25/+0.50%ptで黄/赤。銀行株（KBE・KRE各々）：1か月−5/−10%以下、または銀行株下落かつS&P500比−3/−7%pt以下で黄/赤。逆イールドは黄。緑も買い信号や安全保証ではありません。金利・VIXは加点せず、補助情報として表示します。カーブ分類は1か月の2年・10年金利の共通日比較です。今日や明日の株価を予言する表示ではありません。</p><p>最終取得処理：${esc(fmt(data.generated_at))} 日本時間 · 毎朝7時</p><p>日次指標：${esc(dates[0]||'未取得')}〜${esc(dates.at(-1)||'未取得')}<br>月次統計：${esc([...new Set(monthly)].join(' / ')||'未取得')}</p><p>${late?'取得処理が古いため、直近の変動を反映していない可能性があります。':''}${bad.length?esc(bad.map(x=>x.name).join('・'))+'は未取得または保存値です。':''}</p><small>取得可能な指標による暫定判定。発表直後のニュース、企業利益、日本市場全体の需給は別途調査します。灰は安全の意味ではありません。</small><p><a href="#review/scr:macro">指標と判定根拠</a> · <a href="#review/history">月次分類の履歴</a></p></div></details></section>`;

  }catch{const savedFeed=await alertRequest;if(el.isConnected&&el.id==='news-macro'&&typeof renderTodayCredit==='function')renderTodayCredit(null,savedFeed);
  const box=el.id==='news-macro'&&document.getElementById('today-breadth');if(el.isConnected&&box&& !box.querySelector?.('header'))box.innerHTML=todayBreadth(null);marketArrival={...marketArrival,failed:true};renderFreshness();if(el.isConnected)el.innerHTML='<p class="muted">市場環境を取得できません。自動判定は未確認です。</p>';}
}

function kiyoharaEvaluatedRows(rows,feed,orderPolicy){
 const evidence=new Map((feed?.items||[]).map(x=>[x.code,x.buyback]));
 if(orderPolicy==='reviewed')return rows.map((x,i)=>({...x,buyback:evidence.get(x.code)||null,originalPosition:i}));
 return rows.map((x,i)=>({...x,buyback:evidence.get(x.code)||null,originalPosition:i})).sort((a,b)=>(b.long_12m-a.long_12m)||((b.buyback?.priority||0)-(a.buyback?.priority||0))||a.originalPosition-b.originalPosition);
}
function kiyoharaEvidenceText(b){
 if(!b)return '自社株買い実行・株数純減：判定不明（候補データ未取得または対象外）';
 const yes=v=>v===true?'あり':v===false?'なし':'不明';
 return `追加評価：${b.label} ／ 実行 ${yes(b.executed)}・株数純減 ${yes(b.shrunk)}${b.shareChangePct==null?'':'（前年比 '+b.shareChangePct.toFixed(3)+'%）'} ／ ${b.fyEnd||'—'}期・開示 ${b.disclosed||'—'}・判定基準 ${b.asof}。年次CFで判定、買付枠の発表ではありません。`;
}


const methodRankingFeeds={cand:'candidates',reb:'rebound',cs:'canslim'};
function fullMethodRanking(group,feed){
 const summary={...group,summaryOnly:true};
 if(!Array.isArray(feed?.items)||!/^\d{4}-\d{2}-\d{2}$/.test(feed.priceDate||''))return summary;
 if(group.route==='reb'&&feed.method!=='halfprice-double-bottom-15-30-v1')return summary;
 if(group.route==='cand'&&feed.valuationMethod!=='same-disclosure-net-shares-split-v1')return summary;

 const codeOrder=(a,b)=>a.code<b.code?-1:a.code>b.code?1:0;
 const sameDate=feed.priceDate===group.priceDate;
 const previous=new Map(sameDate?group.rows.map(row=>[row.code,row.previousRank]):[]);
 let rows=feed.items;
 if(group.route==='cand'){
  rows=rows.filter(row=>row.buyback?.priority===1&&Number.isFinite(row.nc))
   .sort((a,b)=>b.nc-a.nc||codeOrder(a,b));
 }else if(group.route==='cs'){
  rows=rows.filter(row=>Number.isFinite(row.score)).sort((a,b)=>b.score-a.score||codeOrder(a,b));
 }
 const detail=row=>group.route==='reb'?`${row.stage}／${row.reason}`:group.route==='cand'
  ?`実行＋株数純減確認 ／ 年次株数 ${row.buyback.shareChangePct}% ／ NC ${row.nc}`
  :`score: ${row.score}${row.bucket?' · '+row.bucket:''}`;
 return {...group,screenDate:feed.date,priceDate:feed.priceDate,marketWarning:feed.marketWarning||'',previousDate:sameDate?group.previousDate:null,
  rows:rows.map(row=>({code:row.code,name:row.name,detail:detail(row),previousRank:previous.get(row.code),metric:group.route==='cs'?row.score:group.route==='cand'?row.nc:row.stage}))};
}

function methodRankingRow(x,index,metric,body){
 return `<details class="purchase-row method-row" data-method-code="${esc(x.code)}"><summary><span class="purchase-rank">${index+1}<small>位</small></span><span class="purchase-company"><strong>${esc(x.name)}</strong><small>${esc(x.code)}</small></span><span class="method-metric">${esc(metric??'—')}</span></summary><div class="purchase-detail">${body}</div></details>`;
}
function methodDates(updated,priceDate,research=false,saved=false){
 const work=rankDay(updated),close=rankDay(priceDate);
 const latest=work>close?work:close;
 const label=saved?'保存分':'最終更新';
 const basis=close&&close===latest?' 終値':'';
 const extra=work&&work<close?(research?'調査 ':'抽出 ')+work:
  close!==latest||!close?'終値 '+(close||'未確認'):'';
 return `<span class="rank-dates"><span>${label} ${latest||'未確認'}${basis}</span>${extra?'<span>'+extra+'</span>':''}</span>`;
}
function methodScreenGroupHTML(g){
 const route=['cand','reb','cs'].includes(g.route)?g.route:null;if(!route)return '';
 const label=route==='cand'?'清原式 · 機械抽出':g.name;
 const kind=route==='reb'?'固定条件の進行順。個社調査による購入推奨順位ではありません。':'機械抽出の順位。個社調査による購入推奨順位ではありません。';
 const metricLabel=route==='cs'?'Score':route==='cand'?'NC':'Stage';
 return `<section class="method-ranking-group"><div class="method-caption method-date-line"><span>${route==='reb'?'進行順':'機械抽出'} · ${g.rows.length}件${g.summaryOnly?' · 保存分のみ':''}</span>${methodDates(g.screenDate,g.priceDate,false,g.summaryOnly)}</div>${g.marketWarning?`<p class="method-caption">株価基準 ${esc(g.priceDate)} · ${esc(g.marketWarning)}</p>`:''}<details class="ranking-options"><summary>Details <small>基準日・条件</small></summary><p>${esc(label)} · ${esc(g.priceDate)} 終値基準</p><p>${esc(kind)}</p><p>${esc(g.rule)}</p>${g.summaryOnly?'<p>全件のデータを取得できなかったため、保存分を表示しています。</p>':''}</details><div class="purchase-list-heading"><span>Rank · Company</span><span>${metricLabel}</span></div>${g.rows.map((x,i)=>methodRankingRow(x,i,x.metric,`<p>${x.previousRank==null?'比較開始':x.previousRank===i+1?'→ 据置':x.previousRank>i+1?'↑ '+(x.previousRank-i-1):'↓ '+(i+1-x.previousRank)} · 前回 ${esc(g.previousDate||'比較開始')}</p><p>${esc(x.detail)}</p>${notes[x.code]?`<button class="open" data-company="${esc(x.code)}">会社の調査を読む</button>`:''}<p><a href="#discover/scr:${route}">一覧と抽出条件を見る</a></p>`)).join('')||'<p class="empty">現在の候補はありません。</p>'}</section>`;
}
async function loadMethodInputs(){
 const load=async name=>{
  try{
   const response=await fetch('screener/data/'+name+'.json',{cache:'no-store'});
   return response.ok?await response.json():null;
  }catch{return null;}
 };
 const [feed,ranking,rebound,canslim]=await Promise.all([
  load(methodRankingFeeds.cand),load('method-rankings'),load(methodRankingFeeds.reb),load(methodRankingFeeds.cs)
 ]);
 return {feed,ranking,rebound,canslim};
}
async function renderMethodRankings(){
 const el=document.getElementById('method-rankings');if(!el)return;
 const selected=['cand','reb','cs'].includes(el.dataset.method)?el.dataset.method:'cand';
 const privateRank=D.kiyoharaRanking;
 const {feed,ranking,rebound,canslim}=await loadMethodInputs();
 if(!el.isConnected)return;
 const bt=feed?.buybackBacktest,stats=bt?.rows?.buyback_and_shrink;
 const evidenceHTML=stats?`<div class="card"><b>清原式＋実行・純減：過去のプラス割合 ${stats.positive_pct.toFixed(2)}% ／ 半年平均利益率 +${stats.mean_pct.toFixed(2)}%</b><p>追加群 ${stats.evaluated}件。追加なし：プラス ${bt.rows.baseline.positive_pct.toFixed(2)}% ／ 平均 +${bt.rows.baseline.mean_pct.toFixed(2)}%。往復費用0.5%後。</p><p>${esc(bt.note)}</p></div>`:'';
 const financialNote=feed?.valuationMethod?`<p>清原式の分割・開示基準を修正済み。${esc(feed.financialNote)} 旧20年検証は成績採用を停止しています。</p>`:'';
 const privateHTML=privateRank?.rows?.length?`<div class="method-caption method-date-line"><span>個社調査順位 · ${privateRank.rows.length}社</span>${methodDates(privateRank.date,privateRank.priceDate,true)}</div><details class="ranking-options"><summary>Details <small>基準日・調査・注意点</small></summary><p>調査 ${esc(privateRank.date)} · ${esc(privateRank.priceDate)}終値基準</p><p>${esc(privateRank.scope)}</p><p>${esc(privateRank.caution)}</p><p>個社調査の比較順位を固定表示。機械判定で並び替えません。</p><p>${esc(privateRank.definitions||'')}</p>${financialNote}${evidenceHTML}</details><div class="purchase-list-heading"><span>Rank · Company</span><span>Status</span></div>`+kiyoharaEvaluatedRows(privateRank.rows,feed,privateRank.orderPolicy).map((x,i)=>methodRankingRow(x,i,x.status,`<p>${esc(x.detail)}</p><p>${esc(x.facts||'')}</p><p>${esc(kiyoharaEvidenceText(x.buyback))}</p><p>3か月 ${x.short_3m==null?'採点保留':x.short_3m+'/10'} · 12か月 ${x.long_12m==null?'採点保留':x.long_12m+'/10'} · 根拠 ${esc(x.evidence_confidence)}</p><p>${esc(x.reason)}</p><p><b>反証</b> ${esc(x.counter)}</p><p><b>次の確認</b> ${esc(x.next)}</p><p>個社調査による裁量比較。NC順・点数順ではありません。</p><button class="open" data-company="${esc(x.code)}">会社の調査を読む</button>`)).join(''):'<p class="empty">清原式の個社調査順位は未同期です。更新状況から同期を確認してください。</p>';
 const inputs={cand:feed,reb:rebound,cs:canslim};
 const groups=Array.isArray(ranking?.groups)?ranking.groups.filter(group=>group.route===selected)
  .map(group=>fullMethodRanking(group,inputs[group.route])):[];
 const screenHTML=groups.map(methodScreenGroupHTML).join('');
 const screen=screenHTML||'<p class="empty">スクリーニング順位は取得できませんでした。</p>';
 const summary=groups[0];
 const screenDate=summary?methodDates(summary.screenDate,summary.priceDate,false,summary.summaryOnly):'最終更新 未確認';
 el.innerHTML=selected==='cand'?privateHTML+`<details class="method-screen-more"><summary>Screen <small>機械抽出・条件・過去検証</small>${screenDate}</summary>${!privateRank?.rows?.length?financialNote+evidenceHTML:''}${screen}</details>`:screen;
}

// Only the authenticated Invnote child can retrieve private archive objects.
const researchTextRequests=new Map();
const newsMonthRequests=new Map();
window.requestNewsMonth=function(month,revision){return new Promise((resolve,reject)=>{
 const frame=frames.inv;if(!frame?.contentWindow)return reject(Error('同期画面の準備を待ってください。'));
 const request=crypto.randomUUID(),timer=setTimeout(()=>{newsMonthRequests.delete(request);reject(Error('過去記事を取得できませんでした。再試行してください。'));},90000);
 newsMonthRequests.set(request,{resolve,reject,timer,revision});frame.contentWindow.postMessage({type:'workspace:news-month',request,month,revision},location.origin);
});};
window.addEventListener('message',e=>{if(e.origin!==location.origin||e.source!==frames.inv?.contentWindow||e.data?.type!=='workspace:news-month-result')return;
 const p=newsMonthRequests.get(e.data.request);if(!p)return;clearTimeout(p.timer);newsMonthRequests.delete(e.data.request);
 if(e.data.ok&&e.data.revision===p.revision&&validBundle({...D,news:{entries:e.data.entries}}))p.resolve(e.data.entries);else p.reject(Error(e.data.message||'過去記事の形式を確認できません。'));
});
window.requestResearchText=function(id,revision){return new Promise((resolve,reject)=>{
 const frame=frames.inv;if(!frame?.contentWindow)return reject(Error('同期画面の準備を待ってください。'));
 const request=crypto.randomUUID(),timer=setTimeout(()=>{researchTextRequests.delete(request);reject(Error('本文を取得できませんでした。通信を確認して再度開いてください。'));},45000);
 researchTextRequests.set(request,{resolve,reject,timer,revision});frame.contentWindow.postMessage({type:'workspace:research-text',request,id,revision},location.origin);
});};
window.addEventListener('message',e=>{if(e.origin!==location.origin||e.source!==frames.inv?.contentWindow||e.data?.type!=='workspace:research-text-result')return;
 const pending=researchTextRequests.get(e.data.request);if(!pending)return;clearTimeout(pending.timer);researchTextRequests.delete(e.data.request);
 if(e.data.ok&&e.data.revision===pending.revision&&typeof e.data.text==='string')pending.resolve(e.data.text);else pending.reject(Error(e.data.message||'資料本文を取得できませんでした。'));
});

function morningEditionState(now=new Date(),data=D){
 const day=now.toLocaleDateString('sv-SE',{timeZone:'Asia/Tokyo'});
 const clock=now.toLocaleTimeString('en-GB',{timeZone:'Asia/Tokyo',hour12:false});
 const entries=(data===D?priorityNewsRows(data.news?.entries||[]):(data.news?.entries||[])).filter(x=>x.category==='MARKET BRIEFING'&&x.date===day);
 const edition=entries.find(x=>x.id==='market-briefing-'+day+'-morning');
 const supplement=entries.filter(x=>x.id.startsWith('market-briefing-'+day+'-morning-supplement')).sort((a,b)=>(b.updatedAt||'').localeCompare(a.updatedAt||''))[0];
 if(edition)return {label:'本日の朝刊：受信済み',detail:'記事作成 '+freshnessTime(edition.updatedAt)+'。定刻配信の証明とは別です。'};
 if(supplement)return {label:'本日の朝刊：欠配・追補を受信',detail:'追補作成 '+freshnessTime(supplement.updatedAt)+'。朝の定時配信は未達です。',supplement:true};
 return {label:clock<'06:30:00'?'本日の朝刊：起動予定前':'本日の朝刊：未受信・配信未確認',detail:'起動予定は毎日06:30（日本時間）。記事作成・クラウド反映・この端末の受信は別工程です。'};
}
function operationsDueDay(key,now=new Date()){
 const day=now.toLocaleDateString('sv-SE',{timeZone:'Asia/Tokyo'}),clock=now.toLocaleTimeString('en-GB',{timeZone:'Asia/Tokyo',hour12:false});
 const d=new Date(day+'T00:00:00Z'),iso=x=>x.toISOString().slice(0,10);
 if(key==='weekly'){let back=(d.getUTCDay()+1)%7;if(back===0&&clock<'07:00:00')back=7;d.setUTCDate(d.getUTCDate()-back);return iso(d);}
 if(key==='monthly'){const last=new Date(Date.UTC(d.getUTCFullYear(),d.getUTCMonth()+1,0));return day===iso(last)&&clock>='21:00:00'?day:iso(new Date(Date.UTC(d.getUTCFullYear(),d.getUTCMonth(),0)));}
 return typeof pilotExpectedPriceDay==='function'&&D.purchaseCompanyQuotes?.calendarThrough?pilotExpectedPriceDay(D.purchaseCompanyQuotes,now):'';
}
function buy50CompanyResearchHTML(code){
 const r=D.operationsStatus?.buy50Review;
 const task=r?.tasks?.find(t=>t.code===code&&t.kind==='deep'&&t.status!=='complete');
 if(!task?.research?.questions?.length)return '';
 return `<details class="evidence-reasons"><summary>追加調査で確かめること</summary><p>根拠 ${esc(task.research.label)} · 順位幅 ${esc(task.research.rankWidth??'未確認')}。調査期限 ${esc(freshnessTime(task.dueAt))}。研究順の目安で、購入順位は変えません。</p><ul>${task.research.questions.map(q=>`<li><b>${esc(q.question)}</b><p>${esc(q.next)}</p></li>`).join('')}</ul><p>未読・取得失敗・非開示・将来の不確実性・モデル不整合を分け、調査後の変更／据置と再開条件を記録します。</p></details>`;
}
function buy50ResearchQueueHTML(r){
 const queue=r.researchQueue||[];
 if(!queue.length)return '';
 return `<details class="operations-schedule"><summary>追加調査の優先順を見る</summary><p>重要開示 → 期限超過 → 根拠の弱さ・順位幅。既存の着手日・期限を維持します。</p><ol>${queue.map(t=>`<li><a href="#company/${esc(t.code)}">${esc(t.code)} ${esc(t.name)}</a> · ${t.kind==='event'?'重要開示':`根拠 ${esc(t.research?.label||'未評価')}`} ${buy50CompanyResearchHTML(t.code)}</li>`).join('')}</ol></details>`;
}
function buy50FindingsHTML(task){
 const rows=task.researchFindings||[];
 if(!rows.length)return '';
 const kinds={unread:'未読',fetch_failed:'取得失敗',not_disclosed:'非開示',future_uncertainty:'将来の不確実性',model_inconsistency:'モデル不整合'};
 const states={resolved:'解決',unresolved:'未解決',waiting_publication:'公表待ち',waiting_event:'観測待ち'};
 return `<details><summary>追加調査の結果・残る不確実性</summary>${rows.map(r=>`<p><b>${esc(kinds[r.kind]||r.kind)}／${esc(states[r.outcome]||r.outcome)}</b><br>${esc(r.conclusion)}<br>モデルへの影響：${esc(r.modelImpact)}<br>根拠評価：${esc(r.confidenceReason)}<br>次の確認：${esc(r.nextCheck)}${r.reopenCondition?'<br>再開条件：'+esc(r.reopenCondition):''}</p>`).join('')}</details>`;
}
function buy50ReviewHTML(r,now=new Date()){
 if(!r)return '<p class="muted">EPS・PERの定期見直し状況は未受信です。</p>';
 const overdue=r.tasks.filter(t=>t.status!=='complete'&&t.dueAt&&Date.parse(t.dueAt)<now.getTime()).length;
 const weekly=r.weekly?.status==='complete'?`全社点検 ${r.weekly.covered}/${r.weekly.total}社確認済み`:r.weekly?.status==='partial'?`全社点検 ${r.weekly.covered}/${r.weekly.total}社・未完あり`:'全社点検の完了記録はまだありません';
 const states={pending:'未着手',running:'確認中',deferred:'保留',complete:'調査済み'};
 const rows=r.tasks.map(t=>`<li><div class="operations-job-title"><b>${esc(t.code)} ${esc(t.name)}</b><span>${t.kind==='event'?'重要開示':`第${esc(t.batch)}週`} · ${esc(states[t.status]||'未確認')}</span></div><p>期限 ${esc(freshnessTime(t.dueAt))}${t.status!=='complete'&&t.dueAt&&Date.parse(t.dueAt)<now.getTime()?' · 期限超過':''}${t.completedAt?'<br>確認 '+esc(freshnessTime(t.completedAt)):''}${t.lastError?'<br>'+esc(t.lastError):''}${t.retryAt?'<br>次の確認 '+esc(freshnessTime(t.retryAt)):''}</p>${buy50FindingsHTML(t)}</li>`).join('');
 const scans=(r.recentScans||[]).filter(x=>x.kind!=='weekly');
 return `<section class="operations-overview"><h2>EPS・PERの見直し</h2><p><b>今周期 ${esc(r.completed)} / ${esc(r.total)}社を再調査</b><br><small>${esc(r.cycle)}から4週間。週約18社を順次確認します。</small></p><p>期限超過 ${overdue}件 · 保留 ${esc(r.deferred)}件<br>登録済み重要開示の未完 ${esc(r.urgent)}件</p><p>${esc(weekly)}<br><small>${r.weeklyGate?.ready?'当週の週次データ更新は完了':'当週の週次データ更新を待っています'}／実確認 ${esc(freshnessTime(r.weekly?.checkedAt))}</small></p><p class="muted">${scans.length?`直近の開示点検：${esc(freshnessTime(scans[0].checkedAt))} · ${esc(scans[0].covered)}/${esc(scans[0].total)}社`:'新運用での開示点検はまだ記録されていません。重要開示の登録0件は、開示なしを意味しません。'}</p><details class="operations-schedule"><summary>銘柄別の期限・未完理由を見る</summary><p class="muted">状態確認 ${esc(freshnessTime(r.observedAt))}。既存の評価モデルと、今周期の再調査完了は別です。株価更新だけでは調査済みになりません。</p><ul class="operations-jobs">${rows}</ul></details>${buy50ResearchQueueHTML(r)}</section>`;
}
function operationsStatusHTML(){
 const m=morningEditionState(),s=D.operationsStatus;
 const current=typeof currentCandidateData==='function'?currentCandidateData():null;
 const quote=current?.available?`${current.date} 終値／${current.ranked.length}社算定`:'最新の終値またはカレンダー待ち';
 const last=priorityNewsRows(D.news?.entries||[]).filter(x=>x.category==='MARKET BRIEFING').sort((a,b)=>(b.updatedAt||b.date).localeCompare(a.updatedAt||a.date))[0];
 const intro=`<div class="operations-overview"><h2>更新を確認する</h2><p><b>${esc(m.label)}</b><br>${esc(m.detail)}</p><p>最新の市場解説：${esc(last?.headline||'未受信')}<br><small>作成 ${esc(freshnessTime(last?.updatedAt))}</small></p><p><b>Buy 50：${esc(quote)}</b><br><small>株価更新で価格余地と順位を再計算。利益予想・PERの見直しは個別調査後です。</small></p><p>この端末の最終同期：${esc(freshnessTime(syncTime))}／${esc(({success:'成功',failed:'失敗',loading:'処理中'})[newsArrival]||'今回未確認')}<br><small>保存分の表示と今回のクラウド同期成功を区別しています。</small></p><a href="#ranking/candidates">Buy 50の順位変化を見る →</a></div>`;
 if(!s)return intro+'<p>更新予定の詳細は私用データの同期後に表示します。</p>';
 const age=Date.now()-Date.parse(s.observedAt);
 const rows=s.jobs.map(j=>{
  const status=({scheduled:'予約あり・今回の成否は下欄',expired:'期限終了',paused:'停止中',unverified:'未確認'})[j.status]||'未確認';
  const result=j.exitCode===undefined?'実行履歴は未取得':j.exitCode===0?'直近処理の終了コード0（配信確認とは別）':`直近処理の終了コード${j.exitCode}・確認が必要`;
  return `<li><div class="operations-job-title"><b>${esc(j.label)}</b><span>${esc(j.frequency)} · ${esc(j.time)}</span></div><p>${esc(j.note)}</p><p class="muted">${esc(status)}／${esc(j.engine)}<br>${esc(result)}${j.last?'<br>最終起動 '+esc(freshnessTime(j.last)):''}${j.next?'<br>次回予定 '+esc(freshnessTime(j.next)):''}</p></li>`;
 }).join('');
 return intro+buy50ReviewHTML(s.buy50Review)+`<details class="operations-schedule"><summary>毎日・週次・月次の更新予定</summary><p>すべて日本時間・起動予定です。完了時刻ではありません。実行PCとアプリ、通信が利用可能なことが前提です。</p><p class="muted">予約・終了状態の確認 ${esc(freshnessTime(s.observedAt))}${age>6*3600000?'／確認から6時間以上経過。現在の稼働状況は未確認です。':''}</p>${s.error?'<p class="purchase-warning">'+esc(s.error)+'</p>':''}<ul class="operations-jobs">${rows}</ul><p>下の「データ更新状況」は成果物側の確認です。手動復旧でデータが更新済みでも、古い定時実行の失敗コードは残ります。定時の自動実行が直った証明にはなりません。</p></details>`;
}


document.addEventListener('click',e=>{
 const jump=e.target.closest?.('[data-overview]');
 if(jump){document.getElementById(jump.dataset.overview)?.scrollIntoView({block:'start'});return;}
 const cover=e.target.closest?.('.brief-cover');
 if(cover||e.target.id==='market-briefing'){
  const panel=e.target.closest('#market-briefing'),full=panel.querySelector('.brief-full');
  if(!full||window.getSelection()?.type==='Range')return;
  full.open=!full.open;
  panel.querySelectorAll('.market-briefing-section').forEach(el=>el.open=full.open);
  updateBriefCover(panel);updateBriefToggle(panel);return;
 }
 const button=e.target.closest?.('[data-brief-toggle]');
 if(!button)return;
 const box=button.closest('#market-briefing');
 const open=!!box.querySelector('.market-briefing-section:not([open])');
 box.querySelectorAll('.market-briefing-section').forEach(el=>el.open=open);
 updateBriefToggle(box);
});
document.addEventListener('keydown',e=>{
 if(e.target.matches?.('.brief-cover')&&['Enter',' '].includes(e.key)){e.preventDefault();if(!e.repeat)e.target.click();}
});
document.addEventListener('toggle',e=>{
 if(e.target.matches?.('.brief-full'))updateBriefCover(e.target.parentElement);
 if(e.target.matches?.('.market-briefing-section'))updateBriefToggle(e.target.parentElement);
},true);

// Today reads the same results as Market Pulse, Relative and Theme Analysis.
function curveGuide(label){
 return ({
  'ベア・フラットニング':'米金利は短期のほうが大きく上昇。借り換えの多い企業では、利払いが利益を圧迫しないかに注目。',
  'ベア・スティープニング':'米金利は長期のほうが大きく上昇。遠い将来の利益を見込む成長株ほど、金利上昇が株価の重荷になりやすい局面です。',
  'ブル・スティープニング':'米金利は短期のほうが大きく低下。資金調達には追い風でも、景気減速を織り込んでいないか社債市場で確認します。',
  'ブル・フラットニング':'米金利は長期のほうが大きく低下。成長株の評価には追い風ですが、需要の鈍化がないか受注も確認します。',
  'ベア・パラレル':'米国の短期・長期金利がそろって上昇。企業の借入負担と成長株の評価に注意します。',
  'ブル・パラレル':'米国の短期・長期金利がそろって低下。企業の借入負担が軽くなるか、社債の金利も確認します。',
  '長短差は概ね横ばい':'米国の長期と短期の金利差はほぼ同じです。金利の水準と企業の利払い負担を確認します。',
  '金利の方向が混在':'短期と長期で動きが異なります。借入への影響と、成長株の評価への影響を分けて見ます。'
 })[label]||'同じ期間で比較できる米金利のデータを待っています。';
}
function renderTodayCredit(score,feed,curve,r,late,now=Date.now()){
 const el=document.getElementById('today-credit'),rates=document.getElementById('today-curve');
 if(!el||!rates)return;
 const valid=score?.complete&&!late&&Number.isFinite(score.score);
 const jump=document.getElementById('jump-risk');
 const model=score?.model||'credit-bank-v3';
 const saved=feed?.model===model&&feed?.lastConfirmed?.complete&&(!feed.lastConfirmed.model||feed.lastConfirmed.model===model)?feed.lastConfirmed:null;
 const previous=!valid&&Number.isFinite(saved?.score)&&saved.score>=0&&saved.score<=3&&Number.isInteger(saved.score*2);
 const value=valid?score.score:previous?saved.score:null;
 if(jump){
  jump.textContent=valid?(score.warning?'警戒 ':'')+value+' / 3':previous?'前回 '+value+' / 3':score?.warning?'一部警戒':'未判定';
  jump.classList.toggle('warn',!!score?.warning);jump.classList.toggle('previous',previous);
 }
 const evt=feed?.events?.at(-1),age=now-Date.parse(feed?.generated_at);
 const matched=valid&&feed?.model===score.model&&age>=0&&age<=36*3600000&&feed.current?.score===score.score&&
  evt?.snapshot?.model===score.model&&evt.snapshot.score===score.score&&evt.before?.model===score.model&&evt.before.complete&&
  Number.isFinite(evt.before.score)&&evt.before.score!==score.score&&Number.isFinite(Date.parse(evt.confirmedAt))&&Date.parse(evt.confirmedAt)<=now&&!evt.afterGap;
 const dates=saved?[...(saved.parts||[]).map(x=>x.date),...(saved.banks||[]).map(x=>x.to)].filter(x=>/^\d{4}-\d\d-\d\d$/.test(x)).sort():[];
 const date=matched?new Date(evt.confirmedAt).toLocaleDateString('ja-JP',{timeZone:'Asia/Tokyo'}):'';
 const rising=matched&&score.score>evt.before.score;
 const delta=matched?'前回の変化 '+date+'　'+evt.before.score+(rising?' ↗ ':' ↘ ')+score.score+(rising?' 上昇':' 低下'):'変化の比較は未確認';
 if(jump&&matched&&now-Date.parse(evt.confirmedAt)<7*86400000)jump.textContent+=(rising?' ↑':' ↓');
 const missing=score?.parts?.filter(x=>!x.known).map(x=>x.id==='BANK'?'米銀行株':x.label).join('・');
 const stampText=dates.length?'観測 '+dates[0]+(dates[0]!==dates.at(-1)?'〜'+dates.at(-1):''):'観測日不明';
 const wait=missing?missing+'のデータ待ち':late?'最新データ待ち':'取得未完了';
 const bars=Array.from({length:6},(_,i)=>`<i class="${value!==null&&i<value*2?'on':''}"></i>`).join('');
 const label=valid?score.label:score?.warning?'一部未判定・確認分で早期警戒':'今回の判定は保留';
 el.innerHTML=`<div class="credit-level ${previous?'previous':score?.warning?'warn':''}"><div><b>資金調達の不安</b><strong>${previous?'前回 ':''}${value===null?'未判定':value+' / 3'}</strong></div><div class="credit-scale" aria-hidden="true">${bars}</div><span class="${score?.warning?'warn':''}">${esc(label)} · 1.5点から早期警戒</span></div>
 <small>${esc(valid?delta:(previous?stampText:'前回確定値なし')+' · '+wait)}</small>`;
 const stamp=r?.curve?.to;
 rates.innerHTML=`<div><b>米金利</b> <span>${esc(curve?.label||'未取得')}${late?' · 更新待ち':''}</span></div><p>${esc(late?'保存時の解釈 · ':'')}${esc(curveGuide(curve?.label))}</p><small>${esc(stamp||'')} ${esc(curve?.detail||'')}</small>`;
}
function renderTodaySpeed(d,now=Date.now()){
 const el=document.getElementById('today-speed');if(!el)return;
 const n=d?.items?.nikkei,age=now-Date.parse(d?.generatedAt);
 const usable=n?.status==='fresh'&&!n.stale&&age>=0&&age<36*3600000;
 const state=!usable?'判定保留':n.raw?'下落が加速・警戒':n.active?'速度は鈍化・警告継続':'警戒基準未満';
 const diff=usable&&n.previous?(n.raw!==n.previous.raw?(n.raw?'前日から警戒へ':'前日より鈍化'):n.active!==n.previous.active?(n.active?'警告開始':'警告解除'):'前日と同じ警告区分'):'前日比較は未確認';
 el.innerHTML=`<div><b>日経平均の下落速度</b><span class="${usable&&(n.raw||n.active)?'warn':''}">${state}</span></div><small>${esc(n?.date||'未取得')} · ${diff}</small>`;
}
function todayRelativeHTML(data){
 const stamp=data?.asOf;
 const rows=(Array.isArray(data?.entries)?data.entries:[]).filter(t=>stamp&&t.status==='observed'&&t.asOf===stamp&&Number.isFinite(t.excess20Pct)).slice().sort((a,b)=>b.excess20Pct-a.excess20Pct);
 if(!rows.length)return '<p class="muted">TOPIXとの強さの比較は同期を待っています。</p>';
 const fmt=v=>Number.isFinite(v)?(v>0?'+':'')+v.toFixed(1)+'pt':'—';
 const line=t=>{
  const points=(Array.isArray(t.ratioSeries)?t.ratioSeries:[]).slice(-60);
  const values=points.map(p=>p.value),n=values.length;
  const usable=n>=2&&points.at(-1).date===stamp&&points.every((p,i)=>Number.isFinite(p.value)&&p.value>0&&(!i||p.date>points[i-1].date));
  let streak=0,spark='';
  if(usable){
   for(let i=n-1;i>=5&&streak<4&&values[i]>values[i-5];i-=5)streak++;
   const low=Math.min(...values),range=Math.max(...values)-low;
   const coords=values.map((v,i)=>[i*96/(n-1),range?30-27*(v-low)/range:16]);
   const path=coords.map(p=>p.map(x=>x.toFixed(1)).join(',')).join(' ');
   spark=`<svg viewBox="0 0 100 34" role="img" aria-label="TOPIXに対する強さの推移"><polygon points="0,34 ${path} 96,34" opacity=".1" fill="currentColor"/><polyline points="${path}" fill="none" stroke="currentColor" stroke-width="1.8"/><circle r="2.5" cx="96" cy="${coords.at(-1)[1]}" fill="currentColor"/></svg>`;
  }
  const tag=streak>=2?`<em>5日間 × ${streak}期連続</em>`:'';
  return {streak,html:`<a class="relative-row ${t.excess20Pct>0?'positive':t.excess20Pct<0?'negative':'flat'}" href="#discover/themes/${encodeURIComponent(t.id)}"><div><b>${esc(t.title)}</b>${tag}</div>${spark||'<span>—</span>'}<div><strong>${fmt(t.excess20Pct)}</strong><small>60日 ${fmt(t.excess60Pct)}</small></div></a>`};
 };
 const output=rows.map(line);
 const visible=output.filter((x,i)=>i<3||x.streak>=2),more=output.filter(x=>!visible.includes(x));
 return `<p>対TOPIX · 20営業日の超過幅順　${esc(stamp)}</p>${visible.map(x=>x.html).join('')}
 ${more.length?`<details><summary>ほか${more.length}テーマ</summary>${more.map(x=>x.html).join('')}</details>`:''}
 <small>折れ線は各テーマの相対指数（最大60営業日、縦軸は個別）。直近から5営業日ずつ、TOPIXを上回った連続回数を2〜4期で表示。株価が下がっても市場より強い場合があります。</small>`;
}
function renderTodayRelative(){
 const box=document.getElementById('today-relative');if(!box)return;
 const html=todayRelativeHTML(D.demandMaps?.relativeStrength);
 if(box._relativeHTML===html)return;
 const open=box.querySelector('details')?.open;
 box.innerHTML=html;box._relativeHTML=html;
 const jump=document.getElementById('jump-theme');
 if(jump)jump.textContent=box.querySelector('.relative-row b')?.textContent||'同期待ち';
 if(open&&box.querySelector('details'))box.querySelector('details').open=true;
}
function todayClusters(data){
 if(!/^\d{8}$/.test(data?.date)||!Array.isArray(data.items))return '<a href="#discover/scr:theme">週次テーマの取得待ち · Theme Analysis ↗</a>';
 const date=data.date.replace(/^(\d{4})(\d{2})(\d{2})$/,'$1/$2/$3');
 return `<header><b>週次の注目テーマ</b><a href="#discover/scr:theme">Theme Analysis ↗</a></header><small>${date} · 同じ動きをした銘柄群</small>
 ${data.items.map(x=>`<details><summary>${esc(x.theme_name||x.title)}<span>${esc((x.stage||'').split('（')[0])}</span></summary>
 <p>${esc(x.stage||'')}</p><p>${esc(x.summary||x.driver||'')}</p><small>${esc((x.leaders||[]).join(' / '))}</small><p>${esc(x.caution||'')}</p></details>`).join('')||'<p>該当なし</p>'}`;
}
async function renderTodayThemes(){
 const box=document.getElementById('today-clusters');if(!box)return;
 renderTodayRelative();
 try{
  const response=await fetch('screener/data/themes.json',{cache:'no-store'});
  if(!response.ok)throw Error();
  const data=await response.json();if(box.isConnected)box.innerHTML=todayClusters(data);
 }catch{if(box.isConnected)box.innerHTML=todayClusters(null);}
}
