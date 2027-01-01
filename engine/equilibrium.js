'use strict';
(function(root){
  // Rolling local centre; freeze the pre-event reference on the first excursion.
  function reference(rows,end){
    let q=0,v=0,r=0;
    for(let i=end-30;i<end;i++){
      const b=rows[i];
      if(!(b.v>0&&b.quote>0&&Number.isFinite(b.quote)))return null;
      q+=b.quote;v+=b.v;r+=b.h-b.l;
    }
    const anchor=q/v,scale=r/30;
    if(!(scale>0))return null;
    let variance=0;
    for(let i=end-30;i<end;i++)variance+=rows[i].v*(rows[i].c-anchor)**2;
    return {anchor,scale,width:Math.max(.75*scale,Math.sqrt(variance/v)),normal:v/30};
  }
  function effort(rows,start,end,ref,side){
    let total=0,net=0,q=0;
    for(let j=start;j<=end;j++){
      const b=rows[j];
      total+=b.v;net+=2*b.buy-b.v;q+=b.quote;
    }
    const work=side*net/(ref.normal*(end-start+1));
    const progress=side*(rows[end].c-rows[start-1].c)/ref.scale;
    return {work,progress,flow:side*net/total,efficiency:progress/(.1+Math.abs(work)),vwap:q/total};
  }
  function observe(rows,i=rows.length-1){
    if(i<44)return null;
    for(let j=i-44;j<=i;j++){
      const b=rows[j];
      if(!(b.v>0&&b.quote>0&&Number.isFinite(b.quote)&&b.buy>=0&&b.buy<=b.v)||
        (j>i-44&&b.t!==rows[j-1].t+60000))return null;
    }
    let ref,start,side=0,peak=0;
    // Find the earliest still-open crossing from inside a contemporaneous band.
    for(let j=i-14;j<=i;j++){
      const a=reference(rows,j);if(!a)continue;
      const z=(rows[j].c-a.anchor)/a.width,d=Math.sign(z);
      if(Math.abs(z)<1.25||d*(rows[j-1].c-a.anchor)>=1.25*a.width)continue;
      let ended=false;
      for(let k=j+1;k<i;k++)if(d*(rows[k].c-a.anchor)<=.45*a.width){ended=true;break;}
      if(!ended){ref=a;side=d;start=j;break;}
    }
    if(!ref){
      ref=reference(rows,i);if(!ref)return null;
      const z=(rows[i].c-ref.anchor)/ref.width;
      if(Math.abs(z)<=1)return {...ref,state:'balance',side:0,d:0,z,age:0};
      // No observed crossing in the lookback. Do not infer an event age.
      return {...ref,state:'extended',side:Math.sign(z),d:0,z,age:null};
    }
    const age=i-start+1,z=(rows[i].c-ref.anchor)/ref.width;
    let beyond=0,v=0,outside=0;
    for(let j=start;j<=i;j++){
      const distance=side*(rows[j].c-ref.anchor)/ref.width;
      peak=Math.max(peak,distance);
      if(j>=i-4){
        v+=rows[j].v;
        if(distance>=1){beyond++;outside+=rows[j].v;}
      }
    }
    const now=effort(rows,i-1,i,ref,side),before=effort(rows,i-4,i-2,ref,side);
    const fraction=outside/v,pullback=peak-side*z;
    const costRising=now.work>.10&&now.work>before.work&&now.efficiency<.5*Math.max(0,before.efficiency);
    const exhausted=age>=2&&pullback>.4&&now.progress<0&&
      (costRising||before.work>.1&&now.flow<-.08);
    const migrated=age>=4&&beyond>=3&&fraction>=.6&&side*z>=1&&
      side*(now.vwap-ref.anchor)>=ref.width&&pullback<.75;
    const state=side*z<=.45?'returned':exhausted?'reverting':costRising?'strain':
      migrated?'shift':'imbalance';
    const d=state==='reverting'?-side:state==='shift'?side:0;
    return {...ref,side,d,state,z,age,peak,pullback,fraction,now,before,costRising,start:rows[start].t};
  }
  function classify(futures,spot){
    if(!futures||!spot)return null;
    const f=futures,s=spot;
    const agreement=f.side*s.side<0||f.d*s.d<0?'conflict':
      f.side!==0&&f.side===s.side&&(f.d===s.d||s.state===f.state)?'aligned':'mixed';
    const key=f.age? [f.state,f.side,agreement,f.age<=3?'early':'late'].join('/'):null;
    return {futures,spot,agreement,key};
  }
  function analyze(f,s){
    const pair=classify(observe(f),observe(s));
    if(!pair)return null;
    const stat=pair.key&&root.EquilibriumHistory?.[pair.key];
    return {...pair,history:stat||null};
  }
  function single(rows){
    const f=observe(rows);if(!f)return null;
    const age=f.age<=3?'early':'late';
    const key=f.age?[f.state,f.side,'futures',age].join('/'):null;
    let history=null;
    // Combine disjoint recorded counts. Never average conditional medians.
    if(key)for(const [name,r] of Object.entries(root.EquilibriumHistory||{})){
      const [state,side,,band]=name.split('/');
      if(state!==f.state||+side!==f.side||age!==band)continue;
      history??={n:0,up:0,down:0,back:{n:0,within10:0},hold:{n:0,within10:0}};
      for(const field of ['n','up','down'])history[field]+=r[field];
      for(const field of ['back','hold'])for(const k of ['n','within10'])history[field][k]+=r[field][k];
    }
    return {futures:f,key,history,agreement:'futures'};
  }
  const api={observe,classify,analyze,single};
  if(typeof module!=='undefined')module.exports=api;else root.Equilibrium=api;
})(globalThis);
