'use strict';
// Top-20 snapshots are local observations. Net size removal is not proof of cancellation.
(function(root){
class Pressure {
  constructor(){this.reset();this.oi=[];}
  reset(){this.trades=new Map();this.byPrice=new Map();this.depth=[];this.last=null;this.liq=[];this.lastTrade=null;}
  trade(d){
    const t=+d.T, id=+d.a, q=+d.q, p=+d.p;
    if(!(q>0&&p>0&&Number.isSafeInteger(t)&&Number.isSafeInteger(id)&&typeof d.m==='boolean'))return;
    if(this.lastTrade){
      if(this.lastTrade.id>=id||this.lastTrade.t>t)return;
      if(this.lastTrade.id+1!==id||t-this.lastTrade.t>5000){this.trades.clear();this.byPrice.clear();}
    }
    this.lastTrade={t,id};
    const sec=Math.floor(t/1000);
    const levels=this.byPrice.get(sec)||new Map();
    const key=(d.m?'bid':'ask')+p;
    levels.set(key,(levels.get(key)||0)+q);
    this.byPrice.set(sec,levels);
    for(const k of this.byPrice.keys()){if(k>=sec-16)break;this.byPrice.delete(k);}
    const r=this.trades.get(sec)||{first:t,last:t,o:p,c:p,count:0,net:0,total:0};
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
  snapshot(t){
    const windows={};
    for(const sec of [15,30,60,180,300,900]){
      let total=0,net=0,count=0,first,last,gap=false;
      for(const [key,r] of this.trades){
        if(key*1000<t-sec*1000||key*1000>=t)continue;
        if(last&&r.first-last.last>5000)gap=true;
        first??=r;last=r;total+=r.total;net+=r.net;count+=r.count;
      }
      if(total&&!gap&&first.first<=t-sec*1000+2000&&last.last>=t-2000){
        const move=10000*(last.c/first.o-1);
        windows[sec]={total,net,count,flow:net/total,move,impact:move/(total/1e6)};
      }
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
        let executed=0;
        for(const [sec,levels] of this.byPrice){
          if(sec*1000>=t-15000&&sec*1000<t)executed+=levels.get(side+price)||0;
        }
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
    return {windows,book,oi,liqNet:liquidations.reduce((a,r)=>a+r.value,0),liqCount:liquidations.length};
  }
}
if(typeof module!=='undefined')module.exports=Pressure;else root.Pressure=Pressure;
})(globalThis);
