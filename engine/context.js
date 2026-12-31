'use strict';
(function(root){
const spans=[1,3,5,10,15];
const clamp=x=>Math.max(-4,Math.min(4,x));
function decay(forecasts){
  const d=forecasts[3].p>.5?1:-1;
  const edges=forecasts.map(r=>d*(r.p-.5));
  const peak=edges.indexOf(Math.max(...edges));
  const reversed=edges.findIndex((e,i)=>i>peak&&e<=0);
  const half=edges.findIndex((e,i)=>i>peak&&e<=edges[peak]/2);
  return {peakMinute:spans[peak],halfBy:spans[half]??null,reversalBy:spans[reversed]??null,
    shortAgainst:edges[0]<-.03&&edges[1]<-.03,fade:edges[peak]-edges[3],edges};
}
function analyze(e){
  const w=e.live?.windows,b=e.live?.book;
  const result={curve:decay(e.forecasts),segments:[],vector:null};
  if(!w?.[60]||!w[30]||!w[15]||!b)return result;
  // Compare non-overlapping cohorts. Nested 15/30/60s flow would count
  // the same last trade three times. The longest horizon is optional.
  let prev;
  for(const sec of [15,30,60,180,300,900]){
    const row=w[sec];
    if(!row)break;
    const total=row.total-(prev?.total||0),net=row.net-(prev?.net||0);
    const duration=sec-(prev?.sec||0);
    const move=10000*((1+row.move/10000)/(1+(prev?.move||0)/10000)-1);
    result.segments.push({sec,total,net,flow:total>0?net/total:0,move,rate:net/duration,
      impact:total>0?move/(total/1e6):null});
    prev={...row,sec};
  }
  const [last,prior,older]=result.segments;
  const scaleBP=10000*e.scale/e.close;
  result.acceleration=(last.rate-prior.rate)/(w[60].total/60);
  result.speedChange=(last.move-prior.move)/scaleBP;
  const push=Math.sign(older.flow);
  result.persistent=push!==0&&[last,prior,older].every(r=>push*r.flow>.08)?push:0;
  const wall=push>0?b.askWall:b.bidWall;
  const absorbed=Math.abs(older.flow)>.18&&push*older.move<.12*scaleBP&&
    wall.executed>0&&wall.refills>=2&&wall.persistence>.4;
  result.absorbed=absorbed?push:0;
  result.reversal=absorbed&&push*last.flow<-.08&&push*last.move<0?-push:0;
  const pressure=(side)=>(b[side+'Add']-b[side+'Remove'])/Math.max(1e-6,b[side+'Add']+b[side+'Remove']);
  const v=[last.flow*3,prior.flow*3,older.flow*3,last.move/scaleBP,older.move/scaleBP,
    result.acceleration,result.speedChange,b.imbalance*3,pressure('bid')*3,pressure('ask')*3,
    e.x.r15,e.x.r60,e.x.spotFlow3*3,e.x.basisChange,e.x.volRatio-1,result.absorbed,result.reversal];
  if(v.every(Number.isFinite))result.vector=v.map(clamp);
  return result;
}
function compare(context,history,boundary){
  if(!context.vector||!history)return null;
  const matches=[];
  for(const row of history.values()){
    if(row.t+15*60000>=boundary||row.t<boundary-7*86400000||row.v.length!==context.vector.length)continue;
    let dist=0;
    for(let i=0;i<row.v.length;i++)dist+=(context.vector[i]-row.v[i])**2;
    if(dist/context.vector.length<=.8)matches.push({row,dist});
  }
  matches.sort((a,b)=>a.dist-b.dist);
  const chosen=[];
  for(const {row} of matches){
    if(chosen.some(other=>Math.abs(other.t-row.t)<15*60000))continue;
    chosen.push(row);if(chosen.length===100)break;
  }
  const profile=spans.map((h,i)=>{
    const up=chosen.filter(r=>r.labels[i]===1).length,down=chosen.filter(r=>r.labels[i]===-1).length;
    return {h,up,down,tie:chosen.length-up-down};
  });
  // Only use strong disagreement as a veto. Never inflate the calibrated probability.
  const {up,down}=profile[3],n=up+down;
  const margin=n?2.58*Math.sqrt(.25/n):1;
  const veto=n>=60&&Math.abs(up/n-.5)>margin?Math.sign(up-down):0;
  return {count:chosen.length,profile,veto};
}
const api={analyze,compare,decay};
if(typeof module!=='undefined')module.exports=api;else root.BehaviorContext=api;
})(globalThis);
