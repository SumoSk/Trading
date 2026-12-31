// Non-overlapping events by setup and side. Labels unavailable before the last 15m.
'use strict';
const fs=require('node:fs'),F=require('../engine/features'),E=require('../engine/live');
const file=fs.openSync(process.argv[2],'r'),stride=F.names.length+6;
const body=fs.readFileSync(process.argv[3]),b=new Float64Array(body.buffer,body.byteOffset,body.length/8);
const buf=Buffer.alloc(stride*8*4096),profiles={},next={};
let j=0;
outer:for(;;){
 const n=fs.readSync(file,buf);if(!n)break;
 const data=new Float64Array(buf.buffer,buf.byteOffset,n/8);
 for(let i=0;i<data.length;i+=stride){
   const t=data[i];if(t+900000>=Date.UTC(2026,0,1))break outer;
   while(b[j]<t)j+=3;
   if(b[j]!==t)throw Error('Missing candle at '+t);
   const x={};F.names.forEach((name,k)=>x[name]=data[i+1+k]);
   for(const p of E.patterns(x,{o:b[j+1],c:b[j+2]},1,0,0)){
     const key=p.setup+'/'+p.side;
     if(next[key]>t)continue;
     next[key]=t+900000;
     const r=profiles[key]??=F.horizons.map(h=>({h,up:0,down:0,tie:0}));
     r.forEach((v,k)=>{const y=data[i+stride-5+k];v[y>0?'up':y<0?'down':'tie']++;});
   }
 }
}
console.log('globalThis.BehaviorProfiles='+JSON.stringify(profiles)+';');
