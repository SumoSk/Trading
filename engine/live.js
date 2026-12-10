/* BTCUSDT perpetual, one closed-minute decision per minute. Rules frozen before replay. */
(function (root) {
  'use strict';
  const VERSION = 'BTC10-1.0';
  const MINUTE = 60000;
  const HORIZON = 10 * MINUTE;
  const WINDOW = 31;
  const side = n => n > 0 ? 'HIGH' : n < 0 ? 'LOW' : null;
  const median = a => [...a].sort((x, y) => x - y)[Math.floor(a.length / 2)];
  function valid(b) {
    return b && Number.isSafeInteger(b.t) && b.t % MINUTE === 0 &&
      [b.o,b.h,b.l,b.c,b.v,b.buy].every(Number.isFinite) && b.l > 0 &&
      b.h >= Math.max(b.o,b.c) && b.l <= Math.min(b.o,b.c) &&
      b.v >= 0 && b.buy >= 0 && b.buy <= b.v;
  }
  function fromRest(r) {
    return {t:+r[0], o:+r[1], h:+r[2], l:+r[3], c:+r[4], v:+r[5], buy:+r[9]};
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
    const path = b.slice(-13);
    const move = last.c-path[0].c;
    const distance = path.slice(1).reduce((s,x,i) => s + Math.abs(x.c-path[i].c),0);
    const efficiency = distance ? Math.abs(move)/distance : 0;
    const sign = Math.sign(move);
    const directional = efficiency >= .40 && Math.abs(move) >= 1.5*scale;
    const shock = Math.max(last.h-last.l,Math.abs(last.c-prior.at(-1).c)) > 3*scale;
    const recent = b.slice(-3);
    const volume = recent.reduce((s,x)=>s+x.v,0);
    const flow = volume ? 2*recent.reduce((s,x)=>s+x.buy,0)/volume-1 : null;
    const evidence = {efficiency, move, scale, flow};
    const view = {...wait, regime:shock?'shock':directional?'trend':'range',
      direction:directional?side(move):null, evidence};
    if (shock) return {...view, reason:'แท่งล่าสุดผันผวนผิดจากช่วงก่อนหน้า', waiting:'รอช่วงราคาแต่ละแท่งกลับมาปกติ'};
    if (!directional) return {...view, reason:'ราคาแกว่งกลับไปมา หรือเคลื่อนสุทธิน้อย', waiting:'รอทิศทาง 12 นาทีชัดขึ้น'};
    const zone = prior.slice(-8);
    const broken = sign > 0 ? last.c > Math.max(...zone.map(x=>x.h)) : last.c < Math.min(...zone.map(x=>x.l));
    const pullback = sign*(prior.at(-1).c-prior.at(-2).c) < 0 && sign*(last.c-prior.at(-2).c) > 0;
    if (!broken && !pullback) return {...view,reason:'เห็นทิศทางแล้ว แต่ยังไม่มีจุดเข้า',waiting:'รอปิดทะลุกรอบ 8 แท่ง หรือย่อแล้วกลับผ่านราคาก่อนย่อ'};
    if (flow === null || sign*flow < .05) return {...view,reason:'แรงซื้อขายเชิงรุกยังไม่ยืนยันทิศทาง',waiting:'รอแรงซื้อขาย 3 นาทีสนับสนุนฝั่งเดียวกับราคา'};
    return {...view,action:side(move),setup:broken?'breakout':'reclaim',
      reason:broken?'ปิดทะลุกรอบ 8 แท่ง พร้อมแรงซื้อขายสนับสนุน':'ราคากลับผ่านระดับก่อนย่อ พร้อมแรงซื้อขายสนับสนุน',
      waiting:'รอราคาซื้อขายสดเพื่อบันทึกจุดเข้า'};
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
