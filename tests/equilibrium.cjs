'use strict';
const assert=require('node:assert/strict'),Q=require('../engine/equilibrium');
require('../engine/equilibrium-history');
const D=require('../engine/decision');
const bar=(i,c=100,flow=0)=>({t:i*60000,c,o:c,h:c+.5,l:c-.5,v:10,quote:c*10,buy:5+5*flow});
const base=Array.from({length:60},(_,i)=>bar(i));
assert.equal(Q.observe(base).state,'balance');
assert.equal(Q.observe(base.slice(0,40)),null);
assert.equal(Q.observe([...base,bar(63)]),null);
for(const side of [-1,1]){
 const rows=base.slice();
 const add=(move,pressure)=>rows.push(bar(rows.length,100+move*side,pressure*side));
 add(2,.6);
 assert.equal(Q.observe(rows).state,'imbalance');
 add(1.5,-.3);add(1,-.4);
 const pair=Q.analyze(rows,rows);
 assert.equal(pair.futures.state,'reverting');
 assert.equal(pair.futures.anchor,100);
 assert.equal(pair.futures.age,3);
 assert.equal(pair.agreement,'aligned');
 assert.ok(pair.history.n>200);
 const d=-side;
 const live={windows:{15:{move:d,flow:.3*d},30:{move:d}},book:{imbalance:0}};
 const e={equilibrium:pair,close:rows.at(-1).c,context:{persistent:d,vector:[1]},live,x:{spot1:d,spotFlow3:d}};
 const signal=D.equilibriumSignal(e,{up:1,down:1});
 assert.equal(signal.veto,side);
 assert.equal(D.equilibriumSignal({...e,close:100},{up:1,down:1}).d,0);
 add(.1,0);
 assert.equal(Q.observe(rows).state,'returned');
 const accepted=base.slice();
 for(let n=0;n<5;n++)accepted.push(bar(60+n,100+side*2,.1*side));
 assert.equal(Q.observe(accepted).state,'shift');
 const tired=base.slice();
 [1.5,1.8,2,2,2].forEach((p,n)=>tired.push(bar(60+n,100+p*side,(n>=3?.75:.15)*side)));
 assert.equal(Q.observe(tired).state,'strain');
 assert.equal(Q.observe(tired,60).state,'imbalance');
 assert.equal(Q.classify(Q.observe(tired),Q.observe([...base,bar(60,100-2*side)])).agreement,'conflict');
}
for(const g of Object.values(EquilibriumHistory)){
 assert.equal(g.hold.n+g.back.n+g.unresolved,g.n);
 assert.ok(g.up+g.down<=g.n&&g.hold.within10<=g.hold.n&&g.back.within10<=g.back.n);
}
console.log('Equilibrium anchor, return, shift, strain, alignment, no lookahead and timing counts passed');
const Qlive=require('../engine/live');
for(const d of [-1,1]){
 const series=[...base,...Array.from({length:5},(_,i)=>bar(60+i,100+2*d,d*.3))];
 const pair=Q.analyze(series,series);
 const e={equilibrium:pair,context:{vector:[1],persistent:d,curve:{}},live:{book:{imbalance:d*.2},windows:{15:{flow:d*.3,move:d},30:{move:d}}},
   forecasts:[1,3,5,10,15].map(h=>({h,p:.5-.1*d,up:32,down:32})),x:{spot1:d,spotFlow3:d},distance:1,
   patterns:[],close:100+2*d,scale:1,liquidity:{volumeNodes:[]}};
 const decision=D.decide(e);
 assert.equal(decision.d,0);assert.equal(decision.eq.veto,-d);
 assert.match(decision.reason,/ยืนฐานใหม่/);
 assert.equal(Qlive.VERSION,'BTC10-3.5');
}
// Use real archive priors. Pullback above/below a migrated plateau with
// an opposing reversal differs from a continuation or a return to the old base.
for(const side of [-1,1]){
 const d=-side;
 const rows=[...base,...[2,2,2,2,1.7].map((x,i)=>bar(60+i,100+side*x,.2*side))];
 const equilibrium=Q.analyze(rows,rows);
 assert.equal(equilibrium.futures.state,'shift');
 const e={equilibrium,close:rows.at(-1).c,context:{vector:[1],reversal:d,persistent:0},
   live:{windows:{15:{move:d,flow:.3*d},30:{move:d}},book:{imbalance:0}},x:{spot1:d,spotFlow3:d},
   distance:2,patterns:[],scale:1,liquidity:{volumeNodes:[]},
   forecasts:[1,3,5,10,15].map(h=>({h,p:.5+.03*d,up:d>0?48:16,down:d>0?16:48}))};
 const result=D.decide(e);
 assert.equal(result.source,'equilibrium',result.reason);assert.equal(result.d,d);
 assert.equal(result.eq.kind,'pullback');
 assert.equal(D.decide({...e,context:{...e.context,reversal:0}}).d,0);
 const back=[...base,...[2,1.5,1].map((x,i)=>bar(60+i,100+side*x,[.6,-.3,-.4][i]*side))];
 const returning={...e,equilibrium:Q.analyze(back,back),close:back.at(-1).c};
 assert.equal(D.decide(returning).d,0);
 assert.equal(D.decide({...returning,cohort:{up:d>0?150:60,down:d>0?60:150}}).d,d);
}
console.log('Real joint-state priors and prospective return evidence passed');
