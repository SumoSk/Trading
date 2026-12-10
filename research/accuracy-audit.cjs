'use strict';
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const core = require('../engine/btc10-v1.cjs');
const start = Date.parse((process.argv[3] || '2026-09-10')+'T00:00:00Z');
const day = 1440, minute = 60000, days = 90;
const hold = 60 * day;
const windowStart = 30 * day;
const ids = ['btc10','reverse','noFlow','setupOnly','vwapFade','failedBreak','logistic'];
const clip = x => Math.max(-6, Math.min(6,x));
const round = x => Number(x.toFixed(6));
const dir = v => v==='HIGH'?1:v==='LOW'?-1:0;
async function readBars(dirName) {
  const result=[], hash=crypto.createHash('sha256');
  for(let d=0;d<days;d++){
    const t=start+d*day*minute;
    let raw;
    if(dirName)raw=JSON.parse(fs.readFileSync(path.join(dirName,d+'.json'),'utf8'));
    else {
      const url=new URL('https://fapi.binance.com/fapi/v1/klines');
      url.search=new URLSearchParams({symbol:'BTCUSDT',interval:'1m',startTime:t,endTime:t+day*minute-1,limit:day});
      const response=await fetch(url,{signal:AbortSignal.timeout(20000)});
      if(!response.ok)throw Error('Binance '+response.status+' '+new Date(t).toISOString());
      raw=await response.json();
    }
    if(raw.length!==day)throw Error('Missing daily rows: '+d);
    raw.forEach((r,i)=>{
      const b=core.fromRest(r); b.quote=+r[7];
      if(b.t!==t+i*minute||+r[6]!==b.t+minute-1||!core.valid(b)||!Number.isFinite(b.quote)||b.quote<0)throw Error('Invalid row '+r[0]);
      hash.update(JSON.stringify([b.t,b.o,b.h,b.l,b.c,b.v,b.buy,b.quote])+'\n');result.push(b);
    });
  }
  return {bars:result,checksum:hash.digest('hex')};
}
function features(bars,i){
  const w=bars.slice(i-core.WINDOW,i);
  const view=core.assess(w,bars[i].t),e=view.evidence;
  if(!e || e.flow===null)return null;
  const b=w.at(-1),p=w.at(-2),p2=w.at(-3),sign=Math.sign(e.move);
  const zone=w.slice(-9,-1),hi=Math.max(...zone.map(x=>x.h)),lo=Math.min(...zone.map(x=>x.l));
  const broken=b.c>hi?1:b.c<lo?-1:0;
  const reclaim=sign && sign*(p.c-p2.c)<0 && sign*(b.c-p2.c)>0;
  const twoSided=b.h>hi&&b.l<lo;
  const failed=twoSided?0:b.h>hi&&b.c<=hi&&b.c>=lo?-1:b.l<lo&&b.c>=lo&&b.c<=hi?1:0;
  const last30=w.slice(-30),volume=last30.reduce((s,x)=>s+x.v,0);
  if(!(volume>0))return null;
  const vwap=last30.reduce((s,x)=>s+x.quote,0)/volume;
  const z=(b.c-vwap)/e.scale, ret3=(b.c-w.at(-4).c)/e.scale;
  const relVol=b.v/(volume/30);
  const ranges=w.slice(-5).map((q,k)=>Math.max(q.h-q.l,Math.abs(q.c-w[w.length-6+k].c)));
  const x=[e.move/e.scale,ret3,e.flow,z,sign*e.efficiency,Math.log1p(relVol),ranges.reduce((a,c)=>a+c,0)/(5*e.scale),e.flow*relVol].map(clip);
  const allowed=Math.abs(bars[i].o-b.c)<=.25*e.scale;
  const trend=view.regime==='trend', shape=broken===sign||reclaim;
  return {action:core.entryOK(view,b.c,bars[i].o)?dir(view.action):0,
    noFlow:allowed&&trend&&shape?sign:0,
    setupOnly:allowed&&view.regime!=='shock'&&shape?sign:0,
    vwapFade:allowed&&Math.abs(z)>1.5&&Math.sign(b.c-p.c)===-Math.sign(z)?-Math.sign(z):0,
    failedBreak:allowed?failed:0,allowed,x,setup:view.setup,flowAligned:sign*e.flow>=.05,
    momentum:Math.sign(b.c-w.at(-11).c)||1};
}
// Fit on non-overlapping, already matured observations. Scaling is fitted on that training window alone.
function logistic(f,bars,stop) {
  const train=[];
  for(let i=Math.max(core.WINDOW,stop-30*day);i+10<stop;i+=11){
    const y=Math.sign(bars[i+10].o-bars[i].o);
    if(f[i]&&y)train.push({x:f[i].x,y:y>0?1:0});
  }
  const n=train.length,k=8,mean=Array(k).fill(0),sd=Array(k).fill(0);
  for(const t of train)for(let j=0;j<k;j++)mean[j]+=t.x[j]/n;
  for(const t of train)for(let j=0;j<k;j++)sd[j]+=(t.x[j]-mean[j])**2/n;
  for(let j=0;j<k;j++)sd[j]=Math.sqrt(sd[j])||1;
  const scaled=x=>x.map((v,j)=>(v-mean[j])/sd[j]);
  for(const t of train)t.x=scaled(t.x);
  const beta=Array(k).fill(0);let intercept=0;
  const score=x=>{let s=intercept;for(let j=0;j<k;j++)s+=beta[j]*x[j];return 1/(1+Math.exp(-s));};
  for(let epoch=0;epoch<45;epoch++){
    const grad=Array(k).fill(0);let bias=0;
    for(const t of train){const error=score(t.x)-t.y;bias+=error;for(let j=0;j<k;j++)grad[j]+=error*t.x[j];}
    intercept-=.35*bias/n;
    for(let j=0;j<k;j++)beta[j]-=.35*(grad[j]/n+.10*beta[j]);
  }
  return x=>score(scaled(x));
}
function summarize(rows,firstDay,numDays){
  let w=0,l=0,t=0,run=0,maxLoss=0;
  const daily=Array.from({length:numDays},()=>[0,0,0]);
  for(const r of rows){
    const d=daily[Math.floor(r.i/day)-firstDay];
    if(r.out>0){w++;run=0;d[0]++;}else if(r.out<0){l++;d[1]++;maxLoss=Math.max(maxLoss,++run);}else{t++;d[2]++;}
  }
  let seed=90210;const random=()=>{seed=(1664525*seed+1013904223)>>>0;return seed/4294967296;};
  const rates=[];
  for(let k=0;k<2500;k++){
    let a=0,b=0;
    for(let n=0;n<numDays;n+=3){const offset=Math.floor(random()*numDays);
      for(let j=0;j<Math.min(3,numDays-n);j++){const d=daily[(offset+j)%numDays];a+=d[0];b+=d[1];}}
    if(a+b)rates.push(a/(a+b));
  }
  rates.sort((a,b)=>a-b);
  return {n:rows.length,w,l,t,hit:w+l?round(w/(w+l)):null,ci95:rates.length?[rates[Math.floor(.025*rates.length)],rates[Math.min(rates.length-1,Math.floor(.975*rates.length))]].map(round):null,maxLoss,net85:round(.85*w-l)};
}
async function main(){
  const {bars,checksum}=await readBars(process.argv[2]);
  const f=Array(bars.length).fill(null);
  for(let i=core.WINDOW;i<bars.length;i++)f[i]=features(bars,i);
  const rows=Object.fromEntries(ids.map(id=>[id,[]])),next={},grid=[],noFlowComponents={pass:[],fail:[]};
  let model;
  for(let i=windowStart;i+10<bars.length;i++){
    if(i%day===0)model=logistic(f,bars,i);
    if(i<hold&&i+10>=hold)continue; // Purge outcomes crossing the selection cutoff.
    if(!f[i])continue;
    const q=f[i],y=Math.sign(bars[i+10].o-bars[i].o);
    if((i-windowStart)%11===0)grid.push({i,out:y*q.momentum});
    const s=model(q.x),actions={btc10:q.action,reverse:-q.action,noFlow:q.noFlow,setupOnly:q.setupOnly,
      vwapFade:q.vwapFade,failedBreak:q.failedBreak,logistic:q.allowed?(s>=.56?1:s<=.44?-1:0):0};
    for(const id of ids){
      const d=actions[id];if(!d||i<(next[id]||0))continue;
      next[id]=i+11;const row={i,out:y*d,d,y,momentum:q.momentum,setup:q.setup};
      rows[id].push(row);
      if(id==='noFlow')noFlowComponents[q.flowAligned?'pass':'fail'].push(row);
    }
  }
  const split=(rows,d)=>rows.filter(r=>d===30?r.i<hold:r.i>=hold);
  const part=(rows,d)=>summarize(split(rows,d),d,30);
  const audits={};
  function diagnostics(data,firstDay,numDays){
    const selected=data.filter(r=>r.i>=firstDay*day&&r.i<(firstDay+numDays)*day);
    const endIndex=(firstDay+numDays)*day;
    const sub=r=>summarize(r,firstDay,numDays);
    return {performance:sub(selected),
      high:sub(selected.filter(r=>r.d===1)),low:sub(selected.filter(r=>r.d===-1)),
      sameTimeHigh:sub(selected.map(r=>({...r,out:r.y}))),
      sameTimeLow:sub(selected.map(r=>({...r,out:-r.y}))),
      sameTimeMomentum:sub(selected.map(r=>({...r,out:r.y*r.momentum}))),
      oneMinuteLate:sub(selected.filter(r=>r.i+11<endIndex).map(r=>({...r,out:r.d*Math.sign(bars[r.i+11].o-bars[r.i+1].o)})))};
  }
  for(const [key,data] of Object.entries({btc10:rows.btc10,logistic:rows.logistic,vwapFade:rows.vwapFade})){
    audits[key]={holdout:diagnostics(data,60,30),allWalkForward:diagnostics(data,30,60)};
  }
  const periods={};
  for(const d of [30,60]){
    const models={};for(const id of ids)models[id]=part(rows[id],d);
    const subsets={};
    for(const [key,filter] of Object.entries({HIGH:r=>r.d>0,LOW:r=>r.d<0,breakout:r=>r.setup==='breakout',reclaim:r=>r.setup==='reclaim'}))subsets[key]=part(rows.btc10.filter(filter),d);
    const matched={};for(const [id,direction] of Object.entries({high:r=>1,low:r=>-1,momentum:r=>r.momentum}))matched[id]=part(rows.btc10.map(r=>({...r,out:r.y*direction(r)})),d);
    const blocks=Array.from({length:6},(_,j)=>summarize(split(rows.btc10,d).filter(r=>Math.floor(r.i/day)>=d+j*5&&Math.floor(r.i/day)<d+(j+1)*5),d+j*5,5));
    periods[d===30?'development':'holdout']={models,subsets,matched,gridMomentum:part(grid,d),flowAblation:{pass:part(noFlowComponents.pass,d),fail:part(noFlowComponents.fail,d)},fiveDayBlocks:blocks};
  }
  const winner=ids.filter(id=>id!=='btc10'&&periods.development.models[id].n>=150).sort((a,b)=>periods.development.models[b].hit-periods.development.models[a].hit)[0];
  console.log(JSON.stringify({version:core.VERSION,market:'Binance USD-M BTCUSDT perpetual',start:new Date(start).toISOString(),endExclusive:new Date(start+days*day*minute).toISOString(),candles:bars.length,inputSHA256:checksum,calibrationDays:30,developmentStart:new Date(start+windowStart*minute).toISOString().slice(0,10),holdoutStart:new Date(start+hold*minute).toISOString().slice(0,10),selectedOnDevelopment:winner,audits,periods},null,2));
}
main().catch(e=>{console.error(e);process.exitCode=1;});
