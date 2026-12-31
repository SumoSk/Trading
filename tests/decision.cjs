'use strict';
const assert=require('node:assert/strict'),E=require('../engine/live'),P=require('../engine/pressure'),A=require('../engine/auction');
const t=Date.UTC(2026,11,31),side=d=>Array.from({length:20},(_,i)=>[100+d*.001*(i+1),1]);
function fixture(d,move=false){
 const pressure=new P();
 for(let i=0;i<60;i++)pressure.trade({T:t-60000+i*1000,a:i,m:d<0,q:1,p:move&&i>=45?101:100});
 for(let i=0;i<150;i++)pressure.book({T:t-15000+i*100,b:side(-1),a:side(1)});
 return pressure;
}
const seg=fixture(1,true).snapshot(t).segments;
assert.ok(Math.abs(seg[0].move-100)<1e-8);
assert.equal(seg[1].move,0);assert.equal(seg[2].move,0);
function input(d,live){
 const forecasts=[1,3,5,10,15].map(h=>({h,p:.5-.01*d,up:d>0?47:17,down:d>0?17:47}));
 const x={r1:0,r15:.5*d,r60:.5*d,r240:0,volRatio:1,spotFlow3:.2*d,spot1:.3*d,basisChange:0};
 return {live,x,close:100,scale:1,forecasts,distance:3,patterns:[{setup:'absorption',d,side:d>0?'HIGH':'LOW',stop:100-d}],
   liquidity:{volumeNodes:[{price:100-.5*d}]}};
}
for(const d of [1,-1]){
 const pressure=fixture(d),live=pressure.snapshot(t),action=d>0?'HIGH':'LOW';
 const v=E.evaluate(input(d,live),t);
 assert.equal(v.action,action,v.reason);
 assert.equal(v.evidence.decision.source,'behavior');
 const flat=input(d,live);flat.liquidity.volumeNodes=[];
 assert.equal(E.evaluate(flat,t).action,'WAIT');
 const noMatch=input(d,live);noMatch.distance=8;
 assert.equal(E.evaluate(noMatch,t).action,'WAIT');
 const none=input(d,live);none.patterns=[];
 assert.equal(E.evaluate(none,t).action,'WAIT');
 const high=input(d,live);high.forecasts.forEach(r=>r.p=.5+.12*d);
 const base=E.evaluate(high,t);assert.equal(base.action,action);
 const candidate={boundary:t,close:100,view:base},auction=new A();
 for(let i=0;i<=3;i++){
   const time=t+i*1000,id=60+i;
   pressure.trade({T:time,a:id,m:i?d>0:d<0,q:i?100:1,p:100});
   pressure.book({T:time,b:side(-1),a:side(1)});
   const result=E.recheck(candidate,{id,t:time,p:100},pressure,auction);
   if(!i)assert.ok(result.ok,result.reason);
   if(i===3){assert.equal(result.ok,false);assert.match(result.reason,/แรงซื้อขาย/);}
 }
 for(const setup of ['momentum','pullback','failed-breakout','absorption']){
   const e=input(d,live);e.patterns[0].setup=setup;
   if(setup==='momentum'||setup==='pullback'){e.patterns[0].d=-d;e.patterns[0].side=d>0?'LOW':'HIGH';}
   const r=E.evaluate(e,t);
   assert.equal(r.evidence.decision.cases[0].curve.length,5);
   assert.equal(r.action,action,setup+' '+r.reason);
 }
}
console.log('Live recheck, cohort boundaries, both behavior directions and eight historical profiles passed');
const {balance}=require('../engine/decision');
const candle=c=>({c,h:c+.1,l:c-.1,v:2,quote:c*2});
const old=Array.from({length:30},()=>candle(100));
for(const d of [1,-1]){
 const recent=Array.from({length:5},()=>candle(100+d*2));
 const shift=balance([...old,...recent],1);
 assert.equal(shift.state,'shift');assert.equal(shift.d,d);
 recent[4]=candle(100);
 const back=balance([...old,...recent],1);
 assert.equal(back.state,'return');assert.equal(back.d,-d);
}
