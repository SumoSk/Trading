'use strict';
const assert=require('node:assert/strict'),R=require('../engine/realtime'),E=require('../engine/live');
const now=Date.UTC(2026,11,31,10,0,15),t=now-15000;
const bar={t,c:100,h:101,l:99,o:100,v:1,buy:.6,n:8,quote:100,_seen:now};
const rows=Array.from({length:240},(_,i)=>({...bar,t:t+(i-240)*60000}));
const args={now,tick:{p:102,t:now},futures:rows,spot:rows,fbar:bar,sbar:bar,
  pressure:{snapshot:()=>({windows:{},book:null}),depth:[],trades:new Map()},auction:{at:()=>null}};
assert.match(R.preview(E,args).reason,/สะสมแรง/);
assert.match(R.preview(E,{...args,sbar:null}).reason,/Spot/);
assert.match(R.preview(E,{...args,now:now+6000}).reason,/Futures/);
assert.equal(bar.c,100);assert.equal(rows.length,240);
const e={forecasts:[{},{},{},{p:.53}],live:{windows:{15:{flow:-.45},60:{}},book:{}},decision:{d:0}};
assert.match(R.explain({reason:'โมเดลไม่ถึง 56%',action:'WAIT',evidence:e}),/ขาย/);
assert.match(R.numbers(e),/53.0%.*47.0%/);
console.log('Intrabar read-only inference, stale feeds, plain-language reasons passed');
