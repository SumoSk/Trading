'use strict';
(function(root){
 const day=86400000,span=600000;
 // Record forecasts before their outcomes exist, including abstentions.
 function votes(e){
   const p=e.forecasts[3].p,c=e.context,a=e.decision;
   const signed=(x,threshold)=>Math.abs(x)>=threshold?Math.sign(x):0;
   return {model:signed(p-.5,.06),pattern:a.patterns,analog:a.memory,
     equilibrium:e.equilibrium?.futures?.d||0,auction:a.auction,
     pressure:c.reversal||c.persistent,flow15:signed(e.live?.windows?.[15]?.flow,.12),
     depth:signed(e.live?.book?.imbalance,.2),space:a.room.d};
 }
 function sample(row){
   const a=row.evidence?.adaptive,y=row.labels?.[10];
   if(!a||!row.evidence.context.vector||![-1,1].includes(y))return null;
   return {t:row.sampledAt??row.boundary,end:row.labeledAt??(row.sampledAt??row.boundary)+span,
     regime:a.regime,votes:a.votes,y,key:row.evidence.equilibrium?.key};
 }
 function settlement(state,entry){
   if(!['win','loss'].includes(entry.result)||!entry.evidence?.adaptive)return;
   const r={version:entry.version,t:entry.time,end:entry.exitTime??entry.expires,regime:entry.regime,
     source:entry.evidence.decision.source,d:entry.direction==='HIGH'?1:-1,win:entry.result==='win'};
   state.feedback=[...(state.feedback||[]),r].sort((a,b)=>a.t-b.t).slice(-1008);
 }
  // Direction after the same joint state, independent of the time-to-level label.
  function cohort(pair,t,memory){
    if(!pair?.key||!['aligned','futures'].includes(pair.agreement)||!memory?.training)return null;
    let next=0,up=0,down=0;
    const rows=[...memory.training.values()].filter(r=>r.key===pair.key&&r.t>=t-7*day&&r.end<t)
      .sort((a,b)=>a.t-b.t);
    for(const r of rows){
      if(r.t<next)continue;
      next=r.t+900000;if(r.y>0)up++;else if(r.y<0)down++;
    }
    return {up,down};
  }
  function evaluate(e,regime,t,memory){
   const current=votes(e),d=e.decision.d;
   const result={regime,votes:current,experts:{},support:0,opposition:0,actual:0,reason:null};
   if(!memory?.training)return result;
   const rows=[...memory.training.values()].filter(r=>r.regime===regime&&(r.end??r.t+span)<t&&r.t>=t-7*day)
     .sort((a,b)=>a.t-b.t);
   // Never count overlapping labels twice within a directional expert.
   for(const [name,v] of Object.entries(current)){
     if(!v)continue;
     let next=0,n=0,mass=0,wins=0;
     for(const r of rows){
       if(r.t<next||r.votes[name]!==v)continue;
       const w=2**(-(t-r.t)/(2*day));
       next=Math.max(r.t+span,r.end??0);n++;mass+=w;if(r.y===v)wins+=w;
     }
     // Symmetric prior shrinks noisy streaks toward zero influence.
     const skill=(2*wins-mass)/(mass+24);
     const weight=n>=40&&mass>=20?Math.max(0,Math.min(.35,skill)):0;
     result.experts[name]={n,weight};
     if(v===d)result.support+=weight;else result.opposition+=weight;
   }
   if(!d)return result;
   // Cap correlated order-flow votes together.
   const groups=[['flow15','pressure','depth','auction'],['pattern','equilibrium','space'],['analog'],['model']];
   const total=side=>groups.reduce((s,g)=>s+Math.max(0,...g.map(k=>current[k]===side?result.experts[k].weight:0)),0);
   result.support=total(d);result.opposition=total(-d);
   const candidates=(memory.feedback||[]).filter(r=>(!e.version||r.version===e.version)&&r.end<t&&r.t>=t-7*day&&r.d===d&&
      r.regime===regime&&r.source===e.decision.source);
   // Track early, middle and late entries separately. Require independent
   // settled trades and a 95% upper confidence bound below chance to veto.
   const phase=ms=>Math.floor((ms%60000)/20000);
   let pn=0,pw=0,until=0;
   for(const r of candidates){
     if(r.t<until||phase(r.t)!==phase(t))continue;
     until=r.end;pn++;if(r.win)pw++;
   }
   result.phase={index:phase(t),n:pn,wins:pw};
   const failing=pn>=20&&pw+1.96*Math.sqrt(pn)/2<pn/2;
   let next=0,wins=0;
   for(const r of candidates){
     if(r.t<next)continue;
     next=r.end;result.actual++;if(r.win)wins++;
   }
   result.actualWins=wins;
   const weak=result.actual>=20&&wins/result.actual<.45;
   if(failing)result.reason='ผลจริงช่วง '+phase(t)*20+'–'+(phase(t)*20+19)+' วินาทีในตลาดแบบนี้อ่อนลง ชนะ '+pw+'/'+pn+' รอบ รอประเมินช่วงถัดไป';
   else if(result.opposition-result.support>=.20)
     result.reason='ข้อมูลย้อนหลังในสภาวะนี้ให้น้ำหนักฝั่งตรงข้ามมากกว่า';
   else if(weak&&result.support<=result.opposition+.05)
     result.reason='ผลงานสดฝั่งนี้อ่อนลง รอหลักฐานสนับสนุนเพิ่ม';
   return result;
 }
 const api={evaluate,sample,settlement,cohort};
 if(typeof module!=='undefined')module.exports=api;else root.Adaptive=api;
})(globalThis);
