const esc=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const pct=v=>v==null?'—':`${v>=0?'+':''}${(v*100).toFixed(2)}%`;
const yen=v=>v==null?'—':Math.round(v).toLocaleString('ja-JP')+'円';
const colors=['#6ca7df','#cc8fd0','#e88d79','#67bd9b','#d9b45c','#a7adb6'];
const finite=v=>typeof v==='number'&&Number.isFinite(v);

export function metrics(data,p,period='all',endIndex=p.points.length-1){
 const points=p.points.slice(0,endIndex+1),last=points.at(-1);if(!last)return null;
 let base=data.config.capital,baseFees=0,baseDate=data.started,startIndex=0,benchBase=data.config.capital;
 if(period!=='all'){
  const target=new Date(last.date+'T00:00:00Z');target.setUTCDate(target.getUTCDate()-Number(period));const day=target.toISOString().slice(0,10);
  const i=points.findLastIndex(x=>x.date<=day);if(i<0)return null;
  base=points[i].nav;baseFees=points[i].fees;baseDate=points[i].date;startIndex=i+1;benchBase=data.benchmark[i]?.nav;
 }
 const rows=points.slice(startIndex);let peak=base,drawdown=0;
 for(const point of rows){peak=Math.max(peak,point.nav);drawdown=Math.min(drawdown,point.nav/peak-1);}
 const bench=data.benchmark[endIndex]?.nav;const ret=last.nav/base-1;
 return {ret,excess:finite(bench)&&finite(benchBase)?ret-(bench/benchBase-1):null,drawdown,
  fees:last.fees-baseFees,baseDate,date:last.date,points:[{date:baseDate,value:100},...rows.map(x=>({date:x.date,value:x.nav/base*100}))],
  trades:p.trades.filter(t=>period==='all'?t.date<=last.date:t.date>baseDate&&t.date<=last.date).length};
}
export function ranking(data,mode,period,endIndex){
 const rows=data.portfolios.filter(p=>p.mode===mode).map(p=>({p,m:metrics(data,p,period,endIndex)}));
 rows.sort((a,b)=>(b.m?.ret??-Infinity)-(a.m?.ret??-Infinity));
 let previous=null,rank=0,eligible=0;
 rows.forEach(r=>{if(!r.m||data.status==='blocked'||r.p.quality_issues?.length){r.rank=null;return;}eligible++;if(previous===null||Math.abs(r.m.ret-previous)>1e-10)rank=eligible;r.rank=rank;previous=r.m.ret;});
 return rows;
}
function chart(rows){
 if(!rows.some(r=>r.m))return '<p class="hint">同じ期間の株価が揃うと推移を表示します。</p>';
 const all=rows.flatMap(r=>r.m?.points||[]).map(p=>p.value),lo=Math.min(100,...all),hi=Math.max(100,...all),range=hi-lo||1;
 const sources=['candidates','rebound','catalysts','canslim','lowpbr','topix'];
 return `<svg viewBox="0 0 600 210" role="img" aria-label="選択期間の開始を100とした資産推移" style="width:100%;height:auto"><text x="0" y="14" fill="currentColor" font-size="12">${hi.toFixed(1)}</text><text x="0" y="192" fill="currentColor" font-size="12">${lo.toFixed(1)}</text>${rows.filter(r=>r.m).map(r=>`<polyline fill="none" stroke="${colors[sources.indexOf(r.p.source)]}" stroke-width="2.5" points="${r.m.points.map((p,i)=>`${42+i/(r.m.points.length-1||1)*545},${185-(p.value-lo)/range*165}`).join(' ')}"/>`).join('')}</svg><p class="hint">${rows.filter(r=>r.m).map(r=>`<span style="color:${colors[sources.indexOf(r.p.source)]};margin-right:12px">● ${esc(r.p.name)}</span>`).join('')}<br>期間始点100 → 最終評価日。営業日ごとの終値評価です。</p>`;
}
export function validate(data){
 if(![1,2].includes(data?.version)||!['waiting','active','blocked'].includes(data.status)||!Array.isArray(data.portfolios)||data.portfolios.length!==(data.version===2?10:8)||!Array.isArray(data.benchmark)||!finite(data.config?.capital)||data.config.capital<=0)throw Error('比較データの形式が違います。');
 for(const p of data.portfolios){if(!Array.isArray(p.points)||p.points.length!==data.benchmark.length||!Array.isArray(p.trades)||!Array.isArray(p.holdings))throw Error('評価日が揃っていません。');p.points.forEach((point,i)=>{if(!finite(point.nav)||point.nav<=0||!finite(point.fees)||point.date!==data.benchmark[i].date||!finite(data.benchmark[i].nav))throw Error('評価値が不正です。');});}
 if(data.benchmark.length&&data.last_date!==data.benchmark.at(-1).date)throw Error("最終価格日が一致しません");
 if(data.status==="active"&&data.expected_date&&data.last_date!==data.expected_date)throw Error("最新共通日の集計が未完了です");
 return data;
}
export async function mount(root){
 root.innerHTML='<p class="hint">比較データを読み込み中…</p>';
 try{
  const response=await fetch('data/strategy-comparison.json?v='+Date.now(),{cache:'no-store'});if(!response.ok)throw Error('比較データを取得できません。');
  const data=validate(await response.json());let mode='weekly',period='30';
  function draw(){
   const rows=ranking(data,mode,period),recent=data.portfolios[0].points.slice(-12),end=data.portfolios[0].points.length;
   const bp={source:'topix',name:'TOPIX',points:data.benchmark.map(x=>({...x,fees:0})),trades:[]};
   const benchmark={p:bp,m:metrics(data,bp,period),rank:null};
   const stale=data.last_date&&(Date.now()-Date.parse(data.last_date+'T00:00:00+09:00'))>10*86400000;
   const subtitle=data.status==='waiting'?'記録済み・開始待ち。記録日の翌日以降の取引日の株価を取得してから、各手法を同じ日に仮想購入します。':data.status==='blocked'?`評価を保留：${data.blocked.date} ${data.blocked.reason} ${data.blocked.codes.join('・')}。順位は表示せず、直前の正常評価までを参考表示します。`:`${data.started}開始 ／ ${data.last_date}まで ${end}営業日の比較`;
   root.innerHTML=`<style>
   #compare .cmp-box{background:var(--sur);border:1px solid var(--line);border-radius:9px;padding:12px;margin:10px 0;overflow-wrap:anywhere}
   #compare .cmp-controls{display:flex;flex-wrap:wrap;gap:8px;align-items:center;margin:10px 0}#compare select{font:inherit;font-size:16px;max-width:100%;padding:5px;background:var(--sur);color:var(--ink);border:1px solid var(--line);border-radius:5px}
   #compare .cmp-table{width:100%;border-collapse:collapse;font-size:12px}#compare th,#compare td{padding:10px 3px;border-bottom:1px solid var(--line);text-align:right;font-variant-numeric:tabular-nums}#compare th:first-child,#compare td:first-child{text-align:left}#compare th{font-size:11px;color:var(--mut);font-weight:500}#compare .cmp-table td:first-child{font-weight:550}
   #compare details{margin:10px 0}#compare summary{cursor:pointer;font-weight:600}#compare ul{padding-left:20px}#compare li{margin:5px 0}#compare h3{font-size:15px;margin:8px 0}
   </style><div class="cmp-box"><h3>手法の成績 · TOPIX比較</h3><p>${esc(subtitle)}</p><p class="hint">最終価格日 ${esc(data.last_date||'未評価')}。5手法を同じ期間で比較する仮想運用です。低PBRは保存済みリストからの事後再計算を含みます。</p>${stale?'<p class="warn-note">評価日が10日以上前です。順位は表示日までの結果で、現在の相場を反映していません。</p>':''}<p class="hint">「どれが強かったか」を比較します。将来の1位の予測や、各戦略本来の売買ルールの検証ではありません。</p></div>
   ${(data.qualityWarnings||[]).map(w=>`<p class="warn-note">${esc(w)}</p>`).join('')}<div class="cmp-controls"><label>方式 <select data-mode><option value="weekly" ${mode==='weekly'?'selected':''}>週次入替</option><option value="fixed" ${mode==='fixed'?'selected':''}>固定保有</option></select></label><label>期間 <select data-period>${[['30','直近1か月'],['90','直近3か月'],['180','直近6か月'],['all','共通開始以来']].map(([v,t])=>`<option value="${v}" ${period===v?'selected':''}>${t}</option>`).join('')}</select></label></div>
   <p class="hint">${mode==='weekly'?'各週の最初の取引日の始値で、前日までに記録した最新リストに均等配分し直します。':'開始時の銘柄・株数を保有し続けます（株式分割・併合のみ反映）。'} 騰落率の高い順。同率は同順位。TOPIX超過は騰落率の差（ポイント）。* は換金制限資産の暫定評価を含む参考順位です。</p>
   <div class="stock-list-scroll"><table class="cmp-table"><thead><tr><th>手法</th><th>騰落率</th><th>TOPIX超過</th><th>最大下落</th></tr></thead><tbody>${[...rows,benchmark].map(r=>`<tr data-compare-source="${r.p.source}"><td>${r.rank?`${r.rank}. `:''}${esc(r.p.name)}${r.p.quality_issues?.length?'（参考値）':''}${Object.keys(r.p.restricted_assets||{}).length?' *':''}</td><td>${pct(r.m?.ret)}</td><td>${r.m?((r.m.excess>=0?'+':'')+(r.m.excess*100).toFixed(2)+'pt'):'—'}</td><td>${pct(r.m?.drawdown)}</td></tr>`).join('')}</tbody></table></div>
   ${!rows.some(r=>r.m)?'<p class="hint">開始待ち、または選択期間に必要な履歴が不足しています。0%の実績や順位は作りません。</p>':`<p class="hint">${rows.find(r=>r.m).m.baseDate}${period==='all'?' 始値':' 終値'} → ${rows.find(r=>r.m).m.date}。入替費用控除後・配当なし。売買回数は売買があった日数で、開始時購入も含みます。</p>`}
   <div class="cmp-box">${chart([...rows,benchmark])}</div><details class="cmp-box"><summary>固定保有と週次入替を並べて比較</summary><p class="hint">同じ選択期間。固定は9月24日の構成を維持。週次とは期間開始時点の構成も異なるため、差のすべてを期間内の入替効果とは呼べません。</p><table class="cmp-table"><thead><tr><th>手法</th><th>固定保有</th><th>週次入替</th></tr></thead><tbody>${data.lists.map(l=>{const fixed=data.portfolios.find(p=>p.source===l.source&&p.mode==='fixed'),weekly=data.portfolios.find(p=>p.source===l.source&&p.mode==='weekly');return `<tr><td>${esc(l.name)}</td><td>${pct(metrics(data,fixed,period)?.ret)}</td><td>${pct(metrics(data,weekly,period)?.ret)}${weekly.quality_issues?.length?' ※':''}</td></tr>`;}).join('')}<tr><td>TOPIX</td><td>${pct(benchmark.m?.ret)}</td><td>${pct(benchmark.m?.ret)}</td></tr></tbody></table><p class="hint">※ BS欠測による集中の影響を含む参考値・順位対象外。個社調査ランキングの運用成績ではありません。</p></details>
   <details class="cmp-box"><summary>順位の推移（直近12評価日）</summary><div class="stock-list-scroll"><table class="cmp-table"><thead><tr><th>評価日</th>${data.lists.map(l=>l.name).map(t=>`<th>${t}</th>`).join('')}</tr></thead><tbody>${recent.map((pt,i)=>{const rs=ranking(data,mode,period,end-recent.length+i);return `<tr><td>${pt.date}</td>${data.lists.map(l=>l.source).map(s=>`<td>${rs.find(r=>r.p.source===s).rank??'—'}</td>`).join('')}</tr>`;}).join('')}</tbody></table></div></details>
   <details class="cmp-box"><summary>記録した候補リスト・仮想保有・入替履歴</summary>${rows.map(({p})=>{const l=data.lists.find(l=>l.source===p.source);return `<details><summary>${esc(p.name)}：${p.points.length?p.holdings.length+'銘柄を仮想保有':'開始待ち'}</summary><p class="hint">最新記録リスト：${l.date}基準・${l.count}銘柄。リストの日付と購入日は別です。</p><p>${(p.points.length?p.holdings:l.members).map(r=>`${esc(r.code)} ${esc(r.name)}${r.weight!==undefined?' '+(r.weight*100).toFixed(1)+'%':''}`).join(' ／ ')||'現金のみ'}</p>${Object.values(p.restricted_assets||{}).map(a=>`<p class="warn-note">${esc(a.code)} ${esc(a.name)}：${yen(a.amount)}（${esc(a.price_date)}最終終値の暫定評価・未入金）。${esc(a.note)}</p>`).join('')}<p class="hint">開始以来の売買金額 ${yen(p.turnover)} ／ 費用 ${yen(p.fees)}</p>${p.trades.map(t=>`<details><summary>${t.date} ${t.initial?'開始時購入':'配分更新'} ／ 費用 ${yen(t.fee)}</summary><p>追加：${esc(t.added.join('・')||'なし')}<br>除外：${esc(t.removed.join('・')||'なし')}<br>継続：${esc(t.continued.join('・')||'なし')}</p></details>`).join('')}
   <details><summary>銘柄別の価格変動による損益寄与（開始以来・費用前）</summary><ul>${p.contributions.map(c=>`<li>${esc(c.code)} ${esc(c.name)}：${yen(c.amount)}</li>`).join('')}</ul><p class="hint">費用は銘柄に配賦せず、上の一覧全体から控除しています。</p></details></details>`;}).join('')}</details>
   <details class="cmp-box"><summary>比較条件・更新方法</summary>${(data.notes||[]).map(n=>`<p>${esc(n)}</p>`).join('')}<p>各一覧に仮想${yen(data.config.capital)}。全銘柄へ同額配分、端株を許す理論上の比較です。上位銘柄の抜粋や実際の発注は行いません。</p><p>売買金額に片道${(data.config.fee*100).toFixed(2)}%の仮の費用を計上（手数料・スリッページの合算仮定）。実際の約定可能性・税・配当・信用取引・金利は反映していません。週次入替は構成が同じでも均等配分へ戻すため、その効果も含みます。</p><p>株式分割・併合は日次係数で株数を補正。欠損・売買停止・上場廃止等で評価できない時は全方式を同じ日で保留し、都合よく銘柄を除外しません。確認済みの上場廃止は最終終値の暫定評価で換金待ち資産に振り替えます。入金確認まで再投資しません。</p><p>対TOPIXは配当なし価格指数との差。最大下落率は選択期間の日次終値ベースです。1・3・6か月は30・90・180日前以前の直近評価日から比較。銘柄数・業種・規模・リスクは各手法で異なります。</p><p>既存の日次価格取得後と候補リスト公開時に更新します。画面の再読込だけで市場データを取得しません。旧4リスト比較の台帳を保持し、低PBRを加えた比較は別の実験IDで保存しています。</p><p class="hint">実験ID：${esc(data.experiment)}<br>元リストの最初の記録：${esc(data.recorded_at)}<br>比較データ生成：${esc(data.generated_at)}</p></details>`;
   root.querySelector('[data-mode]').onchange=e=>{mode=e.target.value;draw();};root.querySelector('[data-period]').onchange=e=>{period=e.target.value;draw();};
  }
  draw();
 }catch(error){root.textContent='戦略比較を読み込めません。'+error.message+' 再読込してください。実際の運用記録は変更していません。';}
}
