'use strict';
const core = require('../engine/btc10-v1.cjs');
const dates = ["2025-01-15","2025-03-15","2025-05-15","2025-07-15","2025-09-15","2025-11-15","2026-01-15","2026-03-15"];
const DAY = 86400000;
function stats(rows) {
  let win=0, loss=0, tie=0, streak=0, maxLoss=0;
  for (const r of rows) {
    if (r.result==='win') {win++; streak=0;}
    if (r.result==='loss') {loss++; maxLoss=Math.max(maxLoss,++streak);}
    if (r.result==='tie') tie++;
  }
  const total=win+loss+tie;
  return {total,win,loss,tie,rate:win+loss?win/(win+loss):null,maxLoss,
    unitsAt80:.8*win-loss,unitsAt85:.85*win-loss,unitsAt90:.9*win-loss};
}
function fold(raw) {
  const bars=raw.map(core.fromRest);
  if (bars.length!==5760 || bars.some((b,i)=>!core.valid(b)||(i&&b.t!==bars[i-1].t+core.MINUTE))) throw Error('Incomplete four-day fold');
  // Only day 1 trains the majority baseline. Every calibration outcome expires before day 2.
  let balance=0;
  for(let i=0;i+10<1440;i+=11) balance+=Math.sign(bars[i+10].o-bars[i].o);
  const majority=balance>=0?'HIGH':'LOW', rows=[], allMajority=[], matchedMajority=[], matchedMomentum=[], allMomentum=[];
  const exposure={}, waits={}; let next=0;
  function record(i,direction,extra={}) {
    return {time:bars[i].t,direction,result:core.outcome(direction,bars[i].o,bars[i+10].o),...extra};
  }
  for(let i=1440;i+10<bars.length;i++) {
    const view=core.assess(bars.slice(i-core.WINDOW,i),bars[i].t);
    const momentum=bars[i-1].c>=bars[i-11].c?'HIGH':'LOW';
    if ((i-1440)%11===0) {allMajority.push(record(i,majority));allMomentum.push(record(i,momentum));}
    exposure[view.regime]=(exposure[view.regime]||0)+1;
    if (i<next || !core.entryOK(view,bars[i-1].c,bars[i].o)) {
      const key=i<next?'pending':view.regime;
      waits[key]=(waits[key]||0)+1; continue;
    }
    rows.push(record(i,view.action,{regime:view.regime,setup:view.setup}));
    matchedMajority.push(record(i,majority)); matchedMomentum.push(record(i,momentum));
    next=i+11;
  }
  return {rows,allMajority,allMomentum,matchedMajority,matchedMomentum,exposure,waits};
}
function report(folds) {
  const result={version:core.VERSION,source:'Binance USDⓈ-M BTCUSDT 1m futures klines',dates,
    method:'First day calibration for majority baseline, next three days OOS. Frozen candidate. Next-open to open +10m proxy. 11-minute spacing. Payout is net on wins, ties refunded.',
    candles:folds.length*5760,folds:[],groups:{},models:{}};
  for (const key of ['rows','allMajority','allMomentum','matchedMajority','matchedMomentum']) {
    const combined=folds.flatMap(f=>f[key]);
    result.models[key]={...stats(combined),maxLoss:Math.max(...folds.map(f=>stats(f[key]).maxLoss))};
  }
  const names=['HIGH','LOW','breakout','reclaim','trend','range','shock','unready'];
  for (const name of names) {
    const byFold=folds.map(f=>f.rows.filter(r=>[r.direction,r.setup,r.regime].includes(name)));
    result.groups[name]={...stats(byFold.flat()),maxLoss:Math.max(...byFold.map(r=>stats(r).maxLoss))};
  }
  result.folds=folds.map((f,i)=>({start:dates[i],candidate:stats(f.rows),baseline:stats(f.matchedMajority),exposure:f.exposure,waits:f.waits}));
  return result;
}
module.exports={fold,report,stats,dates};
if (require.main===module) (async()=>{
  const folds=[];
  for(const date of dates) {
    const raw=[];
    for(let i=0;i<4;i++) {
      const start=Date.parse(date)+i*DAY;
      const url=new URL('https://fapi.binance.com/fapi/v1/klines');
      url.search=new URLSearchParams({symbol:'BTCUSDT',interval:'1m',startTime:start,endTime:start+DAY-1,limit:1440});
      const response=await fetch(url,{signal:AbortSignal.timeout(20000)});
      if(!response.ok) throw Error('Binance '+response.status);
      raw.push(...await response.json());
    }
    folds.push(fold(raw));
  }
  console.log(JSON.stringify(report(folds),null,2));
})().catch(e=>{console.error(e.message);process.exitCode=1;});
