'use strict';
(function(root){
  const node=typeof module!=='undefined';
  const F=node?require('./features'):root.BehaviorFeatures;
  if(node)require('./model');
  const C=node?require('./context'):root.BehaviorContext;
  const build=node?require('./inference'):root.buildForecast;
  const D=node?require('./decision'):root.BehaviorDecision;
  if(node)require('./equilibrium-history');
  const Q=node?require('./equilibrium'):root.Equilibrium;
  const A=node?require('./adaptive'):root.Adaptive;
  const VERSION='BTC10-3.6',MINUTE=60000,HORIZON=600000,WINDOW=F.window;
  let predict,predictFutures;
  function valid(b){
    return b&&Number.isSafeInteger(b.t)&&b.t%MINUTE===0&&
      [b.o,b.h,b.l,b.c,b.v,b.buy,b.n].every(Number.isFinite)&&b.l>0&&
      b.h>=Math.max(b.o,b.c)&&b.l<=Math.min(b.o,b.c)&&
      b.v>=0&&b.buy>=0&&b.buy<=b.v&&b.n>=0;
  }
  function fromRest(r){
    return {t:+r[0],o:+r[1],h:+r[2],l:+r[3],c:+r[4],v:+r[5],quote:+r[7],n:+r[8],buy:+r[9]};
  }
  function seriesOK(a,t){
    return a.length===WINDOW&&a.every((b,i)=>valid(b)&&b.t===t-(WINDOW-i)*MINUTE);
  }
  function structure(x){
    const trend=x.r60*.5+x.r15*.3+x.r240*.2;
    return x.volRatio>2.5?'ผันผวนสูง':trend>.55?'ขาขึ้น':trend<-.55?'ขาลง':'แกว่งในกรอบ';
  }
  // Return explicit candidates only after confirmation. Opposite candidates cancel.
  function patterns(x,b,scale,high,low){
    const out=[];
    for(const d of [1,-1]){
      const side=d===1?'HIGH':'LOW';
      const add=(setup,label,stop)=>out.push({setup,label,d,side,stop});
      const wick=d===1?x.lowerWick:x.upperWick;
      const rejected=d===1?x.lowBreak:x.highBreak;
      const backInside=d===1?x.lowerGap:x.upperGap;
      const turn=d*x.flow1>.04&&d*x.pressureShift>.08;
      const trend=d*x.r60>.35&&d*x.r15>.35;
      if(rejected>.08&&backInside>.08&&wick>.25&&turn&&d*(b.c-b.o)>0)
        add('failed-breakout','ทะลุกรอบแล้วปิดกลับ พร้อมแรงสวน',d===1?low:high);
      if(-d*x.flow3>.08&&x.volumeRatio>1.1&&d*x.pressureShift>.12&&
          Math.abs(x.r3)<.5&&wick>.25&&d*x.r1>.05)
        add('absorption','แรงเดิมขยับราคาได้น้อยและเริ่มถูกสวน',d===1?b.l:b.h);
      if(trend&&d*x.r3>.5&&d*x.r1>.12&&d*x.flow3>.12&&d*x.flow1>.08&&
          d*(x.spot5??x.r5)>0&&d*x.impact>.1&&wick<.4&&x.volumeRatio>.75)
        add('momentum','แรงซื้อขายกับราคา Futures ต่อเนื่อง',b.c-d*.45*scale);
      const retrace=(x.r3*Math.sqrt(3)-x.r1)*d;
      if(trend&&retrace<-.25&&retrace>-2&&turn&&d*x.r1>.15&&d*(x.spot1??x.flow1)>0&&d*x.r5>-.5)
        add('pullback','พักตัวแล้วแรงกลับตามแนวโน้ม',d===1?b.l:b.h);
    }
    return out;
  }
  const NEED_LIVE='รอแรงซื้อขายต่อเนื่อง 60 วินาทีและสมุดคำสั่งสด';
  function shadowGate(e){
    const {patterns:list,forecasts,live,x}=e;
    const chosen=list[0],ten=forecasts[3];
    if(!chosen)return 'ยังไม่มีรูปแบบที่ยืนยันครบ';
    const d=chosen.d;
    if(list.some(r=>r.d!==d))return 'รูปแบบราคาให้ทิศทางขัดกัน';
    if(d*(ten.p-.5)<.06)return 'โมเดล 10 นาทียังไม่ยืนยันทิศทางถึง 56%';
    if(ten.up+ten.down<50||e.distance>6)return 'ตัวอย่างอดีตใกล้เคียงไม่พอ';
    if(d*ten.match<-.12)return 'เหตุการณ์คล้ายกันในอดีตเอนเอียงฝั่งตรงข้าม';
    if(d*(forecasts[2].p-.5)<-.03||d*(forecasts[4].p-.5)<-.03)return 'ผล 5 หรือ 15 นาทีสวนทางชัดเจน';
    if(d*x.spot5<-.55&&d*x.spotFlow3<0)return 'Spot ไม่สนับสนุน';
    if(x.volRatio>3||Math.abs(x.r1)>4)return 'ราคาเปลี่ยนฉับพลัน';
    return NEED_LIVE;
  }
  // Archive replay can evaluate candle-only gates without a live decision.
  function gate(e){
    const {forecasts,live,x}=e,ten=forecasts[3],d=e.decision?.d??(ten.p>.5?1:-1);
    if(!d)return e.decision.reason;
    if(!e.decision&&Math.abs(ten.p-.5)<.06)return 'โมเดล 10 นาทียังไม่ถึงเกณฑ์ 56%';
    if(d*(forecasts[2].p-.5)<-.03||d*(forecasts[4].p-.5)<-.03)
      return 'สัญญาณ 5 หรือ 15 นาทีสวนทางชัดเจน';
    if(x.volRatio>3||Math.abs(x.r1)>4)return 'ราคาเปลี่ยนฉับพลัน';
    const w=live?.windows,book=live?.book;
    if(!w?.[15]||!w[30]||!w[60]||!book)return NEED_LIVE;
    if(e.futuresOnly&&e.decision?.source==='model'){
      if(d*ten.raw<=0)return 'โมเดลตรวจซ้ำของ Futures ยังไม่ยืนยันทิศทาง';
      if(d*w[15].flow<=0||d*w[30].move<=0)return 'รอแรงสุทธิ 15 วินาทีและราคา Futures 30 วินาทียืนยันฝั่งเดียวกัน';
    }
    if(live.auction&&!live.auction.d)return live.auction.reason;
    if(live.auction?.d===-d)return 'ทิศทางที่ตลาดยืนยันหลังทะลุกรอบสวนกับโมเดล';
    if(e.context&&!e.context.vector)return 'ข้อมูลแรงสะสมไม่สมบูรณ์';
    if(e.context?.reversal===-d)return 'แรงเดิมถูกดูดซับและมีแรงสวนพร้อมราคายืนยัน';
    if(e.context?.curve.shortAgainst&&e.context.persistent===-d)
      return 'แรงสะสมยังสวนทิศทางและโมเดลระยะสั้นยังไม่กลับ';
    if(e.similar?.veto===-d)return 'ตัวอย่างฟีดสดที่ครบกำหนดแล้วขัดกับโมเดล';
    if(book.spread>2||d*book.imbalance<-.45)return 'สเปรดกว้างหรือสมุดคำสั่งต้านทิศทาง';
    if(d*w[15].flow<-.08||d*w[30].move<-.5||d*w[60].flow<-.25)return 'แรงซื้อขายช่วงท้ายไม่ยืนยัน';
    const opposing=d>0?'ask':'bid',wall=book[opposing+'Wall'];
    const gap=d*(wall.price-e.close)/e.scale;
    if(gap>=0&&gap<.35&&wall.persistence>.6&&wall.refills>=2&&wall.executed>0&&wall.netAdded>=wall.netRemoved)
      return 'กำแพงใกล้ราคายังถูกเติมต่อเนื่อง';
    if(live.oi!==null&&live.oi>.25&&d*w[60].move>2&&d*w[15].move<=0&&d*w[15].flow<=0)
      return 'Open Interest เร่งขึ้นแต่ราคาและแรง Futures ช่วงท้ายไม่ตาม';
    if(live.liqCount&&d*live.liqNet>0&&d*w[15].move<=0&&Math.abs(live.liqNet)>.1*w[60].total)
      return 'แรงบังคับปิดสถานะสูงแต่ราคาไม่ตาม';
    if(w[180]&&w[300]&&w[900]&&[180,300,900].every(k=>w[k].flow*d<-.25)&&d*w[30].move<0)
      return 'แรงสะสม 3 ถึง 15 นาทีสวนทางและราคายังไม่กลับ';
    return null;
  }
  function liquidity(f,scale){
    // Local extrema only after the adjacent candle has CLOSED. Cluster repeat
    // tests separately from a coarse volume profile using typical prices.
    const buckets=new Map(),pivots=[],step=scale*.25,last=f.at(-1).c;
    for(let j=1;j<f.length-1;j++){
      const b=f[j],k=Math.round((b.h+b.l+b.c)/(3*step));
      buckets.set(k,(buckets.get(k)||0)+b.v);
      for(const side of ['h','l']){
        const d=side==='h'?1:-1,price=b[side];
        if(d*(price-f[j-1][side])<=0||d*(price-f[j+1][side])<0)continue;
        const zone=pivots.find(z=>z.side===side&&Math.abs(z.price-price)<=step);
        if(zone){zone.price=(zone.price*zone.hits+price)/(zone.hits+1);zone.hits++;}
        else pivots.push({side,price,hits:1});
      }
    }
    const levels=pivots.filter(z=>z.hits>=2).sort((a,b)=>Math.abs(a.price-last)-Math.abs(b.price-last));
    const volumeNodes=[...buckets.entries()].sort((a,b)=>b[1]-a[1]).slice(0,3).map(([k,v])=>({price:k*step,v}));
    return {above:levels.find(z=>z.price>last&&z.side==='h')||null,
      below:levels.find(z=>z.price<last&&z.side==='l')||null,volumeNodes};
  }
  function assess(bars,boundary,spot=[],live=null,history=null,asOf=boundary){
    const wait=reason=>({action:'WAIT',regime:'unready',reason,waiting:'รอข้อมูลครบที่แท่งปิดถัดไป'});
    const f=bars.slice(-WINDOW),s=spot===null?null:spot.slice(-WINDOW);
    if(!seriesOK(f,boundary))return wait('ต้องใช้แท่ง Futures ปิดติดกัน 241 แท่ง');
    if(s&&!seriesOK(s,boundary))return wait('รอ Spot ปิดตรงนาทีกับ Futures');
    const rolling=asOf<boundary?live?.minute:null;
    const a=F.extract(f,s,WINDOW-1,rolling,asOf);
    if(!a)return wait('ช่วงราคาและปริมาณไม่พอ');
    let inferred;
    try{
      const run=s?(predict??=build(root.BehaviorModel,F)):(predictFutures??=build(root.BehaviorModel,F,true));
      inferred=run(a.x);
    }
    catch(err){return wait('โมเดลไม่พร้อม · '+err.message);}
    const x=Object.fromEntries(F.names.map((name,i)=>[name,a.x[i]]));
    if(!s)for(const name of F.names)if(/^(spot|basis)/.test(name))delete x[name];
    const b=f.at(-1),list=patterns(x,b,a.scale,a.high,a.low);
    const evidence={...inferred,x,live,futuresOnly:!s,version:VERSION,asOf,rolling:!!rolling,liquidity:liquidity(f,a.scale),equilibrium:s?Q.analyze(f,s):Q.single(f),high:a.high,low:a.low,scale:a.scale,close:b.c,patterns:list};
    return evaluate(evidence,asOf,history);
  }
  function evaluate(evidence,boundary,history){
    const {x,close,scale}=evidence;
    evidence.context=C.analyze(evidence);
    evidence.similar=C.compare(evidence.context,history,boundary);
    evidence.cohort=A.cohort(evidence.equilibrium,boundary,history);
    evidence.decision=D.decide(evidence);
    evidence.adaptive=A.evaluate(evidence,structure(x),boundary,history);
    const reason=gate(evidence)||evidence.adaptive.reason,{d,source,cases}=evidence.decision;
    const action=reason?'WAIT':d>0?'HIGH':'LOW';
    const aligned=evidence.patterns.find((p,i)=>cases[i].d===d&&p.d===d);
    const stop=aligned?close-d*Math.min(.25*scale,Math.abs(close-aligned.stop)):close-d*.25*scale;
    return {action,direction:reason?null:action,regime:structure(x),
      setup:source==='equilibrium'?'equilibrium-'+evidence.equilibrium.futures.state:source==='behavior'?(cases.find(p=>p.d===d)?.key||'auction'):'futures-10m',stop,
      evidence,reason:reason||evidence.decision.reason,waiting:reason?'ตรวจใหม่เมื่อได้รับข้อมูลสด':'ยืนยันราคาภายใน 5 วินาที'};
  }
  function recheck(candidate,tick,pressure,auction,fresh){
    const {view,boundary,close}=candidate;
    const decline=reason=>({ok:false,reason});
    if(tick.t<boundary||tick.t>boundary+5000||pressure.lastTrade?.id!==tick.id||
       pressure.lastTrade.t!==tick.t)return decline('รายการซื้อขายล่าสุดไม่ตรงกับราคาเข้า');
    if(!entryOK(view,close,tick.p))return decline('ราคาขยับพ้นจุดเข้าหรือหลุดระดับยกเลิก');
    const invalid=auction.confirm(view,tick,pressure);
    if(invalid)return decline(invalid);
    if(!fresh||fresh.action==='WAIT')return decline(fresh?.reason||'รอคำนวณข้อมูล Futures ล่าสุดให้ครบ');
    const update=fresh.view;
    if(!update||fresh.time!==tick.t||fresh.id!==tick.id||update.evidence.close!==tick.p||
       fresh.action!==update.action)return decline('ผลประเมินไม่ตรงกับรายการซื้อขายล่าสุด');
    const live=update.evidence.live;
    if(update.action==='WAIT')return decline(update.reason);
    if(update.action!==view.action||update.evidence.decision.source!==view.evidence.decision.source)
      return decline('ทิศทางหรือหลักฐานเปลี่ยนระหว่างรอยืนยัน');
    const e=update.evidence;
    const confirmation={adaptive:e.adaptive,equilibrium:e.equilibrium,time:tick.t,price:tick.p,decision:e.decision,live,context:e.context};
    return {ok:true,view:{...update,evidence:{...e,confirmation}}};
  }
  function entryOK(view,close,price){
    const d=view.action==='HIGH'?1:view.action==='LOW'?-1:0;
    return !!d&&Number.isFinite(price)&&price>0&&d*(price-view.stop)>0&&Math.abs(price-close)<=.25*view.evidence.scale;
  }
  function outcome(direction, entry, exit) {
    if (exit === entry) return 'tie';
    return (exit > entry) === (direction === 'HIGH') ? 'win' : 'loss';
  }
  function settle(row, tick, previous) {
    if (!row || row.result !== 'pending' || tick.t < row.expires) return null;
    if (!previous || previous.t < row.expires-5000 || tick.t > row.expires+5000 ||
        previous.id+1 !== tick.id || previous.t >= row.expires) return {result:'missing'};
    return {result:outcome(row.direction,row.price,tick.p),exit:tick.p,exitTime:tick.t};
  }
  const api={VERSION,MINUTE,HORIZON,WINDOW,valid,fromRest,assess,entryOK,outcome,settle,patterns,gate,evaluate,recheck,shadowGate,NEED_LIVE};
  if(node)module.exports=api;else root.BTC10=Object.freeze(api);
})(globalThis);
