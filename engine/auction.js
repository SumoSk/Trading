'use strict';
// Freeze level, direction and scale on first crossing. All durations use exchange time.
// A close-only bar cannot tell whether a wick happened before or after a burst of trades.
(function(root){
class Auction{
  constructor(){this.reset();}
  reset(){this.frame=null;this.active=null;this.last=null;this.events=[];this.cooldown=0;}
  levels(bars){
    const b=bars.slice(-60);
    if(b.length!==60||b.some((r,i)=>i&&r.t-b[i-1].t!==60000)){this.frame=null;return;}
    const recent=b.slice(-30),scale=b.reduce((s,r)=>s+r.h-r.l,0)/60;
    const high=Math.max(...recent.map(r=>r.h)),low=Math.min(...recent.map(r=>r.l));
    const volume=b.reduce((s,r)=>s+r.v,0)/60;
    this.frame=scale>0&&volume>0?{start:b.at(-1).t+60000,high,low,scale,volume}:null;
  }
  change(phase,t,price,d,reason){
    const a=this.active;
    a.phase=phase;a.since=t;
    this.events.push({phase,t,price,d,reason,level:a.level,scale:a.scale,start:a.start,
      extreme:a.extreme,breakSide:a.side,quantity:a.total,delta:a.net,expires:a.start+120000});
    if(this.events.length>64)this.events.shift();
    if(phase==='cancelled'){this.active=null;this.cooldown=t+3000;}
  }
  trade(tick){
    const {t,p,q,id,m}=tick;
    if(!Number.isSafeInteger(t)||!Number.isSafeInteger(id)||!(p>0&&q>0)||!Number.isFinite(p*q)||typeof m!=='boolean')return;
    if(this.last&&(id<=this.last.id||t<this.last.t))return;
    if(this.last&&(id!==this.last.id+1||t-this.last.t>5000)){
      this.active=null;this.events=[];this.cooldown=t+3000;
    }
    this.last=tick;
    const f=this.frame;
    if(!this.active){
      if(!f||t<f.start||t>=f.start+60000||t<this.cooldown)return;
      const side=p>f.high+.08*f.scale?1:p<f.low-.08*f.scale?-1:0;
      if(!side)return;
      this.active={start:t,side,level:side>0?f.high:f.low,scale:f.scale,extreme:p,
        volume:f.volume,total:0,net:0,impulse:0,reverse:0,reverseQty:0,inside:null};
      this.change('probe',t,p,0,'ราคาทะลุกรอบ 30 นาที รอยืนยันทิศทาง');
    }
    const a=this.active,d=a.side,move=d*(p-a.level)/a.scale,signed=m?-q:q;
    a.total+=q;a.net+=signed;
    if(d*(p-a.extreme)>0)a.extreme=p;
    const age=t-a.start;
    if(age>=120000)return this.change('cancelled',t,p,0,'หมดอายุเหตุการณ์');
    if(a.phase==='rejected'){
      if(move>.06)return this.change('cancelled',t,p,0,'ราคากลับไปยืนฝั่งเดิม');
      return;
    }
    if(move<-.05){
      if(a.inside===null){a.inside=t;a.held=null;a.reverse=0;a.reverseQty=0;}
      a.reverse+=signed;a.reverseQty+=q;
      if(a.phase!=='retest')this.change('retest',t,p,0,'ราคากลับเข้ากรอบ รอตรวจแรงสวน');
      if(t-a.inside>=2000&&a.impulse>=a.volume*.02&&a.reverseQty>=a.volume*.01&&
        -d*a.reverse/a.reverseQty>.12&&d*(a.extreme-p)>.25*a.scale)
        this.change('rejected',t,p,-d,'ทะลุกรอบไม่สำเร็จ มีแรงสวนต่อเนื่อง');
      else if(t-a.inside>10000)this.change('cancelled',t,p,0,'กลับเข้ากรอบโดยไม่มีแรงสวนยืนยัน');
      return;
    }
    a.inside=null;
    if(a.phase==='retest'&&move>.08)return this.change('cancelled',t,p,0,'ทะลุซ้ำหลังทดสอบกรอบ');
    if(move>0)a.impulse+=signed*d;
    const effort=d*a.net/a.volume;
    if(a.phase==='accepted'){
      if(move<.02||effort<0)this.change('cancelled',t,p,0,'สูญเสียแรงส่งหลังยืนเหนือกรอบ');
      return;
    }
    if(move<.05){a.held=null;return;}
    a.held??=t;
    if(t-a.held>=6000&&move>.28&&d*a.net/a.total>.12&&effort>.04)
      this.change('accepted',t,p,d,'ยืนพ้นกรอบพร้อมแรงซื้อขายต่อเนื่อง');
    else if(age>=5000&&effort>.1&&move<.22&&a.phase==='probe')
      this.change('absorbing',t,p,0,'มีแรงไล่ราคาแต่ระยะที่ขยับยังน้อย');
  }
  at(boundary){
    const e=this.events.findLast(r=>r.t<boundary);
    return e&&e.expires>boundary&&e.phase!=='cancelled'?{...e}:null;
  }
  confirm(view,tick,pressure){
    const e=view.evidence,d=view.action==='HIGH'?1:-1;
    const old=e.live.auction,current=this.at(tick.t+1);
    if(old?.d===d&&(!current||current.start!==old.start||current.d!==d))return 'โครงสร้างที่ยืนยันไว้เสียก่อนบันทึกราคาเข้า';
    if(current&&current.d===-d)return 'ราคาทะลุกรอบสวนทางก่อนยืนยัน';
    if(current&&!current.d)return 'การทดสอบกรอบยังไม่สิ้นสุด';
    const latest=pressure.depth.findLast(r=>r.t<=tick.t);
    if(!latest||tick.t-latest.t>1500)return 'สมุดคำสั่งไม่สดตอนยืนยันราคา';
    if(latest.imbalance*d<-.65||latest.spread>2)return 'สภาพคล่องเปลี่ยนก่อนเข้ารอบ';
    return null;
  }
}
if(typeof module!=='undefined')module.exports=Auction;else root.Auction=Auction;
})(globalThis);
