/* BTCUSDT perpetual, one closed-minute decision per minute. Rules frozen before replay. */
(function (root) {
  'use strict';
  const VERSION = 'BTC10-2.0';
  const MINUTE = 60000;
  const HORIZON = 10 * MINUTE;
  const WINDOW = 31;
  const EXTENSION = 1.5;
  const median = a => [...a].sort((x, y) => x - y)[Math.floor(a.length / 2)];
  function valid(b) {
    return b && Number.isSafeInteger(b.t) && b.t % MINUTE === 0 &&
      [b.o,b.h,b.l,b.c,b.v,b.buy].every(Number.isFinite) && b.l > 0 &&
      b.h >= Math.max(b.o,b.c) && b.l <= Math.min(b.o,b.c) &&
      b.v >= 0 && b.buy >= 0 && b.buy <= b.v;
  }
  function fromRest(r) {
    return {t:+r[0], o:+r[1], h:+r[2], l:+r[3], c:+r[4], v:+r[5], buy:+r[9], quote:r[7]==null?NaN:+r[7]};
  }
  function assess(bars, boundary) {
    const b = bars.slice(-WINDOW);
    const wait = {direction:null, action:'WAIT', regime:'unready', setup:null, evidence:null,
      reason:'รอแท่งปิด 31 แท่งที่ต่อเนื่องกัน', waiting:'รอข้อมูล BTC Futures ครบ'};
    if (b.length !== WINDOW || !b.every(valid) || b.at(-1).t + MINUTE !== boundary ||
        b.some((x,i) => i > 0 && x.t !== b[i-1].t + MINUTE)) return wait;
    const last = b.at(-1), prior = b.slice(0,-1);
    const ranges = prior.slice(1).map((x,i) => Math.max(x.h-x.l, Math.abs(x.h-prior[i].c), Math.abs(x.l-prior[i].c)));
    const scale = median(ranges);
    if (!(scale > 0)) return {...wait, reason:'ช่วงราคาย้อนหลังแคบเกินไป'};
    // USD-M quote turnover / BTC base volume gives the actual traded VWAP.
    const recent = b.slice(-30);
    if (recent.some(x => !Number.isFinite(x.quote) || x.quote < 0 ||
        (x.v > 0 && x.quote <= 0) || (x.v === 0 && x.quote !== 0))) {
      return {...wait, reason:'ข้อมูลมูลค่าซื้อขายของแท่งย้อนหลังยังไม่ครบ',
        waiting:'รอแท่ง Futures ที่มีทั้งปริมาณ BTC และมูลค่า USDT'};
    }
    const totalVolume=recent.reduce((sum,x)=>sum+x.v,0);
    const lastThree=recent.slice(-3);
    const volume3=lastThree.reduce((sum,x)=>sum+x.v,0);
    if (!(totalVolume>0 && volume3>0)) return {...wait,reason:'ยังไม่มีปริมาณซื้อขายเพียงพอสำหรับคำนวณ'};
    const vwap=recent.reduce((sum,x)=>sum+x.quote,0)/totalVolume;
    const distance=last.c-vwap;
    const jump=last.c-prior.at(-1).c;
    const threshold=EXTENSION*scale;
    const evidence={vwap,scale,distance,jump,threshold,close:last.c,previous:prior.at(-1).c,
      flow:2*lastThree.reduce((sum,x)=>sum+x.buy,0)/volume3-1};
    if (Math.abs(distance)<=threshold) {
      return {...wait,regime:'near',evidence,reason:'ราคาปิดยังอยู่ใกล้ราคาเฉลี่ยซื้อขาย 30 นาที',
        waiting:'รอราคาห่างจากค่าเฉลี่ยเกิน 1.5 เท่าของช่วงราคาปกติ'};
    }
    const above=distance>0,regime=above?'above':'below';
    const direction=above?'LOW':'HIGH';
    if (Math.sign(jump)!==-Math.sign(distance)) {
      return {...wait,regime,evidence,reason:above?'ราคายังอยู่สูงกว่า VWAP และแท่งล่าสุดยังไม่ปิดลง':'ราคายังอยู่ต่ำกว่า VWAP และแท่งล่าสุดยังไม่ปิดขึ้น',
        waiting:above?'รอแท่งปิดต่ำกว่าแท่งก่อน ขณะที่ราคายังห่างเหนือ VWAP':'รอแท่งปิดสูงกว่าแท่งก่อน ขณะที่ราคายังห่างใต้ VWAP'};
    }
    return {action:direction,direction,regime,setup:'vwap-reversion',evidence,
      reason:above?'ราคาห่างเหนือ VWAP และเริ่มปิดย้อนลง':'ราคาห่างใต้ VWAP และเริ่มปิดย้อนขึ้น',
      waiting:'รอราคาซื้อขายสดภายใน 5 วินาทีหลังปิดแท่ง'};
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
  function entryOK(view, close, price) {
    return view.action !== 'WAIT' && Number.isFinite(price) && price > 0 && Math.abs(price-close) <= .25*view.evidence.scale;
  }
  const api = {VERSION,MINUTE,HORIZON,WINDOW,entryOK,fromRest,valid,assess,outcome,settle};
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.BTC10 = Object.freeze(api);
})(globalThis);
