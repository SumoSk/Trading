'use strict';
const F=require('../engine/features'),E=require('../engine/live');
const predict=require('../engine/inference')(globalThis.BehaviorModel,F);
const buf=require('node:fs').readFileSync(process.argv[2]);
const a=new Float64Array(buf.buffer,buf.byteOffset,buf.length/8);
const report={},stride=F.names.length+6;
let next=0;
function add(key,d,y,t){
 const r=report[key]??={win:0,loss:0,tie:0,days:{}};
 r[!y?'tie':d===y?'win':'loss']++;
 const day=new Date(t).toISOString().slice(0,10);
 const b=r.days[day]??=[0,0];if(y)b[+(y!==d)]++;
}
for(let i=0;i<a.length;i+=stride){
 const t=a[i],row=Array.from(a.slice(i+1,i+stride-5));
 const x=Object.fromEntries(F.names.map((k,j)=>[k,row[j]]));
 const e={...predict(row),x},p=e.forecasts[3].p,d=p>.5?1:-1,y=a[i+stride-2];
 add('all',d,y,t);
 if(Math.abs(p-.5)>=.06)add('threshold',d,y,t);
 if(E.gate(e)!==E.NEED_LIVE)continue;
 add('beforeLive',d,y,t);add(d===1?'high':'low',d,y,t);
 if(t>=next){add('nonOverlapping',d,y,t);next=t+600000;}
}
for(const r of Object.values(report)){
 const days=Object.values(r.days),n=r.win+r.loss,p=r.win/n;
 const variance=days.reduce((s,[w,l])=>s+(w-p*(w+l))**2,0)/n**2;
 r.accuracy=p;r.dayClusterSE=Math.sqrt(variance);r.payout85=r.win*.85-r.loss;
}
console.log(JSON.stringify(report,null,2));
