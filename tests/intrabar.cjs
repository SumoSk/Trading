'use strict';
const assert=require('node:assert/strict');
const req=k=>require('../engine/'+k), E=req('live'),R=req('realtime'),P=req('pressure'),A=req('auction');
const t=1800000000000,now=t+30000;let seed=1,r=()=>((seed=seed*16807%2147483647)/2147483647);
let found={},mismatch={};
for(let k=0;k<400;k++){
 let v=95000,basis=(r()-.5)*180,f=[],s=[];
 for(let i=-240;i<=0;i++){
 let o=v,c=v+=(r()-.5)*90+(k%2?1:-1)*6,h=Math.max(o,c)+r()*25,l=Math.min(o,c)-r()*25,vol=20+r()*60,buy=vol*(.2+.6*r()+(k%2?1:-1)*.12),b={t:t+i*60000,o,c,h,l,v:vol,buy,n:Math.round(vol*10),quote:vol*(c+o)/2,_seen:now};
 f.push(b);s.push({...b,o:o+basis,c:c+basis,h:h+basis,l:l+basis,quote:vol*((c+o)/2+basis)});
 }
 let p=new P(),a=new A(),id=0;const direction=k%2?-1:1,delta=10+r()*135;
 for(let i=-65;i<=0;i++)p.trade({a:++id,f:id*8,l:id*8+7,T:now+i*1000,p:v+i*direction*delta/60,q:1,m:i%3===0?direction>0:direction<0});
 const side=d=>Array.from({length:20},(_,j)=>[v+d*(j+1)*.1,1]);
 for(let i=-149;i<=0;i++)p.book({T:now+i*100,b:side(-1),a:side(1)});
 let args={now,tick:{p:v,t:now,id},futures:f,spot:s,fbar:f.pop(),sbar:s.pop(),pressure:p,auction:a,memory:new Map()};
 let z=R.preview(E,args),d=z.action;if(d==='WAIT'||mismatch[d])continue;
 let tick={p:v,t:now+100,id:++id};p.trade({a:id,f:id*8,l:id*8+7,T:tick.t,p:v,q:.1,m:false});
 let c={view:z.view,close:v,boundary:now},next=R.preview(E,{...args,tick,now:tick.t}),res=E.recheck(c,tick,p,a,next);if(!res.ok)continue;
 assert.equal(res.view.evidence.asOf,tick.t);
 assert.equal(res.view.evidence.rolling,true);
 assert.equal(E.recheck(c,tick,p,a,z).ok,false);
 assert.equal(E.recheck(c,{...tick,p:v+1000},p,a,next).ok,false);
 const expires=tick.t+600000;
 assert.equal(E.settle({direction:d,price:v,expires,result:'pending'},{p:v+1,t:expires,id:10000},{t:expires-10,id:9999}).result,d==='HIGH'?'win':'loss');
 found[d]=true;
 assert.deepEqual(R.preview(E,{...args,tick,now:tick.t,sbar:null,spot:null}),next);
 const fresh=R.preview(E,{...args,tick,now:tick.t,fbar:{...args.fbar,_seen:now-6000}});
 assert.equal(fresh.action,'WAIT');
 assert.equal(E.recheck(c,tick,p,a,fresh).ok,false);
 mismatch[d]=true;
 if(mismatch.LOW&&mismatch.HIGH)break;
}
assert.deepEqual(found,{LOW:true,HIGH:true});
assert.deepEqual(mismatch,found);
console.log('Unmocked intrabar model, both directions, stale candidate rejection and settlement passed');
// Millisecond clipping against an independent execution ledger.
const trades=[],pressure=new P(),end=t+30500;
for(let j=-902;j<=0;j++)for(const ms of [100,900]){
 const T=end-500+j*1000+ms;if(T>=end)continue;
 const q=j===-180&&ms===900?100:1,m=ms===100;
 const a=trades.length+1,trade={T,p:95000,q,m,a,f:a*2,l:a*2+1};
 trades.push(trade);pressure.trade(trade);
}
for(const stop of [end,end-100,end-600,end-1000]){
 const snap=pressure.snapshot(stop);
 for(const sec of [15,30,60,180,300,900]){
   const list=trades.filter(r=>r.T>=stop-sec*1000&&r.T<stop);
   const sum=list.reduce((s,r)=>s+r.q,0),net=list.reduce((s,r)=>s+(r.m?-r.q:r.q),0);
   assert.equal(snap.windows[sec].count,list.length);
   assert.ok(Math.abs(snap.windows[sec].flow-net/sum)<1e-12);
   if(sec===60){assert.equal(snap.minute.v,sum);assert.equal(snap.minute.n,2*list.length);}
 }
}
assert.equal(pressure.snapshot(end).windows[180].count,360);
assert.ok(Math.abs(pressure.snapshot(end).windows[180].flow-99/459)<1e-10);
console.log('All six windows match raw trades including the 360-trade regression');
