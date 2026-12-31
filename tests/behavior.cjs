'use strict';
const assert=require('node:assert/strict'),F=require('../engine/features'),E=require('../engine/live');
const P=require('../engine/pressure'), {x,expected}=require('./parity.json');
const predict=require('../engine/inference')(BehaviorModel,F);
x.forEach((row,i)=>predict(row).forecasts.forEach(({p},j)=>assert.ok(Math.abs(p-expected[i][j])<1e-9)));
const t=Date.UTC(2026,11,31),bars=Array.from({length:241},(_,i)=>({
 t:t-(241-i)*60000,o:100,h:102,l:99,c:101,v:10,n:20,buy:6}));
assert.equal(E.assess(bars,t).action,'WAIT');
assert.equal(E.assess(bars,t,bars.slice(1)).regime,'unready');
const bad=bars.slice();bad[3]=bad[2];assert.equal(E.assess(bad,t,bars).regime,'unready');
const pressure=new P();
for(let i=0;i<900;i++)pressure.trade({a:i,T:t-900000+i*1000,p:100,q:1,m:i%2===0});
const side=d=>Array.from({length:20},(_,i)=>[100+d*.001*(1+i),4]);
for(let i=0;i<150;i++){
 const a=side(1);a[0][1]=i%2?8:6;
 pressure.book({T:t-15000+i*100,b:side(-1),a});
}
pressure.interest(t-310000,100);pressure.interest(t-10000,101);
pressure.liquidation({T:t-10000,z:'3',ap:'100',S:'SELL'});
const live=pressure.snapshot(t);
assert.equal(live.windows[900].count,900);assert.equal(live.windows[60].flow,0);
assert.equal(live.liqNet,-300);assert.ok(Math.abs(live.oi-1)<1e-10);
assert.ok(live.book.askAdd>0&&live.book.askRemove>0);
assert.equal(pressure.snapshot(t+5000).book,null);
assert.equal(E.assess(bars,t,bars,live).evidence.forecasts.length,5);
const e={live,close:100,scale:1,x:{r1:0,volRatio:1},forecasts:[1,3,5,10,15].map(h=>({p:.6,h}))};
live.book.askWall.persistence=0;
assert.equal(E.gate(e),null);
assert.equal(E.gate({...e,live:null}),E.NEED_LIVE);
e.forecasts[3].p=.53;assert.ok(E.gate(e).includes('56%'));
e.forecasts[3].p=.4;e.forecasts[2].p=.4;e.forecasts[4].p=.4;
assert.equal(E.gate(e),null);
pressure.trade({a:902,T:t+20,p:100,q:1,m:false});
assert.equal(pressure.snapshot(t+1000).windows[60],undefined);
const row={direction:'HIGH',price:101,expires:t,result:'pending'};
assert.equal(E.settle(row,{id:2,t,p:100},{id:1,t:t-1}).result,'loss');
assert.equal(E.settle(row,{id:3,t,p:102},{id:1,t:t-1}).result,'missing');
assert.equal(E.settle(row,{id:2,t,p:101},{id:1,t:t-1}).result,'tie');
assert.equal(E.settle(row,{id:2,t,p:102},{id:1,t:t-1}).result,'win');
assert.equal(E.entryOK({action:'HIGH',stop:99,evidence:{scale:1}},100,101),false);
for(const d of [1,-1]){
 const side=d>0?'HIGH':'LOW';
 const base={r60:d,r15:d,r5:d,flow1:.2*d,pressureShift:.3*d,r1:.25*d,
   spot1:d,spot5:d,upperWick:.3,lowerWick:.3,volumeRatio:2,impact:d};
 for(const [setup,extra] of Object.entries({
   momentum:{r3:d,flow3:d},'failed-breakout':{lowBreak:1,lowerGap:1,highBreak:1,upperGap:1},
   pullback:{r3:-.3*d},absorption:{r3:.1,flow3:-.2*d}
 })){
  assert.ok(E.patterns({...base,...extra},{c:100+d,o:100,h:102,l:98},1,101,99).some(p=>p.side===side&&p.setup===setup),setup);
 }
}
console.log('Passed: 25 Python/JS predictions, alignment, live pressure, eight setups, gates and settlement');
const wall=new P();
for(let i=0;i<150;i++){
 const a=side(1);a[0][1]=i%2?8:6;
 wall.book({T:t-15000+i*100,b:side(-1),a});
}
wall.trade({T:t-500,a:1,q:3,p:100.001,m:false});
const snapshot=wall.snapshot(t);
assert.equal(snapshot.book.askWall.executed,3);
assert.equal(snapshot.book.bidWall.executed,0);
assert.ok(snapshot.book.askWall.refills>2);
assert.equal(E.gate({...e,forecasts:e.forecasts.map(r=>({...r,p:.60})),live:{...live,book:snapshot.book}}).includes('กำแพง'),true);
const C=require('../engine/context');
const context=C.analyze({...e,live,scale:1,close:100,x:{r15:.3,r60:.4,spotFlow3:.1,basisChange:.1,volRatio:1}});
assert.equal(context.segments.length,6);
assert.equal(context.segments.reduce((sum,r)=>sum+r.total,0),live.windows[900].total);
assert.equal(context.vector.length,17);
const memory=new Map();
for(let j=0;j<=70;j++)memory.set(j,{t:t-j*900000,v:context.vector,labels:[0,1,1,-1,1]});
const matched=C.compare(context,memory,t);
assert.equal(matched.count,69);assert.equal(matched.veto,-1);assert.equal(matched.profile[3].down,69);
assert.equal(C.decay([.7,.6,.51,.56,.48].map(p=>({p}))).halfBy,3);
const Auction=require('../engine/auction');
for(const d of [1,-1]){
 const a=new Auction(),level=d>0?102:99;
 a.levels(bars);
 const send=(id,move,side=d)=>a.trade({t:t+id*1000,p:level+move*d,q:.5,id,m:side<0});
 for(let i=0;i<7;i++)send(i,.4);
 assert.equal(a.at(t+5500).phase,'absorbing');
 send(7,1.1);assert.equal(a.at(t+7500).d,d);
 for(let i=8;i<=10;i++)send(i,-.5,-d);
 assert.equal(a.at(t+9500).phase,'retest');
 assert.equal(a.at(t+10500).d,-d);
 send(11,.5);assert.equal(a.at(t+11500),null);
 assert.equal(a.at(t+10500).d,-d);
}
