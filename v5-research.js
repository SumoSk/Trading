/* Independent ARIS 5 shadow research engine. All thresholds are unvalidated design priors. */
(function(root){'use strict';const api=(function createCore(){
 const VERSION="ARIS-5.0.0-shadow-r1",HORIZON=600000,MAX_GAP=10000;
 const med=a=>{const b=[...a].sort((x,y)=>x-y),m=Math.floor(b.length/2);return b.length?(b[m]+b[(b.length-1)>>1])/2:0};
 const finite=Number.isFinite, sum=a=>a.reduce((s,v)=>s+v,0);
 const wait=(reason,regime="UNREADY",extra={})=>({regime,direction:null,reason,...extra});
 function readFlow(tape,ts){
  const end=ts/1000, start=end-180;
  const rows=(tape||[]).filter(q=>finite(q.ts)&&finite(q.signed)&&finite(q.notional)&&q.notional>0&&Math.abs(q.signed)<=q.notional&&q.ts<=end&&q.ts>=start-10).sort((a,b)=>a.ts-b.ts);
  if(!rows.length||rows[0].ts>start||end-rows.at(-1).ts>3)return null;
  for(let i=1;i<rows.length;i++)if(rows[i].ts-rows[i-1].ts>10)return null;
  const windows=[[0,15],[15,60],[60,180]].map(([lo,hi])=>{
   const a=rows.filter(q=>end-q.ts>=lo&&end-q.ts<hi),n=sum(a.map(q=>q.notional));return {n:a.length,flow:n?sum(a.map(q=>q.signed))/n:null};
  });
  return windows.every(w=>w.n>=10&&finite(w.flow))?windows:null;
 }
 function assess(x){
  if(!x?.fresh||!finite(x.ts)||!finite(x.price)||x.price<=0||x.timeframe!=="1m")return wait("ข้อมูลสด 1 นาทีไม่พร้อม");
  const b=(x.bars||[]).filter(q=>q.closed===true&&[q.time,q.open,q.high,q.low,q.close].every(finite)&&q.low>0&&q.high>=Math.max(q.open,q.close)&&q.low<=Math.min(q.open,q.close)&&(q.time+60)*1000<=x.ts).sort((a,b)=>a.time-b.time).slice(-36);
  if(b.length<36||x.ts-(b.at(-1).time+60)*1000>90000||b.some((q,i)=>i&&q.time-b[i-1].time!==60))return wait("ต้องมีแท่งปิด 36 แท่งต่อเนื่อง");
  const tr=b.slice(1).map((q,i)=>Math.max(q.high-q.low,Math.abs(q.high-b[i].close),Math.abs(q.low-b[i].close)));
  const atr=med(tr.slice(-24));if(!(atr>0))return wait("ความผันผวนคำนวณไม่ได้");
  const w=readFlow(x.tape,x.ts);
  if(!w)return wait("รอ Flow จริงครบ 180 วินาทีและไม่มีช่องว่าง");
  const flow=w.map(q=>q.flow),last=b.at(-1),prior=b.slice(-22,-2),hi=Math.max(...prior.map(q=>q.high)),lo=Math.min(...prior.map(q=>q.low)),width=(hi-lo)/atr,mid=(hi+lo)/2;
  const p=x.price,cl=b.slice(-13).map(q=>q.close),move=cl.at(-1)-cl[0],path=sum(cl.slice(1).map((v,i)=>Math.abs(v-cl[i]))),eff=path?Math.abs(move)/path:0;
  const pos=(p-lo)/Math.max(hi-lo,1e-9),meta={atr,flow,eff,width,pos,rangeHigh:hi,rangeLow:lo};
  const ret=(reason,regime,direction=null)=>({reason,regime,direction,...meta});
  if(tr.at(-1)>3*atr||Math.abs(p-last.close)>1.6*atr)return ret("ความผันผวนกระชาก งดตั้งสมมติฐาน","SHOCK");
  const agrees=d=>d*flow[0]>=.035&&d*flow[1]>=.02&&d*flow[2]>=-.025;
  const trend=Math.sign(move),breakUp=b.slice(-2).every(q=>q.close>hi+.08*atr),breakDown=b.slice(-2).every(q=>q.close<lo-.08*atr);
  if(breakUp||breakDown){const d=breakUp?1:-1,dist=d*(p-(d>0?hi:lo))/atr;return dist>=.05&&dist<=.85&&agrees(d)?ret("ราคายอมรับนอกกรอบสองแท่ง ไม่ไล่ราคา และ Flow สนับสนุน","BREAKOUT",d>0?"HIGH":"LOW"):ret("ออกนอกกรอบแล้ว แต่ยังไม่ผ่านตำแหน่งหรือ Flow","BREAKOUT");}
  if(eff>=.48&&Math.abs(move)>=2*atr){
   const base=med(b.slice(-6).map(q=>q.close)),ext=trend*(p-base)/atr;
   return ext>=-.15&&ext<=.75&&trend*(p-last.close)>=-.15*atr&&agrees(trend)?ret("แนวโน้มมีประสิทธิภาพ ตำแหน่งไม่ไล่ราคา Flow ไม่ขัด","TREND",trend>0?"HIGH":"LOW"):ret("มีแนวโน้ม แต่ตำแหน่งหรือแรงซื้อขายยังไม่ผ่าน","TREND");
  }
  if(eff<=.25&&width>=2.5&&width<=9&&p>=lo-.15*atr&&p<=hi+.15*atr){
   const lowReject=last.low<=lo+.35*atr&&last.close>=lo+.25*atr&&p>=lo+.15*atr&&pos<=.28;
   const highReject=last.high>=hi-.35*atr&&last.close<=hi-.25*atr&&p<=hi-.15*atr&&pos>=.72;
   if(lowReject&&agrees(1))return ret("ขอบล่างปฏิเสธราคาและแรงซื้อกลับ","RANGE","HIGH");
   if(highReject&&agrees(-1))return ret("ขอบบนปฏิเสธราคาและแรงขายกลับ","RANGE","LOW");
   return ret("อยู่ในกรอบ แต่ยังไม่พบการกลับตัวจากขอบที่ยืนยัน","RANGE");
  }
  return ret("โครงสร้างยังไม่ชัด งดออกสมมติฐาน","TRANSITION");
 }
 class Observer{
  constructor(saved=[]){this.rows=Array.isArray(saved)?saved.filter(q=>q&&q.version===VERSION&&finite(q.entryTime)&&finite(q.entryPrice)&&finite(q.expiresAt)&&["HIGH","LOW"].includes(q.direction)).slice(-2000):[];this.candidate=null;this.lastTs=0;for(const q of this.rows)if(q.result==="pending"){q.result="missing";q.reason="session restarted";}}
  reset(){this.candidate=null;this.lastTs=0;}
  observe(x){
   const v=assess(x);if(!finite(x?.ts)||x.ts<=this.lastTs)return {...v,stage:"WAIT",issued:null};const gap=x.ts-this.lastTs;this.lastTs=x.ts;
   if(!v.direction){this.candidate=null;return {...v,stage:"WAIT",issued:null};}
   const last=this.rows.at(-1);
   if(last&&(last.result==="pending"||x.ts-last.entryTime<HORIZON)){this.candidate=null;return {...v,stage:"COOLDOWN",issued:null};}
   const key=v.regime+":"+v.direction;
   if(!this.candidate||this.candidate.key!==key||gap>3000||Math.abs(x.price-this.candidate.anchor)>.4*v.atr)this.candidate={key,start:x.ts,anchor:x.price,n:1};else this.candidate.n++;
   const c=this.candidate,elapsed=x.ts-c.start;
   if(elapsed<15000||c.n<10)return {...v,stage:"CONFIRM",elapsed,issued:null};
   const q={version:VERSION,id:VERSION+":"+x.ts,entryTime:x.ts,entryPrice:x.price,expiresAt:x.ts+HORIZON,lastObserved:x.ts,result:"pending",direction:v.direction,regime:v.regime,entry:{...v,confirmationMs:elapsed,observations:c.n},symbol:x.symbol||"UNKNOWN"};
   this.rows.push(q);if(this.rows.length>2000)this.rows.shift();this.candidate=null;return {...v,stage:"SHADOW",issued:q};
  }
  settle(ts,price){if(!finite(ts)||!finite(price)||price<=0)return false;let changed=false;for(const q of this.rows.slice(-2)){if(q.result!=="pending"||ts<q.entryTime||ts<q.lastObserved)continue;if(ts<q.expiresAt){q.lastObserved=ts;continue;}if(ts-q.expiresAt<=5000&&q.lastObserved>=q.expiresAt-5000){q.exitTime=ts;q.exitPrice=price;q.result=price===q.entryPrice?"equal":((price>q.entryPrice)===(q.direction==="HIGH")?"correct":"incorrect");}else{q.result="missing";q.reason="expiry observation gap";}changed=true;}return changed;}
  summary(){const s={correct:0,incorrect:0,equal:0,missing:0,pending:0};for(const q of this.rows)if(q.result in s)s[q.result]++;const n=s.correct+s.incorrect;return {...s,n,rate:n?s.correct/n:null};}
 }
 return {VERSION,assess,readFlow,Observer};
})();if(typeof module!=='undefined'&&module.exports)module.exports=api;else root.ArisV5Research=api;})(globalThis);
