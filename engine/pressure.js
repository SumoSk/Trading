'use strict';
// Top-20 snapshots are local observations. Net size removal is not proof of cancellation.
(function(root){
class Pressure {
  constructor(){this.reset();this.oi=[];}
  reset(){this.trades=new Map();this.depth=[];this.last=null;this.liq=[];this.lastTrade=null;}
  trade(d){
    const t=+d.T, id=+d.a, q=+d.q, p=+d.p;
    if(!(q>0&&p>0&&Number.isSafeInteger(t)&&Number.isSafeInteger(id)&&typeof d.m==='boolean'))return;
    if(this.lastTrade){
      if(this.lastTrade.id>=id||this.lastTrade.t>t)return;
      if(this.lastTrade.id+1!==id||t-this.lastTrade.t>5000){this.trades.clear();}
    }
    this.lastTrade={t,id};
    const sec=Math.floor(t/1000);
    const r=this.trades.get(sec)||{first:t,last:t,o:p,c:p,count:0,net:0,total:0,ticks:[]};
    // Intrabar snapshots can cut through ANY second, even 15 minutes ago.
    const fills=Number.isSafeInteger(+d.f)&&Number.isSafeInteger(+d.l)&&+d.l>=+d.f?+d.l-+d.f+1:0;
    r.ticks.push(t,p,q,d.m?-1:1,fills);
    r.v=(r.v||0)+q;r.buy=(r.buy||0)+(d.m?0:q);
    r.fills=(r.fills||0)+fills;r.unknown=!!r.unknown||!fills;
    r.h=Math.max(r.h??p,p);r.l=Math.min(r.l??p,p);
    r.last=t;r.c=p;r.count++;r.total+=p*q;r.net+=(d.m?-1:1)*p*q;
    this.trades.set(sec,r);
    for(const key of this.trades.keys()){if(key>=sec-901)break;this.trades.delete(key);}
  }
  book(d){
    const t=+d.T||+d.E;
    if(!Number.isSafeInteger(t)||!Array.isArray(d.b)||!Array.isArray(d.a))return;
    const parse=(arr,dir)=>arr.map(([p,q])=>[+p,+q]).filter(([p,q])=>p>0&&q>0&&Number.isFinite(p*q)).sort((a,b)=>dir*(a[0]-b[0]));
    const bids=parse(d.b,-1), asks=parse(d.a,1);
    if(bids.length<5||asks.length<5||bids[0][0]>=asks[0][0]||t<=this.last?.t)return;
    if(this.last&&t-this.last.t>2000){this.last=null;this.depth=[];}
    const side=(rows,old)=>{
      let sum=0,added=0,removed=0;
      const levels=new Map(rows);
      for(const [price,q] of rows)sum+=q;
      if(old){
        // Only compare prices within both snapshots' observable depth.
        const bid=rows===bids;
        const edge=bid?Math.max(rows.at(-1)[0],old.edge):Math.min(rows.at(-1)[0],old.edge);
        for(const p of new Set([...levels.keys(),...old.levels.keys()])){
          if(bid?p<edge:p>edge)continue;
          const diff=(levels.get(p)||0)-(old.levels.get(p)||0);
          if(diff>0)added+=diff;else removed-=diff;
        }
      }
      const wall=rows.reduce((a,b)=>a[1]>=b[1]?a:b);
      const prior=old?.levels.get(wall[0]);
      return {sum,added,removed,levels,edge:rows.at(-1)[0],wall,
        wallAdded:prior==null?0:Math.max(0,wall[1]-prior),
        wallRemoved:prior==null?0:Math.max(0,prior-wall[1])};
    };
    const b=side(bids,this.last?.b),a=side(asks,this.last?.a);
    const spread=10000*(asks[0][0]-bids[0][0])/bids[0][0];
    this.last={t,b,a};
    this.depth.push({t,spread,imbalance:(b.sum-a.sum)/(b.sum+a.sum),
      bidAdd:b.added,bidRemove:b.removed,askAdd:a.added,askRemove:a.removed,
      bidWall:b.wall,askWall:a.wall,bidFill:b.wallAdded,askFill:a.wallAdded,bidDrop:b.wallRemoved,askDrop:a.wallRemoved});
    while(this.depth[0].t<t-32000)this.depth.shift();
  }
  interest(t,v){
    if(Number.isSafeInteger(t)&&v>0&&Number.isFinite(v)&&(!this.oi.length||t>this.oi.at(-1).t)){
      this.oi.push({t,v});if(this.oi.length>40)this.oi.shift();
    }
  }
  liquidation(o){
    const t=+o.T,value=+o.ap*+o.z;
    if(Number.isSafeInteger(t)&&Number.isFinite(value)&&value>0){
      this.liq.push({t,value:o.S==='BUY'?value:-value});
      this.liq=this.liq.filter(r=>r.t>=t-900000).slice(-1000);
    }
  }
  minute(t){
    const start=t-60000;
    let v=0,buy=0,n=0,h=-Infinity,l=Infinity,o,prior,unknown=false,first,last;
    for(let k=Math.floor(start/1000)-5;k<=Math.floor(t/1000);k++){
      const r=this.trades.get(k);if(!r)continue;
      if(r.last<start){prior=r.c;continue;}
      if(r.first>=t)break;
      if(r.first>=start&&r.last<t){
        o??=r.o;first??=r.first;last=r.last;h=Math.max(h,r.h);l=Math.min(l,r.l);
        v+=r.v;buy+=r.buy;n+=r.fills;unknown||=r.unknown;
      }else for(let i=0;i<r.ticks.length;i+=5){
        const [time,p,q,sign,fills]=r.ticks.slice(i,i+5);
        if(time<start){prior=p;continue;}
        if(time>=t)break;
        o??=p;first??=time;last=time;h=Math.max(h,p);l=Math.min(l,p);
        v+=q;if(sign>0)buy+=q;n+=fills;unknown||=!fills;
      }
    }
    return v&&first<=start+2000&&last>=t-2000?{v,buy,n:unknown?null:n,h,l,o,prior:prior??o}:null;
  }
  snapshot(t){
    // [start,end) for each cohort. The return starts at the previous close,
    // so a jump at the seam belongs entirely to the newer cohort.
    const windows={},segments=[],levels=new Map();
    let newer=0;
    for(const sec of [15,30,60,180,300,900]){
      const start=t-sec*1000,end=t-newer*1000;
      let total=0,net=0,count=0,first,last,prior=null,gap=false;
      function include(time,price,qty,sign){
        if(time<start){prior={time,price};return;}
        if(time>=end)return;
        if(last&&time-last.time>5000)gap=true;
        first??={time,price};last={time,price};
        total+=price*qty;net+=sign*price*qty;count++;
        if(sec===15){
          const key=(sign<0?'bid':'ask')+price;
          levels.set(key,(levels.get(key)||0)+qty);
        }
      }
      for(const r of this.trades.values()){
        if(r.last<start){prior={time:r.last,price:r.c};continue;}
        if(r.first>=end)break;
        if(r.ticks&&(sec===15||r.first<start||r.last>=end)){
          for(let i=0;i<r.ticks.length;i+=5)include(r.ticks[i],r.ticks[i+1],r.ticks[i+2],r.ticks[i+3]);
        }else if(r.first>=start&&r.last<end){
          if(last&&r.first-last.time>5000)gap=true;
          first??={time:r.first,price:r.o};last={time:r.last,price:r.c};
          total+=r.total;net+=r.net;count+=r.count;
        }
      }
      if(!total||gap||first.time>start+2000||last.time<end-2000)break;
      const open=prior&&first.time-prior.time<=5000?prior.price:first.price;
      const move=10000*(last.price/open-1);
      segments.push({sec,total,net,flow:net/total,move,rate:net/(sec-newer),impact:move/(total/1e6)});
      const prev=windows[newer];
      total+=prev?.total||0;net+=prev?.net||0;count+=prev?.count||0;
      const close=prev?.close??last.price,change=10000*(close/open-1);
      windows[sec]={total,net,count,open,close,flow:net/total,move:change,impact:change/(total/1e6)};
      newer=sec;
    }
    const history=this.depth.filter(v=>v.t<t&&v.t>=t-15000);
    let book=null;
    if(history.length>=10&&history[0].t<t-12000&&history.at(-1).t>=t-1500){
      const mean=k=>history.reduce((a,v)=>a+v[k],0)/history.length;
      const seconds=(history.at(-1).t-history[0].t)/1000;
      const rate=k=>mean(k)*history.length/seconds;
      const wall=k=>{
        const [price,size]=history.at(-1)[k];
        const same=history.filter(r=>r[k][0]===price),side=k.slice(0,3);
        const executed=levels.get(side+price)||0;
        return {price,size,persistence:same.length/history.length,executed,
          netAdded:same.reduce((n,r)=>n+r[side+'Fill'],0),
          netRemoved:same.reduce((n,r)=>n+r[side+'Drop'],0),
          refills:same.filter(r=>r[side+'Fill']>0).length};
      };
      book={spread:mean('spread'),imbalance:mean('imbalance'),bidAdd:rate('bidAdd'),askAdd:rate('askAdd'),
        bidRemove:rate('bidRemove'),askRemove:rate('askRemove'),bidWall:wall('bidWall'),askWall:wall('askWall')};
    }
    const now=this.oi.filter(r=>r.t<t).at(-1),before=this.oi.filter(r=>r.t<=t-300000).at(-1);
    const oi=now&&before&&t-now.t<90000&&t-before.t<390000?100*(now.v/before.v-1):null;
    const liquidations=this.liq.filter(r=>r.t<t&&r.t>=t-300000);
    return {windows,segments,book,oi,minute:windows[60]?this.minute(t):null,liqNet:liquidations.reduce((a,r)=>a+r.value,0),liqCount:liquidations.length};
  }
}
if(typeof module!=='undefined')module.exports=Pressure;else root.Pressure=Pressure;
})(globalThis);
