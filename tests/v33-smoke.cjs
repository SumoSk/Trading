const fs=require('node:fs'),vm=require('node:vm'),assert=require('node:assert/strict'),path=require('node:path');
const root=path.resolve(__dirname,'..'),html=fs.readFileSync(path.join(root,'legacy.html'),'utf8'),css=fs.readFileSync(path.join(root,'v33.css'),'utf8');
const scripts=[...html.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script>/g)].map(m=>m[1]);
scripts.forEach(s=>new vm.Script(s));
for(const f of ['v33-base.js','v33.js','v33-ui.js','training-engine-core.js','training-engine-registry.js'])new vm.Script(fs.readFileSync(path.join(root,f),'utf8'));
const api=require('../v33.js');

const piv=prices=>prices.map((price,i)=>({id:'P'+i,time:i*600,i:i*10,price,type:i%2?'H':'L',provisional:false}));
const candidate=(key,score,direction,pattern='IMPULSE',wave='2',state='CONFIRMED_COMPLETE')=>({key,score,pattern,currentWave:wave,state,next:{direction}});

// Hard rules and pattern position.
assert(api.hardRules(piv([100,110,104,125,115,130])).valid);
assert(api.hardRules(piv([100,90,96,75,85,70])).valid);
assert(!api.hardRules(piv([100,110,99])).valid);
assert(!api.hardRules(piv([100,110,104,125,109])).valid);
assert(api.hardRules(piv([100,120,110,125,118,128]),'DIAGONAL_CANDIDATE').valid);
assert(api.hardRules(piv([100,110,104,140,120,135])).valid);
assert(api.hardRules(piv([100,110,104,135,120,130])).valid);
assert(api.hardRules(piv([100,110,105,120]),'ZIGZAG').valid);
assert(!api.hardRules(piv([100,110,109,111]),'ZIGZAG').valid,'tiny C that barely clears A must not validate as Zigzag');
assert(api.hardRules(piv([100,110,99,112]),'FLAT').valid);
assert(!api.hardRules(piv([100,110,100.5,108]),'FLAT').valid,'regular Flat C cannot terminate materially short of A');
assert(api.hardRules(piv([100,110,98,108]),'FLAT').valid,'running Flat geometry must remain valid');
assert(api.hardRules(piv([100,110,98,113]),'FLAT').valid,'expanded Flat geometry must remain valid');
assert.equal(api.correctionGeometry(piv([100,110,98,108]),'FLAT').variant,'RUNNING');
assert.equal(api.correctionGeometry(piv([100,110,98,113]),'FLAT').variant,'EXPANDED');
assert(!api.hardRules(piv([100,120,105,116,108,113]),'TRIANGLE').valid);
assert(api.hardRules(piv([100,120,105,116,108,113]),'TRIANGLE',{parentWave:'4'}).valid);
assert(!api.hardRules(piv([100,110,110])).valid,'duplicate/equal pivot must not validate');

// Explicit extension / truncation annotations.
const structuralCtx={...api.DEFAULTS,atr:2,bars:[],price:135,time:3600,seconds:60,zones:[],htf:{},behavior:{},features:{},momentum:0,flow:0,durations:[8,10,12]};
const extended=api.makeCandidate(piv([100,110,104,140]),'IMPULSE','Working',[],structuralCtx,null);
const truncated=api.makeCandidate(piv([100,110,104,140,120,135]),'IMPULSE','Working',[],structuralCtx,null);
assert(extended?.extension,'Wave 3 extension must be annotated');
assert(truncated?.truncated,'truncated Wave 5 must be annotated');

// Recursive internal structure: Zigzag must validate 5-3-5, not just three external swings.
const parentZ=[
 {id:'Z0',time:0,i:0,price:100,type:'L',provisional:false},
 {id:'ZA',time:6000,i:10,price:110,type:'H',provisional:false},
 {id:'ZB',time:12000,i:20,price:105,type:'L',provisional:false},
 {id:'ZC',time:18000,i:30,price:115,type:'H',provisional:false}
];
const lowerZ=[
 {id:'A1',time:1000,price:103,type:'H'},{id:'A2',time:2000,price:101.5,type:'L'},{id:'A3',time:3000,price:107,type:'H'},{id:'A4',time:4000,price:104,type:'L'},
 {id:'B1',time:8000,price:108,type:'L'},{id:'B2',time:10000,price:109,type:'H'},
 {id:'C1',time:13000,price:108,type:'H'},{id:'C2',time:14000,price:106,type:'L'},{id:'C3',time:15000,price:112,type:'H'},{id:'C4',time:16000,price:109,type:'L'}
];
const zigSub=api.subdivision(parentZ,'ZIGZAG',[lowerZ],0,2);
assert.equal(zigSub.state,'VALID');assert.equal(zigSub.validLegs,3);

// Flat must validate its 3-3-5 internal structure.
const parentF=[
 {id:'F0',time:0,i:0,price:100,type:'L',provisional:false},
 {id:'FA',time:6000,i:10,price:110,type:'H',provisional:false},
 {id:'FB',time:12000,i:20,price:100,type:'L',provisional:false},
 {id:'FC',time:18000,i:30,price:112,type:'H',provisional:false}
];
const lowerF=[
 {id:'FA1',time:2000,price:104,type:'H'},{id:'FA2',time:4000,price:102,type:'L'},
 {id:'FB1',time:8000,price:106,type:'L'},{id:'FB2',time:10000,price:108,type:'H'},
 {id:'FC1',time:13000,price:104,type:'H'},{id:'FC2',time:14000,price:102,type:'L'},{id:'FC3',time:15000,price:108,type:'H'},{id:'FC4',time:16000,price:105,type:'L'}
];
const flatSub=api.subdivision(parentF,'FLAT',[lowerF],0,2);
assert.equal(flatSub.state,'VALID');assert.equal(flatSub.validLegs,3);

// Primary target must require independent confluence; Fib-only remains provisional and cannot open a box.
const projectionCandidate={pivots:piv([100,110,104]),direction:1,pattern:'IMPULSE',degree:'Working',score:60};
const projectionBase={...api.DEFAULTS,atr:2,bars:[],price:104,time:3600,seconds:60,htf:{},behavior:{},features:{},momentum:0,flow:0,durations:[8,10,12]};
const fibOnly=api.project(projectionCandidate,{...projectionBase,zones:[]});
const confluent=api.project(projectionCandidate,{...projectionBase,zones:[{price:114}]});
assert.equal(fibOnly.projectionReady,false);assert.equal(fibOnly.targetLow,null);
assert.equal(confluent.projectionReady,true);assert(confluent.primary.sources.includes('ZONE'));

// Stable IDs for every degree/candidate.
const idA=api.candidateIdentity({key:'Working|IMPULSE|P1|P2',degree:'Working'});
const idB=api.candidateIdentity({key:'Working|IMPULSE|P1|P2',degree:'Working'});
const idMicro=api.candidateIdentity({key:'Micro|ZIGZAG|P3|P4',degree:'Micro'});
assert.equal(idA.id,idB.id);assert.equal(idA.waveId,idB.waveId);
assert.match(idA.id,/^COUNT-/);assert.match(idA.waveId,/^W33-WRK-/);assert.match(idMicro.waveId,/^W33-MIC-/);

// Unknown and ambiguity policy.
assert.equal(api.selectCounts([]).unknown,'INSUFFICIENT_STRUCTURE');
const close=api.selectCounts([candidate('A',69,1),candidate('B',66,-1,'ZIGZAG','C')],{...api.DEFAULTS,ambiguityGap:6,minScore:48});
assert.equal(close.unknown,'MULTIPLE_COUNTS_CLOSE');assert.equal(close.alternate.key,'B');
const formingCount=api.selectCounts([candidate('U',88,1,'IMPULSE','3','FORMING')],{...api.DEFAULTS,ambiguityGap:6,minScore:48});
assert.equal(formingCount.unknown,'UNRESOLVED','high score alone must not turn a forming count into confirmed structure');
assert.equal(api.resolveUnknown(null,9,'INSUFFICIENT_STRUCTURE'),'COMPLEX_CORRECTION');
assert.equal(api.resolveUnknown(candidate('A',70,1),12,null),null);


// Elliott now participates in ARIS 3.3 entry as a fifth context gate.
const waveAligned={unknown:null,preferred:{id:'COUNT-E1',key:'E1',score:78,pattern:'IMPULSE',currentWave:'2',state:'CONFIRMED_COMPLETE',next:{wave:'3',direction:1,fromBars:2,toBars:12,trigger:{direction:1,price:103},projectionReady:true,targetLow:112,targetHigh:116,invalidation:98,invalidationDirection:1}}};
const waveOpposed={unknown:null,preferred:{id:'COUNT-E2',key:'E2',score:82,pattern:'IMPULSE',currentWave:'4',state:'CONFIRMED_COMPLETE',next:{wave:'5',direction:-1,fromBars:2,toBars:12,trigger:{direction:-1,price:105},projectionReady:true,targetLow:94,targetHigh:97,invalidation:108,invalidationDirection:-1}}};
const waveAmbiguous={unknown:'MULTIPLE_COUNTS_CLOSE',preferred:{id:'COUNT-E3',key:'E3',score:70,pattern:'ZIGZAG',currentWave:'B',state:'FORMING',next:{wave:'C',direction:1,projectionReady:false,invalidation:98,invalidationDirection:1}}};
const entryBoost=api.elliottEntryDecision(waveAligned,'HIGH',104,2,'EARLY');
assert.equal(entryBoost.allow,true);assert.equal(entryBoost.state,'BOOST');
const entryBlock=api.elliottEntryDecision(waveOpposed,'HIGH',104,2,'FULL');
assert.equal(entryBlock.allow,false);assert.equal(entryBlock.state,'BLOCK');
const ambiguityEarly=api.elliottEntryDecision(waveAmbiguous,'HIGH',104,2,'EARLY');
assert.equal(ambiguityEarly.allow,true);assert.equal(ambiguityEarly.state,'NEUTRAL');
const ambiguityFull=api.elliottEntryDecision(waveAmbiguous,'HIGH',104,2,'FULL');
assert.equal(ambiguityFull.allow,true);
const nearTarget=api.elliottEntryDecision({unknown:null,preferred:{id:'COUNT-E4',key:'E4',score:80,pattern:'IMPULSE',currentWave:'2',state:'CONFIRMED_COMPLETE',next:{wave:'3',direction:1,fromBars:2,toBars:12,trigger:{direction:1,price:103},projectionReady:true,targetLow:104.2,targetHigh:105,invalidation:98,invalidationDirection:1}}},'HIGH',104,2,'FULL');
assert.equal(nearTarget.allow,true);assert.equal(nearTarget.state,'CAUTION','near target should reduce confidence instead of vetoing');
const hardTarget=api.elliottEntryDecision({unknown:null,preferred:{id:'COUNT-E5',key:'E5',score:82,pattern:'IMPULSE',currentWave:'2',state:'CONFIRMED_COMPLETE',next:{wave:'3',direction:1,fromBars:2,toBars:12,trigger:{direction:1,price:103},projectionReady:true,targetLow:104.1,targetHigh:105,invalidation:98,invalidationDirection:1}}},'HIGH',104,2,'FULL');
assert.equal(hardTarget.allow,false,'confirmed count may veto only when target room is extremely small');

// Previous preferred count can be invalidated by the new live endpoint.
const oldCount={id:'COUNT-OLD',degree:'Working',pattern:'IMPULSE',pivots:piv([100,110,104]),parentWave:null};
const status=api.previousCountStatus(oldCount,{Working:piv([100,110])},{bars:[],price:99,time:1800});
assert(status.invalid);assert(status.reasons.includes('W2_ORIGIN_BROKEN'));

// Prediction lifecycle.
const box={state:'ACTIVE',direction:1,invalidationDirection:1,invalidation:90,trigger:{direction:1,price:105},triggered:true,startTime:10,endTime:20,targetLow:110,targetHigh:115};
assert.equal(api.updateBox({...box},{price:112,ts:15000}).state,'HIT');
assert.equal(api.updateBox({...box},{price:112,ts:21000}).state,'EXPIRED');
assert.equal(api.updateBox({...box},{price:89,ts:15000}).state,'INVALIDATED');

// Evaluation contains fixed metrics, recount and count stability.
const reportObserver=new api.Observer({sequence:3,contexts:{'BTCUSDT|1m':{symbol:'BTCUSDT',timeframe:'1m',seconds:60,bars:[],audit:[],boxes:[
 {id:'BOX-1',state:'HIT',directionCorrect:true,priceHitAt:120000,createdAt:0,at:120000,seconds:60,score:82,wave:'3',pattern:'IMPULSE',degree:'Working',regime:'TREND',timeframe:'1m',symbol:'BTCUSDT',recounted:false},
 {id:'BOX-2',state:'INVALIDATED',directionCorrect:false,createdAt:120000,at:300000,seconds:60,score:72,wave:'5',pattern:'IMPULSE',degree:'Working',regime:'TREND',timeframe:'1m',symbol:'BTCUSDT',recounted:true}
],durationsByDegree:{Micro:[],Working:[],Structural:[]},lastTs:300000,samples:10,known:6,recounts:2,evictedAudit:0,degreeSignatures:{},degreeLinks:{},stabilityBars:[2,3],preferredSinceTs:null}}});
const rep=reportObserver.report();
assert.equal(rep.completed.n,2);assert.equal(rep.completed.recountRate,.5);
assert(Number.isFinite(rep.completed.countStabilityAvgBars));assert.equal(rep.contexts['BTCUSDT|1m'].countStabilityMedianBars,3);
assert('80–89' in rep.scoreBuckets);assert('70–79' in rep.scoreBuckets);

function barsFor(count,seconds=60,start=6000,flat=false){
 let previous=1000;const out=[];
 for(let i=0;i<count;i++){
  const close=flat?1000:1000+i*.08+10*Math.sin(i/11)+2*Math.sin(i/3);
  out.push({time:start+i*seconds,open:previous,high:Math.max(previous,close)+.6,low:Math.min(previous,close)-.6,close,volume:100+i%20,closed:true});previous=close;
 }
 return out;
}
function obsInput(symbol,timeframe,seconds,bars,price=bars.at(-1)?.close||1000,extra={}){
 return {symbol,timeframe,timeframeSeconds:seconds,ts:(bars.at(-1).time+seconds)*1000,price,bars:structuredClone(bars),fresh:true,flow:.1,coverage:60,bookValid:false,current:{...bars.at(-1),time:bars.at(-1).time+seconds,closed:false},...extra};
}

// Insufficient structure, flat market, missing volume, gap/huge candle and context isolation.
const edge=new api.Observer();
const shortBars=barsFor(5);assert.doesNotThrow(()=>edge.observe(obsInput('SHORT','1m',60,shortBars)));
assert(edge.contexts['SHORT|1m'].output.unknown);
const flatBars=barsFor(80,60,10000,true);assert.doesNotThrow(()=>edge.observe(obsInput('FLAT','1m',60,flatBars)));
const noVol=barsFor(100,60,20000).map(({volume,...q})=>q);assert.doesNotThrow(()=>edge.observe(obsInput('NOVOL','1m',60,noVol)));
const shock=barsFor(120,60,30000);shock[70]={...shock[70],open:shock[69].close+20,high:shock[69].close+75,low:shock[69].close-55,close:shock[69].close+35};
assert.doesNotThrow(()=>edge.observe(obsInput('SHOCK','1m',60,shock)));
const btcBars=barsFor(160,60,40000),xauBars=barsFor(90,300,50000);
const btcIn=obsInput('BTCUSDT','1m',60,btcBars),xauIn=obsInput('XAUUSDT','5m',300,xauBars);
edge.observe(btcIn);edge.observe(xauIn);
assert(edge.contexts['BTCUSDT|1m']);assert(edge.contexts['XAUUSDT|5m']);
assert.notEqual(edge.contexts['BTCUSDT|1m'],edge.contexts['XAUUSDT|5m']);
for(const d of ['Micro','Working','Structural'])assert(Array.isArray(edge.contexts['BTCUSDT|1m'].durationsByDegree[d]));
const auditBefore=edge.contexts['BTCUSDT|1m'].audit.length;
edge.observe({...btcIn,ts:btcIn.ts-1000,price:btcIn.price+1});
assert.equal(edge.contexts['BTCUSDT|1m'].audit.length,auditBefore,'stale/reconnect tick must not rewrite audit');

// Browser reload / reconstruction preserves append-only audit.
const persisted=edge.serialize(),frozenAudit=JSON.stringify(persisted.contexts['BTCUSDT|1m'].audit),restored=new api.Observer(persisted);
assert.equal(JSON.stringify(restored.serialize().contexts['BTCUSDT|1m'].audit),frozenAudit);

// Static integration guards for persistence and responsive UI.
assert(html.includes('v33Memory:mergeV33Memory(full.v33Memory,local?.v33Memory)'));
assert(html.includes('id="elliott-panel"'));assert(html.includes('v33-base.js'));assert(html.includes('v33-ui.js'));
assert(css.includes('@media(max-width:480px)'));assert(css.includes('@media(min-width:1200px)'));
const registry=fs.readFileSync(path.join(root,'training-engine-registry.js'),'utf8'),trainingCore=fs.readFileSync(path.join(root,'training-engine-core.js'),'utf8');
assert(registry.includes("version:'ARIS-3.3.0'"));assert(trainingCore.includes("version:'ARIS-3.3.0'"));

// 3.1 execution regression: same input, same trading decisions/Fib; Elliott remains observer-only.
const bootScript=scripts.find(s=>s.includes("const DEFAULT_ENGINE_VERSION='ARIS-3.1.0'"));
assert(bootScript,'engine boot script not found');
function runtime(v){
 const c={console,structuredClone,localStorage:{getItem:()=>v,setItem:()=>{}}};vm.createContext(c);vm.runInContext(bootScript,c);
 for(const f of ['v2.js','v3.js','v31.js','v33-base.js','v33.js'])vm.runInContext(fs.readFileSync(path.join(root,f),'utf8'),c);
 return c;
}
const defaultRuntime=runtime(undefined);assert.equal(defaultRuntime.EventSignalV6.CFG.version,'ARIS-3.1.0');
const a=runtime('ARIS-3.1.0'),c=runtime('ARIS-3.3.0');assert.equal(c.EventSignalV6.CFG.version,'ARIS-3.3.0');assert(c.ArisV33BaseEngine);
const ea=new a.EventSignalV6.Engine(),ec=new c.EventSignalV6.Engine({v33EntryConfig:{enabled:false}});ea.session=ec.session='TEST';
assert.equal(new c.EventSignalV6.Engine().v33EntryCfg.enabled,true,'live 3.3 must enable Elliott entry influence by default');
let bars=[],previous=1000,signals=0;
const signalCore=s=>s?{entryPrice:s.entryPrice,direction:s.direction,type:s.type,playbook:s.playbook,status:s.status,result:s.result}:null;
for(let i=0;i<400;i++){
 const close=1000+i*.1+12*Math.sin(i/14)+3*Math.sin(i/3);
 bars.push({time:6000+i*60,open:previous,high:Math.max(previous,close)+.6,low:Math.min(previous,close)-.6,close,volume:100+i%20,closed:true});previous=close;
 if(i<40)continue;
 for(let j=0;j<3;j++){
  const x={symbol:'BTCUSDT',timeframe:'1m',timeframeSeconds:60,id:i*3+j,ts:(6060+i*60)*1000+j*400,price:close+.1*j,bars:structuredClone(bars),fresh:true,flow:Math.sign(close-bars[i-1].close)*.15,coverage:60,bookValid:false,current:{...bars.at(-1),time:6060+i*60,closed:false}};
  const u=ea.step(structuredClone(x)),v=ec.step(structuredClone(x));
  assert.equal(v.status,u.status);assert.equal(v.reason,u.reason);
  assert.equal(v.event?.type,u.event?.type);assert.equal(v.event?.d,u.event?.d);
  assert.equal(JSON.stringify(signalCore(v.signal)),JSON.stringify(signalCore(u.signal)));
  assert.equal(JSON.stringify(v.v3Story),JSON.stringify(u.v3Story));
  assert.equal(JSON.stringify(v.v3Story?.fib),JSON.stringify(u.v3Story?.fib));
  assert(!v.v33Elliott?.error,v.v33Elliott?.error);
  if(u.signal)signals++;
 }
}
assert(signals>0,'regression stream must issue real signals');
const history=ec.elliott.serialize(),frozen=JSON.stringify(history.contexts['BTCUSDT|1m'].audit),restoredRuntime=new api.Observer(history);
assert.equal(JSON.stringify(restoredRuntime.serialize().contexts['BTCUSDT|1m'].audit),frozen);
const lifecycleTypes=history.contexts['BTCUSDT|1m'].audit.reduce((m,q)=>(m[q.type]=(m[q.type]||0)+1,m),{});
assert(lifecycleTypes.RECOUNT>0,'replay must exercise recount history');
assert(lifecycleTypes.COUNT_INVALIDATED>0,'replay must exercise invalidated count history');
assert(lifecycleTypes.DEGREE_RECLASSIFIED>0,'replay must exercise degree reclassification');
assert((history.contexts['BTCUSDT|1m'].stabilityBars||[]).length>0,'count stability must be recorded');
const last=ec.lastView.v33Elliott;assert(last.historyBars>=390);assert(last.degrees.Working.pivots.length>0);
assert.equal(ea.signals.length,ec.signals.length);
assert.equal(JSON.stringify(ec.elliott.serialize().contexts['BTCUSDT|1m'].audit.slice(0,10)),JSON.stringify(history.contexts['BTCUSDT|1m'].audit.slice(0,10)));


// Integration: a strong opposite Elliott count must veto before issuing or storing a base 3.3 signal.
const gatedRuntime=runtime('ARIS-3.3.0'),gated=new gatedRuntime.EventSignalV6.Engine();gated.session='GATE';
const forcedOpposite={schema:'aris-elliott-1',symbol:'BTCUSDT',timeframe:'1m',timestamp:0,unknown:null,degrees:{Working:{unknown:null,preferred:{id:'COUNT-FORCED',key:'FORCED',score:90,pattern:'IMPULSE',currentWave:'4',state:'CONFIRMED_COMPLETE',next:{wave:'5',direction:-1,fromBars:2,toBars:12,trigger:{direction:-1,price:1060},projectionReady:true,targetLow:900,targetHigh:930,invalidation:1100,invalidationDirection:-1}}}},preferred:null,alternate:null,box:null};
forcedOpposite.preferred=forcedOpposite.degrees.Working.preferred;
gated.elliott.observe=()=>structuredClone(forcedOpposite);
let gb=[],gp=1000,blockedSeen=false;
for(let i=0;i<400&&!blockedSeen;i++){
 const close=1000+i*.1+12*Math.sin(i/14)+3*Math.sin(i/3);
 gb.push({time:6000+i*60,open:gp,high:Math.max(gp,close)+.6,low:Math.min(gp,close)-.6,close,volume:100+i%20,closed:true});gp=close;
 if(i<40)continue;
 for(let j=0;j<3&&!blockedSeen;j++){
  const x={symbol:'BTCUSDT',timeframe:'1m',timeframeSeconds:60,id:i*3+j,ts:(6060+i*60)*1000+j*400,price:close+.1*j,bars:structuredClone(gb),fresh:true,flow:Math.sign(close-gb[i-1].close)*.15,coverage:60,bookValid:false,current:{...gb.at(-1),time:6060+i*60,closed:false}};
  const before=gated.signals.length,v=gated.step(structuredClone(x));
  const veto=gated.audit.find(q=>q.type==='v33_elliott_entry_blocked');
  if(veto){blockedSeen=true;assert.equal(v.signal,null);assert.equal(gated.signals.length,before);assert.equal(v.status,'tracking');assert.equal(v.gate.elliott.state,'BLOCK');}
 }
}
assert(blockedSeen,'forced opposite Elliott context must block at least one otherwise-valid 3.3 entry');

console.log(JSON.stringify({checks:'hard rules, pattern position, stable ids, ambiguity, complex/insufficient unknown, invalidation, box lifecycle, metrics, edge cases, context isolation, reload audit, responsive integration, training integration, strict 3.1 regression with Elliott influence disabled + active Elliott entry gate tests',matchedSignalCount:signals,storedSignals:ec.signals.length,history:last.historyBars,pivots:last.degrees.Working.pivots.length,unknown:last.unknown,preferred:last.preferred?.currentWave,boxes:history.contexts['BTCUSDT|1m'].boxes.length}));
