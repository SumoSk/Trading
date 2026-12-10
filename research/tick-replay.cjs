'use strict';
const core=require('../engine/btc10-v1.cjs');
const v5=require('../v5-research.js');
// Input: Binance USD-M 1m kline rows and chronological [aggregateId, price, quantity, timeMs, buyerIsMaker] rows.
function replay(raw,ticks,start,end){
  const bars=raw.map(core.fromRest);
  if(ticks.length<2||ticks.some((x,i)=>!Number.isFinite(x[1])||x[1]<=0||!(x[2]>0)||i&&(x[0]!==ticks[i-1][0]+1||x[3]<ticks[i-1][3])))throw Error('Invalid or discontinuous aggregate trades');
  const old=new v5.Observer(),rows=[],tape=[];
  let lastMinute=0,observed=0,previous=null,last=null;
  for(const [id,p,qty,t,maker] of ticks){
    if(t<start||t>=end)continue;
    const tick={id,p,t},boundary=Math.floor(t/core.MINUTE)*core.MINUTE;
    if(last?.result==='pending'){
      const res=core.settle(last,tick,previous);
      if(res)Object.assign(last,res);
    }
    old.settle(t,p);
    const worth=p*qty;
    tape.push({ts:t/1000,notional:worth,signed:maker?-worth:worth});
    if(boundary!==lastMinute){
      lastMinute=boundary;
      const known=bars.filter(b=>b.t+core.MINUTE<=boundary);
      const v=core.assess(known,boundary);
      if(previous&&tick.id===previous.id+1&&t-previous.t<=5000&&t-boundary<=5000&&
         (!last||last.result!=='pending'&&boundary-last.boundary>=11*core.MINUTE)&&core.entryOK(v,known.at(-1)?.c,p)){
        last={direction:v.action,boundary,price:p,time:t,expires:t+core.HORIZON,result:'pending'};
        rows.push(last);
      }
    }
    if(t-observed>=1000){
      observed=t;
      let cut=0;while(cut<tape.length && tape[cut].ts<t/1000-191)cut++;
      if(cut)tape.splice(0,cut);
      const known=bars.filter(b=>b.t+core.MINUTE<=t).slice(-36);
      old.observe({fresh:true,ts:t,price:p,symbol:'BTCUSDT',timeframe:'1m',tape,bars:known.map(b=>({time:b.t/1000,open:b.o,high:b.h,low:b.l,close:b.c,closed:true}))});
    }
    previous=tick;
  }
  return {start:new Date(start).toISOString(),end:new Date(end).toISOString(),trades:ticks.length,
    firstId:ticks[0][0],lastId:ticks.at(-1)[0],newSignals:rows,aris5:old.summary(),
    notes:'Same trades, contiguous IDs. Closed candles assumed observable at minute boundary; exchange publication latency unavailable. V5 observed every >=1s; no synthetic flow. Pending trades censored.'};
}
module.exports={replay};
if(require.main===module){
  const fs=require('node:fs'),input=JSON.parse(fs.readFileSync(process.argv[2],'utf8'));
  console.log(JSON.stringify(replay(input.bars,input.ticks,input.start,input.end),null,2));
}
