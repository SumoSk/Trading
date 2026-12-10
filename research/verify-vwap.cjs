'use strict';
// node research/verify-vwap.cjs [directory of Binance daily kline arrays, 0.json..60.json]
const current=require('../engine/live.js'),old=require('../engine/btc10-v1.cjs');
const start=Date.UTC(2026,3,1),days=61,minute=60000;
function verify(bars){
  if(bars.length!==days*1440||bars.some((b,i)=>b.t!==start+i*minute||!current.valid(b)||!Number.isFinite(b.quote)))throw Error('Incomplete BTCUSDT Futures sample');
  const totals=()=>({win:0,loss:0,tie:0,alwaysHigh:0,alwaysLow:0,maxLoss:0});
  const report={v1:totals(),v2:totals(),checked:0};
  const next={v1:0,v2:0},run={v1:0,v2:0};
  for(let i=31;i+10<bars.length;i++){
    const past=bars.slice(i-31,i),last=past.at(-1),tick=bars[i].o;
    const a=old.assess(past,bars[i].t),b=current.assess(past,bars[i].t);
    let expected='WAIT';
    if(a.evidence && a.evidence.flow!==null){
      const w=past.slice(-30),volume=w.reduce((sum,x)=>sum+x.v,0);
      const vwap=w.reduce((sum,x)=>sum+x.quote,0)/volume;
      const z=(last.c-vwap)/a.evidence.scale;
      if(Math.abs(z)>1.5&&Math.sign(last.c-past.at(-2).c)===-Math.sign(z))expected=z>0?'LOW':'HIGH';
    }
    if(b.action!==expected)throw Error('Mismatch against frozen audit at '+bars[i].t);
    report.checked++;
    for(const [id,api,view] of [['v1',old,a],['v2',current,b]]){
      if(i<next[id]||!api.entryOK(view,last.c,tick))continue;
      next[id]=i+11;const s=report[id],exit=bars[i+10].o,out=api.outcome(view.action,tick,exit);
      s[out]++;if(exit>tick)s.alwaysHigh++;if(exit<tick)s.alwaysLow++;
      if(out==='win')run[id]=0;if(out==='loss')s.maxLoss=Math.max(s.maxLoss,++run[id]);
    }
  }
  return report;
}
module.exports={verify};
if(require.main===module)(async()=>{
  const bars=[];
  for(let d=0;d<days;d++){
    const t=start+d*86400000;
    let raw;
    if(process.argv[2])raw=JSON.parse(require('node:fs').readFileSync(require('node:path').join(process.argv[2],d+'.json'),'utf8'));
    else{
      const response=await fetch('https://fapi.binance.com/fapi/v1/klines?'+new URLSearchParams({symbol:'BTCUSDT',interval:'1m',limit:1440,startTime:t,endTime:t+86400000-1}),{signal:AbortSignal.timeout(20000)});
      if(!response.ok)throw Error('Binance '+response.status);
      raw=await response.json();
    }
    bars.push(...raw.map(current.fromRest));
  }
  console.log(JSON.stringify(verify(bars),null,2));
})().catch(e=>{console.error(e);process.exitCode=1;});
