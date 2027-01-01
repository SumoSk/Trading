'use strict';
// One closed-spot feed plus a dedicated public depth feed. Do not mix with /market.
window.behaviorFeeds=function(onSpot){
  const pressure=new Pressure(),spot=[],sockets=new Set(),timers=new Set();
  let openSpot=null,stopped=false,loading=false;
  const controller=new AbortController();
  function connect(url,accept){
    if(stopped)return;
    const socket=new WebSocket(url);sockets.add(socket);
    let seen=Date.now();
    const watchdog=setInterval(()=>{if(Date.now()-seen>18000)socket.close();},5000);
    socket.onmessage=e=>{
      try{const msg=JSON.parse(e.data);seen=Date.now();accept(msg.data||msg);}
      catch(err){console.error('Behavior feed',err);}
    };
    socket.onerror=()=>socket.close();
    socket.onclose=()=>{
      clearInterval(watchdog);sockets.delete(socket);
      if(stopped)return;
      const timer=setTimeout(()=>{timers.delete(timer);connect(url,accept);},2500);
      timers.add(timer);
    };
  }
  function join(rows){
    const merged=new Map([...rows,...spot].map(r=>[r.t,r]));
    spot.splice(0,spot.length,...[...merged.values()].sort((a,b)=>a.t-b.t).slice(-300));
    onSpot();
  }
  async function get(url){
    const request=new AbortController(),abort=()=>request.abort();
    const timer=setTimeout(abort,8000);
    controller.signal.addEventListener('abort',abort,{once:true});
    try{
      const r=await fetch(url,{signal:request.signal,cache:'no-store'});
      if(!r.ok)throw Error('HTTP '+r.status);
      return await r.json();
    }finally{clearTimeout(timer);controller.signal.removeEventListener('abort',abort);}
  }
  async function seed(){
    if(stopped||loading)return;
    loading=true;
    try{
      const start=Date.now();
      const rows=await get('https://data-api.binance.vision/api/v3/klines?symbol=BTCUSDT&interval=1m&limit=300');
      if(!stopped)join(rows.filter(r=>+r[6]<start).map(BTC10.fromRest).filter(BTC10.valid));
    }catch{/* Next poll retries. Until aligned, the engine explicitly waits. */}
    finally{loading=false;}
  }
  async function poll(){
    if(stopped)return;
    if(spot.length<BTC10.WINDOW||spot.at(-1).t<Date.now()-125000||
       spot.some((b,i)=>i&&b.t!==spot[i-1].t+60000))void seed();
    try{
      const r=await get('https://fapi.binance.com/fapi/v1/openInterest?symbol=BTCUSDT');
      if(!stopped)pressure.interest(+r.time,+r.openInterest);
    }catch{/* OI is optional. No imputed value. */}
  }
  connect('wss://fstream.binance.com/public/ws/btcusdt@depth20@100ms',d=>pressure.book(d));
  connect('wss://data-stream.binance.vision/ws/btcusdt@kline_1m',d=>{
    if(!d.k)return;
    const k=d.k,b={t:+k.t,o:+k.o,h:+k.h,l:+k.l,c:+k.c,v:+k.v,n:+k.n,buy:+k.V,quote:+k.q};
    if(!BTC10.valid(b))return;
    if(k.x)join([b]);
    else if(!openSpot||openSpot.t<b.t||openSpot.t===b.t&&(+d.E||Date.now())>=openSpot._seen)openSpot={...b,_seen:+d.E||Date.now()};
  });
  void poll();const timer=setInterval(poll,30000);
  return {pressure,spot,get openSpot(){return openSpot;},close(){
    stopped=true;controller.abort();clearInterval(timer);
    for(const t of timers)clearTimeout(t);
    for(const socket of sockets)socket.close();
  }};
};
