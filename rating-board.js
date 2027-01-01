/* Price comparison for the private Ranking trial. Business assessments are saved separately. */
function pilotExpectedPriceDay(quotes, now) {
 const parts=new Intl.DateTimeFormat('sv-SE',{timeZone:'Asia/Tokyo',year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hourCycle:'h23'}).formatToParts(now);
 const fields=Object.fromEntries(parts.map(({type,value})=>[type,value]));
 const day=`${fields.year}-${fields.month}-${fields.day}`, time=`${fields.hour}:${fields.minute}`;
 if(day>quotes.calendarThrough)return null;
 const expected=quotes.sessions.filter(d=>d<day||(d===day&&time>='19:30')).at(-1);
 const received=quotes.date&&quotes.date<=day?quotes.date:null;
 return received&&(!expected||received>expected)?received:expected||null;
}

function pilotComparison(pilot, quotes, now=new Date(), includePriceWait=false) {
 const date=quotes?.date||null;
 const expectedDate=quotes?.calendarThrough?pilotExpectedPriceDay(quotes,now):null;
 const available=!!date&&date===expectedDate;
 const rows=(pilot?.companies||[]).map(company=>{
  const quote=quotes?.rows?.[company.code]||null;
  const row={...company,quote,normalUpside:null,weakDownside:null,rank:null};
  const state=(state,reason)=>({...row,state,reason});
  if(!quote)return state('missing_quote','共通日の終値を取得できていません。');
  if(!available||quote.date!==expectedDate)return state('stale_quote',expectedDate?'最新の比較日に対応する終値を待っています。':'取引日を確認できるカレンダーの更新を待っています。');
  const model=company.valuation;
  if(!model)return state('missing_valuation','比較できる通常・弱気の価格帯が未確認です。');
  if(quote.valuationCheck!=='ok')return state('valuation_review',quote.valuationCheck==='corporate_action'?'分割・併合などの後の価格帯を確認する必要があります。':'試算と終値の株数・価格単位の照合を待っています。');
  const age=(Date.parse(date)-Date.parse(model.asOf))/864e5;
  if(age>45)return state('valuation_review','価格帯の試算から45日を超えました。利益の前提を再点検します。');
  row.normalUpside=(model.normal[0]+model.normal[1])/2/quote.close-1;
  row.weakDownside=model.weak[0]/quote.close-1;
  if(row.normalUpside<=0)return state('price_wait','終値が通常ケースの中心値以上です。');
  return state('ranked','通常ケースの中心までの余地と、弱気ケースの下限を比較しています。');
 });

 const comparable=rows.filter(row=>row.state==='ranked'||(includePriceWait&&row.state==='price_wait')).map(row=>({
  row,normal:Math.round(row.normalUpside*20),weak:Math.round(row.weakDownside*20),better:0,following:[]
 }));
 const dominates=(a,b)=>a.normal>=b.normal&&a.weak>=b.weak&&(a.normal>b.normal||a.weak>b.weak);
 for(const a of comparable){
  for(const b of comparable){
   if(dominates(a,b)){a.following.push(b);b.better++;}
  }
 }
 let layer=comparable.filter(item=>item.better===0),rank=1;
 while(layer.length){
  const next=[];
  for(const item of layer){
   item.row.rank=rank;
   for(const b of item.following){if(--b.better===0)next.push(b);}
  }
  rank+=layer.length;
  layer=next;
 }
 rows.sort((a,b)=>(a.rank??Infinity)-(b.rank??Infinity)||a.code.localeCompare(b.code,'en'));
 return {date,expectedDate,rows,available,source:quotes?.provider||'J-Quants'};
}

// The current Buy 50 protocol is deliberately separate from historical trials.
function commonValuationValid(v,period){
 const band=x=>Array.isArray(x)&&x.length===2&&x.every(n=>Number.isFinite(n)&&n>0)&&x[0]<=x[1];
 const day=x=>typeof x==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(x)&&Number.isFinite(Date.parse(x))&&new Date(x).toISOString().slice(0,10)===x;
 const close=(a,b)=>Number.isFinite(a)&&Number.isFinite(b)&&Math.abs(a-b)<=1e-9*Math.max(1,Math.abs(a),Math.abs(b));
 const c=v?.common;
 if(!c||!period||!day(period.start)||!day(period.end)||period.start.slice(5)!=='01-01'||period.end!==period.start.slice(0,4)+'-12-31'||c.period?.start!==period.start||c.period?.end!==period.end)return false;
 if(!day(v.asOf)||!day(v.priceBasisDate)||v.priceBasisDate>v.asOf||!band(c.eps)||!band(c.per)||!band(v.normal)||!band(v.weak))return false;
 if(typeof c.eligible!=='boolean'||(!c.eligible&&!c.excludeReason)||c.stress?.epsDecline!==.2||c.stress?.perDecline!==.2)return false;
 if(!close(v.normalMid,(c.eps[0]+c.eps[1])*(c.per[0]+c.per[1])/4)||![0,1].every(i=>close(v.normal[i],c.eps[i]*c.per[i])&&close(v.weak[i],v.normal[i]*.64)))return false;
 if(!Array.isArray(c.bridge)||!c.bridge.length||!c.bridge.every(n=>day(n.fiscal_end)&&band(n.eps)&&Number.isFinite(n.calendar_weight)&&n.calendar_weight>0&&typeof n.kind==='string'&&typeof n.source==='string'))return false;
 if(![0,1].every(i=>close(c.eps[i],c.bridge.reduce((sum,n)=>sum+n.eps[i]*n.calendar_weight,0))))return false;
 return typeof c.perReason==='string'&&!!c.perReason&&Array.isArray(c.perSources)&&c.perSources.every(s=>typeof s==='string')&&Array.isArray(c.flags)&&c.flags.every(s=>typeof s==='string')&&typeof c.earningsSource==='string'&&Array.isArray(c.normalization)&&c.normalization.every(x=>typeof x==='string'||x&&typeof x==='object')&&Array.isArray(c.peers)&&c.peers.every(p=>p&&typeof p.code==='string'&&(p.current_per===null||(Number.isFinite(p.current_per)&&p.current_per>0)));
}

function commonPurchaseComparison(pilot,quotes,now=new Date()){
 const date=quotes?.date||null,expectedDate=quotes?.calendarThrough?pilotExpectedPriceDay(quotes,now):null;
 const available=!!date&&date===expectedDate;
 const today=new Intl.DateTimeFormat('sv-SE',{timeZone:'Asia/Tokyo',year:'numeric',month:'2-digit',day:'2-digit'}).format(now);
 const rows=(pilot?.companies||[]).map(company=>{
  const quote=quotes?.rows?.[company.code]||null,v=company.commonValuation;
  const row={...company,valuation:v||null,quote,normalUpside:null,weakDownside:null,rank:null,rankRange:null};
  const state=(state,reason)=>({...row,state,reason});
  if(pilot.method!=='calendar-upside-v1')return state('missing_valuation','共通期間の評価データを同期してください。旧方式の価格帯では新順位を計算しません。');
  if(!v)return state('missing_valuation','共通期間の利益・PERモデルが未確認です。');
  if(!commonValuationValid(v,pilot.earningsPeriod))return state('valuation_review','利益期間・EPS・PERの整合性を再確認する必要があります。');
  if(!v.common.eligible)return state('valuation_review',v.common.excludeReason);
  if(!quote||!Number.isFinite(quote.close)||quote.close<=0)return state('missing_quote','共通日の終値を取得できていません。');
  if(!available||quote.date!==expectedDate)return state('stale_quote','最新の比較日に対応する終値・取引日カレンダーを待っています。');
  if(quote.valuationCheck!=='ok')return state('valuation_review',quote.valuationCheck==='corporate_action'?'分割・併合後のEPSと価格単位を確認する必要があります。':'EPSと終値の株式単位の照合を待っています。');
  if(v.asOf>today||(Date.parse(date)-Date.parse(v.asOf))/864e5>45||date>v.common.period.end)return state('valuation_review','利益・PERモデルの確認日または期限を再点検する必要があります。');
  const evidence=typeof candidateEvidence==='function'?candidateEvidence(row):null;
  if(!evidence?.review||!['高','中'].includes(evidence.label)||evidence.review.reviewedOn>today){
   return state('evidence_wait',evidence?.label==='低'?'利益予想・PERの弱い方が2点以下です。':'現モデルに対応する根拠の再評価待ちです。');
  }
  row.normalUpside=v.normalMid/quote.close-1;row.weakDownside=v.weak[0]/quote.close-1;
  row.upsideLow=v.normal[0]/quote.close-1;row.upsideHigh=v.normal[1]/quote.close-1;
  return state('ranked','共通期間の中心価値に対する価格余地順です。総合的な安全性や買付数量の順位ではありません。');
 });
 const active=rows.filter(r=>r.state==='ranked').sort((a,b)=>b.normalUpside-a.normalUpside||a.code.localeCompare(b.code,'en'));
 for(const r of active){
  r.rank=1+active.filter(x=>x.normalUpside>r.normalUpside).length;
  const other=active.filter(x=>x.code!==r.code);
  r.rankRange=[1+other.filter(x=>x.upsideLow>r.upsideHigh).length,1+other.filter(x=>x.upsideHigh>r.upsideLow).length];
 }
 rows.sort((a,b)=>(a.rank??Infinity)-(b.rank??Infinity)||a.code.localeCompare(b.code,'en'));
 return {date,expectedDate,rows,available,method:pilot?.method,period:pilot?.earningsPeriod,source:quotes?.provider||'J-Quants'};
}

/* Company and saved investment assessments. */
let ratingHorizon='long', ratingBoardLayout='compact', ratingQuery='', ratingFilter='all';
let allRanksQuery='', allRanksSearchOpen=false, allRanksLayout='compact', allRanksMarket='domestic', allRanksMetric='businessLong';
const allRanksMetrics={businessLong:'Score',long:'12M Score',short:'3M Score'};
const ratingAnchors={10:'例外的に条件が揃う',9:'最有力',8:'明確に魅力',7:'魅力・懸念あり',6:'やや魅力',5:'中立',4:'やや見送り',3:'見送り',2:'強く見送り',1:'避けたい'};
const companyAxes=[
 ['cash','現金を生む力'],['finance','財務の健全性'],['earnings','利益の質と安定性'],
 ['business','事業の競争力'],['growth','利益の伸び'],['allocation','資本配分']
];
function boardAssessment(item,cross,ranking){
 const a=item.assessment||ratings[item.code];
 const quote=typeof researchQuote==='function'?researchQuote(item.code,a):null;
 // Domestic scores use their own assessed price, not the cross-market comparison quote.
 return {code:item.code,name:item.name||a?.name||notes[item.code]?.name||item.code,
  short:cross?item.short:a?.short_3m,long:cross?item.long:a?.long_12m,
  close:quote?.close??a?.baseline_close??item.close,currency:a?.currency||item.currency||'JPY',
  priceDate:quote?.date||a?.baseline_price_date||(cross?ranking.priceDate:null),
  assessed:a?.assessment_date||(cross?ranking.date:null),confidence:a?.evidence_confidence||'未記録',
  reason:a?.long_reason||item.reason||'',shortReason:a?.short_reason||item.reason||'',
  counter:a?.change_conditions||notes[item.code]?.counter||'',rating:a,item};
}
function boardReview(row){
 const review=D.ratingContext?.companies?.[row.code]?.review;
 if(!review)return null;
 const b=review.basis;
 // A review applies only to the audited assessment; a new assessment is not silently quarantined.
 return b&&b.assessmentDate===row.assessed&&b.short===row.short&&b.long===row.long&&
  b.close===row.close&&b.priceDate===row.priceDate&&b.longReason===row.reason?review:null;
}
function boardRows(cross){
 const ranking=purchaseRankingSource(cross);
 return (ranking?.rows||[]).map(item=>boardAssessment(item,cross,ranking));
}
function boardGroups(rows,horizon){
 const groups=new Map(),review=[];
 for(const row of rows){
  if(boardReview(row)){review.push(row);continue;}
  const n=row[horizon],score=Number.isInteger(n)&&n>=1&&n<=10?n:null;
  if(!groups.has(score))groups.set(score,[]);
  groups.get(score).push(row);
 }
 const codeOrder=(a,b)=>String(a.code).localeCompare(String(b.code),'en',{numeric:true});
 return {review:review.sort(codeOrder),groups:[...groups].sort(([a],[b])=>(b??-1)-(a??-1)).map(([score,rows])=>({score,rows:rows.sort(codeOrder)}))};
}
function boardMoney(value,currency){return Number.isFinite(value)?new Intl.NumberFormat('ja-JP',{maximumFractionDigits:2}).format(value)+(currency==='JPY'?'円':' '+currency):'未記録';}
function companyEvaluation(code){
 const ledger=D.companyEvaluations;
 if(ledger?.schema!==1||!Object.hasOwn(ledger.companies??{},code))return null;
 const entry=ledger.companies[code];
 const axes=companyAxes.map(([key])=>entry?.axes?.[key]);
 const complete=axes.every(axis=>Number.isInteger(axis?.score)&&axis.score>=1&&axis.score<=5&&
  typeof axis.reason==='string'&&axis.reason.trim());
 return {...entry,total:complete?axes.reduce((sum,axis)=>sum+axis.score,0):null};
}
function businessCompanyRows(){
 return Object.entries(D.notes??{}).map(([code,note])=>({code,name:note.name||code}));
}
function businessRankedRows(rows){
 const sorted=rows.map(row=>({...row,businessLong:companyEvaluation(row.code)?.total??null}));
 sorted.sort((a,b)=>(b.businessLong??0)-(a.businessLong??0)||String(a.code).localeCompare(String(b.code),'en',{numeric:true}));
 const ranks=new Map();
 let score=null,rank=0;
 for(const [index,row] of sorted.entries()){
  if(row.businessLong===null)break;
  if(row.businessLong!==score){score=row.businessLong;rank=index+1;}
  ranks.set(row.code,rank);
 }
 return {rows:sorted,ranks,highest:sorted[0]?.businessLong??null};
}
function savedRankedRows(rows,horizon){
 const {groups,review}=boardGroups(rows,horizon),ranks=new Map(),sorted=[];
 for(const group of groups){
  if(group.score==null)continue;
  const rank=sorted.length+1;
  for(const row of group.rows)ranks.set(row.code,rank);
  sorted.push(...group.rows);
 }
 return {rows:sorted.concat(review.map(row=>({...row,savedReview:true})),groups.find(group=>group.score==null)?.rows||[]),ranks};
}
function companyBusinessAssessment(code){
 const evaluation=companyEvaluation(code),total=evaluation?.total??null;
 const score=total===null?'未採点':`企業 <b>${total}</b>/30`;
 const details=total===null?'':`<dl>${companyAxes.map(([key,label])=>{
  const axis=evaluation.axes[key];
  return `<div><dt>${label} <b class="company-axis-score">${axis.score}/5</b></dt><dd>${esc(axis.reason)}</dd></div>`;
 }).join('')}</dl><small>企業評価の基準日 <time datetime="${esc(evaluation.asOf)}">${esc(evaluation.asOf)}</time></small>`;
 const sources=evaluation?.sources??[];
 const references=sources.length?`<details class="company-evaluation-sources"><summary>企業評価の出典</summary><ul>${sources.map(source=>
  `<li>${/^https:\/\//.test(source)?`<a href="${esc(source)}" target="_blank" rel="noopener noreferrer">${esc(source)}</a>`:esc(source)}</li>`).join('')}</ul></details>`:'';
 return `<section class="card company-business-assessment" aria-label="企業評価"><div class="row"><h2>企業評価</h2><span class="company-business-score">${score}</span></div>${details}${references}</section>`;
}
function savedCompanyAssessment(code,rating){
 const previous=rating.previous_rating_reference;
 const changes=[['short_3m','3か月'],['long_12m','12か月']].filter(([key])=>
  Number.isInteger(previous?.[key])&&Number.isInteger(rating[key])&&previous[key]!==rating[key]);
 const history=changes.length?`<div class="company-score-history"><p>${changes.map(([key,label])=>`<span>${label} <b>${previous[key]} → ${rating[key]}</b></span>`).join('')}</p>${Number.isFinite(previous.baseline_close)?`<small>前回の採点株価 ${esc(boardMoney(previous.baseline_close,rating.currency||'JPY'))}${previous.baseline_price_date?`（${esc(previous.baseline_price_date)}）`:''}</small>`:''}</div>`:'';
 return `<section class="card company-saved-assessment" aria-label="採点時の投資評価"><div class="row"><h2>採点時の投資評価</h2><small>株価を含む・10点満点</small></div>
  <div class="rating-pair"><div><span>短期・3か月</span><b>${esc(rating.short_3m??'—')}</b> / 10</div><div><span>中長期・12か月</span><b>${esc(rating.long_12m??'—')}</b> / 10</div></div>
  <small>採点 ${esc(rating.assessment_date||R.assessment_date)} · ${researchPriceLine(code,rating)}<br>根拠の確かさ：${esc(rating.evidence_confidence)} · 主観評価</small>
  ${history}${ninePointPriceLine(code)}<p><b>3か月</b> ${esc(rating.short_reason)}</p><p><b>12か月</b> ${esc(rating.long_reason)}</p></section>`;
}
function boardProfile(row){return D.ratingContext?.companies?.[row.code];}
function boardPrices(row){
 const normal=priceCase(row.code,'normal'),weak=priceCase(row.code,'weak'),review=boardReview(row);
 const value=(x)=>x?esc(x.amount):'未算定';
 return `<div class="rb-prices" aria-label="条件付きの価値試算"><div><span>通常価値${review?' · 旧試算':normal?.reference?' · 参考':''}</span><b>${value(normal)}</b></div><div><span>弱気時の価値${review?' · 旧試算':weak?.reference?' · 参考':''}</span><b>${value(weak)}</b></div></div>
 <p class="rb-price-date">試算基準 ${esc(normal?.date||weak?.date||'未記録')} · 弱気価格は購入の必須条件ではありません</p>`;
}
function boardCard(row,{rank=null,horizon=ratingHorizon,showPrices=ratingBoardLayout!=='compact'}={}){
 const code=esc(row.code),profile=boardProfile(row),review=boardReview(row),h=horizon;
 const score=row[h],other=h==='long'?'short':'long',primary=h==='long'?'12か月':'3か月',secondary=h==='long'?'3か月':'12か月';
 const risk=profile?.risk||row.counter||'リスクの記録を確認できません。';
 const reason=review?review.reason:(h==='long'?row.reason:row.shortReason);
 const detail=D.purchasePriority?.rows?.[row.code];
 const knownType=profile?.type||'特性は未分類';
 const next=profile?.next||row.counter||'見直す条件は未記録です。';
 return `<article class="rb-card${review?' rb-under-review':''}" data-rating-code="${code}">
 <div class="rb-card-top">${rank===null?'':`<strong class="rb-rank">${rank}<small>位</small></strong>`}<span class="rb-code">${code}</span><span class="rb-type">${esc(knownType)}</span></div>
 <div class="rb-company-line"><h3><button type="button" class="open" data-company="${code}">${esc(row.name)}</button></h3><div class="rb-score" aria-label="${review?'旧評価 ':''}${primary} ${esc(score??'未採点')}点"><span>${review?'旧評価 · ':''}${primary}</span><strong>${esc(score??'—')}<small>/10</small></strong></div></div>
 ${review?'<div class="rb-review-label">評価点検中</div>':''}
 <div class="rb-baseline"><span>${review?'保存基準株価':'評価に使った株価'}</span><b>${esc(boardMoney(row.close,row.currency))}</b><time>${esc(row.priceDate||'日付未記録')}</time></div>
 <p class="rb-reason">${esc(reason||'評価理由は未記録です。')}</p>
 <div class="rb-meta"><span>${secondary} <b>${esc(row[other]??'—')}</b>/10</span><span>根拠：${esc(row.confidence)}</span></div>
 ${showPrices?boardPrices(row):''}
 <div class="rb-risk"><span>外れる条件・リスク</span><p>${esc(risk)}</p></div>
 <details class="rb-detail"><summary>評価の根拠と見直す条件</summary>
  <p><b>3か月</b> ${esc(row.shortReason||'未記録')}</p><p><b>12か月</b> ${esc(row.reason||'未記録')}</p>
  <p><b>外れる条件・リスク</b> ${esc(risk)}</p><p><b>次の点検</b> ${esc(next)}</p>
  ${profile?`<p><b>相場との関係</b> ${esc(profile.regime)}</p><p class="rb-date">特性の試分類 ${esc(D.ratingContext.date)} · 安全性の点数ではありません</p>`:''}
  ${review?`<p><b>点検を終える条件</b> ${esc(review.resolve)}</p>`:''}
  ${notes[row.code]?earningsDates(notes[row.code]):''}
 </details>
 <details class="rb-detail"><summary>価格シナリオ・過去の購入条件</summary>
  <p>保存された条件の参考資料です。この条件で点数を再度下げたり、購入まで待つ必要があると判定したりしません。</p>
  ${priceOverview(row.code,true)}
  ${detail?`<p><b>以前の確認条件</b> ${esc(detail.check)}</p>`:''}
 </details>
 <footer class="rb-date">採点 ${esc(row.assessed||'未記録')} · 保存評価</footer></article>`;
}
function rankedBand(rank){return rank>=1&&rank<=10?'top10':rank>10&&rank<=50?'top50':'';}
function rankedGrade(rank,score,metric){
 return rank==null?`<span class="rb-unranked-label">${score}</span>`:`<b>${score}</b><small>/${metric==='businessLong'?30:10}</small>`;
}
function boardLineTable(rows,label,{ranks=null,metric='businessLong'}={}){
 const periods=ratingHorizon==='short'?[['short','3か月'],['long','12か月']]:[['long','12か月'],['short','3か月']];
 const columns=ranks?['rank','name','business-score']:['code','name','score','score','price','date','date','state'];
 const codeHeading='<th scope="col">コード</th>';
 const headings=ranks?`<th scope="col">Rank</th><th scope="col">Company</th><th scope="col" class="rb-period-heading" aria-sort="descending">Score</th>`
  :`${codeHeading}<th scope="col">銘柄名</th>${periods.map(([,name])=>`<th scope="col">${name}</th>`).join('')}<th scope="col">基準株価</th><th scope="col">価格日</th><th scope="col">採点日</th><th scope="col">評価状態</th>`;
 const lines=rows.map(row=>{
  const code=esc(row.code);
  const company=`<button type="button" class="open" data-company="${code}" title="${esc(row.name)}">${esc(row.name)}</button>`;
  if(ranks){
   const rank=ranks.get(row.code),score=rank==null?(row.savedReview?'点検中':'未採点'):row[metric];
   const place=rank==null?'<td class="rb-rank rb-unranked" aria-label="順位なし">—</td>':`<td class="rb-rank">${rank}<small>位</small></td>`;
   return `<tr data-rating-code="${code}" data-rank-band="${rankedBand(rank)}" data-all-rank="${rank??''}" ${metric==='businessLong'?'data-business-long':'data-saved-score'}="${rank==null?'':score}">${place}<td>${company}</td><td class="line-number rb-business-grade">${rankedGrade(rank,score,metric)}</td></tr>`;
  }
  const review=boardReview(row),state=review?'旧評価・点検中':row[ratingHorizon]==null?'未採点':'保存評価';
  const scores=periods.map(([key],i)=>`<td class="line-number${i===0?' line-selected':''}">${esc(row[key]??'—')}</td>`).join('');
  return `<tr data-rating-code="${code}"><td>${code}</td><td>${company}</td>${scores}
   <td class="line-number">${esc(boardMoney(row.close,row.currency))}</td><td>${esc(row.priceDate||'未記録')}</td>
   <td>${esc(row.assessed||'未記録')}</td><td>${review?`<span class="line-review">${state}</span>`:state}</td></tr>`;
 }).join('');
 return `<div class="line-table-scroll rating-line-scroll" role="region" aria-label="${esc(label)}の1行一覧" tabindex="0"><table class="line-table rating-line-table${ranks?' rb-all-table':''}">
  <colgroup>${columns.map(column=>`<col class="rating-col-${column}">`).join('')}</colgroup>
  <thead><tr>${headings}</tr></thead><tbody>${lines}</tbody></table></div>`;
}

function rankedCard(row,rank,metric){
 const code=esc(row.code),business=metric==='businessLong',evaluation=business?companyEvaluation(row.code):null;
 const score=rank==null?(row.savedReview?'点検中':'未採点'):row[metric],label=allRanksMetrics[metric];
 const reason=metric==='short'?row.shortReason:row.reason;
 const details=business?`${evaluation?.total!=null?`<dl class="rank-card-axes">${companyAxes.map(([key,name])=>`<div><dt>${name}</dt><dd>${evaluation.axes[key].score}<small>/5</small></dd></div>`).join('')}</dl><details class="rb-detail"><summary>Details · 評価の根拠</summary>${companyAxes.map(([key,name])=>`<p><b>${name}</b> ${esc(evaluation.axes[key].reason)}</p>`).join('')}</details>`:'<p class="muted">企業評価は未登録です。</p>'}`:
 `<p class="rb-reason">${esc(reason||'評価理由は未記録です。')}</p><div class="rb-baseline"><span>採点基準株価</span><b>${esc(boardMoney(row.rating?.baseline_close??row.close,row.currency))}</b><time>${esc(row.rating?.baseline_price_date??row.priceDate??'未記録')}</time></div><p class="rank-card-note">採点時点の投資評価です。現在価格で再採点された点数とは限りません。</p><details class="rb-detail"><summary>Details · 見直す条件</summary><p>${esc(row.counter||'未記録')}</p><p>根拠の確かさ：${esc(row.confidence||'未記録')}</p></details>`;
 return `<article class="rb-card" data-rating-code="${code}" data-rank-band="${rankedBand(rank)}" data-all-rank="${rank??''}" ${business?'data-business-long':'data-saved-score'}="${rank==null?'':score}">
  <div class="rb-card-top"><span class="rb-code">${code}</span>${rank==null?'':`<strong class="rb-rank">${rank}<small>位</small></strong>`}</div>
  <div class="rb-company-line"><h3><button type="button" class="open" data-company="${code}">${esc(row.name)}</button></h3>
  <div class="rb-score" aria-label="${label} ${rank==null?score:`${score}点`}"><span>${label}</span>${rank==null?`<b class="rb-unranked-label">${score}</b>`:`<strong>${score}<small>/${business?30:10}</small></strong>`}</div></div>
  <p class="rb-date">Reviewed <time>${esc((business?evaluation?.asOf:row.assessed)||'未記録')}</time> · ${business?'6項目・企業評価':metric==='long'?'12か月・投資評価':'3か月・投資評価'}</p>${details}</article>`;
}

function boardControls(label,attr,current,choices,extra=''){
 return `<div class="rb-segment" role="group" aria-label="${label}">${choices.map(([key,text])=>`<button type="button" ${attr}="${key}" aria-pressed="${key===current}">${text}</button>`).join('')}${extra}</div>`;
}

// Keep the selected control at the same screen position when its surrounding text changes.
function boardRefreshAtControl(button,attr){
 const top=button.getBoundingClientRect().top,left=window.scrollX,y=window.scrollY;
 route();
 const selected=app.querySelector(`[${attr}][aria-pressed="true"]`);
 selected?.focus({preventScroll:true});
 window.scrollTo({left,top:selected?window.scrollY+selected.getBoundingClientRect().top-top:y,behavior:'instant'});
}

// Dates come from the displayed data, never from the device's last sync.
function rankDay(value){
 const day=String(value??'').replace(/^(\d{4})(\d{2})(\d{2})$/,'$1-$2-$3');
 if(!/^\d{4}-\d{2}-\d{2}$/.test(day)||!Number.isFinite(Date.parse(day))||new Date(day).toISOString().slice(0,10)!==day)return '';
 return day.replaceAll('-','/');
}
function rankEvaluationDates(rows,business,ranks){
 const scored=rows.filter(r=>ranks.has(r.code));
 const dates=scored.map(r=>rankDay(business?D.companyEvaluations?.companies?.[r.code]?.asOf:r.assessed));
 const latest=dates.reduce((a,b)=>a>b?a:b,'');
 const mixed=new Set(dates).size>1;
 let html=`<span>評価の最終更新 ${latest||'未確認'}${mixed?'（銘柄別）':''}</span>`;
 if(!business&&scored.length){
  const prices=scored.map(r=>rankDay(r.rating?.baseline_price_date??r.priceDate));
  html+=`<span>採点時の株価日 ${new Set(prices).size>1?'銘柄別':prices[0]||'未確認'}</span>`;
 }
 return html;
}
function allRankingsPage(){
 const metric=allRanksMetric,business=metric==='businessLong';
 const source=business?businessCompanyRows():boardRows(allRanksMarket==='cross');
 const {rows,ranks}=business?businessRankedRows(source):savedRankedRows(source,metric);
 const controls=[
  boardControls('ランキングの種類','data-all-metric',metric,[['businessLong','overall'],['long','12months'],['short','3months']]),
  business?'':boardControls('対象市場','data-all-market',allRanksMarket,[['domestic','日本株'],['cross','日米欧']]),
  boardControls('表示形式・検索','data-all-layout',allRanksLayout,[['compact','List'],['cards','Cards']],`<button type="button" id="all-ranks-search-toggle" aria-controls="all-ranks-search-panel" aria-expanded="${allRanksSearchOpen}" aria-pressed="${allRanksSearchOpen}">Search${allRanksQuery.trim()?' ·':''}</button>`)
 ].join('');
 app.innerHTML=`<section class="rb-board" data-rank-metric="${metric}" aria-label="Rank">
 <div class="us-switch"><strong>日本株・日米欧</strong><a href="#ranking/us">米国株</a></div>
 <div class="rb-toolbar"><div class="rb-controls">${controls}</div>
 <label class="rb-search rb-all-search" id="all-ranks-search-panel" ${allRanksSearchOpen?'':'hidden'}><span>Search</span><input id="all-ranks-search" type="search" placeholder="会社名・コード" value="${esc(allRanksQuery)}" autocomplete="off"></label></div>
 <div class="rb-results-heading rb-all-summary"><div class="rank-dates" id="all-ranks-dates"></div><span>${business?'四季報の銘柄 · 6項目・30点満点':'採点時の株価を含む保存投資評価'} · 同点は同順位</span><span id="all-ranks-count" role="status" aria-live="polite"></span><button type="button" class="action rb-rank-jump" id="all-ranks-last" hidden></button></div>
 <div id="all-ranks-results"></div></section>`;
 for(const button of app.querySelectorAll('[data-all-metric],[data-all-market],[data-all-layout]'))button.onclick=()=>{
  if(button.getAttribute('aria-pressed')==='true')return;
  let attr;
  if(button.dataset.allMetric){allRanksMetric=button.dataset.allMetric;attr='data-all-metric';}
  else if(button.dataset.allMarket){allRanksMarket=button.dataset.allMarket;attr='data-all-market';}
  else{allRanksLayout=button.dataset.allLayout;attr='data-all-layout';}
  boardRefreshAtControl(button,attr);
 };
 const results=app.querySelector('#all-ranks-results'),count=app.querySelector('#all-ranks-count');
 const last=app.querySelector('#all-ranks-last');
 last.onclick=()=>{
  const companies=results.querySelectorAll('[data-all-rank]:not([data-all-rank=""]) [data-company]');
  const target=companies[companies.length-1];
  target?.focus({preventScroll:true});
  target?.scrollIntoView({block:'center',inline:'nearest'});
 };
 const render=()=>{
  const query=allRanksQuery.normalize('NFKC').toLowerCase().trim();
  const visible=query?rows.filter(row=>`${row.code} ${row.name}`.normalize('NFKC').toLowerCase().includes(query)):rows;
  const assessed=query?visible.filter(row=>ranks.has(row.code)).length:ranks.size;
  app.querySelector('#all-ranks-dates').innerHTML=rankEvaluationDates(visible,business,ranks);
  const underReview=business?0:visible.filter(row=>row.savedReview).length;
  const scope=query?`検索結果 ${visible.length} / ${rows.length}社`:`全${rows.length}社`;
  count.textContent=`${scope} · 採点済み ${assessed}社${underReview?` · 点検中 ${underReview}社`:''} · 未採点 ${visible.length-assessed-underReview}社`;
  last.hidden=assessed<2;
  if(!last.hidden)last.textContent=`最下位（${ranks.get(visible[assessed-1].code)}位）へ`;
  if(!rows.length){
   results.innerHTML='<p class="empty">ランキングを表示するには、研究データを同期してください。</p><button type="button" class="action" id="all-ranks-sync">研究データを同期</button>';
   results.querySelector('#all-ranks-sync').onclick=()=>document.getElementById('workspace-sync')?.click();
  }else if(!visible.length)results.innerHTML='<p class="empty">該当する銘柄がありません。</p>';
  else results.innerHTML=allRanksLayout==='compact'?boardLineTable(visible,allRanksMetrics[metric],{ranks,metric}):`<div class="rb-grid">${visible.map(row=>rankedCard(row,ranks.get(row.code),metric)).join('')}</div>`;
 };
 const searchToggle=app.querySelector('#all-ranks-search-toggle'),searchPanel=app.querySelector('#all-ranks-search-panel'),searchInput=app.querySelector('#all-ranks-search');
 const toggleSearch=open=>{allRanksSearchOpen=open;searchPanel.hidden=!open;searchToggle.setAttribute('aria-expanded',String(open));searchToggle.setAttribute('aria-pressed',String(open));if(open)searchInput.focus({preventScroll:true});};
 searchToggle.onclick=()=>toggleSearch(!allRanksSearchOpen);
 searchInput.onkeydown=event=>{if(event.key==='Escape'){event.preventDefault();toggleSearch(false);searchToggle.focus({preventScroll:true});}};
 searchInput.oninput=event=>{allRanksQuery=event.target.value;searchToggle.textContent='Search'+(allRanksQuery.trim()?' ·':'');render();};
 render();
}

function boardValidComparison(c){
 const day=x=>typeof x==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(x),text=x=>typeof x==='string'&&!!x.trim();
 const list=x=>Array.isArray(x)&&x.length>0&&x.every(text),code=x=>typeof x==='string'&&/^[A-Z0-9][A-Z0-9.-]{0,11}$/.test(x);
 if(!c||!['id','title','scope','summary'].every(k=>text(c[k]))||!day(c.date)||!day(c.priceDate)||c.priceDate>c.date||!['reasons','reviewConditions','caveats'].every(k=>list(c[k])))return false;
 if(!Array.isArray(c.companies)||c.companies.length!==2||new Set(c.companies.map(x=>x?.code)).size!==2)return false;
 if(!c.companies.every(x=>x&&code(x.code)&&text(x.name)&&Number.isFinite(x.close)&&x.close>0&&['JPY','USD','EUR','GBP','CHF','SEK'].includes(x.currency)&&x.priceDate===c.priceDate&&text(x.companyPeriod)&&(x.companyEps===null||Number.isFinite(x.companyEps))&&(x.annualDividend===null||(Number.isFinite(x.annualDividend)&&x.annualDividend>=0))&&x.basis&&day(x.basis.assessmentDate)&&x.basis.assessmentDate<=c.date&&['short','long'].every(k=>Number.isInteger(x.basis[k])&&x.basis[k]>=1&&x.basis[k]<=10)))return false;
 if(!c.companies.some(x=>x.code===c.preferredCode)||!Array.isArray(c.sources)||!c.sources.length)return false;
 return c.sources.every(s=>s&&text(s.title)&&typeof s.url==='string'&&/^https:\/\/[^\s/@]+(?:[/:?#]|$)/.test(s.url)&&!/^https:\/\/[^/]*@/.test(s.url));
}
function boardValidPriorityComparison(c){
 const day=x=>typeof x==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(x),text=x=>typeof x==='string'&&!!x.trim();
 const list=x=>Array.isArray(x)&&x.length>0&&x.every(text),code=x=>typeof x==='string'&&/^[A-Z0-9][A-Z0-9.-]{0,11}$/.test(x);
 const source=s=>s&&text(s.title)&&typeof s.url==='string'&&/^https:\/\/[^\s/@]+(?:[/:?#]|$)/.test(s.url)&&!/^https:\/\/[^/]*@/.test(s.url);
 if(!c||!['id','title','scope','summary','ratingSource'].every(k=>text(c[k]))||!day(c.date)||!day(c.priceDate)||c.priceDate>c.date||c.horizon!=='long'||!Number.isInteger(c.score)||c.score<1||c.score>10||!['method','reviewConditions','caveats'].every(k=>list(c[k])))return false;
 if(!Array.isArray(c.rows)||c.rows.length<2||c.rows.length>500||!Array.isArray(c.cohortCodes)||c.cohortCodes.length!==c.rows.length||!c.cohortCodes.every(code)||new Set(c.cohortCodes).size!==c.rows.length||new Set(c.rows.map(x=>x?.code)).size!==c.rows.length)return false;
 return c.rows.every((x,i)=>x&&x.rank===i+1&&code(x.code)&&c.cohortCodes.includes(x.code)&&['name','companyPeriod','profitBasis','valuation','rationale','tradeoff','evidenceLimit'].every(k=>text(x[k]))&&Number.isFinite(x.close)&&x.close>0&&x.currency==='JPY'&&x.priceDate===c.priceDate&&(x.companyEps===null||Number.isFinite(x.companyEps))&&(x.annualDividend===null||(Number.isFinite(x.annualDividend)&&x.annualDividend>=0))&&list(x.reviewConditions)&&Array.isArray(x.sources)&&x.sources.length>0&&x.sources.every(source)&&x.basis&&day(x.basis.assessmentDate)&&x.basis.assessmentDate<=c.date&&x.basis.long===c.score&&Number.isInteger(x.basis.short)&&x.basis.short>=1&&x.basis.short<=10);
}
function boardPriorityComparisons(codes=[],score=null){
 const records=Array.isArray(D.ratingContext?.priorityComparisons)?D.ratingContext.priorityComparisons:[];
 const seen=new Set();return records.filter(c=>boardValidPriorityComparison(c)&&(score===null||c.score===score)&&codes.every(code=>c.cohortCodes.includes(code))).slice().sort((a,b)=>b.date.localeCompare(a.date)).filter(c=>{const key=c.horizon+'|'+c.score;if(seen.has(key))return false;seen.add(key);return true;});
}
function boardPriorityStale(c){
 const current=Object.entries(ratings).filter(([,r])=>r.long_12m===c.score).map(([code])=>String(code)).sort();
 return current.join('|')!==c.cohortCodes.slice().sort().join('|')||c.rows.some(x=>{const r=ratings[x.code],b=x.basis;return !r||r.assessment_date!==b.assessmentDate||r.short_3m!==b.short||r.long_12m!==b.long;});
}
function boardPriorityCard(c,codes=[]){
 if(!boardValidPriorityComparison(c))return '';
 const rows=c.rows.filter(x=>!codes.length||codes.includes(x.code));if(!rows.length)return '';
 const stale=boardPriorityStale(c),items=values=>`<ul>${values.map(x=>`<li>${esc(x)}</li>`).join('')}</ul>`;
 const decimal=v=>v.toLocaleString('ja-JP',{minimumFractionDigits:2,maximumFractionDigits:2});
 return `<section class="rb-priority-comparison" data-priority-comparison="${esc(c.id)}" aria-label="判断日時点の購入順位の記録">
 <div class="rb-saved-kicker">12か月 ${esc(c.score)}点 · ${c.rows.length}社の新規購入比較${stale?' · 過去の判断':''}</div><h3>${esc(c.title)}</h3>
 <p class="rb-date">判断日 ${esc(c.date)} · 共通価格日 ${esc(c.priceDate)} 確定終値</p><p>${esc(c.scope)}</p>
 ${stale?'<p class="rb-compare-notice" role="status">対象銘柄または採点が保存後に変わっています。再比較待ちのため、以下は判断日時点の順位です。</p>':''}
 <p class="rb-priority-summary">${esc(c.summary)}</p>
 <details class="rb-detail"><summary>順位の付け方と全体の見直し条件</summary>${items(c.method)}<h4>全体の見直し条件</h4>${items(c.reviewConditions)}${items(c.caveats)}</details>
 ${codes.length?`<p class="rb-date">比較対象${c.rows.length}社のうち${rows.length}社を表示。<a href="#review/comparisons">比較履歴へ</a></p>`:''}
 <p class="rb-date">各行を開くと、優先理由・利益の前提・見直し条件を読めます。</p><div class="rb-priority-columns"><span>当時</span><span>銘柄</span><span>当時の終値</span><span>会社PER</span></div><div class="rb-priority-rows">${rows.map(x=>`<details class="rb-priority-row" data-priority-code="${esc(x.code)}" data-priority-rank="${x.rank}">
 <summary class="rb-priority-row-head" title="${esc(x.name)}の理由・見直し条件"><span class="rb-priority-rank">${x.rank}</span><span class="rb-priority-name">${esc(x.name)}<small>${esc(x.code)}</small></span><b class="rb-priority-close">${esc(boardMoney(x.close,x.currency))}</b><span class="rb-priority-per">${x.companyEps>0?decimal(x.close/x.companyEps)+'倍':'算出不可'}</span></summary><div class="rb-priority-expanded"><p class="rb-date">${esc(x.companyPeriod)} · <a href="#company/${encodeURIComponent(x.code)}">個社の研究を読む</a></p>
 <p class="rb-priority-reason">${esc(x.rationale)}</p>
 <div class="rb-priority-detail"><div class="rb-priority-metrics"><p><span>会社予想PER</span><b>${x.companyEps>0?decimal(x.close/x.companyEps)+'倍':'算出不可'}</b></p><p><span>会社予想EPS</span><b>${x.companyEps===null?'未取得・未定':esc(boardMoney(x.companyEps,x.currency))}</b></p><p><span>年間予想配当</span><b>${x.annualDividend===null?'未取得・未定':esc(boardMoney(x.annualDividend,x.currency))}</b></p><p><span>年間配当利回り</span><b>${x.annualDividend===null?'算出不可':decimal(x.annualDividend/x.close*100)+'％'}</b></p></div>
 <p><b>利益の前提</b> ${esc(x.profitBasis)}</p><p><b>価格との関係</b> ${esc(x.valuation)}</p><p><b>優先度を抑える理由</b> ${esc(x.tradeoff)}</p><h4>この銘柄の順位を見直す条件</h4>${items(x.reviewConditions)}<p><b>確認範囲と残る課題</b> ${esc(x.evidenceLimit)}</p>
 <p class="rb-date">保存採点：3か月 ${x.basis.short} / 12か月 ${x.basis.long} · 採点日 ${esc(x.basis.assessmentDate)}</p><ul class="rb-priority-sources">${x.sources.map(s=>`<li><a href="${esc(s.url)}" target="_blank" rel="noopener noreferrer">${esc(s.title)}</a></li>`).join('')}</ul></div></div></details>`).join('')}</div>
 <p class="rb-compare-foot">PERは同日終値÷各社の会社予想EPSです。対象決算期・会計基準・一時利益は各社で異なります。順位は判断日の新規購入比較であり、自動売買や保有の売却順ではありません。</p></section>`;
}
function boardSavedComparisons(codes){
 const wanted=[...new Set(codes)],records=Array.isArray(D.ratingContext?.comparisons)?D.ratingContext.comparisons:[];
 if(!wanted.length||wanted.length>2)return [];
 const matching=records.filter(c=>boardValidComparison(c)&&wanted.every(code=>c.companies.some(x=>x.code===code))).slice().sort((a,b)=>b.date.localeCompare(a.date));
 const pairs=new Set();return matching.filter(c=>{const key=c.companies.map(x=>x.code).sort().join('|');if(pairs.has(key))return false;pairs.add(key);return true;});
}
function boardComparisonCard(c){
 if(!boardValidComparison(c))return '';
 const stale=c.companies.some(x=>{const r=ratings[x.code],b=x.basis;return !r||r.assessment_date!==b.assessmentDate||r.short_3m!==b.short||r.long_12m!==b.long;});
 const preferred=c.companies.find(x=>x.code===c.preferredCode),items=values=>`<ul>${values.map(value=>`<li>${esc(value)}</li>`).join('')}</ul>`;
 const decimal=value=>Number.isFinite(value)?value.toLocaleString('ja-JP',{minimumFractionDigits:2,maximumFractionDigits:2}):'未取得';
 const metric=(label,fn)=>`<tr><th scope="row">${label}</th>${c.companies.map(x=>`<td>${fn(x)}</td>`).join('')}</tr>`;
 return `<section class="rb-saved-comparison" aria-label="共通価格日での2社比較" data-saved-comparison="${esc(c.id)}">
 <div class="rb-saved-kicker">共通価格日での2社比較${stale?' · 過去の判断':''}</div><h3>${esc(c.title)}</h3>
 <p class="rb-date">判断日 ${esc(c.date)} · 共通価格日 ${esc(c.priceDate)} 終値</p><p class="rb-comparison-scope">${esc(c.scope)}</p>
 ${stale?'<p class="rb-compare-notice" role="status">保存後に採点が更新、または現在の採点を確認できないため、再比較待ちです。以下は判断日時点の記録です。</p>':''}
 <p class="rb-comparison-preference"><b>${stale?'判断時の優先候補':'この2社の優先候補'}：${esc(preferred.name)}</b></p><p>${esc(c.summary)}</p>
 <div class="rb-compare-scroll" role="region" aria-label="共通価格日で計算した指標" tabindex="0"><table class="rb-compare-table rb-saved-metrics"><thead><tr><th scope="col">比較項目</th>${c.companies.map(x=>`<th scope="col"><a href="#company/${encodeURIComponent(x.code)}">${esc(x.name)}</a><small>${esc(x.code)} · ${esc(x.currency)}</small></th>`).join('')}</tr></thead><tbody>
 ${metric('共通日終値',x=>esc(boardMoney(x.close,x.currency)))}
 ${metric('会社予想の対象期',x=>esc(x.companyPeriod))}
 ${metric('会社予想EPS',x=>x.companyEps===null?'未取得':esc(boardMoney(x.companyEps,x.currency)))}
 ${metric('会社予想PER',x=>x.companyEps>0?esc(decimal(x.close/x.companyEps))+'倍':'算出不可')}
 ${metric('年間予想配当',x=>x.annualDividend===null?'未取得':esc(boardMoney(x.annualDividend,x.currency)))}
 ${metric('年間配当利回り',x=>x.annualDividend===null?'算出不可':esc(decimal(x.annualDividend/x.close*100))+'％')}
 ${metric('比較時の保存採点',x=>`3か月 ${esc(x.basis.short)} / 12か月 ${esc(x.basis.long)}<small>採点日 ${esc(x.basis.assessmentDate)}</small>`)}
 </tbody></table></div><p class="rb-compare-foot">PERは共通日終値÷会社予想EPS、利回りは年間予想配当÷共通日終値です。将来の値上がり率や残りの受取配当とは異なります。</p>
 <h4>優先する理由</h4>${items(c.reasons)}<h4>優先順位を見直す条件</h4>${items(c.reviewConditions)}
 <details class="rb-comparison-caveats"><summary>比較の前提・注意点と出典</summary>${items(c.caveats)}<ul>${c.sources.map(s=>`<li><a href="${esc(s.url)}" target="_blank" rel="noopener noreferrer">${esc(s.title)}</a></li>`).join('')}</ul></details>
 </section>`;
}
function boardCompanyComparisons(code){const body=boardPriorityComparisons([code]).map(c=>boardPriorityCard(c,[code])).join('')+boardSavedComparisons([code]).map(boardComparisonCard).join('');return body?`<details class="ranking-history-inline"><summary>過去の比較判断を読む</summary><p class="ranking-history-notice">保存した判断日・株価での記録です。現在の購入順位は購入候補画面で確認してください。</p>${body}</details>`:'';}
function boardCompareBody(rows){
 if(rows.length!==2||rows[0].code===rows[1].code)return '<p role="status">異なる2社を選んでください。</p>';
 const period=ratingHorizon==='long'?'12か月':'3か月';
 if(rows.some(r=>boardReview(r))||!Number.isInteger(rows[0][ratingHorizon])||rows[0][ratingHorizon]!==rows[1][ratingHorizon])return '<p role="status">同じ期間・同じ点数の採点済み銘柄を選んでください。</p>';
 const sameDate=rows.every(r=>r.priceDate)&&rows[0].priceDate===rows[1].priceDate,comparisons=boardSavedComparisons(rows.map(r=>r.code));
 const textCell=value=>{const text=typeof value==='string'?value.trim():'';return !text?'<span class="rb-unknown">未記録・比較未判定</span>':text.length>180?`<p>${esc(text.slice(0,180))}…</p><details><summary>根拠の全文</summary><p>${esc(text)}</p></details>`:`<p>${esc(text)}</p>`;};
 const field=(label,fn)=>`<tr><th scope="row">${label}</th>${rows.map(r=>`<td>${fn(r)}</td>`).join('')}</tr>`;
 const profile=r=>boardProfile(r)||{};
 return `${comparisons.map(boardComparisonCard).join('')}<h3 class="rb-saved-assessment-title">採点時に保存した評価の比較</h3><p class="rb-compare-notice" role="status">${sameDate?'採点時の価格日は一致しています。資料と採点日は下欄で確認してください。':comparisons.length?'以下の価格日と株価は各社を採点した時点の保存値です。上の2社比較は、別に記載した共通価格日の終値で計算しています。':'採点時の価格日が異なる、または未記録です。同条件の比較には価格の確認が必要です。'}</p>
 <p class="rb-compare-guide">利益の伸びを選ぶなら「利益・倍率の前提」、損失への耐性なら「リスク」、分散なら「需要・相場との関係」を比べてください。根拠が未記録の項目では優劣を判定できません。</p>
 <div class="rb-compare-scroll" role="region" aria-label="同点2社の比較表" tabindex="0"><table class="rb-compare-table"><thead><tr><th scope="col">選び分ける視点</th>${rows.map(r=>`<th scope="col"><a href="#company/${encodeURIComponent(r.code)}">${esc(r.name)}</a><small>${esc(r.code)} · ${period} ${esc(r[ratingHorizon])}点</small></th>`).join('')}</tr></thead><tbody>
 ${field('優先候補にする根拠<br><small>保存評価の理由</small>',r=>textCell(ratingHorizon==='long'?r.reason:r.shortReason))}
 ${field('利益・倍率の前提',r=>textCell(notes[r.code]?.valuation))}
 ${field('根拠の確かさ',r=>textCell(r.confidence))}
 ${field('優先しにくい理由・リスク',r=>textCell(profile(r).risk||r.counter))}
 ${field('需要・相場との関係',r=>textCell([profile(r).type,profile(r).regime].filter(Boolean).join('。')))}
 ${field('次に確認する条件',r=>textCell(profile(r).next||r.counter))}
 ${field('採点時の基準',r=>`<p>${esc(boardMoney(r.close,r.currency))}<br>採点時の価格日 ${esc(r.priceDate||'未記録')}<br>採点日 ${esc(r.assessed||'未記録')}<br>研究更新 ${esc(notes[r.code]?.updated||'未記録')}</p>`)}
 ${field('原文・出典',r=>`<a href="#company/${encodeURIComponent(r.code)}">会社の調査・出典を読む</a>`)}
 </tbody></table></div><p class="rb-compare-foot">左右の順番は優先順位ではありません。保有との重なりは、現在の保有比率と共通の需要を別途確認してください。この表だけで購入配分は決まりません。</p>`;
}
function boardComparePanel(rows,score){
 if(score==null||rows.length<2)return '';
 const option=(row,selected)=>`<option value="${esc(row.code)}" ${selected?'selected':''}>${esc(row.code)} ${esc(row.name)}</option>`;
 return `<details class="rb-compare" data-compare-score="${score}"><summary>同点の2社を比較する<span>違いと優先する根拠</span></summary><div class="rb-compare-pickers">${[0,1].map(i=>`<label>銘柄${i===0?'A':'B'}<select data-compare-slot="${i}" aria-label="比較する銘柄${i===0?'A':'B'}">${rows.map((r,j)=>option(r,j===i)).join('')}</select></label>`).join('')}</div><div class="rb-compare-body">${boardCompareBody(rows.slice(0,2))}</div></details>`;
}

function renderBoardResults(){
 const root=document.getElementById('rb-results');if(!root)return;
 const cross=rankingMarket==='cross',allRows=boardRows(cross),q=ratingQuery.normalize('NFKC').toLowerCase().trim();
 const rows=allRows.filter(row=>(!q||(row.code+' '+row.name).normalize('NFKC').toLowerCase().includes(q))&&
  (ratingFilter==='all'||(ratingFilter==='review'?!!boardReview(row):!boardReview(row)&&String(row[ratingHorizon])===ratingFilter)));
 const {groups,review}=boardGroups(rows,ratingHorizon),period=ratingHorizon==='long'?'12か月':'3か月';
 document.getElementById('rb-result-count').textContent=`${rows.length} / ${allRows.length}社`;
 const section=(label,list,score)=>{
  return `<section class="rb-group" aria-label="${esc(label)}"><div class="rb-group-heading"><h2>${esc(label)}</h2><span>${list.length}社${score!=null?' · '+esc(ratingAnchors[score]||''):''}</span></div>${boardComparePanel(list,score)}${ratingBoardLayout==='compact'?boardLineTable(list,label):`<div class="rb-grid">${list.map(boardCard).join('')}</div>`}</section>`;
 };
 root.innerHTML=(review.length?section('評価を点検している銘柄',review,null):'')+groups.map(g=>section(g.score==null?'未採点':`${period} ${g.score}点`,g.rows,g.score)).join('')||'<p class="empty">条件に合う銘柄がありません。検索や絞り込みを変更してください。</p>';
 for(const panel of root.querySelectorAll('[data-compare-score]')){
  panel.addEventListener('change',()=>{
   const selected=[...panel.querySelectorAll('[data-compare-slot]')].map(el=>rows.find(r=>r.code===el.value)).filter(Boolean);
   panel.querySelector('.rb-compare-body').innerHTML=boardCompareBody(selected);
  });
 }
}
function purchaseRanking(){
 priorView='ranking/ranking';
 const rows=boardRows(rankingMarket==='cross'),groups=boardGroups(rows,ratingHorizon);
 const scored=groups.groups.filter(g=>g.score!=null),profiles=rows.filter(row=>boardProfile(row)).length;
 app.innerHTML=`<section class="rb-board" aria-label="投資妙味の評価グループ">
  <div class="rb-heading"><div><h1>採点時の保存評価</h1><p>3ヶ月・12ヶ月の10点評価を、同点ごとに表示します。</p></div></div>
 <p class="ranking-purpose"><a href="#ranking/candidates">株価を含めた購入候補へ →</a><a href="#review/comparisons">過去の購入順位・比較履歴 →</a></p>
 <div class="rb-intro"><p>点数は各銘柄を採点した時点の株価での評価です。この一覧は現在の購入順位ではありません。</p><details><summary>評価の読み方</summary><p>保存評価の一覧はコード順です。過去の購入優先の判断は、Reviewの比較履歴へ分けています。今日の株価で全社を再採点したものではありません。各カードの価格日を確認してください。</p><p>需要の安定と株価の安全性は別です。相場局面は利益と評価倍率を点検するために使い、一律に点数を加減しません。現在の局面判定は未実施です。特性の試分類は${profiles}社、残りは未分類です。</p></details></div>
 <div class="rb-toolbar"><div class="rb-controls">${boardControls('対象市場','data-rb-market',rankingMarket,[['domestic','日本株'],['cross','日米欧']])}${boardControls('評価の期間','data-rb-horizon',ratingHorizon,[['long','12か月'],['short','3か月']])}${boardControls('表示形式','data-rb-layout',ratingBoardLayout,[['cards','カード'],['compact','1行一覧']])}</div>
 <div class="rb-search-row"><label class="rb-search"><span>銘柄を探す</span><input id="rb-search" type="search" placeholder="会社名・コード" value="${esc(ratingQuery)}" autocomplete="off"></label><label class="rb-filter"><span>評価で絞る</span><select id="rb-filter"><option value="all">すべての評価</option>${scored.map(g=>`<option value="${g.score}" ${ratingFilter===String(g.score)?'selected':''}>${g.score}点 · ${g.rows.length}社</option>`).join('')}<option value="review" ${ratingFilter==='review'?'selected':''}>評価点検中</option></select></label></div></div>
 <div class="rb-results-heading"><span>同点は同じ評価グループ</span><span id="rb-result-count" role="status" aria-live="polite"></span></div><div id="rb-results"></div></section>`;
 for(const b of app.querySelectorAll('[data-rb-market],[data-rb-horizon],[data-rb-layout]'))b.onclick=()=>{
  let attr;if(b.dataset.rbMarket){rankingMarket=b.dataset.rbMarket;ratingFilter='all';attr='data-rb-market';}
  else if(b.dataset.rbHorizon){ratingHorizon=b.dataset.rbHorizon;ratingFilter='all';attr='data-rb-horizon';}
  else{ratingBoardLayout=b.dataset.rbLayout;attr='data-rb-layout';}
  boardRefreshAtControl(b,attr);
 };
 document.getElementById('rb-search').oninput=e=>{ratingQuery=e.target.value;renderBoardResults();};
 document.getElementById('rb-filter').onchange=e=>{ratingFilter=e.target.value;renderBoardResults();};
 renderBoardResults();
 if(!rows.length)document.getElementById('rb-results').innerHTML='<p class="empty">研究データがまだ読み込まれていません。</p><button type="button" class="action" id="rb-sync">研究データを同期</button>';
 document.getElementById('rb-sync')?.addEventListener('click',()=>document.getElementById('workspace-sync')?.click());
}

const pilotLevels={high:{order:3,label:'高い'},medium:{order:2,label:'中程度'},low:{order:1,label:'低い'}};
function pilotLevel(assessment){
 return Object.hasOwn(pilotLevels,assessment?.level)?pilotLevels[assessment.level]:null;
}

function pilotSavedMetric(saved,period){
 const short=period==='short';
 const label=short?'投資3か月':'投資12か月';
 const score=short?saved?.short_3m:saved?.long_12m;
 const value=Number.isInteger(score)&&score>=1&&score<=10
  ? `<b>${score}</b><small>/10</small>`
  : '<b aria-label="未採点">—</b>';
 return `<span class="pilot-metric pilot-score pilot-score-${period}" data-pilot-score="${period}"><span class="pilot-metric-label">${label}</span><span>${value}</span></span>`;
}
function pilotCompanyMetric(row,period){
 const isRank=period==='short';
 const label=isRank?'企業順位':'企業評価';
 const amount=isRank?row.businessRank:row.businessLong;
 const value=Number.isInteger(amount)&&amount>0?`<b>${amount}</b><small>${isRank?'位':'/30'}</small>`:'<b aria-label="未採点">—</b>';
 return `<span class="pilot-metric pilot-score pilot-score-${period}" data-pilot-company-${isRank?'rank':'score'}><span class="pilot-metric-label">${label}</span><span>${value}</span></span>`;
}
const pilotStates={
 price_wait:'株価待ち',missing_quote:'終値未取得',stale_quote:'終値の更新待ち',
 missing_valuation:'価格帯未算定',valuation_review:'前提の見直し待ち'
};
const pilotPercent=new Intl.NumberFormat('ja-JP',{style:'percent',maximumFractionDigits:1,signDisplay:'exceptZero'});
let pilotSort='priority';

function pilotPercentage(value){
 const tone=!Number.isFinite(value)||value===0?'neutral':value>0?'positive':'negative';
 return `<b class="pilot-return" data-tone="${tone}">${Number.isFinite(value)?pilotPercent.format(value):'—'}</b>`;
}

function pilotPriceRange(range){
 return Array.isArray(range)&&range.length===2&&range.every(Number.isFinite)
  ? `${new Intl.NumberFormat('ja-JP',{maximumFractionDigits:2}).format(range[0])}〜${boardMoney(range[1],'JPY')}`
  : '未算定';
}

function pilotTime(date){
 return typeof date==='string'&&date?`<time datetime="${esc(date)}">${esc(date.replaceAll('-','/'))}</time>`:'未確認';
}

function pilotRow(row,savedMode=true){
 const ranked=Number.isInteger(row.rank)&&row.rank>0;
 const state=ranked?'':pilotStates[row.state]||'比較待ち';
 const evidence=assessment=>{
  const level=pilotLevel(assessment);
  return `${level?`<b class="pilot-detail-level">${level.label}</b> `:''}${esc(assessment?.reason||'個別の評価は未記録です。')}`;
 };
 const quote=row.quote;
 const valuation=row.valuation;
 const quoteLabel=quote&&Number.isFinite(quote.close)?boardMoney(quote.close,'JPY'):'未取得';
 const sourceDate=row.source?.date;
 const saved=savedMode?(row.savedRating||ratings[row.code]):null;
 return `<details class="pilot-row" data-pilot-code="${esc(row.code)}">
  <summary class="pilot-row-summary">
   <span class="pilot-rank${ranked?'':' pilot-rank-pending'}"><span class="pilot-sr-only">購入優先順位 </span>${ranked?`${row.rank}<small>位</small>`:'—'}</span>
   <span class="pilot-company"><strong>${esc(row.name||row.code)}</strong><span class="pilot-company-meta">${esc(row.code)}${state?`<span class="pilot-state">${state}</span>`:''}</span></span>
   ${savedMode?pilotSavedMetric(saved,'short')+pilotSavedMetric(saved,'long'):pilotCompanyMetric(row,'short')+pilotCompanyMetric(row,'long')}
   <span class="pilot-quote"><span class="pilot-metric-label">終値</span><b>${quoteLabel}</b>${quote?.date?pilotTime(quote.date):''}</span>
   <span class="pilot-normal pilot-metric"><span class="pilot-metric-label">通常・中点</span>${pilotPercentage(row.normalUpside)}</span>
   <span class="pilot-weak pilot-metric"><span class="pilot-metric-label">弱気・下限</span>${pilotPercentage(row.weakDownside)}</span>
   <span class="pilot-chevron" aria-hidden="true"></span>
  </summary>
  <div class="pilot-row-detail">
   ${row.reason?`<p class="pilot-reason"><b>${ranked?'順位の根拠':'比較の状況'}</b> ${esc(row.reason)}</p>`:''}
   <dl class="pilot-detail-grid">
    ${savedMode&&row.quality?`<div><dt>事業の質</dt><dd>${evidence(row.quality)}</dd></div>`:''}
    ${savedMode&&row.growth?`<div><dt>利益の伸び</dt><dd>${evidence(row.growth)}</dd></div>`:''}
    <div><dt>価格帯の前提</dt><dd>${valuation?`<p class="pilot-case-values"><span>通常 <b>${pilotPriceRange(valuation.normal)}</b></span><span>弱気 <b>${pilotPriceRange(valuation.weak)}</b></span></p><p class="pilot-small">${esc(valuation.period||'')}${valuation.asOf?` · 評価日 ${pilotTime(valuation.asOf)}`:''}</p><p>${esc(valuation.reason||'')}</p>`:'価格帯は未算定です。'}</dd></div>
    ${row.watch?`<div><dt>次に確認すること</dt><dd>${esc(row.watch)}</dd></div>`:''}
   </dl>
   <p class="pilot-source"><a href="#company/${encodeURIComponent(row.code)}">四季報で調査と出典を見る <span aria-hidden="true">→</span></a>${saved?.assessment_date?`<span>価格込み評価保存日 ${pilotTime(saved.assessment_date)}</span>`:''}${sourceDate?`<span>参照した調査 ${pilotTime(sourceDate)}</span>`:''}</p>
  </div>
 </details>`;
}

function pilotResults(rows,savedMode){
 const columnHead=`<div class="pilot-columns" aria-hidden="true"><span>購入順位</span><span>会社</span><span>${savedMode?'投資3か月':'企業順位'}</span><span>${savedMode?'投資12か月':'企業評価'}</span><span>終値</span><span>通常・中点</span><span>弱気・下限</span><span></span></div>`;
 const section=(label,list)=>list.length?`<section class="pilot-group" aria-label="${label}"><div class="pilot-group-head"><h2>${label}</h2><span>${list.length}社</span></div><div class="pilot-list">${columnHead}${list.map(row=>pilotRow(row,savedMode)).join('')}</div></section>`:'';
 if(pilotSort==='company')return section('企業評価順',rows.slice().sort((a,b)=>a.businessRank-b.businessRank||a.code.localeCompare(b.code,'en')));
 if(pilotSort==='quality'){
  const order=assessment=>pilotLevel(assessment)?.order||0;
  return section('事業の質・利益の伸び',rows.slice().sort((a,b)=>order(b.quality)-order(a.quality)||order(b.growth)-order(a.growth)||String(a.code).localeCompare(String(b.code))));
 }
 if(pilotSort==='valuation'){
  const priced=rows.filter(r=>Number.isFinite(r.normalUpside)).sort((a,b)=>b.normalUpside-a.normalUpside);
  return section('通常ケースの余地',priced)+section('価格の比較待ち',rows.filter(r=>!Number.isFinite(r.normalUpside)));
 }
 return section('購入優先順位',rows.filter(r=>Number.isInteger(r.rank)&&r.rank>0))
  +section('株価待ち',rows.filter(r=>r.state==='price_wait'))
  +section('比較待ち',rows.filter(r=>!(Number.isInteger(r.rank)&&r.rank>0)&&r.state!=='price_wait'));
}

function purchasePilotPage(mode='top'){
 if(mode==='top')return rankedCandidatesPage();
 const initial=mode==='initial';
 const legacy=mode==='legacy';
 const savedMode=initial||legacy;
 const ranked=savedMode?null:businessRankedRows(businessCompanyRows());
 const leaders=ranked?ranked.rows.filter(row=>(ranked.ranks.get(row.code)??Infinity)<=30):[];
 const scoredCount=ranked?.ranks.size||0;
 const totalCount=ranked?.rows.length||0;
 const source=legacy?D.purchaseTop:initial?D.purchasePilot:D.purchaseCompany;
 const model=source?.schema===1?source:null;
 const companies=new Map((model?.companies||[]).map(row=>[row.code,row]));
 const pilot=savedMode?model:{
  ...model,companies:leaders.map(row=>({
   ...companies.get(row.code),code:row.code,name:row.name,businessLong:row.businessLong,businessRank:ranked.ranks.get(row.code)
  }))
 };
 const quotes=legacy?D.purchaseTopQuotes:initial?D.purchasePilotQuotes:D.purchaseCompanyQuotes;
 const comparison=pilot&&typeof pilotComparison==='function'?pilotComparison(pilot,quotes):null;
 const rows=comparison?.rows||[];
 const active=rows.filter(r=>Number.isInteger(r.rank)&&r.rank>0).length;
 const commonDate=comparison?.date;
 const expectedDate=comparison?.expectedDate;
 const freshness=!commonDate?'未取得':comparison?.available?'取得済み':expectedDate?'更新待ち':'取引日確認待ち';
 const unavailableText=expectedDate?'対象営業日の終値は更新待ちです。':commonDate?'対象の取引日を確認できるカレンダーの更新を待っています。':'同じ営業日の終値が揃うと、購入優先順位を計算します。';
 const title=legacy?'旧方式の比較':initial?'初回の比較':'購入候補';
 const scope=savedMode?'採点時の投資評価 · 株価を含む':`企業評価 上位30位${scoredCount<totalCount?' · 暫定':''}`;
 const description=legacy?'採点時の株価を含む旧方式の12か月上位銘柄です。':initial?'初回に選んだ銘柄を、同じ日の終値で比較します。':'企業順位30位までを対象に、同じ日の終値で買い時を比較します。30位の同点も含みます。';
 const coverage=!savedMode&&totalCount?`<p class="pilot-coverage">企業評価済み <b>${scoredCount} / ${totalCount}社</b></p>`:'';
 const initialCount=D.purchasePilot?.companies?.length;
 const related=initial||legacy?'<a href="#ranking/candidates">購入候補に戻る <span aria-hidden="true">→</span></a>':
  `${initialCount?`<a href="#ranking/pilot/initial">初回の比較 ${initialCount}社 <span aria-hidden="true">→</span></a>`:''}${D.purchaseTop?.companies?.length?'<a href="#ranking/candidates/legacy">旧方式の比較 <span aria-hidden="true">→</span></a>':''}`;
 const heading=`<div class="pilot-banner"><div class="pilot-intro"><p class="pilot-scope">${scope}</p><h1>${title}</h1><p>${description}</p>${coverage}</div>
  ${rows.length?`<dl class="pilot-overview"><div><dt>候補数</dt><dd><b>${rows.length}</b>社</dd></div><div><dt>順位あり</dt><dd><b>${active}</b>社</dd></div><div><dt>終値 <span>${freshness}</span></dt><dd>${pilotTime(commonDate)}</dd></div></dl>`:''}</div>`;
 if(!rows.length){
  app.innerHTML=`<section class="purchase-pilot" aria-label="${title}">${heading}${related?`<div class="pilot-context">${related}</div>`:''}<div class="pilot-empty"><h2>比較に使える評価がまだありません</h2><p>保存済みの研究を同期すると、候補を確認できます。</p><button type="button" class="action" id="pilot-sync">研究データを同期</button></div></section>`;
  document.getElementById('pilot-sync').onclick=()=>document.getElementById('workspace-sync')?.click();
  return;
 }
 const sorts=[['priority','購入優先順位'],savedMode?['quality','事業の質と利益の伸び']:['company','企業評価順'],['valuation','通常ケースの余地']];
 if(!sorts.some(([key])=>key===pilotSort))pilotSort='priority';
 const scoreGuide=savedMode?'「投資3か月」「投資12か月」は、採点時の株価を含む10点満点の保存評価です。':'企業評価は、6項目を各1〜5点で採点した30点満点の合計です。企業順位は企業評価で決まり、終値の更新は価格差と購入優先順位に反映します。企業評価の項目と根拠は四季報で確認できます。';
 app.innerHTML=`<section class="purchase-pilot" aria-label="${title}">${heading}
  <div class="pilot-context">${commonDate&&comparison.source?`<span>株価出典 ${esc(comparison.source)}</span>`:''}${expectedDate&&expectedDate!==commonDate?`<span>確認する終値 ${pilotTime(expectedDate)}</span>`:''}${pilot.reviewedOn?`<span>比較条件の整理日 ${pilotTime(pilot.reviewedOn)}</span>`:''}${related}</div>
  <p class="pilot-unavailable" role="status"${comparison.available&&commonDate===expectedDate?' hidden':''}>${unavailableText}</p>
  <div class="pilot-tools"><label>表示順 <select id="pilot-sort">${sorts.map(([key,label])=>`<option value="${key}" ${pilotSort===key?'selected':''}>${label}</option>`).join('')}</select></label>
   <details class="pilot-guide"><summary>点数と順位の見方</summary><p>${scoreGuide}</p><p>通常価格帯の中点と弱気価格帯の下限を同じ日の終値と比べ、差を5ポイント刻みで見ます。両方で同等以上かつ片方で上回る候補を優先します。上値と下振れで優劣が分かれる候補は同順位になることがあります。同率1位が3社なら次は4位です。</p><p>通常の中点が終値以下なら株価待ちです。確認済みの価格帯や終値が揃うまで比較待ちに表示します。</p></details></div>
  <div id="pilot-results">${pilotResults(rows,savedMode)}</div></section>`;
 document.getElementById('pilot-sort').onchange=event=>{
  pilotSort=event.target.value;
  document.getElementById('pilot-results').innerHTML=pilotResults(rows,savedMode);
 };
}

function rankingHistoryPage(){
 priorView='review/comparisons';
 const priorities=(Array.isArray(D.ratingContext?.priorityComparisons)?D.ratingContext.priorityComparisons:[]).filter(boardValidPriorityComparison).map(c=>({c,type:'priority'}));
 const pairs=(Array.isArray(D.ratingContext?.comparisons)?D.ratingContext.comparisons:[]).filter(boardValidComparison).map(c=>({c,type:'pair'}));
 const records=[...priorities,...pairs].sort((a,b)=>b.c.date.localeCompare(a.c.date)||a.c.id.localeCompare(b.c.id));
 app.innerHTML=`<section class="ranking-history"><h1>比較履歴</h1><p class="ranking-history-notice">過去の判断と、そのとき使った株価を保存しています。現在の購入順位とは別の記録です。</p><p class="ranking-purpose"><a href="#ranking/candidates">購入候補ランキングへ →</a><a href="#ranking/all">企業ランキングへ →</a></p><p class="muted">保存した比較 ${records.length}件</p>${records.map(({c,type})=>`<details class="ranking-history-entry"><summary><span class="ranking-history-date">${esc(c.date)}の判断</span><strong>${type==='priority'?`${c.rows.length}社の購入順位 · 12ヶ月${c.score}点の対象`:'2社の比較判断'}</strong><small>当時の株価日 ${esc(c.priceDate)} · 開いて内容を確認</small></summary><div class="ranking-history-body">${type==='priority'?boardPriorityCard(c):boardComparisonCard(c)}</div></details>`).join('')||'<p class="empty">比較履歴は未同期、または未登録です。</p>'}</section>`;
}

/* Current company cohort, saved period scores, and separately dated prices. */
let candidateHorizon='long',candidateQuery='';
function evidenceCanonical(value){
 if(Array.isArray(value))return value.map(evidenceCanonical);
 if(value&&typeof value==='object')return Object.fromEntries(Object.keys(value).sort().map(k=>[k,evidenceCanonical(value[k])]));
 return value;
}
function candidateEvidence(row){
 const r=row.evidenceReview;
 const unrated=reason=>({label:'未評価',review:null,reason});
 if(!r)return unrated('この利益モデルについて、利益予想とPERの根拠を同じ基準で評価していません。');
 if(r.schema!==1||r.method!=='buy50-evidence-v1'||r.code!==row.code||!r.modelBasis||!/^\d{4}-\d{2}-\d{2}$/.test(r.reviewedOn)||!Number.isFinite(Date.parse(r.reviewedOn))||!Array.isArray(r.sources)||!r.sources.length||!r.sources.every(s=>typeof s==='string'&&s.trim())||!['earnings','per'].every(k=>['reason','missing','next'].every(a=>typeof r[k]?.[a]==='string'&&r[k][a].trim()))||!['earnings','per'].every(k=>Number.isInteger(r[k]?.score)&&r[k].score>=1&&r[k].score<=5))return unrated('根拠評価の項目を確認できません。');
 if(!row.valuation?.common?.eligible||JSON.stringify(evidenceCanonical(r.modelBasis))!==JSON.stringify(evidenceCanonical(row.valuation)))return unrated('評価後に利益・PER・期間・根拠のモデルが変わっています。新しい前提での再評価待ちです。');
 const weaker=Math.min(r.earnings.score,r.per.score);
 return {label:weaker>=4?'高':weaker===3?'中':'低',review:r};
}
function candidateEvidencePanel(row){
 const result=candidateEvidence(row),r=result.review;
 const range=row.rankRange?`${row.rankRange[0]}〜${row.rankRange[1]}位`:'未算定';
 const policy=`<details class="evidence-policy"><summary>評価基準</summary><p>利益予想とPERを各1〜5で確認し、弱い方が4以上なら高、3なら中、2以下なら低。どちらか未確認・未評価なら未評価です。</p><ol><li>精査の結果、主要前提が仮説中心、または反証が未解決。</li><li>実績や比較資料はあるが、横ばい延長・限定的比較など主要前提の裏付けが弱い。</li><li>一次資料と対象期間の数値接続、または比較可能な評価根拠がある。重要な仮定は残る。</li><li>主要前提を複数の独立した証拠で確認し、予想誤差も検証している。</li><li>4に加え、別期間・反例を含む検証でも根拠の有効性を確認している。</li></ol><p>暫定基準です。的中確率、企業の良し悪し、調査星数ではありません。順位幅は根拠点に加減算しません。モデルが変わった場合は再評価まで未評価とします。</p></details>`;
 return `<section class="purchase-evidence" data-evidence-code="${esc(row.code)}"><h4>根拠の内訳 <small>根拠：${result.label}</small></h4>${r?`<dl class="evidence-scores"><div><dt>利益予想の根拠</dt><dd>${r.earnings.score}<small>/5</small></dd></div><div><dt>PERの根拠</dt><dd>${r.per.score}<small>/5</small></dd></div></dl><p class="purchase-footnote">評価 ${esc(r.reviewedOn)} · 利益とPERの弱い方で表示。上昇確率や順位への加点ではありません。</p><details class="evidence-reasons"><summary>判定理由・未確認・次の確認</summary>${[['earnings','利益予想'],['per','PER']].map(([key,label])=>`<h5>${label}</h5><p>${esc(r[key].reason)}</p><p><b>未確認：</b>${esc(r[key].missing)}</p><p><b>次の確認：</b>${esc(r[key].next)}</p>`).join('')}<p>評価に使った記録</p><ul>${(r.sources||[]).map(s=>`<li>${/^https:\/\//.test(s)?`<a href="${esc(s)}" target="_blank" rel="noopener noreferrer">${esc(s)}</a>`:esc(s)}</li>`).join('')}</ul></details>`:`<p>${esc(result.reason)}</p><p class="purchase-footnote">未評価は根拠が低いという判定ではありません。旧評価の点数・調査量で補っていません。</p>`}<p>前提による順位幅：${range}${row.rank!=null?`（中心${row.rank}位）`:''}。順位対象のEPS・PERの端点を使う範囲で、確率や信頼区間ではありません。</p>${typeof buy50CompanyResearchHTML==='function'?buy50CompanyResearchHTML(row.code):''}${policy}</section>`;
}
function companyDiagnosisPanel(code){
 const d=D.purchaseCompany?.companies?.find(x=>x.code===code)?.diagnosis;
 if(!d||d.method!=='diagnosis-pilot-v1'||!d.items)return '';
 const fmt=(v,s='')=>Number.isFinite(v)?candidateNumber(v,s):'未確認',pct=v=>Number.isFinite(v)?fmt(v*100,'%'):'未確認';
 const values={
  alpha_now:x=>pct(x),
  growth:x=>`売上年率 ${pct(x?.salesCAGR)} ／ 営業利益年率 ${pct(x?.operatingCAGR)}`,
  dividend:x=>`減配 ${fmt(x?.cuts)}回／比較 ${fmt(x?.comparisons)}回 · 実績配当性向 ${pct(x?.latestPayout)} · 今期配当 ${fmt(x?.forecast,'円')}（利回り ${pct(x?.forecastYield)}）${x?.ordinaryForecast!=null?' ／普通配当 '+fmt(x.ordinaryForecast,'円'):''}`,
  earnings:x=>x?.score!=null?`${fmt(x.score)}/100点`:`総点未算定 · 確認済み ${fmt(x?.possible)}/100点分（獲得 ${fmt(x?.points)}点）`,
  structural:()=> '確認済み・仮定・反証を分けて読む',
  safety:x=>x?.bankCapital?`管理CET1 ${pct(x.bankCapital.value)} ／会社目標 ${(x.bankCapital.target||[]).map(pct).join('〜')}（${esc(x.bankCapital.date)}）`:`自己資本比率 ${pct(x?.equityRatio)}`,
  profitability:x=>`報告ROE ${pct(x?.roe)}（${esc(x?.period||'未確認')}期）`,
  size:x=>`概算時価総額 ${fmt(Number.isFinite(x?.marketCap)?x.marketCap/1e8:null,'億円')} · 株数基準 ${esc(x?.sharesDate||'未確認')}`,
  risk:x=>`該当 ${fmt(x?.count)}件／確認 ${fmt(x?.checked)}項目 · 未確認 ${fmt(x?.unknown)} · 対象外 ${fmt(x?.notApplicable)}`,
  summary:()=> '総合点は未採用'
 };
 const rows=Object.entries(d.items).map(([key,item])=>{
  const value=values[key]?values[key](item.value):'未判定';
  const structural=key==='structural'&&item.value?`<dl>${[['confirmed','確認した変化'],['assumption','利益への仮定'],['timing','実現時期'],['counter','反証'],['next','次に確認']].map(([k,l])=>`<dt>${l}</dt><dd>${esc(item.value[k]||'未確認')}</dd>`).join('')}</dl>`:'';
  const risks=key==='risk'?`<ul>${(item.value?.checks||[]).map(x=>`<li><b>${x.status==='unknown'?'未確認':x.status==='not_applicable'?'対象外':x.hit?'該当':'非該当'}</b> · ${esc(x.label)}<br><small>${esc(x.detail)}</small></li>`).join('')}</ul>`:'';
  const earnings=key==='earnings'?`<ul>${Object.entries(item.value?.components||{}).map(([k,v])=>`<li>${({sales:'増収',operating:'営業増益',cash:'営業CF',bps:'BPS増加',margin:'営業利益率'})[k]}：${fmt(v.points)}点／確認 ${fmt(v.possible)}点分</li>`).join('')}</ul>`:'';
  return `<details class="diagnosis-item" data-diagnosis-item="${esc(key)}"><summary><span>${esc(item.grade)}</span><b>${esc(item.label)}</b><small>${value}</small></summary><p>${esc(item.detail)}</p>${structural}${risks}${earnings}</details>`;
 }).join('');
 return `<section class="company-diagnosis" data-diagnosis-code="${esc(code)}"><h3>銘柄診断 <small>5社試行</small></h3><p>資料確認 ${esc(d.asOf)} · 株価 ${esc(d.priceDate||'未取得')} · 年次比較 ${esc(d.periodStart)}〜${esc(d.periodEnd)} · 最新財務 ${esc(d.financialDate)}</p><p>${esc(d.scope)}</p><p class="diagnosis-trap">バリュートラップ：${esc(d.valueTrap?.status||'未判定')}<br><small>${esc(d.valueTrap?.detail||'')}</small></p><div class="diagnosis-items">${rows}</div><details><summary>データと判定の限界・出典</summary><p>${esc(d.historyLimit)}</p><p>〇△✕は暫定基準による項目別表示です。－は未判定・採点対象外。総合点・10年後株価・過去理論株価チャートは未採用です。</p><ul>${(d.sources||[]).map(s=>`<li>${/^https:\/\//.test(s)?`<a href="${esc(s)}" target="_blank" rel="noopener noreferrer">${esc(s)}</a>`:esc(s)}</li>`).join('')}</ul></details></section>`;
}
function candidateReviewMatches(review,assessment,quality){
 const fields=['assessment_date','baseline_price_date','baseline_close','short_3m','long_12m','short_reason','long_reason'];
 const q=review?.companyBasis;
 return !!review?.basis&&!!assessment&&!!q&&q.asOf===quality?.asOf&&fields.every(k=>review.basis[k]===assessment[k])&&['cash','finance','earnings','business','growth','allocation'].every(k=>q.axes?.[k]?.score===quality?.axes?.[k]?.score&&q.axes?.[k]?.reason===quality?.axes?.[k]?.reason);
}
function candidateOrder(rows,horizon){
 const dates=rows.filter(r=>r.reviewed).map(r=>r.assessment.baseline_price_date).filter(Boolean).sort();
 const commonDate=dates.at(-1)||null,key=horizon==='short'?'short_3m':'long_12m';
 const eligible=rows.filter(r=>r.reviewed&&r.assessment.baseline_price_date===commonDate&&Number.isInteger(r.assessment[key])&&r.assessment[key]>=1&&r.assessment[key]<=10);
 eligible.sort((a,b)=>b.assessment[key]-a.assessment[key]||a.code.localeCompare(b.code,'en'));
 let previous=null,rank=0;const ranks=new Map();
 eligible.forEach((r,i)=>{if(r.assessment[key]!==previous){previous=r.assessment[key];rank=i+1;}ranks.set(r.code,rank);});
 return {commonDate,ranks,eligible,pending:rows.filter(r=>!ranks.has(r.code))};
}
// The label stays Buy 50. Membership requires the complete price-independent grade.
function inPurchaseCohort(r){
 return Number.isInteger(r.businessLong)&&r.businessLong>=23;
}
function candidateData(){
 const ranked=businessRankedRows(businessCompanyRows()),source=D.purchaseCompany;
 const registry=new Map((source?.companies||[]).map(r=>[r.code,r]));
 const rows=ranked.rows.filter(inPurchaseCohort).map(r=>{
  const record=registry.get(r.code),assessment=ratings[r.code]||null,review=record?.comparisonReview;
  return {...r,businessRank:ranked.ranks.get(r.code),record,assessment,review,reviewed:candidateReviewMatches(review,assessment,companyEvaluation(r.code)),quote:D.purchaseCompanyQuotes?.rows?.[r.code]||null};
 });
 return {...candidateOrder(rows,candidateHorizon),rows,scored:ranked.ranks.size,total:ranked.rows.length};
}
const candidateNumber=(v,unit='')=>Number.isFinite(v)?v.toLocaleString('ja-JP',{maximumFractionDigits:2})+unit:'未確認';
function candidateCard(row,rank){
 const a=row.assessment||{},n=notes[row.code]||{},review=row.reviewed?row.review:null,m=review?.metrics;
 const latest=row.quote,usable=latest?.valuationCheck==='ok',price=usable?latest.close:m?.price,date=usable?latest.date:m?.price_date;
 const pct=band=>Array.isArray(band)&&Number.isFinite(price)&&price>0?band.map(v=>candidateNumber((v/price-1)*100,'%')).join(' 〜 '):'未確認';
 const per=m&&m.company_eps>0&&price>0?price/m.company_eps:null,pbr=m&&m.bps>0&&price>0?price/m.bps:null,yieldPct=m&&Number.isFinite(m.annual_dividend)&&price>0?m.annual_dividend/price*100:null;
 const priceChanged=latest?.date&&a.baseline_price_date&&latest.date>a.baseline_price_date;
 const badge=rank!=null?'再評価済み・保存評価順':a.short_3m==null&&a.long_12m==null?'投資妙味 未採点':'共通基準の確認待ち';
 const metric=(label,value)=>`<div><dt>${label}</dt><dd>${value}</dd></div>`;
 return `<article class="candidate-card" data-candidate-code="${esc(row.code)}">
  <div class="candidate-top"><span class="candidate-place">${rank!=null?rank+'位':'確認待ち'}</span><span class="candidate-badge">${badge}</span><span>${esc(row.code)}</span></div>
  <h3><button class="open" data-company="${esc(row.code)}">${esc(row.name)}</button></h3>
  <div class="candidate-scores"><span>企業 <b>${row.businessLong}</b>/30 · ${row.businessRank}位</span><span>3か月 <b>${esc(a.short_3m??'—')}</b>/10</span><span>12か月 <b>${esc(a.long_12m??'—')}</b>/10</span></div>
  <p class="candidate-date">企業評価 ${esc(companyEvaluation(row.code)?.asOf||'未記録')} · 投資評価 ${esc(a.assessment_date||'未記録')}</p>
  <div class="candidate-price"><span>取得終値 <b>${latest?esc(boardMoney(latest.close,'JPY')):'未取得'}</b> <small>${esc(latest?.date||'')}</small></span><span>採点時 <b>${esc(boardMoney(a.baseline_close,a.currency||'JPY'))}</b> <small>${esc(a.baseline_price_date||'価格日未記録')}</small></span></div>
  ${priceChanged?'<p class="candidate-wait">株価は採点時より新しい日付です。投資妙味の再採点は未実施です。</p>':''}
  <details><summary>根拠・指標・上値と下振れを見る</summary>
   <h4>${candidateHorizon==='short'?'3か月':'12か月'}の保存評価の根拠</h4><p>${esc((candidateHorizon==='short'?a.short_reason:a.long_reason)||'評価の根拠は未登録です。')}</p>
   ${review?`<p class="candidate-date">指標の価格基準 ${esc(date||'未確認')} · 企業前提の確認 ${esc(review.reviewedOn)}${usable?'':' · 最新終値との単位照合が未完のため採点時点の参考値'}</p>
    <dl class="candidate-metrics">${metric('会社予想PER',candidateNumber(per,'倍'))}${metric('参考PBR',candidateNumber(pbr,'倍'))}${metric('予想年間配当',candidateNumber(m?.annual_dividend,'円'))}${metric('予想年間利回り',candidateNumber(yieldPct,'%'))}${metric('基本条件の価格差',pct(m?.normal))}${metric('弱気条件の価格差',pct(m?.weak))}${m?.sustainedQuality?metric('持続評価の条件帯',pct(m.sustainedQuality)):''}</dl>
    <p class="candidate-date">BPS基準 ${esc(m?.bps_date||'未記録')}。価格差は保存した利益・倍率の仮定による参考計算で、到達予想ではありません。3か月への換算はしていません。配当を下値保証とは扱いません。</p>`:'<p class="candidate-wait">指標と利益・倍率の前提は共通基準での照合待ちです。保存点を最新の買い推奨として扱いません。</p>'}
   <h4>需要と市場サイクル</h4><p>${esc((Array.isArray(n.themes)?n.themes:[]).join('／')||'関連需要は未整理')}。全市場の局面判定による加点は行っていません。</p>
   <h4>反証・残る確認</h4><p>${esc(n.counter||'未整理')}</p><p>${esc(a.change_conditions||n.next||'次の確認事項は未登録')}</p>
   <a href="#company/${esc(row.code)}">企業の6項目と資料を詳しく見る →</a>
  </details></article>`;
}
function savedCandidatesPage(){
 const data=candidateData();
 app.innerHTML=`<section class="candidate-board"><header class="candidate-heading"><p>企業点23点以上</p><h1>購入候補を比較する</h1><p>企業の強さと、株価を含む投資妙味を分けて比較します。</p></header>
 <div class="candidate-overview"><div><b>${data.rows.length}</b><span>購入候補</span></div><div><b>${data.eligible.length}</b><span>共通基準で再評価済み</span></div><div><b>${data.pending.length}</b><span>確認待ち</span></div></div>
 <p class="candidate-note">順位は再評価済み銘柄の保存点で比較しています。比較基準の株価日：${esc(data.commonDate||'未確認')}。取得終値の更新と再採点は別です。同点は同順位です。</p>
 <div class="candidate-tools">${boardControls('比較する期間','data-candidate-horizon',candidateHorizon,[['short','3か月'],['long','12か月']])}<label>銘柄を絞る<input id="candidate-query" type="search" placeholder="会社名・コード" value="${esc(candidateQuery)}"></label></div>
 <div id="candidate-results"></div><p class="candidate-note">企業評価 ${data.scored}/${data.total}社。未確認を中立点で補っていません。</p>
 <details class="candidate-legacy"><summary>以前の比較を参照する</summary><a href="#ranking/candidates/legacy">旧方式の比較</a> · <a href="#ranking/pilot/initial">初回の比較</a></details></section>`;
 const render=()=>{const q=candidateQuery.normalize('NFKC').toLowerCase().trim(),match=r=>!q||(r.code+' '+r.name).normalize('NFKC').toLowerCase().includes(q);
  const active=data.eligible.filter(match),pending=data.pending.filter(match);
  document.getElementById('candidate-results').innerHTML=`<h2>再評価済みの比較 <small>${active.length}社</small></h2><div class="candidate-grid">${active.map(r=>candidateCard(r,data.ranks.get(r.code))).join('')||'<p>該当する再評価済み銘柄はありません。</p>'}</div><details class="candidate-pending" ${q?'open':''}><summary>確認待ち ${pending.length}社 — 保存評価を確認</summary><div class="candidate-grid">${pending.map(r=>candidateCard(r,null)).join('')}</div></details>`;
 };
 for(const button of app.querySelectorAll('[data-candidate-horizon]'))button.onclick=()=>{candidateHorizon=button.dataset.candidateHorizon;rankedCandidatesPage();app.querySelector('[data-candidate-horizon][aria-pressed="true"]')?.focus();};
 document.getElementById('candidate-query').oninput=e=>{candidateQuery=e.target.value;render();};render();
}
const candidateDemandGroups={digital:'AI・DC／半導体',factory:'FA・設備投資',consumer:'生活消費・ブランド',ip:'IP・ゲーム',people:'人材・教育',health:'医療・ヘルスケア',finance:'金融',infrastructure:'建設・電力・通信',transport:'自動車・船舶',materials:'化学・素材',software:'業務IT・ソフト',electronics:'電子機器・部品'};
let candidateDemandFilter='all';
function candidateDemand(code){
 const p=D.companyProfiles?.[code]?.demand;
 return p?.schema===1&&Array.isArray(p.groups)&&p.groups.length&&p.groups.every(g=>Object.hasOwn(candidateDemandGroups,g))?p:null;
}
function candidateDemandTags(code){
 const p=candidateDemand(code);
 if(!p)return '<span class="purchase-demand-tag demand-unknown">需要分類 未確認</span>';
 return `<span class="purchase-demand-tag demand-${p.groups[0]}">${esc(p.label)}</span>`+p.groups.slice(1).map(g=>`<span class="purchase-demand-tag demand-${g}">＋${esc(candidateDemandGroups[g])}</span>`).join('');
}
function candidateDemandPanel(code){
 const p=candidateDemand(code);
 if(!p)return '<h4>事業・需要の分類</h4><p>まだ分類を確認していません。別需要・分散先として扱っていません。</p>';
 return `<h4>事業・需要の分類</h4><p class="purchase-demand-tags">${candidateDemandTags(code)}</p><p>${esc(p.reason)}</p><p class="purchase-footnote">業種分類：${esc(p.industry)}／需要分類の確認 ${esc(p.asOf)}。保存済みの事業説明から分類。複数の需要に関わる会社は併記し、売上比率や株価の独立性を表しません。</p><details class="purchase-sources"><summary>分類の参照資料</summary><ul>${p.sources.map(s=>`<li>${/^https:\/\//.test(s)?`<a href="${esc(s)}" target="_blank" rel="noopener noreferrer">${esc(s)}</a>`:esc(s)}</li>`).join('')}</ul></details>`;
}
function candidateDemandMatches(row,query='',group=candidateDemandFilter){
 const p=candidateDemand(row.code),q=query.normalize('NFKC').toLowerCase().trim();
 const text=[row.code,row.name,p?.label,p?.industry,...(p?.groups||[]).map(g=>candidateDemandGroups[g])].join(' ').normalize('NFKC').toLowerCase();
 return (group==='all'||(group==='unknown'?!p:p?.groups.includes(group)))&&(!q||text.includes(q));
}
function candidateDemandControls(rows){
 const count=g=>rows.filter(r=>candidateDemandMatches(r,'',g)).length;
 const options=[['all','すべての需要'],...Object.entries(candidateDemandGroups).filter(([g])=>count(g)),...(count('unknown')?[['unknown','未分類']]:[])];
 if(!options.some(([g])=>g===candidateDemandFilter))candidateDemandFilter='all';
 return `<div class="purchase-demand-controls"><label for="candidate-demand-filter">事業・需要で見る</label><select id="candidate-demand-filter">${options.map(([g,label])=>`<option value="${g}" ${candidateDemandFilter===g?'selected':''}>${esc(label)}（${count(g)}社）</option>`).join('')}</select><p>業種名ではなく需要の共通点。複合事業は重複して表示します。</p></div>`;
}
function currentCandidateData(now=new Date()){
 const ranked=businessRankedRows(businessCompanyRows());
 const cohort=ranked.rows.filter(inPurchaseCohort);
 const source=new Map((D.purchaseCompany?.companies||[]).map(r=>[r.code,r]));
 const companies=cohort.map(r=>({...source.get(r.code),code:r.code,name:r.name,businessLong:r.businessLong,businessRank:ranked.ranks.get(r.code)}));
 const result=commonPurchaseComparison({...D.purchaseCompany,companies},D.purchaseCompanyQuotes,now);
 return {...result,ranked:result.rows.filter(r=>r.rank!=null),pending:result.rows.filter(r=>r.rank==null),total:cohort.length};
}
function currentCandidateRow(row){
 const a=ratings[row.code]||{},n=notes[row.code]||{},v=row.valuation,q=row.quote;
 const valid=row.rank!=null,percentage=x=>Number.isFinite(x)?`${x>0?'+':''}${(x*100).toFixed(1)}%`:'—';
 const band=xs=>Array.isArray(xs)?xs.map(x=>boardMoney(x,'JPY')).join('〜'):'未算定';
 const common=commonValuationValid(v,v?.common?.period)?v.common:null;
 const evidence=candidateEvidence(row);
 const review=row.comparisonReview,checked=candidateReviewMatches(review,a,companyEvaluation(row.code)),m=checked?review.metrics:v?.metrics;
 const ratio=(x,u)=>Number.isFinite(x)?candidateNumber(x,u):'未確認';
 const metrics=m&&valid?`<dl class="purchase-facts"><div><dt>会社予想PER</dt><dd>${ratio(m.company_eps>0?q.close/m.company_eps:null,'倍')}</dd></div><div><dt>参考PBR</dt><dd>${ratio(m.bps>0?q.close/m.bps:null,'倍')}</dd></div><div><dt>予想配当利回り</dt><dd>${ratio(Number.isFinite(m.annual_dividend)?m.annual_dividend/q.close*100:null,'%')}</dd></div></dl><p class="purchase-footnote">EPS・配当等の確認 ${esc(review?.reviewedOn||m.reviewedOn)}／BPS ${esc(m.bps_date||'未記録')}。配当は価格差と順位に加算していません。</p>`:'';
 return `<details class="purchase-row" data-current-candidate="${esc(row.code)}" data-current-rank="${row.rank??''}">
 <summary><span class="purchase-rank">${valid?row.rank+'<small>位</small>':'—'}</span><span class="purchase-company"><strong>${esc(row.name)}</strong><small>${esc(row.code)} · 企業 ${row.businessLong}/30 · ${row.businessRank}位</small></span><span class="purchase-upside"><b>${valid?percentage(row.normalUpside):'未算定'}</b><small>${valid?'中心価値まで':'根拠を確認中'}</small></span><span class="purchase-demand-tags">${candidateDemandTags(row.code)}</span><span class="purchase-row-meta">終値 ${q?esc(boardMoney(q.close,'JPY')):'未取得'} <span class="purchase-risk">${valid?'共通ストレス '+percentage(row.weakDownside):esc(row.reason)}</span></span><span class="purchase-alternative purchase-evidence-line"><span>${valid?`前提の順位幅 ${row.rankRange[0]}〜${row.rankRange[1]}位`:''}</span><span class="purchase-evidence-label">根拠：${evidence.label}</span></span></summary>
 <div class="purchase-detail">
 ${typeof buy50StockStudy==='function'?buy50StockStudy(row.code):''}
 ${candidateDemandPanel(row.code)}
 ${candidateChangePanel(row)}
 ${candidateEvidencePanel(row)}
 ${v?.comparisonNote?`<p class="purchase-warning">${esc(v.comparisonNote)}</p>`:''}
 ${valid&&row.normalUpside<=0?'<p class="purchase-warning">終値が順位計算に使う帯の中心以上です。順位が付いていても、上値余地があるという意味ではありません。</p>':''}
 ${!valid?`<p class="purchase-warning">${esc(row.reason)}</p>`:''}
 ${common&&!common.eligible?'<p class="purchase-warning">以下の金額は未確認の参考計算です。正常利益を確認するまで順位に使用しません。</p>':''}
 <dl class="purchase-facts"><div><dt>通常の比較価値</dt><dd>${band(v?.normal)}</dd></div><div><dt>中心価値</dt><dd>${Number.isFinite(v?.normalMid)?boardMoney(v.normalMid,'JPY'):'未算定'}</dd></div><div><dt>共通ストレスの価格帯</dt><dd>${band(v?.weak)}</dd></div></dl>
 <p class="purchase-footnote">株価日 ${esc(q?.date||'未取得')} · 価格帯の作成 ${esc(v?.asOf||'未算定')}</p>
 ${common?commonCandidateEvidence(row):'<p>共通期間モデルの同期・確認を待っています。</p>'}
 ${companyDiagnosisPanel(row.code)}
 <h4>反証と次の確認</h4><p>${esc(common?.risks||row.watch||n.counter||'未整理')}</p><p>${esc(n.next||'未整理')}</p>
 <div class="purchase-saved"><span>保存評価 3か月 <b>${esc(a.short_3m??'—')}</b>/10</span><span>12か月 <b>${esc(a.long_12m??'—')}</b>/10</span></div>
 <p class="purchase-footnote">保存評価日 ${esc(a.assessment_date||'未記録')} · 採点時株価 ${esc(boardMoney(a.baseline_close,a.currency||'JPY'))}（${esc(a.baseline_price_date||'未記録')}）。上の購入順位とは別の過去の総合評価です。</p>
 <a href="#company/${esc(row.code)}">企業の6項目・資料・詳細指標を見る →</a></div></details>`;
}
function commonCandidateEvidence(row){
 const v=row.valuation,c=v.common,q=row.quote;
 const number=x=>Number.isFinite(x)?candidateNumber(x):'未確認',band=a=>Array.isArray(a)?a.map(number).join('〜'):'未確認';
 const kinds={company_forecast:'会社予想',dated_independent_model:'年度を確認した独自モデル',flat_extension:'横ばい延長の仮定',ttm_flat_projection:'直近12か月実績を横ばい投影',company_profit_divided_by_current_average_shares:'会社純利益予想÷確認平均株数',independent_normalized_company_profit:'市場損益等を平準化した独自利益',normalized_adjusted_profit:'平準化した修正利益',independent_2027_ifrs_model:'2027年IFRS独自モデル'};
 const sources=(c.perSources||[]).map(s=>/^https:\/\//.test(s)?`<li><a href="${esc(s)}" target="_blank" rel="noopener noreferrer">${esc(s)}</a></li>`:`<li>保存資料：${esc(s)}</li>`).join('');
 const adjustments=(c.normalization||[]).map(x=>typeof x==='string'?x:x.normalization||'利益の通常化調整').filter(Boolean);
 return `<h4>利益期間とEPS</h4><p class="purchase-period">${esc(c.period.start)}〜${esc(c.period.end)}（12か月）</p>
 <dl class="purchase-facts"><div><dt>比較用EPS</dt><dd>${band(c.eps)}円</dd></div><div><dt>採用PER</dt><dd>${band(c.per)}倍</dd></div><div><dt>終値÷比較用EPS中心</dt><dd>${q&&q.close>0?number(q.close/((c.eps[0]+c.eps[1])/2)):'未確認'}倍</dd></div></dl>
 <p>中心価値はEPSの中点×PERの中点。翌年末の売却価格や配当込みの収益率ではありません。</p>
 <h4>年度別利益のつなぎ方</h4><ul class="purchase-assumptions">${c.bridge.map(b=>`<li><b>${esc(b.fiscal_end)}期</b>：EPS ${band(b.eps)}円 × 配分 ${number(b.calendar_weight*100)}%<br><small>${esc(kinds[b.kind]||'独自仮定')}</small></li>`).join('')}</ul>
 <p class="purchase-footnote">${c.seasonality?.method==='three_year_median'?'過去3年度の四半期利益配分中央値を使用。循環変動も含み、将来の季節性を保証しません。':'四半期は均等配分の仮定です。比較可能な3年度が不足、または事業範囲が変化しています。'}</p>
 ${adjustments.length?`<h4>一時利益・会計定義の調整</h4><ul class="purchase-assumptions">${adjustments.map(x=>`<li>${esc(x)}</li>`).join('')}</ul>`:''}
 <h4>PERをこの範囲にした理由</h4><p>${esc(c.perReason)}</p>
 ${c.multipleConfidence==='limited'?'<p class="purchase-warning">倍率の比較根拠は限定的です。利益定義の違い・履歴や同業データの不足を含むため、レンジの確度は低めです。</p>':''}
 <p>過去予想PER：中央値 ${number(c.history?.median)}倍／中央50% ${number(c.history?.p25)}〜${number(c.history?.p75)}倍（${c.history?.valid??0}点、${esc(c.history?.first||'未確認')}〜${esc(c.history?.last||'未確認')}）。過去の評価を将来の上限にはしません。</p>
 <p>${c.peers?.length?'同業参考：'+c.peers.map(p=>`${esc(p.code)} ${number(p.current_per)}倍（会社予想期 ${esc(p.forecast_end)}、公表 ${esc(p.forecast_date)}）`).join('／'):'直接比較できる同業PERは未確認。業種平均で穴埋めしていません。'} 決算期・利益定義・事業構成の違いがあるため機械平均では決めません。</p>
 <h4>順位の幅と共通ストレス</h4><p>${row.rankRange?`現在の中心順位 ${row.rank}位／前提による順位幅 ${row.rankRange[0]}〜${row.rankRange[1]}位。`:'順位は保留中です。'}根拠が中以上の算定銘柄のEPS・PERレンジ端から求めた可能範囲で、確率・信頼区間ではありません。</p>
 <p>共通ストレスはEPS20%減×PER20%低下。通常価格帯の64%になる同じ試験条件です。実際の下値・最大損失・同じ発生確率を意味せず、順位の加減点には使いません。</p>
 <h4>未確認・仮定として置いたこと</h4><ul class="purchase-assumptions">${(c.flags||[]).map(x=>`<li>${esc(x)}</li>`).join('')}</ul>
 ${!c.eligible?`<p class="purchase-warning">順位保留：${esc(c.excludeReason)}</p>`:''}
 <details class="purchase-sources"><summary>根拠資料を確認</summary><p>利益モデル：${esc(c.earningsSource)}</p><ul>${sources}</ul></details>`;
}
function savedCandidateSnapshot(){
 const h=D.purchaseCompanyHistory?.current;
 if(h?.policy!=='score23-evidence-min3-v1'||h.method!=='calendar-upside-v1'||h.available!==true||!/^\d{4}-\d{2}-\d{2}$/.test(h.date||'')||!Array.isArray(h.rows))return null;
 const rows=h.rows.filter(r=>/^[0-9A-Z]{4}$/.test(r.code||'')&&['中','高'].includes(r.evidence)&&Number.isInteger(r.rank)&&r.rank>0&&Number.isFinite(r.price)&&r.price>0&&r.priceDate===h.date);
 return rows.length?{date:h.date,rows:rows.slice().sort((a,b)=>a.rank-b.rank||a.code.localeCompare(b.code))}:null;
}
function savedCandidateHTML(saved,match){
 if(!saved)return '';
 const rows=saved.rows.filter(match);
 return `<section class="purchase-saved" aria-label="前回保存の購入順位"><p><b>前回保存の順位 · 株価 ${esc(saved.date)}</b><br><small>最新価格の確認待ちです。この日付の順位を表示しています。</small></p><div class="purchase-saved-list">${rows.map(r=>`<a href="#company/${esc(r.code)}"><b>${r.rank}位</b><span>${esc(r.name||r.code)}<small> ${esc(r.code)}</small></span><small>${candidateNumber(r.price)}円</small></a>`).join('')||'<p>この条件に該当する保存順位はありません。</p>'}</div></section>`;
}
// Group only rows already ranked by Buy 50. The first demand tag gives one
// placement per company, while the exclusion checks every tag, including mixed businesses.
function candidateSectorData(rows,hideDigital){
 const buckets=new Map(),unknown=[];
 let excluded=0;
 for(const row of rows){
  if(row.rank==null)continue;
  const profile=candidateDemand(row.code);
  if(!profile){unknown.push(row);continue;}
  if(hideDigital&&profile.groups.includes('digital')){excluded++;continue;}
  const id=profile.groups[0];
  if(!buckets.has(id))buckets.set(id,[]);
  buckets.get(id).push(row);
 }
 // The directory order stays fixed when Buy 50 rankings change.
 // Both current and saved rows are already in overall rank order.
 const groups=[];
 for(const id of candidateSectorOrder){
  if(!buckets.has(id))continue;
  let sectorRank=0;
  const members=buckets.get(id).map((row,i,all)=>{
   if(!i||row.rank!==all[i-1].rank)sectorRank=i+1;
   return {...row,sectorRank};
  });
  groups.push({id,label:candidateDemandGroups[id],members});
 }
 return {groups,unknown,excluded,count:groups.reduce((sum,g)=>sum+g.members.length,0)};
}
const candidateSectorOrder=['consumer','ip','people','health','finance','infrastructure',
 'transport','materials','factory','software','electronics','digital'];
const candidateSectorView={hideDigital:true,query:''};
function candidateSectorsPage(detail){
 const data=currentCandidateData(),saved=data.available?null:savedCandidateSnapshot();
 const rows=saved?saved.rows:data.ranked,day=rankDay(saved?saved.date:data.available?data.date:null);
 const view=candidateSectorView,selected=Object.hasOwn(candidateDemandGroups,detail)?detail:null;
 const value=r=>{
  const x=r.normalUpside;
  const text=saved?candidateNumber(r.price)+'円':Number.isFinite(x)?(x>0?'+':'')+(100*x).toFixed(1)+'%':'—';
  return `<strong class="${!saved&&x<0?'sector-negative':''}">${esc(text)}</strong>`;
 };
 const columns=(rank,name)=>`<div class="sector-columns"><span>${rank}</span><span>${name}</span><span>${saved?'終値':'価格余地'}</span></div>`;
 const company=(r,within)=>{
  const group=candidateDemand(r.code)?.groups[0];
  const caption=within?'Buy 50 総合'+r.rank+'位':(candidateDemandGroups[group]||'分類未確認');
  return `<a class="sector-line sector-stock" href="#company/${esc(r.code)}"><b>${within?r.sectorRank:r.rank}位</b><span>${esc(r.name||r.code)}<small>${esc(r.code)} · ${esc(caption)}</small></span>${value(r)}</a>`;
 };
 const overview=g=>`<a class="sector-line sector-group" data-sector="${g.id}" href="#ranking/sectors/${g.id}"><span>${esc(g.label)}</span><em>${g.members.length}社</em></a>`;
 app.innerHTML=`<section class="sector-board">
 ${selected?'<a class="sector-back" href="#ranking/sectors">‹ 分野一覧に戻る</a>':''}
 <div class="sector-head"><h1>${selected?esc(candidateDemandGroups[selected]):'セクター別の銘柄ランキング'}</h1><small>${day?(saved?'保存分 ':'')+day+' 終値':'終値 更新待ち'}</small></div>
 ${saved?'<p class="purchase-warning">最新の終値を確認中です。前回保存の順位と終値を表示しています。</p>':''}
 <label class="sector-switch"><input id="sector-exclude" type="checkbox" ${view.hideDigital?'checked':''}>AI・DC・半導体を除く</label>
 ${selected?'':`<input type="search" id="sector-query" aria-label="分野・会社名・コードで検索" placeholder="分野・会社名・コードで検索" value="${esc(view.query)}">`}
 <p id="sector-count" role="status"></p>
 <div id="sector-list"></div>
 ${saved?'':'<p class="sector-explain">価格余地は、終値と試算した中心価値との差を、終値に対する割合で示します。マイナスは終値が中心価値を上回ることを示します。</p>'}
 <details class="sector-note"><summary>順位と分類の見方</summary>
 <p>Buy 50の順位がある銘柄を最初の需要分類に1回ずつ掲載。各分野の銘柄をBuy 50の総合順位に沿って並べます。同値は同順位です。</p>
 <p>除外時は副分類も含めてAI・DC・半導体のタグを確認します。タグがない企業にも関連事業があり得ます。分野内順位は除外条件を反映します。Buy 50の総合順位は変わりません。</p>
 <a href="#ranking/candidates">Buy 50 で算定根拠を見る →</a></details></section>`;
 const list=document.getElementById('sector-list'),status=document.getElementById('sector-count');
 function render(){
  const result=candidateSectorData(rows,view.hideDigital);
  const q=selected?'':view.query.normalize('NFKC').trim();
  const group=result.groups.find(g=>g.id===selected);
  const waiting=!saved&&data.pending.length?'算定待ち '+data.pending.length+'社':'';
  const empty=msg=>`<p class="empty">${msg}</p>`;
  if(!rows.length){
   status.textContent=waiting;
   list.innerHTML=empty('順位データを確認できません。Buy 50 の更新状況をご確認ください。');return;
  }
  if(selected){
   status.textContent=`分野内ランキング · ${group?.members.length||0}社`;
   list.innerHTML=group?columns('分野内','銘柄名')+group.members.map(r=>company(r,true)).join(''):empty('この条件で表示できる銘柄はありません。');
   return;
  }
  if(q){
   const sectors=result.groups.filter(g=>g.label.normalize('NFKC').toLowerCase().includes(q.toLowerCase()));
   if(sectors.length){
    status.textContent='分野を選択 · '+sectors.length+'分野';
    list.innerHTML=sectors.map(overview).join('');return;
   }
   const matches=rows.filter(r=>{
    const p=candidateDemand(r.code);
    return r.rank!=null&&!(view.hideDigital&&p?.groups.includes('digital'))&&candidateDemandMatches(r,q,'all');
   });
   status.textContent=`検索結果 ${matches.length}社 · Buy 50 総合順位順`;
   list.innerHTML=matches.length?columns('総合','銘柄名・分野')+matches.map(r=>company(r,false)).join(''):empty('一致する銘柄はありません。');
   return;
  }
  status.textContent=`分野を選択 · ${result.groups.length}分野 · ${result.count}社`;
  list.innerHTML=(result.groups.length?result.groups.map(overview).join(''):empty('表示できる分類済み銘柄がありません。'))+
   (result.excluded||waiting?`<p class="sector-explain">${[result.excluded?'除外 '+result.excluded+'社':'',waiting].filter(Boolean).join(' · ')}</p>`:'')+
   (result.unknown.length?`<details class="sector-note"><summary>分類未確認 ${result.unknown.length}社</summary><p>AI関連かどうかも未確認のため、分野別の集計から外しています。</p>${columns('総合','銘柄名')}${result.unknown.map(r=>company(r,false)).join('')}</details>`:'');
 }
 document.getElementById('sector-exclude').onchange=e=>{view.hideDigital=e.target.checked;render();};
 if(!selected)document.getElementById('sector-query').oninput=e=>{view.query=e.target.value;render();};
 render();
}

function rankedCandidatesPage(){
 const data=currentCandidateData(),saved=!data.available?savedCandidateSnapshot():null;
 const closeDay=rankDay(data.available?data.date:saved?.date);
 const dateLabel=closeDay?`${saved?'保存分':'最終更新'} ${closeDay} 終値`:'終値 更新待ち';
 app.innerHTML=`<section class="candidate-board purchase-board compact-candidates">
 ${!data.available&&!saved?'<p class="purchase-warning">終値または取引日カレンダーの更新待ちです。最新価格による順位は表示していません。</p>':''}
 ${typeof buy50Dashboard==='function'?buy50Dashboard(data,saved):''}
 <details class="ranking-options"><summary class="buy-filter">Filter & Info <small class="buy-close-date">${dateLabel}</small><small id="candidate-options-state"></small></summary>
 <p>企業点23点以上の${data.total}社 · 共通利益期間の中心価値に対する価格余地順</p>
 <div class="purchase-status"><span><i></i>株価基準 <b>${esc(data.date||'未取得')}</b> 終値</span><span>順位算定 <b>${data.ranked.length}</b>社 · 未算定 <b>${data.pending.length}</b>社</span></div>
 <p class="purchase-period">利益期間 ${esc(data.period?.start||'同期待ち')}〜${esc(data.period?.end||'')} · 順位幅・利益の仮定は各行を開いて確認</p>
 ${candidateHistorySummary(data)}
 ${candidateDemandControls(data.rows)}
 <label class="purchase-search">Search<input id="current-candidate-query" type="search" placeholder="会社名・コード・需要" value="${esc(candidateQuery)}"></label>
 <p id="candidate-demand-count" class="purchase-filter-count" aria-live="polite"></p></details>
 <div id="candidate-saved-results"></div><div class="purchase-list-heading"><span>Rank · Company</span><span>Upside</span></div><div id="current-candidate-results"></div>
 <details class="purchase-method"><summary>順位の決め方と更新</summary><p>利益予想とPERの根拠が両方3/5以上で、現モデルに一致する銘柄だけを比較します。企業点は30点満点で、23点の全社を含みます。企業順位や社数では区切りません。</p><p>共通期間のEPS中点×PER中点を中心価値とし、中心価値÷終値−1の大きい順です。丸めるのは表示だけ。同値は同順位で、同順位内のコード順に優劣はありません。総合的な安全性や買付数量の順位ではありません。</p><p>順位幅は根拠が中以上の算定銘柄の通常EPS・PERレンジ端から計算する可能範囲で、確率や信頼区間ではありません。共通ストレスはEPS20%減・PER20%低下の比較条件で、実際の下値予想ではなく順位にも加算しません。</p><p>価格は既存の日次取得・私用同期に従い、順位と幅を受信した終値で再計算します。企業30点と保存済み10点は値動きだけで変更しません。価格余地が負の銘柄も表示します。45日超のモデル、価格未着、分割等の照合待ち、正常利益の未確認は保留です。利益対象年を自動で翌年へ読み替えません。</p><p>未公表期の横ばい延長や独自予想は個別に表示します。PERは根拠のある判断幅で、将来利益・投資リターンの精度を検証済みという意味ではありません。反証・未確認の前提を合わせて確認してください。</p><a href="#review/comparisons">過去の購入順位・比較履歴を見る</a></details></section>`;
 const render=()=>{const q=candidateQuery.normalize('NFKC').toLowerCase().trim(),match=r=>candidateDemandMatches(r,q),active=data.ranked.filter(match),pending=data.pending.filter(match);
 document.getElementById('candidate-saved-results').innerHTML=savedCandidateHTML(saved,match);
 document.getElementById('candidate-demand-count').textContent=`表示 ${active.length+pending.length} / ${data.total}社 · 順位は全体のまま`;
 document.getElementById('candidate-options-state').textContent=q||candidateDemandFilter!=='all'?`絞り込み中 ${active.length+pending.length}/${data.total}`:'';
 document.getElementById('current-candidate-results').innerHTML=active.map(currentCandidateRow).join('')+(active.length?'':'<p class="empty">該当する順位算定済み銘柄はありません。</p>')+`<details class="purchase-pending" ${q?'open':''}><summary>調査・照合待ち ${pending.length}社 <small>不足している根拠を確認</small></summary>${pending.map(currentCandidateRow).join('')}</details>`;};
 if(typeof bindBuy50Dashboard==='function')bindBuy50Dashboard();
 document.getElementById('current-candidate-query').oninput=e=>{candidateQuery=e.target.value;render();};
 document.getElementById('candidate-demand-filter').onchange=e=>{candidateDemandFilter=e.target.value;render();};render();
}

// History explains changes in recorded inputs; it does not change the ranking formula.
function candidateChange(row,history=D.purchaseCompanyHistory){
 const h=history,p=h?.previous,c=h?.current;
 if(!p||!c)return {state:'first',labels:[]};
 if(JSON.stringify(p.period)!==JSON.stringify(c.period)||p.method!==c.method||p.policy!==c.policy)return {state:'incomparable',labels:[]};
 const old=p.rows.find(x=>x.code===row.code),recorded=c.rows.find(x=>x.code===row.code);
 if(!recorded||recorded.rank!==row.rank||recorded.price!==row.quote?.close)return {state:'unavailable',labels:[]};
 if(!old)return {state:'added',labels:['比較対象へ追加']};
 const eq=(a,b)=>JSON.stringify(a??null)===JSON.stringify(b??null),labels=[];
 if(old.price!==recorded.price)labels.push('自社株価');
 if(!eq(old.eps,recorded.eps))labels.push('利益予想');
 if(!eq(old.per,recorded.per))labels.push('採用PER');
 if(!eq(old.model,recorded.model)&&eq(old.eps,recorded.eps)&&eq(old.per,recorded.per))labels.push('モデルの根拠・確認日');
 if(old.rank==null||recorded.rank==null)labels.push('算定可否');
 if(old.evidence!==recorded.evidence)labels.push('根拠評価');
 if(old.businessScore!==recorded.businessScore)labels.push('企業評価');
 const before=new Set(p.rows.map(x=>x.code)),after=new Set(c.rows.map(x=>x.code));
 const membership=[...before].some(x=>!after.has(x))||[...after].some(x=>!before.has(x));
 if(membership)labels.push('比較対象の追加・除外');
 const others=c.rows.filter(x=>x.code!==row.code).filter(x=>{const a=p.rows.find(y=>y.code===x.code);return a&&(a.price!==x.price||a.value!==x.value||(a.rank==null)!==(x.rank==null));}).length;
 if(others)labels.push('他社の価格・価値・算定可否 '+others+'社');
 return {state:'compared',old,current:recorded,labels,changed:old.rank!==recorded.rank};
}
function candidateChangePanel(row){
 const change=candidateChange(row),h=D.purchaseCompanyHistory;
 const intro='<h4>前回記録から順位が変わった理由</h4>';
 if(change.state==='first')return intro+'<p class="purchase-footnote">比較記録を開始しました。前回データがないため、過去の順位変化は未確認です。次の株価・モデル更新から比較します。</p>';
 if(change.state==='incomparable')return intro+'<p>利益期間または順位方式が変わったため、順位差を単純比較しません。</p>';
 if(change.state==='unavailable')return intro+'<p>最新価格待ち・期限切れなどにより、保存時の順位との比較を保留しています。</p>';
 if(change.state==='added')return intro+'<p>今回から比較対象へ追加されました。前回順位はありません。</p>';
 const a=change.old,b=change.current,rank=x=>x==null?'未算定':x+'位',num=x=>Number.isFinite(x)?candidateNumber(x):'未取得';
 const pair=x=>Array.isArray(x)?x.map(num).join('〜'):'未確認';
 return intro+`<p class="purchase-change-rank">${esc(rank(a.rank))} → ${esc(rank(b.rank))} <small>${change.changed?'順位変化あり':'順位は同じ'}</small></p><p>${esc(change.labels.join('／')||'比較用の価格・利益・PER・対象に変更なし')}</p><dl class="purchase-facts"><div><dt>株価</dt><dd>${esc(num(a.price))} → ${esc(num(b.price))}円</dd></div><div><dt>比較用EPS</dt><dd>${esc(pair(a.eps))} → ${esc(pair(b.eps))}</dd></div><div><dt>採用PER</dt><dd>${esc(pair(a.per))} → ${esc(pair(b.per))}倍</dd></div></dl><p class="purchase-footnote">前回記録 ${esc(h.previous.capturedAt)}（株価 ${esc(a.priceDate)}）→ 今回 ${esc(h.current.capturedAt)}（株価 ${esc(b.priceDate)}）。変更された入力を示しています。複数の変更が重なる場合、順位差を要因別の寄与度へ機械的に分配していません。</p>`;
}
function candidateHistorySummary(data){
 const h=D.purchaseCompanyHistory;
 const intro='<details class="purchase-method purchase-change-summary"><summary>順位の変化・更新状況を見る</summary>';
 if(!h?.previous)return intro+'<p>比較記録を開始。過去の順位差は未確認です。次の価格・利益・PER更新から、各銘柄の詳細で前回との違いを確認できます。</p><a href="#today/update-status">更新状況と予定を見る →</a></details>';
 if(!data.available)return intro+'<p>最新価格待ちのため、前回からの順位比較を保留しています。</p><a href="#today/update-status">更新状況と予定を見る →</a></details>';
 if(JSON.stringify(h.previous.period)!==JSON.stringify(h.current.period)||h.previous.method!==h.current.method||h.previous.policy!==h.current.policy)return intro+'<p>利益期間または順位方式が変わったため、順位差を単純比較しません。</p></details>';
 const changes=data.rows.map(r=>candidateChange(r)),count=changes.filter(x=>x.changed).length;
 const before=new Set(h.previous.rows.map(x=>x.code)),after=new Set(h.current.rows.map(x=>x.code));
 const added=h.current.rows.filter(x=>!before.has(x.code)),removed=h.previous.rows.filter(x=>!after.has(x.code));
 const membership=(added.length?'<p>追加：'+added.map(x=>esc(x.name+'（'+x.code+'）')).join('、')+'</p>':'')+(removed.length?'<p>除外：'+removed.map(x=>esc(x.name+'（'+x.code+'）')).join('、')+'</p>':'');
 return intro+`<p>前回記録から順位変化 ${count}社。株価・利益予想・PER・他社変化などの内訳は各銘柄を開いて確認できます。</p>${membership}<p class="purchase-footnote">前回保存との比較で、前営業日や前回閲覧時との比較とは限りません。記録時刻は各詳細に表示します。</p><a href="#today/update-status">更新状況と予定を見る →</a></details>`;
}


/* All data are from the authenticated bundle. Nothing is fetched by the chart. */
let buyLabMode='track',buyLabWindow='126',buyLabId='',buyLabOpen=false;
const buyLabPct=(n,u='%')=>Number.isFinite(n)?(n>0?'+':'')+n.toFixed(2)+u:'—';
const buyLabNum=n=>Number.isFinite(n)?n.toFixed(1):'—';
const buyLabTitle=p=>p==='score'?'旧12か月点':p==='legacy'?'旧Buy 50':p==='evidence-min3-v1'?'旧・企業上位50位':'企業点23点以上';
function buyLabRing(value,caption){
 const n=Number.isFinite(value)?Math.min(100,Math.max(value,0)):0;
 return `<div class="bl-ring"><svg viewBox="0 0 80 80" aria-hidden="true"><circle cx="40" cy="40" r="36"/><circle cx="40" cy="40" r="36" pathLength="100" stroke-dasharray="${n} 100"/></svg><b>${Number.isFinite(value)?Math.round(value):'—'}</b><small>${caption}</small></div>`;
}
function buy50Dashboard(data,saved){
 const n=data.total;
 if(!n)return '';
 const groups=['高','中','低','未評価'].map(label=>[label,data.rows.filter(r=>candidateEvidence(r).label===label).length]);
 const good=groups[0][1]+groups[1][1],lab=D.buy50Lab;
 const ready=lab?.schema===1&&lab.asOf===D.purchaseCompanyQuotes?.date&&Array.isArray(lab.runs);
 return `<section class="bl" aria-label="Buy 50の概要と検証"><div class="bl-overview">
 ${buyLabRing(100*good/n,'充足率 %')}
 <div><div class="bl-caption">BUY 50　/　企業点23点以上</div>
 <div class="bl-head">${data.available?'順位あり '+data.ranked.length:saved?'保存順位 '+saved.rows.length:'終値待ち'}<small> ／ 候補 ${n}社</small></div>
 <div class="bl-stack" aria-hidden="true">${groups.map(([,v])=>`<i style="width:${100*v/n}%"></i>`).join('')}</div>
 <div class="bl-legend">${groups.map(([k,v])=>`<span>${k} ${v}</span>`).join('')}</div></div></div>
 <details id="bl-panel" ${buyLabOpen?'open':''}><summary>順位の検証・配分比較 <small>${ready?'記録 '+lab.runs.length+'件':'データ待ち'}</small></summary>
 <div id="bl-view">${ready?buyLabView(lab):'<p>検証データは私用同期を待っています。</p>'}</div></details></section>`;
}
function buyLabBars(values,labels,unit){
 const max=Math.max(...values.map(v=>Math.abs(v)||0),.01);
 return `<div class="bl-bars">${values.map((v,i)=>`<div><span>${labels[i]}</span><div><i style="width:${Math.abs(v||0)*49/max}%;${v<0?'right':'left'}:50%"></i></div><b>${buyLabPct(v,unit)}</b></div>`).join('')}</div>`;
}
function buyLabCurve(points){
 if(!points?.length)return '';
 const data=[[0,0],...points],v=data.flat().filter(Number.isFinite),lo=Math.min(-.1,...v),hi=Math.max(.1,...v);
 const y=n=>8+(hi-n)*90/(hi-lo);
 const path=k=>data.map((p,i)=>Number.isFinite(p[k])?((i&&Number.isFinite(data[i-1][k])?'L':'M')+(i*272/(data.length-1)).toFixed(1)+' '+y(p[k]).toFixed(1)):'').join(' ');
 return `<div class="bl-chart"><div><span>上位5位</span><span>当時の全体</span></div><svg role="img" aria-label="寄り付きからの騰落率推移。上位5位と全体の比較" viewBox="0 0 326 108"><path stroke="var(--line)" d="M0 ${y(0)}H272"/><path stroke="var(--sub)" d="${path(1)}" stroke-dasharray="4 3"/><path stroke="var(--green)" d="${path(0)}"/><text x="324" y="12">${hi.toFixed(1)}%</text><text x="324" y="101">${lo.toFixed(1)}%</text></svg><small>寄付から ${points.length} 営業日</small></div>`;
}
function buyLabBlend(lab,h){
 const s=lab.study.horizons[h],a=s.train,b=s.test,w=lab.study.weights;
 const i=a.edge.indexOf(Math.max(...a.edge));
 return `<h4>過去の試算 · 上位10%と全体の差</h4>
 <p>当時の決算の営業利益率と、直近63営業日の株価上昇率を使った試算です。実際のBuy 50とは別集計です。</p>
 <div class="bl-caption">ファンダ ／ テクニカル　·　後半 ${b.n}期間の平均差</div>
 ${buyLabBars(b.edge,w.map(x=>x+' / '+(100-x)),'pt')}
 <p>前半で差が最大だった配分は ${w[i]} / ${100-w[i]}。前半 ${buyLabPct(a.edge[i],'pt')}、後半 ${buyLabPct(b.edge[i],'pt')}。後半に全体を上回ったのは ${b.wins[i]} / ${b.n}期間です。</p>
 <details><summary>期間・欠測・計算方法</summary>
 ${[a,b].map((r,k)=>`<p>${k?'後半':'前半'} ${esc(r.start)} 〜 ${esc(r.end)}<br>${r.n}期間・延べ${r.samples}社、価格欠測${r.missing}件。選択配分の上位で${r.topN[i]}件中${r.topMissing[i]}件欠測。</p>`).join('')}
 <p>当日までに公表された直近100営業日内の累計営業利益÷売上と、分割調整後の値動きを当時の対象内で百分位に換算。両方がある銘柄で配分を変え、次の寄付から各期末まで単純平均。2022年をまたぐ期間を除き、期間ごとに重複しない窓で集計。配当・費用なし。決算ファイルの空白 ${lab.study.missingFinancialDays.length}日。上場廃止など価格欠測は平均外のため偏りがあります。後半の最大値だけで配分を選び直しません。</p></details>
 <p>個別の結果はランキングの各銘柄を開くと確認できます。</p>`;
}
function buy50StockStudy(code){
 const lab=D.buy50Lab;
 if(lab?.schema!==1||lab.asOf!==D.purchaseCompanyQuotes?.date)return '';
 return `<details class="bl bl-stock"><summary>この銘柄の配分比較 · 過去試算</summary>
 <p>営業利益率と63日騰落率を使った試算。市場内での予想順位と実際の騰落順位の差を百分位で比較します。小さいほど順位が近い結果です。</p>
 ${[63,126,252].map((h,j)=>{
 const r=lab.study.horizons[h].stocks[code],title=[3,6,12][j]+'か月';
 if(!r)return '<p>'+title+'　比較履歴なし</p>';
 const [n,m,a,b]=r,i=a.indexOf(Math.min(...a)),w=lab.study.weights;
 return `<h4>${title} · 前半${n}回 ／ 後半${m}回</h4>
 <p>${n<5||m<3?'標本不足。配分の判定を保留。':`前半の最小誤差は ${w[i]} / ${100-w[i]}。後半は均等配分より${b[i]===b[2]?'差なし':Math.abs(b[i]-b[2]).toFixed(1)+'pt'+(b[i]<b[2]?'改善':'悪化')}。`}</p>
 <div class="bl-grid"><b>ファンダ</b>${w.map(x=>'<span>'+x+'%</span>').join('')}<b>前半</b>${a.map(x=>'<span>'+buyLabNum(x)+'</span>').join('')}<b>後半</b>${b.map(x=>'<span>'+buyLabNum(x)+'</span>').join('')}</div>`;
 }).join('')}<p>残りがテクニカル。前半は2021年まで、後半は2022年以降。少数例や偶然の差を含み、現在の順位には加算しません。</p></details>`;
}
function buyLabTrack(lab,r,h){
 const res=r.results[h],progress=h==='now',goal=Number(h);
 const runs=lab.runs.filter(x=>x.policy===r.policy);
 const samples=runs.map(x=>x.results[h]).filter(x=>x?.independentWindow&&Number.isFinite(x.score));
 const avg=a=>a.reduce((v,x)=>v+x,0)/a.length;
 const tests=samples.filter(x=>x.blend);
 const trend=tests.length?lab.study.weights.map((_,i)=>avg(tests.map(x=>x.blend[i]))):[];
 const feedback=progress||r.policy!=='score23-evidence-min3-v1'?'':`<details><summary>配分の見直し · 評価済み ${tests.length}期間</summary>
 <p>各記録で当時の価格余地と63日騰落率を百分位にそろえ、同じ銘柄で5通りの順位を比較。価格余地だけのScoreに対する差を、期間の重複を除いて平均します。</p>
 ${tests.length?buyLabBars(trend.map(x=>x-trend[0]),lab.study.weights.map(w=>w+' / '+(100-w)),'pt'):''}
 <p>${tests.length<4?'4期間未満のため配分は判定保留。':trend.every(x=>x<=trend[0])?'価格余地だけの順位を上回る配分はありません。':'改善した配分は次の未使用期間で再確認。'}本番の順位には自動反映しません。</p></details>`;
 const first=`<label>記録を選択<select id="bl-run">${lab.runs.map(x=>`<option value="${esc(x.id)}" ${x.id===r.id?'selected':''}>${buyLabTitle(x.policy)} · ${esc(x.date)} 終値${x.age?'':' ／ 寄付待ち'}</option>`).join('')}</select></label>
 <p>記録 ${esc(r.captured.slice(0,16).replace('T',' '))}　／　${r.entry?esc(r.entry)+' 寄付から':'次の寄付待ち'}</p>
 ${progress?'':`<div class="bl-progress"><i style="width:${Math.min(100,r.age/goal*100)}%"></i></div><p>${Math.min(r.age,goal)} / ${goal} 営業日　·　重ならない評価済み期間 ${samples.length}件${samples.length?' ／ 平均Score '+buyLabNum(avg(samples.map(x=>x.score))):''}</p>`}${feedback}`;
 if(!res&&progress&&r.age>=252)return first+'<p>12か月の追跡が終了しました。各期間の結果をご覧ください。</p>';
 if(!res)return first+`<p>${r.age?'まだ判定日を迎えていません。「途中」で現在までの推移が見られます。':'寄付データの受信後に追跡を開始します。別の記録で過去の経過を確認できます。'}</p>`;
 const diff=res.missing||res.n===res.topN?null:res.top-res.base;
 return first+`<div class="bl-overview">${buyLabRing(progress?null:res.score,'Score')}
 <div><div class="bl-caption">${progress?'途中経過 · 判定前':'順位の一致度 ／ 100'}　${esc(res.end)}</div>
 <div class="bl-head">${buyLabPct(diff,'pt')} <small>上位と全体の差</small></div>
 <small>上位5位まで ${res.topN}社 ／ 全体 ${res.n}社</small></div></div>
 ${r.curve?buyLabCurve(r.curve.slice(0,progress?undefined:goal)):''}
 ${buyLabBars([res.top,res.base,res.index],['上位5位','全体','TOPIX'],'%')}
 <p>欠測 ${res.missing}社（上位 ${res.topMissing}社）。${res.missing?'平均は取得分のみ。Scoreは保留。':''}${res.index==null?'同期間のTOPIXは未取得。':''}</p>
 ${!progress&&res.blend?`<h4>この回の配分別Score</h4><p>価格余地 ／ 63日騰落率 · 両方がある${r.comparable}社</p><div class="bl-grid"><b>価格余地</b>${lab.study.weights.map(w=>'<span>'+w+'%</span>').join('')}<b>Score</b>${res.blend.map(x=>'<span>'+buyLabNum(x)+'</span>').join('')}</div>`:''}
 ${r.members?`<details><summary>当時の順位と銘柄ごとの騰落率</summary>${r.members.map(([c,rank,score],i)=>`<div class="bl-member"><span>${rank}位</span><span>${esc(lab.names[c]||c)} ${esc(c)}${score?' · '+score+'点':''}</span><b>${buyLabPct(res.returns[i])}</b></div>`).join('')}</details>`:''}`;
}
function buyLabView(lab){
 const r=lab.runs.find(x=>x.id===buyLabId)||lab.runs.find(x=>x.policy==='score23-evidence-min3-v1')||lab.runs.at(-1);
 const group=(opts,key,val)=>`<div class="bl-choices">${opts.map(([k,t])=>`<button type="button" data-bl-${key}="${k}" aria-pressed="${k===val}">${t}</button>`).join('')}</div>`;
 if(!r)return '<p>追跡できる記録がありません。</p>';
 return group([['track','順位の追跡'],['study','過去の配分比較']],'mode',buyLabMode)+group([['63','3か月'],['126','6か月'],['252','12か月'],...(buyLabMode==='track'?[['now','途中']]:[])],'window',buyLabWindow)+
 (buyLabMode==='study'?buyLabBlend(lab,buyLabWindow):buyLabTrack(lab,r,buyLabWindow)+
 `<details><summary>Scoreの読み方</summary><p>順位が異なる全ペアのうち、上位銘柄の騰落率が高かった割合です。同じ騰落率は半分、50点が五分。上昇確率とは異なります。上位5位は同順位を含みます。記録後最初の寄付から63・126・252営業日の終値までを分割調整。配当と費用は含みません。同じ寄付は方式別に最後の記録だけを使用。平均Scoreは開始順に期間の重複を除きます。旧12か月点は10月4日保存の100社です。</p></details>`)+
 (lab.skipped?'<p>読めなかった履歴 '+lab.skipped+'件</p>':'');
}
function bindBuy50Dashboard(){
 const panel=document.getElementById('bl-panel'),view=document.getElementById('bl-view');
 if(!panel||!view)return;
 panel.ontoggle=()=>{buyLabOpen=panel.open;};
 view.onclick=e=>{
  const b=e.target.closest('button');
  if(!b)return;
  if(b.dataset.blMode){buyLabMode=b.dataset.blMode;if(buyLabWindow==='now')buyLabWindow='126';}
  else if(b.dataset.blWindow)buyLabWindow=b.dataset.blWindow;
  else return;
  view.innerHTML=buyLabView(D.buy50Lab);
  view.querySelector('[data-bl-'+(b.dataset.blMode?'mode':'window')+'][aria-pressed=true]')?.focus({preventScroll:true});
 };
 view.onchange=e=>{if(e.target.id==='bl-run'){buyLabId=e.target.value;view.innerHTML=buyLabView(D.buy50Lab);view.querySelector('select')?.focus({preventScroll:true});}};
}

/* Private volume observations, received through the existing authenticated bundle. */
(function(global){
 'use strict';
 let lane='trend20',eventFilter='all';
 const names={trend20:'20日出来高増加',quiet2:'閑散後2日加速'};
 const eventNames={earnings_related:'決算・業績修正関連',other_event:'その他の開示あり',no_event_found:'確認範囲内で材料未検出',unchecked:'開示確認未完了'};
 const esc=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
 const n=(v,d=2)=>Number.isFinite(v)?v.toLocaleString('ja-JP',{maximumFractionDigits:d}):'未確認';
 function select(rows,kind,filter){return rows.filter(r=>r.labels.includes(kind)&&(filter==='all'||r.event.kind===filter)).sort((a,b)=>(a.businessRank??Infinity)-(b.businessRank??Infinity)||a.code.localeCompare(b.code));}
 function html(data,rows){
  if(!data)return '<h3>出来高から探す</h3><p class="muted">20日増加・閑散後2日加速の結果は未受信です。既存の19時更新後に同期されます。</p>';
  const selected=select(rows,lane,eventFilter),q=data.quality?.[lane]||{};
  const count=Object.values(q).reduce((a,b)=>a+b,0),ok=q.ok||0;
  const cards=selected.map(r=>{const m=r.metrics[lane];return `<article class="scanner-row"><div class="scanner-main"><strong>${esc(r.code)} ${esc(r.name)}</strong><span>${r.businessRank==null?'企業順位未評価':`企業${n(r.businessRank,0)}位`}</span></div><p>${lane==='trend20'?`直近5日／最初5日 <b>${n(m.last5VsFirst5)}倍</b> · 最大日を除外 ${n(m.trimmedRatio)}倍`:`閑散期／前期間 ${n(m.quietVsPrior)}倍<br>前日 ${n(m.firstRatio)}倍 → 当日 <b>${n(m.secondRatio)}倍</b> · 前日比 ${n(m.acceleration)}倍`}</p><p>株価2日 ${n(r.return2dPct)}%（${esc(r.priceDirection)}） · ${esc(eventNames[r.event.kind])}${r.event.coverageComplete?'':' · 開示確認に不足あり'}</p><details><summary>材料・持続性の確認</summary><p>${esc(r.event.scope)}</p>${r.event.events.map(e=>`<p>${esc(e.published)} ${esc(e.time||'時刻不明')} ${esc(e.title)}<br>反応対象 ${esc(e.reactionSession)}${/^https:\/\//.test(e.source)?` · <a href="${esc(e.source)}" target="_blank" rel="noopener noreferrer">出典</a>`:''}</p>`).join('')}<p>決算による一時的な増加かは未判定です。検出後3〜5営業日に出来高の持続を確認します。</p></details></article>`;}).join('');
  const follow=(data.followups||[]).map(r=>`<p>${esc(r.code)} · ${esc(r.signalDate)}検出 → ${r.observedSessions}営業日：${({sustained:'出来高持続',faded:'出来高減衰',pending:'判定待ち'})[r.state]}${r.ratio==null?'':`（閑散期の${n(r.ratio)}倍）`}</p>`).join('');
  return `<h3>出来高から探す <small>試用</small></h3><p>対象日 ${esc(data.asOf)} · 企業上位順<br><small>判定 ${ok}/${count}社 · 履歴不足・欠損等 ${count-ok}社。スキャナー収録外の国内普通株も含みます。</small></p>${data.lastAttempt?.status==='failed'?'<p class="scanner-warning">直近の検出処理は失敗。前回の結果を表示しています。</p>':''}<div class="scanner-controls">${Object.entries(names).map(([k,v])=>`<button type="button" data-volume-lane="${k}" aria-pressed="${lane===k}">${v} ${data.signals.filter(r=>r.labels.includes(k)).length}社</button>`).join('')}<label>材料<select id="volume-event-filter"><option value="all">すべて</option>${Object.entries(eventNames).map(([k,v])=>`<option value="${k}" ${eventFilter===k?'selected':''}>${v}</option>`).join('')}</select></label></div><p class="muted">表示 ${selected.length}社。出来高の変化は調査の入口です。売買シグナル・確信度への加点はありません。</p>${cards||'<p>この条件に該当する銘柄はありません。</p>'}<details><summary>検出条件・検出後の観測</summary><p>20日増加：最後5日／最初5日が1.5倍以上、対数出来高の上昇傾向、5日平均の増加が3区間中2区間以上、最大日除外後も1.3倍以上。最後5日の平均売買代金3千万円以上。</p><p>2日加速：直前60日の平均出来高がその前60日の0.6倍以下、80%以上の日が前期間中央値未満。直近2日は閑散期中央値の2倍・3倍以上、当日／前日1.3倍以上、両日売買代金3千万円以上。株式分割を調整し、無約定・欠損・権利イベントは未判定。</p>${follow||'<p>検出後3〜5営業日の観測はまだありません。</p>'}<p>条件は初期固定版。収益性・買い手の属性・決算との因果は未検証です。</p></details>`;
 }
 function mount(host,data,assess){
  const section=document.createElement('section');section.id='volume-discovery';section.className='volume-discovery';host.append(section);
  const render=()=>{section.innerHTML=html(data,assess(data?.signals||[]));section.querySelectorAll('[data-volume-lane]').forEach(button=>button.onclick=()=>{lane=button.dataset.volumeLane;render();});const filter=section.querySelector('#volume-event-filter');if(filter)filter.onchange=()=>{eventFilter=filter.value;render();};};render();
 }
 global.InvnoteVolumeDiscovery={mount,html,select};
 if(typeof module!=='undefined')module.exports={html,select};
})(globalThis);

/* Authenticated technical scanner view. No market data or credentials in code. */
(function(global){
 'use strict';
 const LONG='長期抵抗線ブレイク';
 const MAIN=new Set(['順張りBUY','BUY+','回復初動','逆張り候補','PBエントリー','PPP成立','ブレイク',LONG]);
 const FIELDS={code:'コード',name:'銘柄名',sector:'セクター',close:'終値',ppp:'PPP',signal:'シグナル',signalDate:'点灯日',age:'経過営業日',score:'達成数',maturity:'底練り',devATR:'乖離ATR',riskATR:'損切幅ATR',stopPrice:'損切基準',pbState:'PB状態',businessScore:'企業点',businessRank:'企業順位',investmentShort:'投資点（3か月）',shortRank:'投資順位（3か月）',investmentLong:'投資点（12か月）',longRank:'投資順位（12か月）'};
 const PB={idle:'監視なし',waiting_pullback:'押し待ち',waiting_bullish:'陽線待ち',entry:'エントリー'};
 const numeric=new Set(['close','age','score','maturity','devATR','riskATR','stopPrice','businessScore','businessRank','investmentShort','investmentLong','shortRank','longRank']);
 let frameReady=false,fromCache=false,nextCheckAt=0,cacheWarning='',refreshTimer=null;
 let latest=null, error='', pending=null, mode='new', sort='age', direction=1, query='', field='code', operator='contains', filter='', signal='';
 const sortKey='invnote-scanner-sort-v1';
 function readSort(storage){try{const p=JSON.parse(storage?.getItem(sortKey)||'null');return p&&Object.hasOwn(FIELDS,p.sort)&&[1,-1].includes(p.direction)?p:null;}catch{return null;}}
 function saveSort(){try{global.localStorage?.setItem(sortKey,JSON.stringify({sort,direction}));}catch{}}
 try{const p=readSort(global.localStorage);if(p){sort=p.sort;direction=p.direction;}}catch{}
 const esc=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
 const num=(v,d=2)=>Number.isFinite(v)?v.toLocaleString('ja-JP',{maximumFractionDigits:d}):'—';
 function validUnchecked(d){return d?.schemaVersion===1&&/^\d{4}-\d{2}-\d{2}$/.test(d.asOf)&&Number.isFinite(Date.parse(d.updatedAt))&&Array.isArray(d.items)&&d.items.length===d.targetCount&&Number.isInteger(d.successCount)&&d.successCount>=0&&d.successCount<=d.targetCount&&new Set(d.items.map(x=>x.code)).size===d.items.length&&d.items.every(x=>/^[0-9A-Z]{4}$/.test(x.code)&&['ok','unassessed'].includes(x.status)&&(x.status!=='ok'||(Array.isArray(x.signals)&&x.signals.every(s=>typeof s.type==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(s.date)&&Number.isInteger(s.age)&&s.age>=0)&&Number.isFinite(x.close))));}
 function valid(d){try{return !!validUnchecked(d);}catch{return false;}}
 function visiblePanel(){return document.getElementById('scanner-view')||document.getElementById('today-alerts');}
 function scheduleCheck(){clearTimeout(refreshTimer);if(nextCheckAt>Date.now())refreshTimer=setTimeout(()=>{if(!document.hidden&&frameReady&&visiblePanel())load();},Math.min(nextCheckAt-Date.now(),2147483647));}
 function mainSignals(r){return (r.signals||[]).filter(s=>MAIN.has(s.type));}
 function signalAge(r){
  const hits=mainSignals(r);
  return hits.length?Math.min(...hits.map(s=>s.age)):null;
 }
 function summaryCounts(data){
  if(!data)return {};
  const counts={...data.summary,'ブレイク':data.items.filter(r=>r.status==='ok'&&mainSignals(r).some(s=>s.type==='ブレイク'&&s.age===0)).length};
  delete counts[LONG];
  if(data.longResistanceRule)counts[LONG]=data.items.filter(r=>r.status==='ok'&&mainSignals(r).some(s=>s.type===LONG&&s.age===0)).length;
  return counts;
 }
 function value(r,key){if(key==='age')return signalAge(r);if(key==='signal')return mainSignals(r).map(s=>s.type).join(' ');if(key==='signalDate')return mainSignals(r).sort((a,b)=>a.age-b.age)[0]?.date||'';if(key==='pbState')return PB[r.pbState]||'';return r[key];}
 function accent(r){
  const signals=(r.activeSignals||[]).filter(s=>MAIN.has(s.type));
  if(r.status!=='ok'||!r.assessmentReady||!signals.length)return null;
  const reasons=[];
  const company=Number.isFinite(r.businessRank)&&r.businessRank<=50;
  if(company)reasons.push(`企業${r.businessRank}位（${r.businessScore}/30）`);
  if(!r.assessmentReview&&r.investmentShort>=7)reasons.push(`3か月 ${r.investmentShort}/10`);
  if(!r.assessmentReview&&r.investmentLong>=7)reasons.push(`12か月 ${r.investmentLong}/10`);
  if(!reasons.length)return null;
  return {strong:company&&(!r.assessmentReview&&(r.investmentShort>=7||r.investmentLong>=7)),reasons,signals:signals.map(s=>s.type)};
 }
 function accentHTML(r){const a=accent(r);return a?`<div class="scanner-accent ${a.strong?'scanner-accent-strong':''}"><b>${a.strong?'企業・投資の高評価 × 点灯':'高評価 × 点灯'}</b><span>${esc(a.reasons.join(' · '))}</span><span>${esc(a.signals.join('・'))} · ${esc(latest?.asOf||'')}</span></div>`:'';}
 function select(rows,options={}){
  const m=options.mode??mode,k=options.sort??sort,dir=options.direction??direction,q=(options.query??query).toLowerCase(),f=options.field??field,op=options.operator??operator,t=options.filter??filter,selectedSignal=options.signal??signal;
  return rows.filter(r=>{
   if(m==='focus'&&!accent(r))return false;
   if(m==='long'&&!mainSignals(r).some(s=>s.type===LONG&&s.age<10))return false;
   if(selectedSignal&&!mainSignals(r).some(s=>s.age===0&&s.type===selectedSignal))return false;
   const age=r.status==='ok'?(signalAge(r)??Infinity):Infinity;
   if(m==='new'&&age!==0||['3','5','10'].includes(m)&&age>=Number(m)||m==='ppp'&&!['PPP','準PPP'].includes(r.ppp)||m==='pb'&&!r.pbWatching)return false;
   if(q&&!`${r.code} ${r.name} ${r.sector}`.toLowerCase().includes(q))return false;
   if(t!=='') {const v=value(r,f);if(v==null)return false;if(numeric.has(f)){const n=Number(t);if(!Number.isFinite(n))return false;if(op==='gte'?v<n:op==='lte'?v>n:v!==n)return false;}else if(!String(v).toLowerCase().includes(t.toLowerCase()))return false;}
   return true;
  }).sort((a,b)=>{const x=value(a,k),y=value(b,k);if(x==null)return y==null?a.code.localeCompare(b.code):1;if(y==null)return -1;return dir*(typeof x==='number'&&typeof y==='number'?x-y:String(x).localeCompare(String(y),'ja'))||a.code.localeCompare(b.code);});
 }
 function stale(d,now=new Date()){return !!d?.nextExpectedSession&&now>=new Date(d.nextExpectedSession+'T18:00:00+09:00');}
 function assessmentRows(rows){
  const ready=typeof D==='object'&&Object.keys(D.notes||{}).length>0&&typeof businessRankedRows==='function'&&typeof savedRankedRows==='function';
  if(!ready)return rows.map(r=>({...r,assessmentReady:false}));
  const businesses=businessRankedRows(businessCompanyRows()),investments=boardRows(false);
  const business=new Map(businesses.rows.map(r=>[r.code,r])),investment=new Map(investments.map(r=>[r.code,r]));
  const short=savedRankedRows(investments,'short'),long=savedRankedRows(investments,'long');
  return rows.map(r=>{const b=business.get(r.code),a=investment.get(r.code),review=a?boardReview(a):null,evaluation=companyEvaluation(r.code);
   return {...r,assessmentReady:true,hasResearch:!!D.notes?.[r.code],businessScore:b?.businessLong??null,businessRank:businesses.ranks.get(r.code)??null,
    investmentShort:short.ranks.has(r.code)?a.short:null,investmentLong:long.ranks.has(r.code)?a.long:null,
    shortRank:short.ranks.get(r.code)??null,longRank:long.ranks.get(r.code)??null,
    businessDate:evaluation?.asOf||'',investmentDate:a?.assessed||'',investmentPriceDate:a?.rating?.baseline_price_date||'',
    assessmentReview:!!review,previousShort:review?a.short:null,previousLong:review?a.long:null};});
 }
 function assessmentHTML(r){
  if(!r.assessmentReady)return '<p class="scanner-assessment-note muted">企業点・投資点：研究データの同期後に表示します。</p>';
  const grade=(score,max,rank,previous)=>Number.isFinite(score)?`<b>${num(score,0)}</b><small>/${max}</small><span>${rank==null?'順位なし':num(rank,0)+'位'}</span>`:Number.isFinite(previous)?`<span>旧評価 ${num(previous,0)}/${max}<br>点検中・順位なし</span>`:'<span>未評価</span>';
  return `<div class="scanner-assessment" aria-label="Invnoteの保存評価と順位"><div><small>企業点</small>${grade(r.businessScore,30,r.businessRank)}</div><div><small>投資点・3か月</small>${grade(r.investmentShort,10,r.shortRank,r.previousShort)}</div><div><small>投資点・12か月</small>${grade(r.investmentLong,10,r.longRank,r.previousLong)}</div></div><p class="scanner-assessment-note muted">企業評価 ${esc(r.businessDate||'未評価')} · 投資評価 ${esc(r.investmentDate||'未評価')}${r.investmentPriceDate?`（株価基準 ${esc(r.investmentPriceDate)}）`:''}${r.assessmentReview?' · 投資評価は点検中':''}${r.hasResearch?`<br><a href="#company/${encodeURIComponent(r.code)}">企業・評価の根拠を見る</a>`:''}</p>`;
 }
 function details(r){const e=r.details?.ENTRY_v19||{},p=r.details?.PB||{};return `<details><summary>条件・損切り・PBの詳細</summary><div class="scanner-detail"><p>順張りの不足：${esc((e.trendMissing||[]).join('、')||'なし')}<br>回復初動の不足：${esc((e.recoveryMissing||[]).join('、')||'なし')}${latest?.settings?.ENTRY_v19?.useRecov===false?'（表示設定OFF）':''}<br>逆張りの不足：${esc((e.counterMissing||[]).join('、')||'なし')}</p><p>達成数 ${num(r.score,0)}/6（順張り用） · 底練り ${num(r.maturity,0)}/40<br>乖離 ${num(r.devATR)} ATR · 損切幅 ${num(r.riskATR)} ATR · 基準 ${num(r.stopPrice)}円<br>スクイーズ解放 ${e.sqzBonus?'あり':'なし'} · PPP状態 ${num(r.pppAge,0)}営業日</p><p>PB：${esc(PB[r.pbState])} · 経過 ${num(r.pbAge,0)}営業日<br>ブレイク水準 ${num(r.pbLevel)}円 · 損切ライン ${num(r.pbStop)}円${p.failed?' · ダマシ判定':''}</p><p>${(r.signals||[]).map(s=>`${esc(s.type)} ${esc(s.date)}（${s.age}営業日前）`).join('<br>')||'履歴内の点灯なし'}</p><small>計算履歴 ${esc(r.historyStart)}〜 / ${num(r.bars,0)}本。EXIT・損切りはPine内の仮想ポジション判定です。</small></div></details>`;}
 function qualityHTML(r){
  const q=r.dataQuality;if(!q)return '';
  const labels={'ENTRY_v19.maL':'長期MA','ENTRY_v19.atrV':'ATR','ENTRY_v19.volLong6m':'120本の平均出来高','ENTRY_v19.volRatio':'出来高比率','ENTRY_v19.baseDays':'60本の底練り日数','ENTRY_v19.basis':'BB中心線','ENTRY_v19.rangeMa':'KC変動幅','PB.atrV':'PBのATR','PB.prevHigh':'PBの前日高値基準'};
  const notes=[];
  if(q.shortHistory)notes.push(`短い履歴：${num(r.bars,0)}本で計算（推奨${num(q.warmupRecommendedBars,0)}本未満）。初期値の影響に注意。`);
  if(q.unavailableIndicators?.length)notes.push('履歴不足で未計算：'+q.unavailableIndicators.map(k=>labels[k]||k).join('、')+'。条件判定・底練り点は取得済みの範囲です。');
  if(q.noTradeDates?.length)notes.push(`無約定${q.noTradeDates.length}日を除いた日足で計算。経過日数は値がある足の本数です。TradingViewの足との比較は未完了です。`);
  return notes.length?`<p class="scanner-warning">${notes.map(esc).join('<br>')}</p>`:'';
 }
 function row(r){if(r.status!=='ok')return `<article class="scanner-row">${accentHTML(r)}<div class="scanner-main"><a class="scanner-name" href="https://www.tradingview.com/chart/?symbol=TSE%3A${encodeURIComponent(r.code)}" target="_blank" rel="noopener noreferrer"><span class="muted">${esc(r.code)}</span> <strong>${esc(r.name)}</strong></a><span class="scanner-badge">未判定</span></div><p class="muted">${esc(({insufficient_history:'指定された計算履歴が不足',missing_symbol_sessions:'日足に欠損あり',missing_ohlcv_tradingview_alignment_required:'価格または出来高の欠損あり',no_traded_bars:'約定のある日足がありません',no_trade_on_scan_date:'対象日は無約定のため、当日のシグナルを判定しません'})[r.reason]||r.reason)}</p>${assessmentHTML(r)}</article>`;
  const recent=mainSignals(r).filter(s=>s.age<5).sort((a,b)=>b.age-a.age);
  const sequence=recent.some(s=>s.age===0)&&recent.some(s=>s.age>0)
   ? `<div class="scanner-sequence"><b>連続点灯</b> ${recent.map(s=>esc(s.date.slice(5).replace('-','/'))+' '+esc(s.type)).join(' → ')}</div>`:'';
  const signals=mainSignals(r).filter(s=>['new','focus'].includes(mode)?s.age===0:['3','5','10'].includes(mode)?s.age<Number(mode):mode==='long'?s.type===LONG&&s.age<10:true);
  return `<article class="scanner-row">${accentHTML(r)}<div class="scanner-main"><a class="scanner-name" href="https://www.tradingview.com/chart/?symbol=TSE%3A${encodeURIComponent(r.code)}" target="_blank" rel="noopener noreferrer"><span class="muted">${esc(r.code)}</span> <strong>${esc(r.name)}</strong></a><strong>${num(r.close)}<small> 円</small></strong></div><div class="scanner-line"><span class="scanner-badge">${esc(r.ppp)}</span><span>${esc(r.sector)}</span><span>${esc(PB[r.pbState])}</span></div><div class="scanner-signals">${signals.map(s=>`<span class="scanner-signal">${esc(s.type)} <small>${s.age===0?'本日':s.age+'営業日前'} · ${esc(s.date)}</small></span>`).join('')||'<span class="muted">選択期間の主要シグナルなし</span>'}</div>${sequence}${levelCard(r)}<div class="scanner-metrics"><span>条件 <b>${num(r.score,0)}/6</b></span><span>底練り <b>${num(r.maturity,0)}</b></span><span>乖離 <b>${num(r.devATR)}</b></span><span>損切幅 <b>${num(r.riskATR)}</b> ATR</span></div>${qualityHTML(r)}${assessmentHTML(r)}${details(r)}</article>`;
 }
 function levelCard(r){
  const x=r.longResistance;
  if(!x)return '';
  if(x.status==='short_history')return '<p class="muted">長期抵抗線は未判定 · 前日までの250本が必要です。</p>';
  if(x.status==='watching')return `<p class="muted">長期抵抗線　終値 ${num(x.upper)}円を監視中</p>`;
  if(x.status!=='breakout'||!Array.isArray(x.tests))return '';
  const volume=Number.isFinite(x.volumeRatio)?num(x.volumeRatio)+'倍':'不明';
  return `<details class="long-level"><summary><b>長期抵抗線 ${num(x.upper)}円</b> · ${x.tests.length}回反落<br>${esc(x.date)}　${num(x.close)}円で突破（+${num(x.excessPct,3)}%）</summary>
    <p>${num(x.span,0)}営業日にわたる上値 · ${num(x.lower)}〜${num(x.upper)}円</p>
    <div class="level-points">${x.tests.map(t=>`<span>${esc(t.date)}<b>${num(t.close)}円</b></span>`).join('')}</div>
    <p>突破日出来高は直前20日平均の${volume}。最新終値は抵抗線${x.above?'より上':'以下'}です。</p></details>`;
 }
 function alertRows(data){
  const rows=[];
  for(const r of data.items){
   if(r.status!=='ok'||r.asOf!==data.asOf)continue;
   const hits=mainSignals(r).filter(s=>s.age<5&&(s.age===0?s.date===data.asOf:s.date<data.asOf)).sort((a,b)=>b.age-a.age);
   const longBreak=hits.some(s=>s.age===0&&s.type===LONG);
   if(!longBreak&&!hits.some(s=>s.age===0&&hits.some(p=>p.age>0&&p.type!==s.type)))continue;
   const priority=hits.some(s=>s.type==='PPP成立'&&hits.some(p=>p.age<s.age&&['順張りBUY','BUY+'].includes(p.type)));
   rows.push({r,hits,priority,longBreak});
  }
  return rows.sort((a,b)=>Number(b.priority)-Number(a.priority)||Number(b.longBreak)-Number(a.longBreak)||b.hits.length-a.hits.length||a.r.code.localeCompare(b.r.code));
 }
 function alertLine({r,hits,priority,longBreak}){
  const days=new Map();
  for(const s of hits){
   if(!days.has(s.date))days.set(s.date,[]);
   days.get(s.date).push(s.type);
  }
  const trail=Array.from(days,([d,types])=>esc(d.slice(5).replace('-','/'))+' '+types.map(esc).join('・')).join(' → ');
  return `<a class="today-hit" href="https://www.tradingview.com/chart/?symbol=TSE%3A${encodeURIComponent(r.code)}" target="_blank" rel="noopener noreferrer"><span>${priority?'<em>PPP → BUY</em>':''}<small>${esc(r.code)}</small> <b class="alert-company">${esc(r.name)}</b></span><strong>${num(r.close)}円</strong><span class="today-trail">${trail}</span>${longBreak&&r.longResistance?`<span class="today-trail long-tag">長期抵抗線 ${num(r.longResistance.upper)}円 · ${r.longResistance.tests?.length??0}回反落</span>`:''}</a>`;
 }
 const tierTitle=t=>t==='S'?'超絶買いS':t==='A'?'強力買いA':'ランク未判定';
 const tierOrder=t=>t==='S'?0:t==='A'?1:2;
 const tierBook=book=>['break-2-d10-v1','break-2-d10-v2'].includes(book?.version);
 const entryTier=(r,book)=>book.version==='break-2-d10-v1'?'S':r.facts?.tier;
 function specialPicks(data){
  const book=data?.breakFollow;
  if(!tierBook(book)||book.asOf!==data.asOf||!Array.isArray(book.records))return [];
  return book.records.filter(r=>r.state==='signal'&&r.signal===data.asOf&&tierOrder(entryTier(r,book))<2)
   .sort((a,b)=>tierOrder(entryTier(a,book))-tierOrder(entryTier(b,book)));
 }
 function fastRows(data){
  const b=data?.breakFollow;
  if(!tierBook(b)||b.asOf!==data.asOf||!Array.isArray(b.fastBreaks))return [];
  const dates=b.watchWindow?.dates||[],picks=specialPicks(data);
  return b.fastBreaks.filter(h=>h.date===data.asOf&&[1,2].includes(h.lag)&&dates.at(-1)===h.date&&
   dates.at(-1-h.lag)===h.start&&[2,3].includes(h.count)&&tierOrder(h.tier)<2&&Number.isFinite(h.line)&&h.line>0&&
   Number.isFinite(h.close)&&h.close>h.line).map(h=>({...h,confirmed:h.confirmed===true&&picks.some(
    p=>p.code===h.code&&entryTier(p,b)===h.tier&&p.upper===h.line&&p.breakout===h.close)}))
   .sort((a,b)=>Number(b.confirmed)-Number(a.confirmed)||a.lag-b.lag);
 }
 const fastDay=h=>h.lag===1?'翌日':'2営業日目';
 function fastPanel(data){
  return fastRows(data).map(h=>'<article class="fast-cross'+(stale(data)?' past':'')+'"><strong>'+
    (stale(data)?'前回分 · ':'⚡ 特別アラート · ')+'優先監視から'+fastDay(h)+'に突破</strong>'+
    '<b>'+esc(h.code)+' '+esc(h.name)+'</b><span>'+esc(h.start.slice(5).replace("-","/"))+' 優先監視 '+h.count+'/3 · '+h.tier+'候補 → '+
    esc(h.date.slice(5).replace("-","/"))+' 終値 '+num(h.close)+'円</span><span>抵抗線 '+num(h.line,4)+'円 · +'+
    num(100*(h.close/h.line-1),2)+'%　'+(h.confirmed?tierTitle(h.tier)+' 確定':'終値突破のみ · 同ランクの買い条件は未確定')+'</span></article>').join('');
 }
 function specialBanner(data){
  const slot=document.getElementById('today-special');
  if(!slot)return;
  const picks=specialPicks(data),fast=fastRows(data);
  if((!fast.length&&!picks.length)||stale(data)){slot.innerHTML='';return;}
  if(fast.length){
   const h=fast[0];
   slot.innerHTML='<button type="button" class="special-jump fast-jump" aria-controls="today-alerts"><span><strong>⚡ 特別アラート · 優先監視から'+
    fastDay(h)+'に突破</strong><small>'+esc(h.code)+' '+esc(h.name)+' · '+(h.confirmed?tierTitle(h.tier)+' 確定':'終値突破のみ')+
    (fast.length>1?' ほか'+(fast.length-1)+'件':'')+'</small></span><span class="special-date">'+esc(data.asOf.slice(5).replace("-","/"))+' 引け<br>詳細 ↓</span></button>';
   slot.querySelector('button').onclick=()=>document.getElementById('today-alerts')?.scrollIntoView({block:'start'});
   return;
  }
  const first=picks[0],s=picks.filter(r=>entryTier(r,data.breakFollow)==='S').length,a=picks.length-s;
  const title=[s&&'超絶買いS '+s+'社',a&&'強力買いA '+a+'社'].filter(Boolean).join(' · ');
  slot.innerHTML='<button type="button" class="special-jump'+(s?'':' tier-a')+'" aria-controls="today-alerts">'+
    '<svg viewBox="0 0 40 40" width="38" height="38" aria-hidden="true"><circle cx="20" cy="20" r="18" fill="none" stroke="currentColor" stroke-dasharray="76 4 29 4"/><path fill="currentColor" d="M23 5 9 23h9l-2 12 15-19h-9z"/></svg>'+
    '<span><strong>'+title+'</strong><small>突破確定 · '+esc(first.code)+' '+esc(first.name)+(picks.length>1?' ほか':'')+'</small></span>'+
    '<span class="special-date">'+esc(data.asOf.slice(5).replace("-","/"))+' 引け<br>詳細 ↓</span></button>';
  slot.querySelector('button').onclick=()=>document.getElementById('today-alerts')?.scrollIntoView({block:'start'});
 }
 function breakPanel(data,open){
  if(!data)return '';
  const book=data.breakFollow;
  if(!tierBook(book)||book.asOf!==data.asOf||!Array.isArray(book.records))
   return '<p class="follow-wait">長期突破の財務判定・10日目の記録は更新待ちです。</p>';
  const rows=book.records,done=rows.filter(r=>r.state==='closed'&&Number.isFinite(r.mark?.pnl)),
   tracking=rows.filter(r=>r.state==='tracking'),missing=rows.filter(r=>r.state==='unassessed'||r.missing),
   buy=specialPicks(data),
   trim=tracking.filter(r=>r.review===data.asOf&&r.trim);
  const pct=n=>Number.isFinite(n)?(n>0?'+':'')+num(n,2)+'%':'—';
  const name=r=>'<b>'+esc(r.code)+' '+esc(r.name)+'</b>';
  const rankedName=r=>tierTitle(entryTier(r,book))+' · '+name(r);
  const reduce=r=>'<article class="follow-alert reduce"><div><strong>10日目 · 半分売却</strong> '+rankedName(r)+'</div><div>'+
   '終値 '+num(r.reviewClose)+'円 ＜ 元の抵抗線 '+num(r.reviewLine,4)+'円<br>'+esc(r.signal)+' 突破 · 翌営業日の寄りで保有分の50%を売却する想定</div></article>';
  const entry=r=>{
   const facts=r.facts||{},old=stale(data);
   const measures=[['実績PER',num(facts.per)+'倍'],['営業増益予想',pct(facts.growth)],['営業CF利回り',pct(facts.cashYield)],['収益性',pct(facts.profitability)]];
   const tier=entryTier(r,book);
   return '<article class="follow-alert entry'+(tier==='A'?' tier-a':'')+(old?' past':'')+'"><div class="special-tag">'+
    (old?'前回分 · ':'⚡ ')+tierTitle(tier)+'<span>突破確定 · 全7条件合致</span></div>'+
    '<div class="special-name">'+name(r)+'</div>'+
    '<div>抵抗線 '+num(r.upper,4)+'円 → 終値 '+num(r.breakout)+'円 <b>'+pct(100*(r.breakout/r.upper-1))+'</b></div>'+
    '<div>形成 '+num(r.span,0)+'本 · '+esc(r.signal)+' 引け</div>'+
    '<div class="special-grid">'+measures.map(([k,v])=>'<span>'+k+'<b>'+v+'</b></span>').join('')+'</div>'+
    '<div class="special-rule">仮想売買 · 翌営業日の寄りで50%、初日から10営業日以内に抵抗線に戻れば残り50%</div></article>';
  };
  const log=r=>{
   const status=r.state==='closed'?'完了':r.state==='unassessed'?'評価保留':r.day?r.day+'営業日目':'初回購入待ち';
   const bits=['突破 '+esc(r.signal)+' · 抵抗線 '+num(r.upper,4)+'円',r.entryDate?'初回 '+esc(r.entryDate)+' '+num(r.entry)+'円':'',
    r.addDate?'追加 '+esc(r.addDate)+' '+num(r.addPrice)+'円':'',
    r.review?'10日目 '+esc(r.review)+' 終値 '+num(r.reviewClose)+'円 / 線 '+num(r.reviewLine,4)+'円 '+(r.trim?'半分売却判定':'継続'):'',
    r.saleDate?'半分売却 '+esc(r.saleDate)+' '+num(r.salePrice)+'円':'',
    r.missing?'データ不足 '+esc(r.missing):'',
    r.mark?'評価 '+esc(r.mark.date)+' '+pct(r.mark.pnl)+' · 保有継続なら '+pct(r.mark.hold):'',
    [5,10,20,60].filter(n=>r.marks?.[n]).map(n=>n+'日 '+pct(r.marks[n].pnl)).join(' / ')];
   return '<div class="follow-log">'+rankedName(r)+' · '+esc(status)+'<br>'+bits.filter(Boolean).join('<br>')+'</div>';
  };
  const stats=done.length?'60日完了 '+done.length+'件 · '+done.filter(r=>r.mark.pnl>0).length+'勝 · 平均 '+pct(done.reduce((n,r)=>n+r.mark.pnl,0)/done.length):'60日完了 0件';
  const byTier=['S','A'].map(t=>{
   const group=done.filter(r=>entryTier(r,book)===t);
   return group.length?'<div>'+tierTitle(t)+' · '+group.length+'件 · 勝率 '+num(100*group.filter(r=>r.mark.pnl>0).length/group.length,1)+'% · 平均 '+pct(group.reduce((n,r)=>n+r.mark.pnl,0)/group.length)+'</div>':'';
  }).join('');
  const wait=stale(data)?'前回分 · 買いシグナルなし':book.unknown?.length||data.targetCount>data.successCount?'判定済みの銘柄に買いシグナルなし':'本日の買いシグナルなし';
  const status=buy.length||trim.length?'<div class="follow-title"><b>長期突破 × 財務</b><span>'+(stale(data)?'前回分 · ':'')+'突破確定 '+buy.length+'件　半分売却 '+trim.length+'件</span></div>':
    '<div class="follow-title"><b>'+wait+'</b></div>';
  return '<section class="follow-panel">'+status+
   trim.map(reduce).join('')+buy.map(entry).join('')+
   ((book.unknown?.length||missing.length)?'<p>財務未判定 '+(book.unknown?.length||0)+'件 · 追跡データ不足 '+missing.length+'件</p>':'')+
   '<details class="follow-history" '+(open?'open':'')+'><summary>仮想売買の記録 · 追跡中 '+tracking.length+'件 · '+stats+'</summary>'+
   byTier+'<p>'+esc(book.since)+' 以降の点灯を記録。実際の保有・発注とは別です。前期純利益÷期末純資産が10%以上で超絶買いS、8%以上10%未満で強力買いA。共通条件は正の実績PER15倍未満、営業増益予想10%以上、営業CF利回り5%以上、形成120本以上、突破幅2%未満。</p>'+
   '<p>翌営業日の寄りに50%、初日から10営業日以内に抵抗線まで戻れば残り50%。10日目の終値が元の抵抗線未満なら次の売却可能な寄りで保有分の半分を売却。同値は継続。残りは60日目引け。片道0.1%・現金込み、税と配当を除く。</p>'+
   rows.slice().reverse().map(log).join('')+'</details></section>';
 }
 function watchTier(v){
  const f=v.finance;
  if(f?.asOf!==v.date||!['per','growth','cashYield','profitability'].every(k=>
     f.checks?.[k]?.passed===true&&Number.isFinite(f.checks[k].value)))return null;
  return tierOrder(f.tier)<2?f.tier:null;
 }
 function watchHeat(e,date,tier){
  if(!e||e.asOf!==date||!tier||e.tier!==tier||!Number.isInteger(e.streak5)||e.streak5<1||e.streak5>5)return 0;
  const flags=[e.volumePass,e.buyPass,e.spanPass];
  if(flags.some(v=>typeof v!=='boolean')||flags.filter(Boolean).length!==e.count||!Number.isFinite(e.volumeRatio))return 0;
  const heat=e.count<2?1:e.streak5>=3?3:2;
  return e.label===['','通常監視','優先監視','特別注目'][heat]?heat:0;
 }
 function heatPanel(v,tier){
  if(!tier)return '';
  const e=v.expectation,heat=watchHeat(e,v.date,tier);
  if(!heat)return '<span class="heat-box">ブレイク期待度 · '+(e?.asOf===v.date?'未判定':'更新待ち')+'</span>';
  const buy=e.buyDate?esc(e.buyDate.slice(5).replace('-','/')):'なし';
  const checks=[['出来高',num(e.volumeRatio,2)+'倍','前20本比1.5倍以上',e.volumePass],
    ['順張りBUY',buy,'直近5本以内',e.buyPass],['形成期間',num(v.span,0)+'本','180本以上',e.spanPass]];
  return '<span class="heat-box heat-'+heat+'"><span class="heat-title"><b>ブレイク期待度</b><strong>'+
    '<span aria-hidden="true">'+'🔥'.repeat(heat)+'</span> '+esc(e.label)+'　'+e.count+'/3</strong></span>'+
    '<span class="heat-grid">'+checks.map(([name,val,rule,ok])=>'<span class="heat-metric'+(ok?' met':'')+'">'+
     '<span>'+name+'</span><b>'+(ok?'✓ ':'× ')+val+'</b><small>'+rule+'</small></span>').join('')+'</span>'+
    '<span>2条件以上で優先監視。同じ線・ランクで3営業日以上連続なら特別注目。</span></span>';
 }
 const rowHeat=r=>watchHeat(r.breakChance.expectation,r.breakChance.date,watchTier(r.breakChance));
 const marketScope=d=>d?.marketWatch?.version===1&&d.marketWatch.asOf===d.asOf&&Array.isArray(d.marketWatch.items)?d.marketWatch:null;
 function nearRows(data){
  if(data?.breakChanceRule?.version!=='near-resistance-v1')return [];
  return data.items.concat(marketScope(data)?.items||[]).filter(r=>r.status==='ok'&&r.asOf===data.asOf&&r.breakChance?.date===data.asOf&&
    r.breakChance.span>=120&&r.breakChance.tests>=3&&Number.isFinite(r.breakChance.upper)&&
    r.breakChance.upper>=r.close&&r.close>0&&Math.round(r.close*10)*100>=Math.round(r.breakChance.upper*10)*98)
   .sort((a,b)=>tierOrder(watchTier(a.breakChance))-tierOrder(watchTier(b.breakChance))||
    rowHeat(b)-rowHeat(a)||a.breakChance.distancePct-b.breakChance.distancePct||a.code.localeCompare(b.code));
 }
 function chanceFinance(v){
  const f=v.finance,checks=f?.asOf===v.date?f.checks:null;
  const specs=[['per','実績PER','15倍未満'],['growth','営業増益予想','10%以上'],
   ['cashYield','営業CF利回り','5%以上'],['profitability','前期収益性','S 10%以上 · A 8〜10%未満']];
  const valid=m=>m?.passed===false||m?.passed===true&&Number.isFinite(m.value);
  const known=specs.filter(([k])=>valid(checks?.[k]));
  if(!known.length)return '<span class="chance-fin">財務条件 · 未判定</span>';
  if(!Object.hasOwn(f,'tier'))return '<span class="chance-fin">財務条件 · S/A判定の更新待ち</span>';
  const passed=known.filter(([k])=>checks[k].passed).length;
  const cells=specs.map(([k,name,rule])=>{
   const m=checks[k],ok=valid(m)?m.passed:null;
   const label=ok===null?'未判定':ok?'合格':'未達';
   const unit=k==='per'?'倍':'%';
   const val=ok===null?'未判定':Number.isFinite(m.value)?num(m.value,2)+unit:'対象外';
   return '<span class="cf-cell '+(ok===null?'':ok?'cf-ok':'cf-ng')+'"><span>'+name+'</span>'+
    '<b aria-label="'+name+' '+val+' '+label+'">'+(ok===null?'':ok?'✓ ':'× ')+val+'</b><small>'+rule+'</small></span>';
  }).join('');
  const note=passed!==4?'':f.room==='none'?'抵抗線を超えるとPERかCF利回りが基準外となる試算です。':
   f.room==='partial'?'突破幅が2%未満でも、株価次第で財務条件を外れます。':'突破待ち · 終値で再判定';
  return '<span class="chance-fin"><span class="cf-head"><b>終値時点の財務条件</b><strong class="'+(passed===4?'cf-ok':'')+'">'+
   passed+'/4 合格'+(known.length<4?' · 未判定 '+(4-known.length):'')+'</strong></span>'+
   '<span class="cf-grid">'+cells+'</span>'+(note?'<span class="cf-note">'+note+'</span>':'')+'</span>';
 }
 function chancePanel(data,near){
  if(!data)return '';
  if(!data.breakChanceRule)return '<p>ブレイクチャンスの判定は更新待ちです。</p>';
  const old=stale(data),next=data.nextExpectedSession;
  const when=old?'前回分':next?esc(next.slice(5).replace('-','/'))+' に注目':'次の営業日';
  const line=r=>{
   const v=r.breakChance,gap=v.upper-r.close,pct=100*gap/v.upper;
   const tier=watchTier(v);
   const badge=tier?'<span class="watch-tier tier-'+tier.toLowerCase()+'">'+tierTitle(tier)+'候補</span>':'';
   return '<a class="chance-row" target="_blank" rel="noopener noreferrer" href="https://www.tradingview.com/chart/?symbol=TSE%3A'+encodeURIComponent(r.code)+'">'+
    '<span class="chance-label">'+badge+'<small>'+(v.continuing?'継続':'新規')+'</small><b>'+esc(r.code)+' '+esc(r.name)+' ↗</b></span>'+
    '<span class="chance-price"><b>'+num(v.upper,1)+'円</b>を終値で超えるか</span>'+
    '<span>終値 '+num(r.close,1)+'円 · '+(gap===0?'抵抗線と同値':'差 '+num(gap,1)+'円（'+num(pct,2)+'%）')+'</span>'+
    '<span class="chance-band" aria-hidden="true"><i style="left:'+Math.max(0,Math.min(100,100-50*pct))+'%"></i></span>'+
    '<span>形成 '+num(v.span,0)+'本 · 反落 '+num(v.tests,0)+'回</span>'+heatPanel(v,tier)+chanceFinance(v)+'</a>';
  };
  const market=marketScope(data),c=market?.counts||{};
  const coverage=market?'<p class="market-count">東証普通株 '+num(market.total,0)+'銘柄 · 判定 '+num(c.ok||0,0)+
   ' · 250本未満 '+num(c.short||0,0)+' · 当日売買なし '+num(c.noTrade||0,0)+' · データ不足 '+num((c.missing||0)+(c.gap||0),0)+'</p>':'';
  const empty=near.length?'':'<p>'+(old?'前回分 · ':'')+'S・A候補なし</p>';
  return '<section class="chance-panel"><div class="chance-caption"><b>S・A ブレイクチャンス '+near.length+'社</b><span>'+when+'</span></div>'+
   empty+near.map(line).join('')+'<details class="more-chances"><summary>探索範囲と条件</summary>'+coverage+
   '<p>抵抗線まで2%以内で、終値と開示済み決算から財務4条件を満たす候補です。終値で突破後、突破幅2%未満で再判定します。</p></details></section>';
 }
 function scannerExtras(data){
  if(!data)return '';
  const rows=alertRows(data),other=nearRows(data).filter(r=>!watchTier(r.breakChance));
  const more=(title,list,render)=>list.length?'<details class="scanner-extra"><summary>'+title+' · '+list.length+'社</summary>'+list.map(render).join('')+'</details>':'';
  return more('連続点灯・長期抵抗線ブレイク',rows,alertLine)+more('抵抗線に接近 · S・A以外と未判定',other,r=>
   '<a class="today-hit" target="_blank" rel="noopener noreferrer" href="https://www.tradingview.com/chart/?symbol=TSE%3A'+encodeURIComponent(r.code)+'"><b>'+esc(r.code)+' '+esc(r.name)+'</b><strong>'+num(r.close)+'円</strong><span class="today-trail">抵抗線 '+num(r.breakChance.upper)+'円 · あと'+num(100*(1-r.close/r.breakChance.upper))+'%</span>'+chanceFinance(r.breakChance)+'</a>');
 }
 function recentWatchPanel(data){
  if(!data)return '';
  const book=data.breakFollow,w=book?.watchWindow;
  if(book?.asOf!==data.asOf||w?.version!==1||!Array.isArray(w.dates)||w.dates.length!==5||
     w.dates[4]!==data.asOf||!Array.isArray(w.latest)||!w.scans)
   return '<p class="follow-wait">直近5営業日のS・A候補は更新待ちです。</p>';
  const short=d=>esc(String(d).slice(5).replace('-','/'));
  const now=new Map(data.items.concat(marketScope(data)?.items||[]).map(r=>[r.code,r]));
  const rows=w.latest.filter(r=>tierOrder(r?.tier)<2&&w.dates.includes(r.seen)).slice()
   .sort((a,b)=>tierOrder(a.tier)-tierOrder(b.tier)||b.seen.localeCompare(a.seen)||a.code.localeCompare(b.code));
  const chip=(r,d)=>{
   const scan=w.scans[d],day=scan?.entries?.find(e=>e.code===r.code);
   const tier=tierOrder(day?.tier)<2?day.tier:null;
   return '<span class="watch-day'+(tier?' tier-'+tier.toLowerCase():'')+'"><small>'+short(d)+'</small><b>'+
     (tier||(!scan?'?':'—'))+'</b></span>';
  };
  const line=r=>{
   const cur=now.get(r.code),price=cur?.status==='ok'&&cur.asOf===data.asOf?cur.close:r.todayClose;
   const level=r.currentLine??r.upper,live=r.seen===data.asOf;
   const entries=w.dates.map(d=>w.scans[d]?.entries?.find(e=>e.code===r.code));
   let run=0;
   for(let j=4;j>=0&&entries[j]?.tier===r.tier&&entries[j]?.upper===r.upper;j--)run++;
   const total=entries.filter(Boolean).length,heat=watchHeat(r.expectation,r.seen,r.tier);
   const status=r.crossed?short(r.crossed)+' 終値突破':r.missing||!Number.isFinite(price)?'株価未確認':
    live?(run===5?'5日すべて点灯':run>=2?run+'日連続':entries[3]?'条件変更':total>1?'再点灯':'候補入り'):
    price<level*.98?'2%圏外':'直近の候補';
   return '<a class="watch-line" target="_blank" rel="noopener noreferrer" href="https://www.tradingview.com/chart/?symbol=TSE%3A'+encodeURIComponent(r.code)+'">'+
    '<span class="watch-title"><b>'+esc(r.code)+' '+esc(r.name)+' ↗</b><strong class="'+(r.crossed?'watch-cross':live?'watch-on':'')+'">'+status+'</strong></span>'+
    '<span class="watch-strip">'+w.dates.map(d=>chip(r,d)).join('')+'</span>'+
    '<span>最終点灯 '+short(r.seen)+' · '+tierTitle(r.tier)+'候補</span>'+
    (heat?'<span>点灯時の期待度 · <b>'+esc(r.expectation.label)+' '+r.expectation.count+'/3</b></span>':'')+
    '<span>'+(r.missing?'点灯時の':'')+'抵抗線 '+num(level,2)+'円 · 終値 '+(Number.isFinite(price)?num(price,1)+'円':'未取得')+'</span></a>';
  };
  const gaps=w.dates.filter(d=>!w.scans[d]),partial=w.dates.filter(d=>w.scans[d]?.incomplete);
  const pending=(gaps.length?'<p>未取得（?） '+gaps.map(short).join('、')+'</p>':'')+
    (partial.length?'<p>一部未判定 '+partial.map(short).join('、')+'</p>':'');
  return '<section class="watch-five"><div class="chance-caption"><b>直近5営業日のS・A候補</b><span>'+
    (stale(data)?'前回分 · ':'')+rows.length+'社</span></div>'+pending+
    (rows.length?rows.map(line).join('')+'<p>各日の候補ランクを表示。終値突破は最終点灯時の抵抗線を超えた日です。S・Aの確定には突破幅と財務の再判定が必要です。</p>':
     '<p>'+short(w.dates[0])+' 〜 '+short(w.dates[4])+' · '+(pending?'取得分に候補なし':'候補なし')+'</p>')+'</section>';
 }
 function drawToday(){
  const box=document.getElementById('today-alerts');if(!box)return;
  const data=latest,logs=box.querySelector('.follow-history')?.open;
  specialBanner(data);
  const book=data?.breakFollow,ready=tierBook(book)&&book.asOf===data.asOf&&Array.isArray(book.records);
  const active=ready?book.records.filter(r=>r.trim&&r.review===data.asOf&&r.state==='tracking'):[];
  const near=nearRows(data).filter(r=>watchTier(r.breakChance)),fast=fastRows(data),picks=specialPicks(data);
  const count=new Set([...active,...picks,...fast].map(r=>r.code)).size;
  const shortcut=document.getElementById('jump-alerts');
  const tiers=['S','A'].map(t=>[t,near.filter(r=>watchTier(r.breakChance)===t).length]).filter(([,n])=>n).map(([t,n])=>t+n).join(' · ');
  if(shortcut)shortcut.textContent=data?(stale(data)?'前回 ':'')+(count?'最重要 '+count+'社':tiers?'候補 '+tiers:ready?'最重要 0社':'更新待ち'):'取得待ち';
  const info=data?[data.asOf+' 引け',fromCache?'端末保存分':'',stale(data)?'次の取引日分は未取得':'',data.targetCount>data.successCount?'未判定 '+(data.targetCount-data.successCount)+'社':''].filter(Boolean):[];
  if(fast.length&&shortcut)shortcut.textContent=(stale(data)?'前回 ':'')+'⚡ 早期突破 '+fast.length+'件';
  if(data?.breakFollow?.priorityMissing?.length)info.push('優先監視の追跡未判定 '+data.breakFollow.priorityMissing.length+'社');
  if(pending)info.push('更新確認中…');
  else if(error)info.push(error);
  else if(!data)info.push('認証済みの結果を確認中…');
  const heading=ready?'<strong>'+count+'社</strong>':'';
  box.innerHTML=`<div class="today-alert-head"><h2>最重要アラート</h2><span>${heading}</span><a href="#discover/scanner">Scanner ↗</a></div>
   <div class="today-alert-meta">${info.map(esc).join(' · ')}${error&&!pending?'<button type="button">結果を再取得</button>':''}</div>
   ${fastPanel(data)}
   ${breakPanel(data,logs)}
   ${chancePanel(data,near)}
   ${recentWatchPanel(data)}
   `;
  const retry=box.querySelector('button');if(retry)retry.onclick=()=>load(true);
 }
 function todayAlerts(){drawToday();queueMicrotask(checkDue);}
 function draw(){drawToday();const host=document.getElementById('scanner-view');if(!host)return;const data=latest,counts=summaryCounts(data);
  host.innerHTML=`<div class="scanner-top"><div><h2>Scanner</h2><p class="muted">Invnoteの収録銘柄を日足で確認</p></div><button type="button" id="scanner-refresh">結果を再取得</button></div>${pending?'<p class="muted" role="status" id="scanner-progress">'+esc(pending.message)+' <span id="scanner-elapsed">'+elapsed()+'</span></p>':''}${error?`<p class="scanner-warning" role="status">${esc(error)}${data?' 前回成功データを表示しています。':''}</p>`:''}${!data?(pending||error?'':'<p class="muted">保存済みの結果を取得してください。</p>'):`<p class="scanner-asof">対象日 <strong>${esc(data.asOf)}</strong> · 成功 ${data.successCount}/${data.targetCount}社<br><small>更新 ${esc(new Date(data.updatedAt).toLocaleString('ja-JP',{timeZone:'Asia/Tokyo'}))} JST</small></p><p class="scanner-cache-note muted">${fromCache?'端末の保存結果を表示':'最新の取得結果を表示'}${pending?' · 確認中も銘柄を操作できます。':!error&&nextCheckAt?' · 次の自動確認 '+esc(new Date(nextCheckAt).toLocaleString('ja-JP',{timeZone:'Asia/Tokyo'}))+' JST':''}${cacheWarning?'<br>'+esc(cacheWarning):''}</p>${stale(data)?'<p class="scanner-warning">次の営業日の更新時刻を過ぎています。データが古い可能性があります。</p>':''}<p class="scanner-warning">TradingViewとの実測一致は未検証です。</p><div class="scanner-summary" aria-label="対象日のシグナルで絞り込む">${Object.entries(counts).map(([k,v],i)=>`<button type="button" id="scanner-summary-${i}" class="${k===LONG?'long-count':''}" aria-pressed="${signal===k}" aria-label="${esc(k)} ${num(v,0)}銘柄を表示"><span>${esc(k)}</span><strong>${num(v,0)}</strong></button>`).join('')}</div><p class="scanner-summary-help muted">${signal?`${esc(signal)}の対象日点灯銘柄を表示中。もう一度押すと解除。`:'件数を押すと、そのシグナルの対象日点灯銘柄を表示します。'}</p>`}${data?.longResistanceBackfill?`<p class="muted">長期抵抗線は${esc(data.longResistanceBackfill.derivedOn)}に再計算した結果です。</p>`:''}${data?`<details class="long-note"><summary>長期抵抗線の見方 · ${data.longResistanceRule?'終値基準':'新判定の受信待ち'}</summary>
 <p>直前250本の最高終値から2%以内で、前後5本の高値となる終値から3%以上反落した回数を数えます。各回10本以上、最初と最後は60本以上離れ、最高終値を含む3回以上の反落を確認。終値がその上限を超えると点灯します。</p>
 <p>出来高は参考値です。20日高値と出来高などを使う「ブレイク」とは別の試験判定です。過去10営業日の突破は表示メニューから確認できます。${data.longResistanceRule?' 終値履歴不足 '+data.items.filter(r=>r.longResistance?.status==='short_history').length+'社。':' 保存分に長期判定がありません。結果を再取得してください。'}</p></details>`:''}${scannerExtras(data)}<div class="scanner-focus"><button type="button" id="scanner-focus">高評価 × 点灯 ${data?assessmentRows(data.items).filter(r=>accent(r)).length:0}社</button><details><summary>強調する条件</summary><p>企業順位50位以内（同点を含む）、または3か月・12か月の投資点7点以上と、対象日の主要シグナルが重なった銘柄です。企業・投資の両方を満たす場合は金色で強調します。採点日・株価基準日も確認してください。点検中の投資点は対象外。新しい点数や売買判定ではありません。</p></details></div><div class="scanner-controls"><label>表示<select id="scanner-mode">${[['new','本日の新規シグナル'],['focus','高評価 × 点灯'],['3','直近3営業日'],['5','直近5営業日'],['10','直近10営業日'],['long','長期抵抗線ブレイク・直近10営業日'],['ppp','PPP・準PPP'],['pb','PB監視中'],['all','全銘柄']].map(([k,v])=>`<option value="${k}" ${mode===k?'selected':''}>${v}</option>`).join('')}</select></label><label>検索<input id="scanner-query" value="${esc(query)}" placeholder="コード・銘柄名・セクター"></label><label>並び順<select id="scanner-sort">${Object.entries(FIELDS).map(([k,v])=>`<option value="${k}" ${sort===k?'selected':''}>${v}</option>`).join('')}</select></label><button id="scanner-direction" type="button">${direction===1?'昇順 ↑':'降順 ↓'}</button></div><details class="scanner-filter"><summary>項目で絞り込む</summary><div class="scanner-controls"><label>項目<select id="scanner-field">${Object.entries(FIELDS).map(([k,v])=>`<option value="${k}" ${field===k?'selected':''}>${v}</option>`).join('')}</select></label><label>条件<select id="scanner-operator"><option value="contains">含む / 等しい</option><option value="gte" ${operator==='gte'?'selected':''}>以上</option><option value="lte" ${operator==='lte'?'selected':''}>以下</option></select></label><label>値<input id="scanner-filter" value="${esc(filter)}"></label></div></details><p class="muted" id="scanner-count"></p><div id="scanner-rows"></div><p class="scanner-assessment-note muted">企業順位はInvnote収録銘柄全体、投資順位は日本株ランキングと同じです（同点は同順位）。点数は採点時の保存評価で、今回のシグナルによる再採点ではありません。</p><p class="muted">設定：${data?.profile==='source'?'ソース準拠':'運用'}・順張りATR上限 ${num(data?.settings?.ENTRY_v19?.atrMultT,1)}。新規点灯はその日に成立した条件を指し、連日の点灯も含みます。注文は行いません。</p>`;
  const controls=host.querySelector('.scanner-controls');
  if(global.InvnoteVolumeDiscovery)global.InvnoteVolumeDiscovery.mount(host,typeof D==='object'?D.operationsStatus?.volumeDiscovery:null,assessmentRows);
  if(controls){const button=document.createElement('button');button.type='button';button.id='scanner-company-order';button.textContent='企業上位順';button.setAttribute('aria-pressed',String(sort==='businessRank'&&direction===1));button.onclick=()=>{sort='businessRank';direction=1;saveSort();draw();document.getElementById('scanner-company-order')?.focus();};controls.prepend(button);}
  document.getElementById('scanner-refresh').onclick=()=>load(true);
  document.getElementById('scanner-focus').onclick=()=>{mode=mode==='focus'?'new':'focus';signal='';query='';filter='';draw();};
  document.getElementById('scanner-focus').disabled=!data;
  Object.keys(counts).forEach((key,i)=>{document.getElementById('scanner-summary-'+i).onclick=()=>{signal=signal===key?'':key;mode='new';query='';filter='';draw();document.getElementById('scanner-summary-'+i)?.focus?.();};});
  document.getElementById('scanner-mode').onchange=e=>{mode=e.target.value;signal='';draw();};
  for(const [id,set] of [['scanner-sort',v=>sort=v],['scanner-field',v=>field=v],['scanner-operator',v=>operator=v]])document.getElementById(id).onchange=e=>{set(e.target.value);saveSort();document.getElementById('scanner-company-order')?.setAttribute('aria-pressed',String(sort==='businessRank'&&direction===1));renderRows();};
  document.getElementById('scanner-query').oninput=e=>{query=e.target.value;renderRows();};
  document.getElementById('scanner-filter').oninput=e=>{filter=e.target.value;renderRows();};
  document.getElementById('scanner-direction').onclick=e=>{direction*=-1;saveSort();e.target.textContent=direction===1?'昇順 ↑':'降順 ↓';document.getElementById('scanner-company-order')?.setAttribute('aria-pressed',String(sort==='businessRank'&&direction===1));renderRows();};renderRows();
 }
 function renderRows(){const el=document.getElementById('scanner-rows');if(!el)return;if(!latest){el.innerHTML='';document.getElementById('scanner-count').textContent='';return;}const rows=select(assessmentRows(latest?.items||[]));el.innerHTML=rows.map(row).join('')||'<p class="muted">この条件に該当する銘柄はありません。</p>';document.getElementById('scanner-count').textContent=(signal?signal+'（対象日） · ':'')+rows.length+'社';}
 // Check wall time on resume as mobile browsers suspend timers in the background.
 function elapsed(){return Math.max(0,Math.floor((Date.now()-pending.started)/1000))+'秒経過';}
 function finish(cancel=false){
  if(!pending)return;
  const old=pending;pending=null;clearInterval(old.timer);
  if(cancel&&old.sent)frames.inv?.contentWindow?.postMessage({type:'workspace:scanner-cancel',request:old.request},location.origin);
 }
 function tick(){
  if(!pending)return;
  if(Date.now()>=pending.deadline){
   error=pending.sent?'取得が時間切れになりました。「結果を再取得」を押してください。':'端末の準備が完了していません。設定で認証状態を確認してください。';
   finish(true);draw();return;
  }
  const span=document.getElementById('scanner-elapsed');
  if(span)span.textContent=elapsed();
 }
 function sendPending(){
  const frame=typeof frames==='object'?frames.inv:null;
  if(!frameReady||!pending||pending.sent||!frame?.contentWindow)return;
  pending.sent=true;pending.deadline=Date.now()+120000;
  pending.message=pending.force?'再取得中です。':'最新版を確認中です。';
  frame.contentWindow.postMessage({type:'workspace:scanner-load',request:pending.request,force:pending.force},location.origin);
 }
 function load(force=false){
  if(pending&&!force)return;
  finish(true);clearTimeout(refreshTimer);
  const frame=typeof frames==='object'?frames.inv:null;
  if(!frame?.contentWindow){error='認証付き画面の準備を待って、再取得してください。';draw();return;}
  const started=Date.now();
  pending={request:global.crypto.randomUUID(),force,started,deadline:started+20000,
   message:'端末の認証を確認中です。',timer:setInterval(tick,1000)};
  error='';sendPending();draw();
 }
 global.addEventListener('message',e=>{
  if(e.origin!==location.origin||typeof frames!=='object'||e.source!==frames.inv?.contentWindow)return;
  const m=e.data;
  if(m?.type==='invnote:state'){
   const becameReady=!frameReady;frameReady=true;
   if(pending&&!pending.sent){sendPending();draw();}
   else if(becameReady&&!latest&&visiblePanel())load();
   return;
  }
  if(m?.type==='invnote:locked'){
   frameReady=false;finish(true);latest=null;clearTimeout(refreshTimer);nextCheckAt=0;fromCache=false;
   error='端末の認証を確認してください。';draw();return;
  }
  if(!pending||m?.request!==pending.request)return;
  if(m.type==='workspace:scanner-cache'&&valid(m.data)){
   if(!latest||Date.parse(m.data.updatedAt)>=Date.parse(latest.updatedAt)){latest=m.data;fromCache=true;cacheWarning='';draw();}
   return;
  }
  if(m.type==='workspace:scanner-progress'){pending.message=m.message;draw();return;}
  if(m.type!=='workspace:scanner-result')return;
  const upgradeCache=!pending.force&&m.ok&&m.cached===true&&m.data?.longResistanceRule&&
   (!marketScope(m.data)||m.data.breakFollow?.version!=='break-2-d10-v2'||!m.data.breakFollow?.watchWindow||!m.data.breakChanceRule||Array.isArray(m.data.items)&&
    m.data.items.some(r=>r?.breakChance&&r.breakChance.date===m.data.asOf&&
      (!Object.hasOwn(r.breakChance.finance||{},'tier')||watchTier(r.breakChance)&&!r.breakChance.expectation)));
  finish();
  if(m.ok&&valid(m.data)){
   if(latest&&Date.parse(m.data.updatedAt)<Date.parse(latest.updatedAt))error='受信した結果が古いため、現在の表示を保持しました。';
   else{latest=m.data;fromCache=m.cached===true;nextCheckAt=m.nextCheckAt||0;cacheWarning=m.cacheWarning||'';error='';if(upgradeCache){load(true);return;}scheduleCheck();}
  }else error=m.message||'結果の形式を確認できません。';
  draw();
 });
 function checkDue(){
  if(document.hidden||!visiblePanel())return;
  if(pending){tick();return;}
  // Keep failures visible across redraws and foreground transitions.
  if(!error&&(!latest||Date.now()>=nextCheckAt))load();
 }
 function page(){app.innerHTML='<section id="scanner-view"></section>';draw();queueMicrotask(checkDue);}
 global.document?.addEventListener?.('visibilitychange',checkDue);
 global.addEventListener('pageshow',checkDue);
 global.InvnoteScanner={page,todayAlerts,alertRows,valid,select,stale,assessmentRows,accent,setPreview:d=>{if(!valid(d))throw Error('invalid_scanner_preview');latest=d;draw();}};
 if(typeof module!=='undefined')module.exports={valid,select,stale,qualityHTML,readSort};
})(globalThis);



(function(root){
 'use strict';
 const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
 const stages={hypothesis:'探索仮説',policy:'制度・予算',pilot:'実証・評価',commercial:'商用化・量産',earnings:'利益寄与の検証',paused:'保留',rejected:'反証・終了'};
 const kinds={fact:'資料の記載',hypothesis:'仮説',attributed_forecast:'公表された予定・予測',non_prediction:'確認事項'};
 const list=xs=>'<ul>'+xs.map(x=>'<li>'+esc(x)+'</li>').join('')+'</ul>';
 const link=(url,label)=>{try{const u=new URL(url);if(u.protocol==='https:'&&!u.username&&!u.password)return `<a href="${esc(u.href)}" target="_blank" rel="noopener noreferrer">${esc(label)} ↗</a>`;}catch(e){}return esc(label);};
 const pct=x=>Number.isFinite(x)?(x>0?'+':'')+x.toFixed(1)+'pt':'未判定';
 function card(r,notes,today){
  const due=today>=r.nextReviewOn,status=r.classificationStatus!=='accounted_for'?'分類未完了':due?'見直し待ち':r.researchStatus;
  const m=r.marketObservation;
  return `<article class="foresight-card"><div class="foresight-meta"><span>${esc(stages[r.stage])}</span><span>${esc(status)}</span></div><h2>${esc(r.title)}</h2><p class="foresight-sector">${esc(r.sector)}</p><p class="foresight-thesis">${esc(r.thesis)}</p><p><b>今、調べる理由</b><br>${esc(r.whyNow)}</p><p class="muted">${esc(r.horizon)}<br>確認 ${esc(r.reviewedOn)} · 次回 ${esc(r.nextReviewOn)}</p><details><summary>需要から利益まで・反証・関連企業</summary><h3>確認できた変化</h3>${r.claims.map(c=>`<p><small>${esc(kinds[c.kind])}</small><br>${esc(c.text)} ${c.sourceIds.map(id=>{const s=r.sources.find(x=>x.id===id);return s?link(s.url,s.publisher):'';}).join(' · ')}</p>`).join('')}<h3>需要から利益への仮説</h3>${list(r.chain)}<p><b>供給の制約</b><br>${esc(r.bottleneck)}</p><p><b>利益につながる条件</b><br>${esc(r.earningsGate)}</p><p><b>株価の期待</b><br>${esc(r.expectations)}</p><h3>反証・後退する条件</h3>${list(r.risks)}<h3>次に確認する指標</h3>${r.indicators.map(i=>`<div class="foresight-indicator"><b>${esc(i.metric)}</b><p>進展：${esc(i.positive)}<br>後退：${esc(i.negative)}</p><small>${esc(i.nextCheck)}</small></div>`).join('')}${list(r.nextChecks)}${r.catalystDate?`<p>予定の点検：${esc(r.catalystLabel||r.catalystDate)}${today>=r.catalystDate?' · 実施結果の確認が必要':''}</p>`:''}<h3>関連企業の調査入口</h3><p class="muted">既存研究からの関係候補。採用・受注・増益の確認済みリストではありません。</p>${r.companies.length?r.companies.map(c=>`<div class="foresight-company"><a href="#company/${encodeURIComponent(c.code)}">${esc(c.code)} ${esc(notes[c.code]?.name||'')}</a><p>${esc(c.role)}<br>要確認：${esc(c.check)}</p><small>関連研究 ${esc(c.basisDate)}</small></div>`).join(''):'<p>製品・工程の対応を確認してから企業候補を追加します。</p>'}<h3>市場の補助観測</h3>${m?`<p>${esc(m.title)} · ${esc(m.asOf)}終値<br>TOPIX超過：20営業日 ${pct(m.excess20Pct)} / 60営業日 ${pct(m.excess60Pct)}</p><p class="muted">${esc(m.scope)}</p>`:'<p>対応する価格バスケットは未設定です。</p>'}${r.volumeLeads.length?list(r.volumeLeads.map(v=>v.code+' · '+v.asOf+' · '+v.labels.map(x=>x==='trend20'?'20日出来高増加':'閑散後2日加速').join(' / ')+' · '+({earnings_related:'決算関連',other_event:'他の開示あり',unchecked:'開示確認未完了',no_event_found:'確認範囲内で材料未検出'}[v.eventKind]||'開示の確認が必要')+(v.coverageComplete?'':' · 開示確認に不足あり'))):''}<p class="muted">価格・出来高は調査の補助材料です。需要の成立、買い集め、利益や割安さの証拠にはしません。</p>${r.recentLeads.length?`<h3>未精査の資料候補 ${r.recentLeads.length}件</h3>${leadsHtml(r.recentLeads)}`:''}<h3>出典と確認範囲</h3>${r.sources.map(s=>`<div class="foresight-source">${link(s.url,s.publisher)}<small>公表 ${esc(s.publishedOn)}${s.updatedOn?' · 更新 '+esc(s.updatedOn):''}<br>${s.observedPeriod?'対象 '+esc(s.observedPeriod)+'<br>':''}確認 ${esc(s.checkedOn)} · ${esc(s.readScope)}</small></div>`).join('')}<p class="muted">${esc(r.change)}</p></details></article>`;
 }
 function leadsHtml(rows){return '<ul class="foresight-leads">'+rows.map(x=>`<li>${link(x.sourceUrls[0],x.title)}<small>記事保存 ${esc(x.savedDate)} · 候補検出 ${esc(x.firstSeenOn)} · 未精査・影響未判定</small></li>`).join('')+'</ul>';}
 function eventHtml(data,notes,q,today){
  if(!data)return '';
  const states={pending:'一次確認・深掘り待ち',triaged:'初期確認・深掘り継続',deepened:'調査結果あり',deferred:'資料・続報待ち',dismissed:'見送り',merged:'別記事へ統合'};
  const events=data.events.filter(e=>e.state!=='merged'&&[e.title,...e.companies.flatMap(c=>[c.code,c.name]),...(e.affectedCodes||[])].join(' ').normalize('NFKC').toLocaleLowerCase().includes(q));
  return `<section class="foresight-overview event-discovery"><h2>ニュースから次の需要を先読み</h2><p>出来事 → 必要な対応 → 次の対策・予算 → 関連企業の利益。株価の点灯を待たずに調査課題を作ります。</p><small>抽出 ${esc(data.asOf)} · 表示 ${events.length}件${data.refreshError?' · 更新失敗、前回保存版':''}</small>${events.map(e=>{
   const r=e.review;
   return `<article class="event-research-card"><div class="foresight-meta"><span>${esc(states[e.state])}${r&&today>=r.nextReviewOn?' · 再確認期限':''}</span><span>初回検出 ${esc(e.firstSeenOn)}</span></div><h3>${esc(e.title)}</h3><p class="muted">記事・発表 ${esc(e.newsDate)} · 発生日 ${esc(e.eventDate||'未確認')}<br>${r?'調査確認 '+esc(r.reviewedOn)+' · 次回 '+esc(r.nextReviewOn):'保存記事の言及段階。新規発生・原因・影響は未精査です。'}</p>${r?`<p>${esc(r.summary)}</p>`:''}<details><summary>次の需要・関連企業・深掘り状況</summary><h4>直後から、その先まで</h4>${e.paths.map(p=>`<p><b>${esc(p.stage)}</b><br>${esc(p.question)}</p>`).join('')}<h4>関連企業の調査入口</h4>${e.companies.map(c=>`<p><a href="#company/${encodeURIComponent(c.code)}">${esc(c.code)} ${esc(c.name)}</a> · ${e.affectedCodes.includes(c.code)?'当事者側・受益未確認':'関係候補・採用未確認'}<br>${esc(c.role)}<br><small>既存研究 ${esc(c.basisDate||'未確認')}</small></p>`).join('')||'<p>製品・工程から供給企業を追加探索します。</p>'}${e.affectedCodes.length?`<p>被害・関係側：${e.affectedCodes.map(c=>`<a href="#company/${encodeURIComponent(c)}">${esc(c)} ${esc(notes[c]?.name||'')}</a>`).join(' · ')}。対策を売る企業とは分けて調査します。</p>`:''}<h4>調べること</h4>${list(e.questions)}${r?`<h4>今回の初期確認・調査結果</h4>${[['出来事の確認',r.eventAssessment],['短期の値動き',r.nearTerm],['需要の波及',r.demandPath],['利益になる条件',r.profitConditions],['反証',r.counterevidence],['価格への織り込み',r.priceAssessment]].map(([k,v])=>`<p><b>${esc(k)}</b><br>${esc(v)}</p>`).join('')}${r.companyFindings.map(c=>`<p><b>${esc(c.code)}</b><br>${esc(c.conclusion)}<br>次：${esc(c.next)}</p>`).join('')}<h4>次の深掘り</h4>${list(r.nextChecks)}<h4>確認した資料</h4>${r.sources.map(s=>`<p>${link(s.url,s.title||'出典')}<br><small>確認 ${esc(s.checkedOn)} · ${esc(s.readScope)}</small></p>`).join('')}`:`<h4>検出した記述（未精査）</h4>${list(e.triggerExcerpts)}`}<h4>元記事の資料</h4>${e.sourceUrls.map((u,i)=>link(u,'資料 '+(i+1))).join(' · ')}<p class="muted">抽出・初期確認・個社深掘り・投資評価は別工程です。関連ニュースだけで買い判断や既存採点を変更しません。</p></details></article>`;
  }).join('')||'<p>この検索条件に対応するニュース課題はまだありません。</p>'}<details><summary>先読みの調査経路</summary>${data.playbooks.map(p=>`<h4>${esc(p.title)}</h4>${list(p.paths.map(x=>x.stage+'：'+x.question))}`).join('')}<p>${esc(data.scope)}</p></details></section>`;
 }
 function render(host,data,notes={},query='',today=new Date().toLocaleDateString('sv-SE',{timeZone:'Asia/Tokyo'})){
  if(!data){host.innerHTML='<p class="empty">先行テーマはまだ同期されていません。「設定・同期」で研究データを更新してください。</p>';return 0;}
  const q=query.normalize('NFKC').toLocaleLowerCase();
  const rows=data.entries.filter(r=>[r.title,r.sector,r.thesis,...r.companies.flatMap(c=>[c.code,notes[c.code]?.name,c.role])].join(' ').normalize('NFKC').toLocaleLowerCase().includes(q));
  const unmapped=data.leads.filter(x=>!x.themeIds.length&&x.title.normalize('NFKC').toLocaleLowerCase().includes(q));
  host.innerHTML=`<div class="foresight-overview"><b>社会・技術の変化から、次の調査テーマへ</b><p>並び順は調査の優先度です。新しい資料候補と見直し期限を優先し、既存の採点には加算しません。</p><small>候補抽出 ${esc(data.asOf)} · 保存済みニュースの直近14日を点検</small>${data.refreshError?'<p role="status">候補更新に失敗しました。前回保存版を表示しています。</p>':data.asOf<today?'<p role="status">候補抽出は過去の保存版です。</p>':''}</div>${rows.map(r=>card(r,notes,today)).join('')||'<p class="empty">該当する提案はありません。</p>'}<details class="foresight-overview"><summary>新テーマの発見候補（未精査） ${unmapped.length}件</summary><p>制度・量産・供給制約などの変化を含む保存記事です。一次資料と利益への経路を確認してから提案に追加します。</p>${leadsHtml(unmapped)}</details>`;
  host.innerHTML=eventHtml(data.eventResearch,notes,q,today)+host.innerHTML;
  return rows.length;
 }
 root.InvnoteThemeForesight=Object.freeze({render});
})(globalThis);

;/* US-listed research lives only in the authenticated bundle. No instrument data in this script. */
const usFilters = {metric:'screen', query:'', sector:'', depth:'', scope:'', scroll:0};
function usPending(r){return !!(r.pending?.length||r.live?.split)}
function usFresh(r){return !usPending(r)&&!r.live?.priceError}
const usMeasures = {
 screen:['長期比較','100',r=>r.screen?.score],quality:['株価除外','80',r=>r.screen?.quality],
 business:['企業評価','30',r=>r.axes?.reduce((a,b)=>a+b,0)],long:['12か月','10',r=>r.long],
 short:['3か月','10',r=>r.short],gap:['割安度','%',r=>r.values&&usFresh(r)?(r.values[1]/r.price-1)*100:null],
 depth:['調査度','5',r=>r.depth],date:['最終調査','',r=>Number(r.date.replaceAll('-',''))]
};
function usSorted(rows,metric){
 const value=r=>{
  if(!['date','depth'].includes(metric)&&usPending(r))return null;
  if(['screen','quality'].includes(metric)&&r.screenStale)return null;
  if(metric==='screen'&&r.live?.priceError)return null;
  return usMeasures[metric][2](r);
 };
 const ranked=rows.map(r=>({r,v:value(r)})).sort((a,b)=>
  Number(Number.isFinite(b.v))-Number(Number.isFinite(a.v)) || b.v-a.v || a.r.code.localeCompare(b.r.code,'en'));
 let last,rank;
 ranked.forEach((a,i)=>{if(!Number.isFinite(a.v))return;
  if(a.v!==last){last=a.v;rank=i+1;}a.rank=rank;
 });
 return ranked;
}
const usSectorView={metric:'screen',query:'',scroll:0};
function usSectorGroups(rows,metric){
 const groups=new Map();
 for(const item of usSorted(rows,metric)){
  const name=item.r.sector||'未分類';
  if(!groups.has(name))groups.set(name,{name,members:[],ranked:0});
  const group=groups.get(name),prev=group.members.at(-1);
  if(item.rank){
   group.ranked++;
   item.localRank=prev?.rank===item.rank?prev.localRank:group.ranked;
  }
  group.members.push(item);
 }
 return [...groups.values()].sort((a,b)=>b.members.length-a.members.length||a.name.localeCompare(b.name,'ja'));
}
function usSectorsPage(id,code){
 const u=D.usResearch,view=usSectorView,base='#ranking/us-sectors';
 if(!u?.rows?.length){usResearchPage(null,false,true);return;}
 const groups=()=>usSectorGroups(u.rows,view.metric);
 const routeFor=name=>base+'/'+encodeURIComponent(name);
 const selected=id&&groups().find(g=>encodeURIComponent(g.name)===id);
 if(code&&selected?.members.some(x=>x.r.code===code)){
  usResearchPage(code,false,true);return;
 }
 const back='<a class="sector-back" href="'+base+'">‹ US Sectors に戻る</a>';
 if(id&&!selected){app.innerHTML='<section class="sector-board">'+back+'<p>指定された業種は見つかりません。</p></section>';return;}
 const metrics=['screen','quality','business','long','short','gap','depth'];
 const options=metrics.map(k=>`<option value="${k}" ${view.metric===k?'selected':''}>${usMeasures[k][0]}順</option>`).join('');
 const day=u.daily?.session;
 app.innerHTML=`<section class="sector-board us-sectors">
  ${selected?back:''}
  <div class="sector-head"><h1>${selected?esc(selected.name):'US Sectors'}</h1><small>${day?'米国 '+esc(day)+' 終値':'調査版 '+esc(u.asOf)}</small></div>
  ${selected?'':'<input id="us-sector-search" type="search" aria-label="業種・会社名・ティッカーで検索" placeholder="業種・会社名・ティッカーで検索" autocomplete="off" value="'+esc(view.query)+'">'}
  <div class="us-sector-tools"><p role="status" id="us-sector-status"></p><select id="us-sector-sort" aria-label="業種内の順位の種類">${options}</select></div>
  <div id="us-sector-list"></div>
  <details class="sector-note"><summary>順位と分類の見方</summary>
   <p>米国上場の収録銘柄を、US Stocks と同じ業種に1社ずつ分類しています。業種一覧は収録社数の多い順です。各業種の先頭銘柄は選択した指標で決まり、同点は同順位です。</p>
   <p>業種内順位と米国株全体の順位は検索しても変わりません。未採点や再評価待ちなどで順位が付かない場合は「—」を表示します。調査度は資料の確認状況です。</p>
   <a href="#ranking/us">US Stocks で採点方法を見る →</a>
  </details></section>`;
 const list=document.getElementById('us-sector-list'),status=document.getElementById('us-sector-status');
 function render(){
  const [label,max]=usMeasures[view.metric];
  const score=x=>!x.rank?'—':view.metric==='gap'?(x.v>0?'+':'')+x.v.toFixed(1)+'%':view.metric==='depth'?'★'+x.v:x.v+' / '+max;
  const line=item=>{
   const {r,rank,localRank}=item;
   const company=r.aliases.split(/\s+/)[0]||r.name;
   const caption=rank?'全体 '+rank+'位':usPending(r)?'再評価待ち':r.live?.priceError&&['screen','gap'].includes(view.metric)?'終値確認待ち':'順位なし';
   return `<a class="sector-line sector-stock" href="${routeFor(r.sector||'未分類')}/${encodeURIComponent(r.code)}">
    <b>${localRank?localRank+'位':'—'}</b><span>${esc(company)}<small>${esc(r.code)} · ${caption} · ★${r.depth}</small>${selected?'':'<small>'+esc(r.sector||'未分類')+'</small>'}</span>
    <strong>${score(item)}</strong></a>`;
  };
  const all=groups();
  if(selected){
   const g=all.find(g=>g.name===selected.name);
   status.textContent=g.members.length+'社 · 順位あり '+g.ranked+'社';
   list.innerHTML=`<div class="sector-columns"><span>業種内</span><span>銘柄・全体順位</span><span>${label}</span></div>`+g.members.map(line).join('');
   return;
  }
  const q=directoryKey(view.query);
  const hits=q?all.filter(g=>directoryKey(g.name).includes(q)):[];
  const companies=q?all.flatMap(g=>g.members).filter(({r})=>[directoryKey(r.code),...usDirectoryNames(r)].some(n=>n.includes(q))):[];
  const visible=q?hits:all;
  status.textContent=q?hits.length+'業種 · 銘柄 '+companies.length+'社':all.length+'業種 · '+u.rows.length+'社';
  list.innerHTML=visible.map(g=>{
   const leaders=g.members.filter(x=>x.localRank===1);
   const lead=g.ranked?'首位 '+leaders.slice(0,3).map(x=>x.r.code).join('・')+(leaders.length>3?' ほか'+(leaders.length-3)+'社':''):'順位なし';
   return `<a class="sector-line sector-group" href="${routeFor(g.name)}"><span>${esc(g.name)}<small>${esc(lead)}</small></span>
    <em>${g.members.length}社<small>${g.ranked?'順位あり '+g.ranked+'社':'—'}</small></em></a>`;
  }).join('')+(companies.length?'<div class="sector-columns"><span>業種内</span><span>該当銘柄</span><span>'+label+'</span></div>'+companies.map(line).join(''):'')||'<p class="empty">一致する業種・銘柄がありません。</p>';
 }
 const query=document.getElementById('us-sector-search');
 if(query)query.oninput=()=>{view.query=query.value;view.scroll=0;render()};
 document.getElementById('us-sector-sort').onchange=e=>{view.metric=e.target.value;render()};
 if(!selected)list.onclick=()=>{view.scroll=window.scrollY};
 render();
 if(!selected&&view.scroll)requestAnimationFrame(()=>{if(location.hash===base)window.scrollTo(0,view.scroll)});
}
function usResearchPage(code,fromStocks=false,fromSector=false){
 const u=D.usResearch, f=usFilters, money=v=>Number.isFinite(v)?'$'+v.toLocaleString('en-US',{minimumFractionDigits:2,maximumFractionDigits:2}):'未算定';
 const star=n=>`<span class="us-stars" aria-label="調査充実度 ${n} / 5">${'★'.repeat(n)}<i>${'☆'.repeat(5-n)}</i></span>`;
 const signed=n=>(n>=0?'+':'')+n.toFixed(1)+'%';
 const head=fromSector?'<h2>US Sectors</h2>':'<h2>US Stock Ranking</h2>';
 if(!u?.rows?.length){
  app.innerHTML='<div class="us-panel">'+head+'<p>調査データを未受信</p><p>保存済みの研究を同期すると、ランキングと企業別の分析を表示します。</p><button class="action" id="us-sync">研究データを同期</button></div>';
  app.querySelector('#us-sync').onclick=()=>document.getElementById('workspace-sync')?.click();return;
 }
 const rows=u.rows, link=k=>'#ranking/us/'+encodeURIComponent(k);
 const r=rows.find(x=>x.code===code);
 const basis=['','財務データ・調査の入口','決算の基本を確認','利益の仕組みを検討','個別の価格評価・反証まで確認','調査時点の判断に必要な確認を完了'];
 const label=(key,v)=>`<div><small>${esc(key)}</small><b>${esc(v)}</b></div>`;
 const dateInfo=r=>`最終調査 ${esc(r.date)}　次回決算 ${esc(r.nextDate?r.nextDate+'（米国）':'未確認')}`;
 if(code){
  const back=fromSector&&r?'<a class="us-back" href="#ranking/us-sectors/'+encodeURIComponent(r.sector||'未分類')+'">← '+esc(r.sector||'未分類')+'</a>':
   fromStocks?'<a class="us-back" href="#stocks">← Stocks</a>':'<a class="us-back" href="#ranking/us">← US Stock Ranking</a>';
  if(!r){app.innerHTML=back+'<p>この銘柄の調査は未登録です。</p>';return;}
  const s=r.screen, v=usPending(r)?null:r.values, q=r.forecast;
  const a=r.live, sDate=(s?.factors&&s.liveDay)||s?.basis||'2026-12-30';
  const alert=usPending(r)?(a?.split?'株式分割を確認中':'決算の再評価待ち')+' · 前回評価は順位から除外':a?.priceError?'最新終値を確認できず、前回の株価を表示':a?.finError?'四半期データの再取得待ち':'';
  const metric=k=>usMeasures[k][2](r), rank=k=>{
   const pos=usSorted(rows,k).find(x=>x.r===r);
   return pos?.rank?pos.rank+'位 · '+pos.v+' / '+usMeasures[k][1]:'未採点';
  };
  const factors=(titles,points,limits)=>'<div class="us-bars">'+titles.map((title,i)=>
   `<div><span>${title}</span><meter min="0" max="${limits[i]}" value="${+points[i]}"></meter><b>${+points[i]} / ${limits[i]}</b></div>`).join('')+'</div>';
  const table=lines=>'<div class="us-table"><table>'+lines.map((line,i)=>'<tr>'+line.map(x=>i?'<td>'+esc(x)+'</td>':'<th>'+esc(x)+'</th>').join('')+'</tr>').join('')+'</table></div>';
  function prose(text){
   let result='',grid=[];
   const flush=()=>{if(grid.length)result+=table(grid);grid=[]};
   for(const line of text.split('\n')){
    if(line.startsWith('|')){if(!/^\|[-: |]+$/.test(line))grid.push(line.slice(1,-1).split('|').map(t=>t.trim()));continue;}
    flush();
    result+=line.startsWith('### ')?'<h4>'+esc(line.slice(4))+'</h4>':'<p>'+esc(line)+'</p>';
   }
   flush();return result;
  }
  const num=(n,suffix='')=>Number.isFinite(n)?n.toLocaleString('en-US')+suffix:'—';
  app.innerHTML=`<section class="us-view">${back}
   <div class="us-panel"><div class="us-meta">${esc(r.sector)} · ${esc(r.code)} ${star(r.depth)}</div>
   <h2>${esc(r.name)}</h2><div class="us-meta">${dateInfo(r)}</div>
   ${alert?'<p class="us-call">'+esc(alert)+'</p>':''}
   <div class="us-values">${label('参照株価',money(r.price))}${label('適正株価',money(v?.[1]))}${label('基本価値との差',v&&usFresh(r)?signed(metric('gap')):'未算定')}</div>
   <small>株価基準　${esc(r.priceDate)}</small>
   ${r.valuePending&&!usPending(r)?'<p>適正株価は算定保留　'+esc(r.valuePending)+'</p>':''}
   ${v?`<div class="us-values">${v.map((n,i)=>label(['弱気','基本','強気'][i],money(n))).join('')}</div><small>${esc(r.method)} · 根拠の確かさ ${esc(r.confidence)}。条件別の現在価値。弱気の $0 は継続利益による評価が困難なケースです。</small>`:''}
   ${a?.day?`<small> · <a target="_blank" rel="noopener noreferrer" href="${esc(a.url)}">終値の出典 ↗</a></small>`:''}
   ${a?.end?`<p><b>直近の四半期 · ${esc(a.end)}</b><br>前年同期比　売上等 ${Number.isFinite(a.salesGrowth)?signed(a.salesGrowth):'—'} ／ 純利益 ${Number.isFinite(a.profitGrowth)?signed(a.profitGrowth):'—'}<br><small>前年が赤字・ゼロ、または比較不能なら — · <a href="${esc(a.quarterUrl)}" target="_blank" rel="noopener noreferrer">財務表 ↗</a></small></p>`:''}
   ${a?.firstPass?'<p>'+esc(a.reason)+' · '+esc(a.detected.slice(0,10))+'<br>'+esc(a.firstPass)+'</p>':''}
   <p class="us-call">${usPending(r)?'前回の判断　':''}${esc(r.action||'個別の売買判断は未設定')}</p>
   <div class="us-meta">調査充実度 · ${esc(r.depthDate)}　${basis[r.depth]}</div>
   <p><b>次の確認　</b>${esc(r.task)}</p></div>
   <div class="us-panel"><h3>ランキングと採点根拠</h3>
   <div class="us-values pairs">${label('長期比較',rank('screen'))}${label('企業評価',rank('business'))}${label('3か月',rank('short'))}${label('12か月',rank('long'))}</div>
   ${r.ratingDate?'<small>投資評価日 '+esc(r.ratingDate)+' · 採点時の株価を含む</small>':''}
   ${r.axes?'<h4>企業評価 · 株価を除く6項目</h4>'+factors(['現金創出','財務','利益の質','事業の強さ','成長','資本配分'],r.axes,[5,5,5,5,5,5]):''}
   ${s?.factors?'<h4>長期比較 · '+esc(sDate)+' 終値 '+money(s.price)+'</h4>'+factors(['安定性','収益性','成長','財務','価格'],s.factors,[30,20,20,10,20])+'<small>株価除外 '+rank('quality')+(r.screenStale?' · 前回の財務数値、更新待ち':'')+'</small>':'<p>長期比較の対象外　'+esc(s?.hold||'共通の財務比較に未収録')+'</p>'}
   ${s?.note?'<p>'+esc(s.note)+'</p>':''}</div>
   ${r.reports.map(([title,body],i)=>`<details class="us-panel" ${i===0?'open':''}><summary>${esc(title)}</summary>${prose(body)}</details>`).join('')}
   ${s?`<details class="us-panel" ${r.reports.length?'':'open'}><summary>財務推移と倍率</summary>
   <p>${esc(sDate)} 終値 ${money(s.price)} · 実績PER ${num(s.pe,'倍')} · 株価FCF倍率 ${num(s.pfcf,'倍')}</p>
   ${table([['期末','売上等','増収率','営業利益率','EPS','FCF率'],...s.period.map((p,i)=>[p+(i===0&&s.ttm?' TTM':''),num(s.rev[i]),num(s.growth?.[i],'%'),num(s.op?.[i],'%'),num(s.eps?.[i]),s.sector==='金融'?'—':num(s.fcf?.[i],'%')])])}
   <small>売上等は百万ドル、EPSはドル。TTMは直近12か月。欠測や金融のFCF率は —。</small></details>`:''}
   ${q?`<div class="us-panel"><h3>市場予想 · 初期比較</h3><p>${esc(q.yr)}年${esc(q.month)}月期EPS ${money(q.x)} → 翌期 ${money(q.y)}</p><small>当時の集計 ${esc(q.last)} · 調整値を含む</small></div>`:''}
   <details class="us-panel"><summary>出典・原資料（${r.links.length}）</summary>${r.links.map(([name,url])=>`<a class="us-source" target="_blank" rel="noopener noreferrer" href="${esc(url)}">${esc(name)} ↗</a>`).join('')}</details>${back}
  </section>`;return;
 }
 const options=(entries,key)=>entries.map(([k,n])=>`<option value="${esc(k)}" ${k===key?'selected':''}>${esc(n)}</option>`).join('');
 const sectors=[...new Set(rows.map(t=>t.sector))].sort((a,b)=>a.localeCompare(b,'ja'));
 const n=fn=>rows.filter(fn).length;
 app.innerHTML=`<section class="us-view">
  <div class="us-summary">${head}<small>調査版 ${esc(u.asOf)}</small></div>
  ${u.daily?`<div class="us-meta" id="us-daily"><b>米国 ${esc(u.daily.session)} 終値</b>　${n(t=>!t.live?.priceError)} / ${rows.length}社 · 再評価待ち ${n(usPending)}社<br>確認 ${esc(u.daily.checked.slice(0,16).replace('T',' '))} 日本時間 · 四半期取得 ${n(t=>!t.live?.finError)}社${u.daily.referenceError?' · 取引日を再確認中':''}</div>`:'<small>日次データ未受信 · 参照株価は調査時点</small>'}
  <div class="us-values us-totals">${label('収録',rows.length+'社')}${label('長期比較',n(t=>usFresh(t)&&!t.screenStale&&Number.isFinite(t.screen?.score))+'社')}${label('適正株価',n(t=>t.values&&!usPending(t))+'社')}</div>
  <div class="us-controls"><input type="search" id="us-query" placeholder="会社名・コード" aria-label="米国株を検索" value="${esc(f.query)}">
  <select id="us-metric" aria-label="順位の種類">${options(Object.entries(usMeasures).map(([k,v])=>[k,v[0]+(v[1]&&v[1]!='%'?' / '+v[1]:'')]),f.metric)}</select>
  </div>
  <details class="us-filters" ${f.sector||f.depth||f.scope?'open':''}><summary>業種・調査度・対象で絞り込み<span id="us-active"></span></summary><div class="us-controls">
  <select id="us-sector" aria-label="業種">${options([['','全業種'],...sectors.map(k=>[k,k])],f.sector)}</select>
  <select id="us-depth" aria-label="調査充実度">${options([['','調査度すべて'],...['5','4','3','2','1'].map(k=>[k,'★ '+k+'　'+n(t=>t.depth==k)+'社'])],f.depth)}</select>
  <select id="us-scope" aria-label="対象">${options([['','全銘柄'],['urgent','決算など再評価待ち'],['retry','データ再取得待ち'],['fair','適正株価あり'],['missing','未採点・未算定'],['pending','追加調査'],['report','個別記事あり']],f.scope)}</select></div>
  </details><div class="us-summary"><small id="us-count" role="status"></small><button type="button" id="us-clear">条件を解除</button></div>
  <details class="us-key"><summary>順位・★の見方と基準日</summary>
  <p>米国上場の調査対象にはADRを含みます。長期比較は終値と保存財務による調査優先度。安定性30、収益性20、成長20、財務10、価格20。株価除外は前4項目。価格点は終値に応じて更新し、企業評価は個別調査6項目の30点。3か月・12か月は採点時の株価込みで、直近の個別分析を優先します。</p>
  <p>割安度は基本価値÷参照株価−1。適正株価や記事内の数値は評価時点。財務表の更新と公式発表には時間差があります。新決算・分割の再評価待ちは前回の順位から除きます。検索後も全体順位を維持します。</p>
  <p>${basis.slice(1).map((s,i)=>'★'+(i+1)+' '+s).join('<br>')}</p>
  <p>★は個別調査の進み具合。旧調査の★は評価当時の記録を利用し、財務更新だけでは引き上げません。追加調査は★4以下。★5でも再点検が必要な場合があります。</p></details>
  <div id="us-list"></div></section>`;
 const by=id=>app.querySelector('#us-'+id);
 function paint(){
  const [title,max]=usMeasures[f.metric],q=directoryKey(f.query);
  const list=usSorted(rows,f.metric).filter(({r,rank})=>
   (!f.depth||r.depth==f.depth)&&(!f.sector||r.sector===f.sector)&&
   (!f.scope||({urgent:usPending(r),retry:r.live?.priceError||r.live?.finError,fair:r.values&&!usPending(r),missing:!rank,pending:r.depth<5,report:r.reports.length})[f.scope])&&
   (!q||[directoryKey(r.code),directoryKey(r.sector),...usDirectoryNames(r)].some(n=>n.includes(q))));
  by('count').textContent=title+'順　'+list.length+'社 / 順位あり '+list.filter(t=>t.rank).length+'社';
  const active=[f.sector,f.depth,f.scope].filter(Boolean).length;
  by('active').textContent=active?'（'+active+'件適用）':'';
  by('list').innerHTML=list.map(({r,v,rank})=>{
   const shown=!rank?'未評価':f.metric==='gap'?signed(v):f.metric==='date'?r.date:v+' / '+max;
   const why=!rank&&['screen','quality'].includes(f.metric)?r.screenStale?'財務更新待ち':r.live?.priceError?'終値の再取得待ち':r.screen?.hold||'共通比較に未収録':'';
   const brief=usPending(r)?'再評価待ち':r.live?.priceError?'前回値 · 再取得待ち':r.values?'基本 '+money(r.values[1])+'（'+signed(usMeasures.gap[2](r))+'）':'適正株価 未算定';
   return `<a class="us-entry" href="${link(r.code)}"><span class="us-place">${rank??'—'}</span>
   <span class="us-company"><b>${esc(r.code)}</b> ${star(r.depth)} <span>${esc(r.name)}</span></span>
   <strong>${esc(shown)}</strong>
   <small class="us-line">${esc(r.sector)} · ${esc(r.date)}${r.depthDate!==r.date?'　★ '+esc(r.depthDate):''} ${r.ratingDate&&['short','long'].includes(f.metric)?'評価 '+esc(r.ratingDate):''}</small>
   <small class="us-line">${money(r.price)} · ${brief}</small>
   ${usPending(r)?'<small class="us-line us-why">'+esc(r.live?.split?'株式分割を確認中':r.live?.firstPass)+'</small>':why||r.action?'<small class="us-line us-why">'+esc([why,r.action].filter(Boolean).join(' · '))+'</small>':''}</a>`;
  }).join('')||'<p class="empty">条件に合う銘柄はありません。</p>';
 }
 for(const k of ['query','metric','scope','depth','sector'])by(k).oninput=e=>{f[k]=e.target.value;f.scroll=0;paint()};
 by('clear').onclick=()=>{for(const k of ['query','metric','scope','depth','sector'])by(k).value=f[k]=k==='metric'?'screen':'';f.scroll=0;paint()};
 by('list').onclick=()=>{f.scroll=window.scrollY};paint();
 if(f.scroll)requestAnimationFrame(()=>{if(location.hash==='#ranking/us')window.scrollTo(0,f.scroll)});
}
