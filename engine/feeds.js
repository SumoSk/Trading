'use strict';
// USD-M Futures public depth and optional open interest only.
window.behaviorFeeds=function(){
  const pressure=new Pressure(),sockets=new Set(),timers=new Set();
  let oiStatus="loading",stopped=false;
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
  async function poll(){
    if(stopped)return;
    try{
      const r=await get('https://fapi.binance.com/fapi/v1/openInterest?symbol=BTCUSDT');
      if(!stopped){
        pressure.interest(+r.time,+r.openInterest);
        oiStatus=+r.openInterest>0&&Math.abs(Date.now()-r.time)<90000?'available':'unavailable';
      }
    }catch{oiStatus='unavailable';}
  }
  connect('wss://fstream.binance.com/public/ws/btcusdt@depth20@100ms',d=>pressure.book(d));
  void poll();const timer=setInterval(poll,30000);
  return {pressure,get oiStatus(){return oiStatus;},close(){
    stopped=true;controller.abort();clearInterval(timer);
    for(const t of timers)clearTimeout(t);
    for(const socket of sockets)socket.close();
  }};
};
