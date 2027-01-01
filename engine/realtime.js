'use strict';
(function(root){
 const pct=x=>(x*100).toFixed(1)+'%';
 function numbers(e){
   const p=e.forecasts[3].p;
   return 'อีก 10 นาที · คะแนนขึ้น '+pct(p)+' · ลง '+pct(1-p)+' (ไม่นับเสมอ) · เกณฑ์โมเดลหลัก 56% ต่อฝั่ง';
 }
 function explain(v){
   const e=v?.evidence;
   if(!e)return v?.reason||'กำลังรับข้อมูลราคา';
   const p=e.forecasts[3].p,d=e.decision.d||Math.sign(p-.5);
   const m=e.live,w=m.windows,b=m.book,a=e.decision;
   const side=d>0?'ซื้อ':'ขาย',opp=d>0?'ขาย':'ซื้อ';
   if(v.action!=='WAIT')return a.source==='model'?'ราคาและแรงซื้อขายผ่านเงื่อนไขฝั่ง'+side:v.reason;
   if(!w[60])return 'ข้อมูลแรงซื้อขายยังไม่ครบ 60 วินาทีต่อเนื่อง';
   if(!b)return 'ยังไม่มีข้อมูลคำสั่งซื้อขายต่อเนื่องพอสำหรับเปรียบเทียบ';
   if(v.reason.startsWith('ทิศทางยังไม่ชัด')||v.reason.includes('โมเดลไม่ถึง')||v.reason.includes('ยังไม่ถึงเกณฑ์')){
     if(!d||Math.abs(p-.5)<.01)return 'โอกาสขึ้นและลงใกล้กันมาก รอให้ทิศทางชัดขึ้น';
     const tilt=d>0?'เอนขึ้นเล็กน้อย':'เอนลงเล็กน้อย';
     if(d*w[15].flow<0)return tilt+' แต่ช่วง 15 วินาทีล่าสุดฝั่ง'+opp+'ยังแรงกว่า รอแรง'+side+'กลับมานำ';
     if(d*e.x.r1<0)return tilt+' แต่ราคา Futures ช่วง 60 วินาทีสวนทาง รอให้ราคากลับมายืนยัน';
     if(m.auction&&!m.auction.d)return m.auction.reason;
     if(!a.patterns&&!a.auction)return tilt+' แต่ยังไม่มีรูปแบบราคายืนยัน รอดูว่าราคายืนพ้นกรอบหรือถูกดันกลับ';
     if(!a.memory)return tilt+' แต่ผลในอดีตที่คล้ายกันยังไม่ชี้ไปฝั่งเดียวกัน';
     if(!a.live)return tilt+' แต่แรงซื้อขายยังไม่ต่อเนื่อง รอแรงฝั่ง'+side+'ยืนยัน';
     if(!a.room.d)return tilt+' แต่ระยะถึงแนวรับและแนวต้านยังไม่ชี้ว่าฝั่งไหนไปต่อได้ง่ายกว่า';
     return tilt+' แต่ราคาและแรงซื้อขายยังไม่ยืนยันทางเดียวกัน';
   }
   if(v.reason.includes('ช่วงท้าย')){
     if(d*w[15].flow<-.08)return 'แรง'+opp+'สุทธิ 15 วินาที '+pct(-d*w[15].flow)+' รอให้ลดเหลือไม่เกิน 8%';
     if(d*w[30].move<-.5)return 'ราคา 30 วินาทีล่าสุดยังสวนทาง รอให้หยุดสวนเกิน 0.005%';
     return 'แรง'+opp+'สุทธิ 1 นาที '+pct(-d*w[60].flow)+' รอให้ลดเหลือไม่เกิน 25%';
   }
   if(v.reason.includes('สเปรด'))return b.spread>2?'ส่วนต่างราคาซื้อขายกว้าง รอให้เหลือไม่เกิน 0.02%':'คำสั่งฝั่ง'+opp+'หนาแน่น รอให้ลดลง';
   return v.reason;
 }
 function contiguous(rows,t,n){
   let count=0;
   for(let j=rows.length-1;j>=0&&count<n;j--){
     if(rows[j].t>=t)continue;
     if(rows[j].t!==t-(count+1)*60000)break;
     count++;
   }
   return count;
 }
 function preview(engine,{now,tick,futures,fbar,pressure,auction,memory}){
   const wait=reason=>({action:'WAIT',reason});
   if(!tick||Math.abs(now-tick.t)>5000)return wait('รอรายการซื้อขาย Futures ใหม่ ราคาล่าสุดยังไม่พร้อมหรือเก่าเกิน 5 วินาที');
   const t=Math.floor(now/60000)*60000;
   const live={...pressure.snapshot(tick.t+1),auction:auction.at(tick.t+1)};
   const a=futures.filter(r=>r.t<t);
   const n=engine.WINDOW-1;
   const nf=contiguous(a,t,n);
   if(nf<n)return wait('รอประวัติต่อเนื่อง · Futures '+nf+'/'+n+' แท่ง · ระบบลองโหลดใหม่อัตโนมัติ');
   if(!fbar||fbar.t!==t||tick.t<t||!Number.isFinite(fbar._seen)||Math.abs(now-fbar._seen)>5000)return wait('รอราคาและปริมาณซื้อขาย Futures ของนาทีนี้');
   // Never mutate closed history or pass an artificial future timestamp to learning.
   const current={...fbar,c:tick.p,h:Math.max(fbar.h,tick.p),l:Math.min(fbar.l,tick.p)};
   const v=engine.assess([...a,current],t+60000,null,live,memory,now);
   if(!v.evidence)return wait(v.reason);
   let reason=explain(v);
   const gaps=[];
   if(!live.windows[60]){
     const first=pressure.trades.values().next().value;
     const seconds=first?Math.min(60,Math.max(0,Math.floor((tick.t-first.first)/1000))):0;
     gaps.push(seconds<60?'สะสมแรงซื้อขาย '+seconds+'/60 วินาที':'รอรายการซื้อขายต่อเนื่อง ข้อมูลบางช่วงขาด');
   }
   if(!live.book){
     const last=pressure.depth.at(-1);
     gaps.push(!last||tick.t-last.t>1500?'รอข้อมูลคำสั่งซื้อขายสด':'กำลังวัดการเปลี่ยนแปลงของคำสั่งซื้อขาย');
   }
   if(gaps.length){const f=live.windows[15]?.flow;reason=(Number.isFinite(f)?'15 วินาทีล่าสุด '+(Math.abs(f)<.02?'แรงซื้อขายใกล้กัน':f>0?'แรงซื้อนำ':'แรงขายนำ')+' · ':'')+gaps.join(' · ');}
   return {view:v,action:gaps.length?'WAIT':v.action,reason,detail:numbers(v.evidence),time:tick.t,id:tick.id};
 }
 const api={preview,explain,numbers,contiguous};
 if(typeof module!=='undefined')module.exports=api;else root.Realtime=api;
})(globalThis);
