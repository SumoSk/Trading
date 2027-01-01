'use strict';
(function(root){
  if(typeof module!=='undefined')require('./profiles');
  const profiles=root.BehaviorProfiles;
  // A directional estimate needs enough observations and a Wilson interval
  // excluding 50%. This is a filter, not a guarantee for dependent markets.
  function estimate({up,down},min=40){
    const n=up+down,p=n?up/n:.5,z=1.96,z2=z*z;
    if(!n)return {n,p,d:0,lower:0};
    const f=Math.max(p,1-p);
    const lower=(f+z2/(2*n)-z*Math.sqrt(f*(1-f)/n+z2/(4*n*n)))/(1+z2/n);
    return {n,p,lower,d:n>=min&&lower>.5?Math.sign(p-.5):0};
  }
  function profile(pattern){
    const key=pattern.setup+'/'+pattern.side;
    const curve=profiles[key].map(r=>({h:r.h,...estimate(r,200)}));
    const ten=curve[3],d=ten.d;
    const peaks=curve.map(r=>(r.p-.5)*d);
    const peak=peaks.indexOf(Math.max(...peaks));
    const expired=!d||peaks[3]<peaks[peak]/2||curve[2].d===-d||curve[4].d===-d;
    return {key,curve,peakMinute:d?curve[peak].h:null,expired,d:expired?0:d};
  }
  // The level resolution time and the ten-minute direction are distinct labels.
  // A market can stay on a higher plateau while falling relative to entry.
  function equilibriumSignal(e,room){
    const pair=e.equilibrium,none={d:0,veto:0};
    if(!pair||pair.agreement==='conflict')return none;
    const f=pair.futures,s=pair.spot,h=pair.history,single=pair.agreement==='futures';
    if(!h||h.n<200||!f.age||!f.side)return none;
    const stats=estimate(h,200),side=f.side;
    const pos=side*(e.close-f.anchor)/f.width;
    const c=e.context,w=e.live?.windows,book=e.live?.book;
    if(!book||!w?.[15]||!w[30]||!c.vector)return none;
    const opposite=c.reversal===-side||c.persistent===-side;
    const tired=f.state==='strain'||f.state==='reverting';
    const failure=tired&&opposite&&side*w[15].move<0&&side*w[15].flow<-.08;
    const migrating=f.state==='shift'&&(single||s.state==='shift'&&s.side===side)&&
      c.persistent===side&&side*w[30].move>0&&pos>=1;
    // A pullback can happen above the original band. Require a measured
    // retracement and a fresh reversal, never fade on age alone.
    const pullback=f.state==='shift'&&(single||s.state==='shift'&&s.side===side)&&
      f.pullback>=.25&&pos>=1&&(single||s.pullback>=.25&&s.z*side>=1)&&
      c.reversal===-side&&side*w[15].move<0&&side*w[15].flow<-.08&&side*w[30].move<0;
    const veto=failure||pullback?side:migrating?-side:0;
    const d=failure||pullback?-side:migrating?side:0;
    const recent=e.cohort?estimate(e.cohort,200):null;
    const direction=stats.d||recent?.d||0;
    const conflict=recent?.d&&stats.d&&recent.d!==stats.d;
    const target=failure?h.back:h.hold;
    const roomLeft=d>0?room.up:room.down;
    const timing=target.within10/h.n;
    // Gate on both historical outcomes and current location. No extrapolation
    // after the price has reached its return zone or exceeded the event peak.
    const ok=d&&!conflict&&direction===d&&(single||pair.agreement==='aligned')&&pos>.55&&
      (!failure||pos<f.peak)&&timing>=.4&&(single?2*target.within10>target.n:target.median<=10)&&roomLeft>=.5&&
      book.imbalance*d>-.1&&(single?e.x.r1*d>0&&e.x.flow1*d>0:e.x.spot1*d>0&&e.x.spotFlow3*d>0);
    return {d:ok?d:0,veto,stats,recent,timing,position:pos,kind:pullback?'pullback':failure?'return':migrating?'shift':'watch'};
  }
  function space(e){
    const l=e.liquidity,b=e.live?.book;
    const obstacles=[];
    function level(price,type){
      const delta=(price-e.close)/e.scale;
      if(Number.isFinite(delta)&&Math.abs(delta)>.02)obstacles.push({delta,type});
    }
    if(l.above?.price>e.close)level(l.above.price,'resistance');
    if(l.below?.price<e.close)level(l.below.price,'support');
    for(const node of l.volumeNodes)level(node.price,'volume');
    for(const w of [b?.bidWall,b?.askWall])
      if(w?.persistence>.6&&w.executed>0&&w.refills>=2&&w.netAdded>=w.netRemoved)level(w.price,'wall');
    const room=d=>Math.min(3,...obstacles.filter(v=>v.delta*d>0).map(v=>v.delta*d));
    const up=room(1),down=room(-1);
    return {up,down,obstacles,d:up>down*1.5&&down<1?1:down>up*1.5&&up<1?-1:0};
  }
  const consensus=arr=>{
    const signs=new Set(arr.filter(Boolean));
    return signs.size===1?[...signs][0]:0;
  };
  function decide(e){
    const ten=e.forecasts[3],base=Math.sign(ten.p-.5),strong=Math.abs(ten.p-.5)>=.06;
    const archive=e.distance<=6?estimate(ten):{d:0};
    const local=e.similar?estimate(e.similar.profile[3],60):{d:0};
    const cases=e.patterns.map(p=>{
      const stats=profile(p);
      // Exclude profiles originally selected with cross-market filters.
      return e.futuresOnly&&['momentum','pullback'].includes(p.setup)?{...stats,d:0,curve:[],expired:true}:stats;
    }),room=space(e);
    const patterns=consensus(cases.map(r=>r.d)),memory=consensus([archive.d,local.d]);
    const c=e.context,w=e.live?.windows;
    const flow=c.reversal||c.persistent;
    const auction=e.live?.auction?.d||0;
    const live=consensus([flow,auction]);
    const eq=equilibriumSignal(e,room);
    const paths={eq,cases,room,patterns,archive,local,memory,flow,auction,live,base};
    const stop=reason=>({...paths,d:0,reason,source:'wait'});
    if(!patterns&&cases.some(r=>r.d))return stop('รูปแบบราคาให้ผลย้อนหลังขัดกัน');
    if(auction&&flow&&flow!==auction)return stop('แรงสะสมขัดกับการยืนกรอบ');
    if(archive.d&&local.d&&archive.d!==local.d)return stop('ตัวอย่างสดกับคลังย้อนหลังสวนทางกัน');
    // Independent path may propose either side when the base model is weak.
    // Require a resolved setup or auction, execution pressure, sustained historical
    // bias, price alignment and asymmetric room. No invented blended probability.
    const support=local.d?local:archive;
    const setup=patterns||auction;
    const behavior=setup&&setup===memory&&setup===live&&setup===room.d&&
      (flow||c.reversal)&&support.lower>.54&&w?.[15]?.flow*setup>0&&
      (e.futuresOnly?e.x.r1*setup>0&&e.x.flow1*setup>0:e.x.spot1*setup>0&&e.x.spotFlow3*setup>0);
    if(strong&&behavior&&setup!==base)return stop('พฤติกรรมตลาดขัดกับโมเดลที่ผ่านเกณฑ์');
    const dynamic=eq.d&&memory===eq.d&&support.lower>.54&&live===eq.d&&
      (!patterns||patterns===eq.d)&&Math.sign(e.forecasts[2].p-.5)===eq.d;
    if(dynamic&&strong&&base!==eq.d)return stop('สมดุลกับโมเดลหลักให้ทิศทางตรงข้าม');
    if(!strong&&!behavior&&!dynamic)return stop('ทิศทางยังไม่ชัดและแรงซื้อขายยังไม่ยืนยัน');
    const d=dynamic?eq.d:behavior?setup:base;
    if(eq.veto===d)return stop(eq.kind==='pullback'?'แรงสวนยืนยันการย่อในฐานใหม่':eq.kind==='return'?'แรงพยุงราคาเริ่มหมดและมีแรงสวนสด':'Futuresยืนฐานใหม่พร้อมแรงต่อเนื่อง');
    if(patterns===-d&&memory===-d)return stop('รูปแบบและเหตุการณ์คล้ายกันสวนทาง');
    if(room.d===-d&&(d>0?room.up:room.down)<.35)return stop('พื้นที่ก่อนถึงแนวต้านทิศทางสั้นเกินไป');
    if(memory===-d&&live!==d)return stop('ตัวอย่างย้อนหลังสวนทางโดยไม่มีแรงสดยืนยัน');
    const source=dynamic?'equilibrium':behavior?'behavior':'model';
    const reason=dynamic?(eq.kind==='pullback'?'ราคาย่อภายในฐานใหม่Futures มีแรงกลับทิศยืนยัน':eq.kind==='return'?'แรงพยุงหมดและราคากำลังกลับเข้าฐาน':'Futuresย้ายฐานพร้อมแรงต่อเนื่อง'):behavior?'แรงสด พื้นที่ราคา และผลย้อนหลังยืนยันทิศทางเดียวกัน':
      'โมเดล 10 นาทีผ่านเกณฑ์ · '+(100*Math.max(ten.p,1-ten.p)).toFixed(1)+'%';
    return {...paths,d,source,reason};
  }
  const api={decide,profile,estimate,space,equilibriumSignal};
  if(typeof module!=='undefined')module.exports=api;else root.BehaviorDecision=api;
})(globalThis);
