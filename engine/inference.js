'use strict';
(function(root){
  function build(model,F,futuresOnly=false){
    if(!model||model.version!=='BTC10-3.1'||model.features.join()!==F.names.join()||
      model.models.map(m=>m.h).join()!==F.horizons.join()||model.bank.length<model.k)
      throw new Error('ชุดโมเดล Gen 3.1 ไม่ครบ');
    // Preserve the archived model for replay. Never evaluate a live tree or
    // distance coordinate that needs a spot or cross-market measurement.
    const allowed=i=>!futuresOnly||!(/^(spot|basis)/.test(F.names[i]));
    const ensembles=model.models.map(m=>({...m,trees:m.trees.filter(([splits])=>splits.every(([n])=>allowed(n)))}));
    const active=model.ids.map(allowed);
    if(futuresOnly&&typeof module!=='undefined')require('./futures-model');
    const fit=futuresOnly?root.FuturesFit:null;
    if(futuresOnly&&(!fit||fit.ids.join()!==model.ids.filter(allowed).join()))throw Error('โมเดล Futures ไม่ครบ');
    function forecast(input){
      const x=input.map(Math.fround);
      if(x.length!==F.names.length||!x.every(Number.isFinite))throw Error('ข้อมูลโมเดลไม่ครบ');
      const z=model.ids.map((n,i)=>Math.max(-4,Math.min(4,(x[n]-model.mean[i])/model.std[i])));
      // Fixed-size sorted shortlist avoids sorting the whole archive on mobile.
      const near=[];
      for(const row of model.bank){
        let dist=0;
        const worst=near.length===model.k?near[model.k-1].dist:Infinity;
        for(let j=0;j<z.length&&dist<worst;j++)if(active[j])dist+=(z[j]-row[j+1]/30)**2;
        if(dist>=worst)continue;
        let index=near.length;
        while(index&&near[index-1].dist>dist)index--;
        near.splice(index,0,{row,dist});
        if(near.length>model.k)near.pop();
      }
      const inputs=fit?[1,...z.filter((_,i)=>active[i])]:null;
      const forecasts=ensembles.map(({h,trees,coef},i)=>{
        let raw=0,sum=0,weight=0,up=0,down=0;
        for(const [splits,leaves] of trees){
          let index=0;
          for(let k=0;k<splits.length;k++){
            const [n,border]=splits[k];
            if(x[n]>Math.fround(border))index|=1<<k;
          }
          raw+=leaves[index];
        }
        for(const {row,dist} of near){
          const y=row[1+z.length+i];
          sum+=y/(1+dist);weight+=Math.abs(y)/(1+dist);
          if(y>0)up++;if(y<0)down++;
        }
        const match=sum/Math.max(1e-12,weight);
        if(fit){
          const {w}=fit.models[i];
          const score=inputs.reduce((s,v,j)=>s+v*w[j],0);
          return {h,p:1/(1+Math.exp(-score)),up,down,match,raw,treeCount:trees.length};
        }
        const logit=coef[0]+coef[1]*raw+coef[2]*match;
        return {h,p:1/(1+Math.exp(-logit)),up,down,match,raw};
      });
      if(!forecasts.every(r=>Number.isFinite(r.p)))throw Error('ผลโมเดลไม่สมบูรณ์');
      return {forecasts,neighbors:near.length,distance:Math.sqrt(near.at(-1).dist),closest:near[0].row[0]*60000};
    }
    return forecast;
  }
  if(typeof module!=='undefined')module.exports=build;else root.buildForecast=build;
})(globalThis);
