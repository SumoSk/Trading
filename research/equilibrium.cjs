'use strict';
// Closed candles only. Freeze level at signal time and use future prices only for labels.
const fs=require('node:fs'),Q=require('../engine/equilibrium');
const file=fs.openSync(process.argv[2],'r'),stride=15;
const buffer=Buffer.alloc(8192*stride*8),next=new Map(),groups={};
let f=[],s=[],last=0;
for(;;){
 const bytes=fs.readSync(file,buffer);if(!bytes)break;
 const a=new Float64Array(buffer.buffer,buffer.byteOffset,bytes/8);
 for(let j=0;j<a.length;j+=stride){
   const t=a[j];
   if(last+60000!==t){f=[];s=[];}last=t;
   const bar=k=>({t,o:a[k],h:a[k+1],l:a[k+2],c:a[k+3],v:a[k+4],quote:a[k+5],buy:a[k+6]});
   f.push(bar(j+1));s.push(bar(j+8));
   const i=f.length-17;
   if(i<44)continue;
   const event=Q.observe(f,i);
   if(!event?.age||event.state==='returned')continue;
   const pair=Q.classify(event,Q.observe(s,i)),key=pair?.key,time=f[i].t+60000;
   if(!key||next.get(key)>time)continue;
   next.set(key,time+15*60000);
   const g=groups[key]??={n:0,up:0,down:0,back:[],hold:[],unresolved:0};
   g.n++;
   const y=f[i+11].o-f[i+1].o;
   if(y>0)g.up++;if(y<0)g.down++;
   let streak=0,resolved=false;
   for(let h=1;h<=15;h++){
     const z=event.side*(f[i+h].c-event.anchor)/event.width;
     streak=z>=1?streak+1:0;
     if(z<=.45||streak>=3){
       g[z<=.45?'back':'hold'].push(h);resolved=true;break;
     }
   }
   if(!resolved)g.unresolved++;
 }
 f=f.slice(-60);s=s.slice(-60);
}
for(const g of Object.values(groups)){
 for(const key of ['back','hold']){
   const times=g[key].sort((a,b)=>a-b);
   g[key]={n:times.length,within10:times.filter(h=>h<=10).length,
      median:times.length?times[Math.floor((times.length-1)/2)]:null};
 }
}
console.log('globalThis.EquilibriumHistory='+JSON.stringify(groups)+';');
