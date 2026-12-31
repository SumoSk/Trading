'use strict';
// Reproduce the candle-only stages. Deliberately stop before depth, trades and OI.
const fs=require('node:fs'),F=require('../engine/features'),E=require('../engine/live');
const predictor=require('../engine/inference')(globalThis.BehaviorModel,F);
const report={};
const bodyMap=new Map();const z=fs.readFileSync(process.argv[3]);const v=new Float64Array(z.buffer,z.byteOffset,z.length/8);for(let i=0;i<v.length;i+=3)bodyMap.set(v[i],{o:v[i+1],c:v[i+2]});
function add(key,d,y,t){
 const r=report[key]??={win:0,loss:0,tie:0,days:{}};
 const label=y===0?'tie':d===y?'win':'loss';
 r[label]++;
 const day=new Date(t).toISOString().slice(0,10);
 const a=r.days[day]??=[0,0];if(y)a[+(d!==y)]++;
}
const stride=F.names.length+6;
let next=0;
const file=fs.openSync(process.argv[2],'r'),size=fs.fstatSync(file).size;
const rows=Buffer.alloc(stride*8*4096);
for(let pos=0;pos<size;pos+=rows.length){
 const len=fs.readSync(file,rows,0,rows.length,pos);
 const data=new Float64Array(rows.buffer,rows.byteOffset,len/8);
 for(let i=0;i<data.length;i+=stride){
   const t=data[i];if(t<Date.UTC(2026,3,1))continue;
   const a=Array.from(data.slice(i+1,i+stride-5));
   const x=Object.fromEntries(F.names.map((k,j)=>[k,a[j]]));
   // All entry stops are unused in this candle-only replay. Body sign reconstructed
   // from raw bar prices saved by the extractor in a sidecar when supplied.
   const body=bodyMap.get(t);
   if(body===undefined)throw Error('Missing OHLC');
   const patterns=E.patterns(x,body,1,0,0);
   if(!patterns.length)continue;
   const p=patterns[0],y=data[i+stride-2];
   add('patterns',p.d,y,t);
   const e={...predictor(a),x,patterns};
   if(E.shadowGate(e)!==E.NEED_LIVE)continue;
   add('candleFilters',p.d,y,t);add(p.setup,p.d,y,t);
   if(t>=next){add('nonOverlapping',p.d,y,t);next=t+600000;}
 }
}
for(const r of Object.values(report)){
 const days=Object.values(r.days),n=r.win+r.loss,p=r.win/n;
 const variance=days.reduce((s,[w,l])=>s+(w-p*(w+l))**2,0)/n**2;
 r.tradingDays=days.length;r.accuracy=p;r.dayClusterSE=Math.sqrt(variance);delete r.days;
}
console.log(JSON.stringify(report,null,2));
