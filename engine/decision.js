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
  // Separate the older reference from the latest five minutes. This is an
  // observable proxy for acceptance, not a claim of an equilibrium price.
  function balance(bars,scale){
    const old=bars.slice(-35,-5),recent=bars.slice(-5);
    if(old.length!==30||!(scale>0)||[...old,...recent].some(b=>!(b.quote>0&&b.v>0)))return null;
    const sum=(rows,key)=>rows.reduce((s,b)=>s+b[key],0);
    const vwap=rows=>sum(rows,'quote')/sum(rows,'v');
    const anchor=vwap(old),current=vwap(recent),shift=(current-anchor)/scale;
    const close=recent.at(-1).c,offset=(close-anchor)/scale;
    const band=Math.max(.5,Math.sqrt(old.reduce((n,b)=>n+b.v*((b.c-anchor)/scale)**2,0)/sum(old,'v')));
    const side=Math.sign(shift);
    const beyond=recent.filter(b=>side*(b.c-anchor)>band*scale);
    const fraction=sum(beyond,'v')/sum(recent,'v');
    const hi=Math.max(...recent.map(b=>b.h-anchor))/scale;
    const lo=Math.max(...recent.map(b=>anchor-b.l))/scale;
    const accepted=Math.abs(shift)>band&&beyond.length>=3&&fraction>=.6&&side*offset>band;
    const returned=Math.abs(offset)<band*.6&&Math.max(hi,lo)>band*1.5;
    const state=accepted?'shift':returned?'return':'unresolved';
    return {anchor,current,shift,offset,band,fraction,state,d:accepted?side:returned?Math.sign(lo-hi):0};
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
    const cases=e.patterns.map(profile),room=space(e);
    const patterns=consensus(cases.map(r=>r.d)),memory=consensus([archive.d,local.d]);
    const c=e.context,w=e.live?.windows;
    const flow=c.reversal||c.persistent;
    const auction=e.live?.auction?.d||0;
    const live=consensus([flow,auction]);
    const paths={cases,room,patterns,archive,local,memory,flow,auction,live,base};
    const stop=reason=>({...paths,d:0,reason,source:'wait'});
    if(!patterns&&cases.some(r=>r.d))return stop('รูปแบบราคาให้ผลย้อนหลังขัดกัน');
    if(auction&&flow&&flow!==auction)return stop('แรงสะสมขัดกับการยืนกรอบ');
    if(archive.d&&local.d&&archive.d!==local.d)return stop('ตัวอย่างสดกับคลังย้อนหลังสวนทางกัน');
    // Independent path may propose either side when the base model is weak.
    // Require a resolved setup or auction, execution pressure, sustained historical
    // bias, spot alignment and asymmetric room. No invented blended probability.
    const support=local.d?local:archive;
    const setup=patterns||auction;
    const behavior=setup&&setup===memory&&setup===live&&setup===room.d&&
      (flow||c.reversal)&&support.lower>.54&&w?.[15]?.flow*setup>0&&
      e.x.spot1*setup>0&&e.x.spotFlow3*setup>0;
    if(strong&&behavior&&setup!==base)return stop('พฤติกรรมตลาดขัดกับโมเดลที่ผ่านเกณฑ์');
    if(!strong&&!behavior)return stop('โมเดลไม่ถึง 56% และหลักฐานพฤติกรรมยังไม่ครบ');
    const d=behavior?setup:base;
    if(patterns===-d&&memory===-d)return stop('รูปแบบและเหตุการณ์คล้ายกันสวนทาง');
    if(room.d===-d&&(d>0?room.up:room.down)<.35)return stop('พื้นที่ก่อนถึงแนวต้านทิศทางสั้นเกินไป');
    if(memory===-d&&live!==d)return stop('ตัวอย่างย้อนหลังสวนทางโดยไม่มีแรงสดยืนยัน');
    const source=behavior?'behavior':'model';
    const reason=behavior?'แรงสด พื้นที่ราคา และผลย้อนหลังยืนยันทิศทางเดียวกัน':
      'โมเดล 10 นาทีผ่านเกณฑ์ · '+(100*Math.max(ten.p,1-ten.p)).toFixed(1)+'%';
    return {...paths,d,source,reason};
  }
  const api={decide,profile,estimate,space,balance};
  if(typeof module!=='undefined')module.exports=api;else root.BehaviorDecision=api;
})(globalThis);
