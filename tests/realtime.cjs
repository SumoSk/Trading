'use strict';
const assert=require('node:assert/strict'),R=require('../engine/realtime'),E=require('../engine/live');
const now=Date.UTC(2026,11,31,10,0,15),t=now-15000;
const bar={t,c:100,h:101,l:99,o:100,v:1,buy:.6,n:8,quote:100,_seen:now};
const rows=Array.from({length:240},(_,i)=>({...bar,t:t+(i-240)*60000}));
const args={now,tick:{p:102,t:now},futures:rows,spot:rows,fbar:bar,sbar:bar,
  pressure:{snapshot:()=>({windows:{},book:null}),depth:[],trades:new Map()},auction:{at:()=>null}};
assert.match(R.preview(E,args).reason,/อีกประมาณ 60 วินาที/);
const independent=R.preview(E,{...args,spot:[],sbar:null});
assert.deepEqual(independent,R.preview(E,args));
assert.equal(independent.view.evidence.futuresOnly,true);
assert.equal(Object.keys(independent.view.evidence.x).some(k=>/^(spot|basis)/.test(k)),false);
assert.match(R.preview(E,{...args,now:now+6000}).reason,/Futures/);
assert.equal(bar.c,100);assert.equal(rows.length,240);
const e={forecasts:[{},{},{},{p:.53}],live:{windows:{15:{flow:-.45},60:{}},book:{}},decision:{d:0}};
assert.match(R.explain({reason:'โมเดลไม่ถึง 56%',action:'WAIT',evidence:e}),/ขาย/);
assert.match(R.numbers(e),/53.0%.*47.0%/);
console.log('Intrabar read-only inference, stale feeds, plain-language reasons passed');
const build=require('../engine/inference'),F=require('../engine/features');
const forecast=build(BehaviorModel,F,true);
const vector=require('./parity.json').x[0];
assert.deepEqual(forecast(vector),forecast(vector.map((x,i)=>i>=21&&i<=25?1e6:x)));
assert.equal(forecast(vector).forecasts[3].treeCount,38);
assert.equal(R.contiguous(rows.filter((_,i)=>i!==237),t,240),2);

const warm=R.preview(E,{...args,pressure:{...args.pressure,trades:new Map([[0,{first:now-16000}]])}});
assert.equal(warm.elapsed,16);
assert.equal(warm.reason,'ต้องเก็บข้อมูลซื้อขายอีกประมาณ 44 วินาที');
