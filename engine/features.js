'use strict';
// Identical feature extraction in archive replay and live inference.
// Archive uses UTC closes. Live inference supplies the observed trailing minute.
(function(root){
const horizons=[1,3,5,10,15];
const names=['r1','r3','r5','r15','r60','r240','flow1','flow3','flow5','flow15',
 'effort','impact','absorption','acceleration','volRatio','rangeLocation','upperGap','lowerGap',
 'upperWick','lowerWick','volumeRatio','spot1','spot5','spotFlow3','basisBP','basisChange',
 'quarterTurn','hourSin','hourCos','tradeRate','pressureShift','highBreak','lowBreak'];
function extract(f,s,i,rolling=null,asOf=f[i].t+60000){
  const b=f[i], p=s?.[i], t=asOf;
  let range=0, recent=0, volume=0, count=0, high=-Infinity, low=Infinity;
  for(let j=i-60;j<i;j++){
    const r=f[j], d=r.h-r.l;
    range+=d; volume+=r.v; count+=r.n;
    if(j>=i-5)recent+=d;
    if(j>=i-30){high=Math.max(high,r.h);low=Math.min(low,r.l);}
  }
  if(!(volume>0&&count>0&&range>0&&high>low))return null;
  const scale=range/60;
  function flow(a,k,end=i){
    let total=0,buy=0;
    for(let j=end-k+1;j<=end;j++){total+=a[j].v;buy+=a[j].buy;}
    return total?2*buy/total-1:0;
  }
  const ret=k=>(b.c-f[i-k].c)/scale/Math.sqrt(k);
  const imbalance=flow(f,1), effort=imbalance*b.v*60/volume;
  const basis=j=>s?10000*(f[j].c/s[j].c-1):0;
  const angle=2*Math.PI*(t%86400000)/86400000;
  const x=[ret(1),ret(3),ret(5),ret(15),ret(60),ret(240),
    imbalance,flow(f,3),flow(f,5),flow(f,15),
    effort,ret(1)/(0.25+Math.abs(effort)),effort/(0.25+Math.abs(ret(1))),
    ret(1)-(f[i-1].c-f[i-3].c)/(2*scale),recent/5/scale,
    (b.c-low)/(high-low),(high-b.c)/scale,(b.c-low)/scale,
    (b.h-Math.max(b.o,b.c))/scale,(Math.min(b.o,b.c)-b.l)/scale,
    b.v*60/volume,p?(p.c-s[i-1].c)/scale:0,p?(p.c-s[i-5].c)/scale/Math.sqrt(5):0,s?flow(s,3):0,
    basis(i),basis(i)-basis(i-5),+(t%900000===0),Math.sin(angle),Math.cos(angle),
    b.n*60/count,flow(f,1)-flow(f,3,i-1),(b.h-high)/scale,(low-b.l)/scale];
  if(rolling){
    // Use executions rather than extrapolating a partly formed UTC candle.
    const r=rolling,one=(b.c-r.prior)/scale,flow60=2*r.buy/r.v-1,work=flow60*r.v*60/volume;
    x[0]=one;x[6]=flow60;x[10]=work;x[11]=one/(.25+Math.abs(work));
    x[12]=work/(.25+Math.abs(one));x[13]+=one-ret(1);
    x[18]=(r.h-Math.max(r.o,b.c))/scale;x[19]=(Math.min(r.o,b.c)-r.l)/scale;
    x[20]=r.v*60/volume;x[26]=+(Math.floor(t/60000)%15===0);
    x[29]=r.n===null?1:r.n*60/count;x[30]=flow60-flow(f,3,i-1);
  }
  return x.every(Number.isFinite)?{x,scale,high,low}:null;
}
const spec={extract,names,horizons,window:241};
if(typeof module!=='undefined')module.exports=spec;else root.BehaviorFeatures=spec;
})(globalThis);
