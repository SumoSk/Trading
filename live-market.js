'use strict';
(async function(){
  const $=id=>document.getElementById(id);
  const set=(id,text)=>{const el=$(id);if(el.textContent!==text)el.textContent=text;};
  const price=n=>Number.isFinite(n)?n.toLocaleString('en-US',{minimumFractionDigits:2,maximumFractionDigits:2}):'—';
  const clock=t=>new Date(t).toLocaleTimeString('th-TH',{timeZone:'Asia/Bangkok',hour12:false});
  const symbolSelect=$('symbol'),requested=new URL(location.href).searchParams.get('symbol');
  if([...symbolSelect.options].some(o=>o.value===requested))symbolSelect.value=requested;
  const symbol=symbolSelect.value,stream=symbol.toLowerCase();
  symbolSelect.onchange=()=>{const url=new URL(location.href);url.searchParams.set('symbol',symbolSelect.value);location.assign(url);};
  const chart=createMarketChart(symbol);
  const resultText={pending:'รอผล',win:'ชนะ',loss:'แพ้',tie:'เสมอ',missing:'ข้อมูลขาด'};
  let journal,latest=null,channel=null,closed=false,storageError=false;
  let view=null,pendingEntry=null,previous=null,lastTick=null,lastEvent=0;
  let pending=[];
  const settling=new Set();
  let ws=null,retry=null,backoff=1000,epoch=0,sequence=1,tf='1m',chartFeed='1m';
  let lastBoundary=0,lastDraw=0,dirty=false,rebuild=true,snapshotId=0;
  const histories=new Map(),requests=new Map(),finalBars=[],attempts=new Map();
  const cacheKey='btc10:g34:closed:'+symbol;let savedMinute=0;
  function stash(force=false){
    const latest=finalBars.at(-1)?.t;
    if(!latest||latest===savedMinute||(!force&&latest-savedMinute<300000))return;
    const closed=(histories.get('1m')||[]).filter(b=>b.t<=latest).slice(-300);
    if(!closed.length)return;
    try{localStorage.setItem(cacheKey,JSON.stringify(closed));savedMinute=latest;}catch{}
  }
  try{
    const data=JSON.parse(localStorage.getItem(cacheKey)||'[]'), now=Date.now();
    const cached=Array.isArray(data)?data.filter(b=>BTC10.valid(b)&&b.t+60000<=now&&now-b.t<86400000).slice(-300):[];
    if(cached.length){histories.set('1m',cached);finalBars.push(...cached.slice(-BTC10.WINDOW-2));savedMinute=cached.at(-1).t;dirty=true;}
  }catch{}

  let awaiting=null,deadline=null;
  const auction=new Auction();
  const sources=symbol==='BTCUSDT'?behaviorFeeds(()=>tryPair(false)):null;
  let openFutures=null,lastPreview=0;
  $('now-panel').hidden=!sources;
  function preview(now){
    if(!sources||document.hidden||now-lastPreview<250)return;
    lastPreview=now;
    const r=Realtime.preview(BTC10,{now,tick:lastTick,futures:finalBars,spot:sources.spot,
      fbar:openFutures,sbar:sources.openSpot,pressure:sources.pressure,auction,memory:journal?.memory});
    set('now-action',r.action);$('now-action').dataset.side=r.action;
    set('now-clock',r.time?'ราคาล่าสุด '+clock(r.time):'กำลังรอข้อมูล');
    set('now-label',r.action==='WAIT'?'รออะไรอยู่':'แนวโน้มอีก 10 นาที · ยังเปลี่ยนได้');
    set('now-reason',r.reason);set('now-detail',r.detail||'รอข้อมูลครบ');
  }
  const pct=v=>(100*v).toFixed(1)+'%';
  function describe(e){
    const ten=e.forecasts[3],m=e.live;
    const pair=e.equilibrium,f=pair?.futures,h=pair?.history;
    const names={balance:'อยู่ในกรอบ',extended:'ห่างฐาน ไม่ทราบเวลาเริ่ม',imbalance:'หลุดกรอบ',
      strain:'ใช้แรงมากขึ้นแต่ขยับได้น้อย',reverting:'เริ่มอ่อนแรงและย้อนกลับ',returned:'กลับถึงกรอบ',shift:'ยืนระดับใหม่'};
    const state=b=>b?names[b.state]+(b.side>0?' (ฝั่งบน)':b.side<0?' (ฝั่งล่าง)':''):'ข้อมูลไม่ครบ';
    const timing=(label,r)=>label+' '+pct(r.within10/h.n)+' ภายใน 10 นาที'+(r.n?' · เวลากลาง '+r.median+' นาที':'');
    return [
      'ปรับตามตลาด '+e.adaptive.regime+' · ตัวประเมินที่มีน้ำหนัก '+Object.values(e.adaptive.experts).filter(r=>r.weight>0).length+' · ผลสดกลุ่มเดียวกัน '+e.adaptive.actual+' รอบ',
      Realtime.numbers(e),
      'โอกาสขึ้นจากโมเดลฐานเมื่อไม่เสมอ · '+e.forecasts.map(r=>r.h+' นาที '+pct(r.p)).join(' / '),
      'อดีตใกล้เคียง '+e.neighbors+' รอบที่ 10 นาที · ขึ้น '+ten.up+' ลง '+ten.down+' เสมอ '+(e.neighbors-ten.up-ten.down),
      'สมดุล · Futures '+state(f)+' / Spot '+state(pair?.spot),
      ...(f?['ฐานอ้างอิง '+price(f.anchor)+' USDT · ระยะจากฐาน '+f.z.toFixed(2)+' เท่าของความกว้างกรอบด้านเดียว'+(f.age?' · เริ่มหลุดกรอบมา '+f.age+' นาที':'')]:[]),
      ...(f?.now?['แรงสุทธิตามฝั่งที่หลุดกรอบ '+f.before.work.toFixed(2)+' → '+f.now.work.toFixed(2)+' เท่าของปริมาณเฉลี่ยต่อนาที']:[]),
      ...(h&&h.n>=200?['เหตุการณ์เดิม '+h.n+' รอบ · '+timing('กลับถึงกรอบก่อน',h.back)+' / '+timing('ยืนพ้นกรอบก่อน',h.hold)]:[]),
      'พื้นที่ด้านบน '+e.decision.room.up.toFixed(2)+' / ด้านล่าง '+e.decision.room.down.toFixed(2)+' เท่าของช่วงปกติ (สูงสุด 3)',
      ...e.decision.cases.map(r=>r.key+' · โอกาสขึ้นย้อนหลัง '+r.curve.map(v=>v.h+' นาที '+pct(v.p)).join(' / ')+(r.expired?' · ไม่ใช้ระบุทิศทาง':'')),
      'รูปแบบ '+(e.patterns.map(p=>p.setup).join(', ')||'ยังไม่ยืนยัน')+' · แรงสุทธิ Futures '+pct(e.x.flow3)+' / Spot '+pct(e.x.spotFlow3)+' (3 นาที)',
      'แรงสุทธิสด '+[15,30,60,180,300,900].map(k=>k+'s '+(m.windows[k]?pct(m.windows[k].flow):'—')).join(' / '),
      'เหตุการณ์สด · '+(m.auction?.reason||'ไม่มีการทะลุกรอบที่ยังมีผล'),
      'แรงคาดการณ์สูงสุดตามทิศ 10 นาทีที่ '+e.context.curve.peakMinute+' นาที · รอบสดคล้ายกันที่ครบผล '+(e.similar?.count??0),
      'ระดับที่ทดสอบซ้ำด้านล่าง '+price(e.liquidity.below?.price)+' / ด้านบน '+price(e.liquidity.above?.price),
      'สมุดคำสั่ง '+(m.book?'ส่วนต่าง '+m.book.spread.toFixed(2)+' bp · สมดุล '+pct(m.book.imbalance):'รอข้อมูล')+' · OI 5 นาที '+(m.oi===null?'—':m.oi.toFixed(2)+'%')+' · บังคับปิดที่พบ '+m.liqCount+' ครั้ง'
    ].join('\n');
  }
  $('evidence').style.whiteSpace='pre-line';
  $('evidence').style.overflowWrap='anywhere';
  function show(view,action,reason,waiting){
    set('action',action);$('action').dataset.side=action;
    set('regime',view?.regime&&view.regime!=='unready'?view.regime:'รอข้อมูล');
    set('direction',view?.direction==='HIGH'?'มองขึ้น':view?.direction==='LOW'?'มองลง':'ยังไม่ชัด');
    set('reason',reason||view?.reason||'กำลังเตรียมข้อมูล');
    set('waiting',waiting||view?.waiting||'รอข้อมูลสด');
    set('evidence',view?.evidence?describe(view.evidence):'—');
  }
  function unavailable(msg){pendingEntry=null;view=null;show(null,'WAIT',msg,'รอข้อมูล Futures ที่ต่อเนื่อง');}
  function feed(msg,live=false){set('feed',msg);$('feed').dataset.live=String(live);}
  function failJournal(){storageError=true;set('storage','บันทึกผลบนอุปกรณ์นี้ไม่ได้ · พักการออกสัญญาณ');unavailable('สมุดบันทึกไม่พร้อม');}
  async function refresh(){
    if(!journal||closed)return;
    const n=++snapshotId;
    try{
      const s=await journal.snapshot();
      if(closed||n!==snapshotId)return;
      latest=s.state.last;pending=s.state.pending;
      const r=latest;
      set('side',r?.direction||'—');set('entry',price(r?.price));set('result',r?resultText[r.result]:'—');
      if(!r||r.result!=='pending')set('countdown','—');
      const {win,loss,tie,missing,alwaysHigh,alwaysLow}=s.state;
      set('controls',win+loss?'จุดเข้าเดียวกัน '+(win+loss)+' ครั้ง · รุ่นนี้ชนะ '+win+' · HIGH ตลอดชนะ '+alwaysHigh+' · LOW ตลอดชนะ '+alwaysLow:'รอสัญญาณที่ครบ 10 นาทีเพื่อเทียบกับ HIGH ตลอดและ LOW ตลอด');
      set('stats','ชนะ '+win+' · แพ้ '+loss+' · เสมอ '+tie+' · ข้อมูลขาด '+missing+' · อัตราชนะ '+(win+loss?(100*win/(win+loss)).toFixed(1)+'%':'—'));
      const groupText=(name,g)=>name+' '+g.win+' ชนะ / '+g.loss+' แพ้'+(g.win+g.loss?' ('+(100*g.win/(g.win+g.loss)).toFixed(1)+'%)':'');
      set('groups',groupText('ไม้แรก',s.state.groups.first)+' · '+groupText('ไม้ซ้อน',s.state.groups.overlap)+' · รอผล '+pending.length+' ไม้');
      const byMinute=new Map(s.signals.map(r=>[r.boundary,r]));
      const list=s.minutes.map(m=>{const li=document.createElement('li'),r=byMinute.get(m.boundary);
        li.textContent=new Date(m.boundary).toLocaleDateString('th-TH',{timeZone:'Asia/Bangkok'})+' '+clock(m.boundary)+' · '+m.action+' · '+m.reason+(r?' · '+price(r.price)+' → '+price(r.exit)+' · '+resultText[r.result]+' '+clock(r.expires)+(r.group==='overlap'?' · ไม้ซ้อน':r.group==='first'?' · ไม้แรก':''):'');return li;});
      if(!list.length){const li=document.createElement('li');li.textContent='ยังไม่มีรอบที่บันทึก';list.push(li);}
      $('history').replaceChildren(...list);chart.history(s.signals);
    }catch{if(!closed)failJournal();}
  }
  async function changed(op,refreshOnDuplicate=false) {
    try{if(await op){channel?.postMessage(1);await refresh();}else if(refreshOnDuplicate)await refresh();}catch{if(!closed)failJournal();}
  }
  if(symbol==='BTCUSDT'){
    try{journal=await openLiveJournal();if('BroadcastChannel' in window){channel=new BroadcastChannel('btc10:g34:journal');channel.onmessage=refresh;}await refresh();}
    catch{failJournal();}
  }else{unavailable('เครื่องยนต์ 10 นาทีใช้กับ BTCUSDT เท่านั้น');set('stats','เลือก BTCUSDT เพื่อดูสถิติ');}
  function insert(arr,b,max=800){
    const last=arr.at(-1);
    if(last?.t===b.t)arr[arr.length-1]=b;
    else if(!last||b.t>last.t){arr.push(b);if(arr.length>max)arr.shift();}
  }
  function merge(a,b,max){const values=new Map([...a,...b].map(x=>[x.t,x]));return [...values.values()].sort((x,y)=>x.t-y.t).slice(-max);}
  function visual(b){return {time:b.t/1000,open:b.o,high:b.h,low:b.l,close:b.c,volume:b.v};}
  let chartBars=[];
  function draw(){
    const data=histories.get(chartFeed)||[];if(!data.length||document.hidden)return;
    const source=rebuild?data:tf==='10m'?data.slice(-10).filter(b=>Math.floor(b.t/600000)===Math.floor(data.at(-1).t/600000)):[data.at(-1)];
    let shown=source;
    if(tf==='10m'){
      shown=[];
      for(const b of source){
        const t=Math.floor(b.t/600000)*600000,last=shown.at(-1);
        if(last?.t===t){last.h=Math.max(last.h,b.h);last.l=Math.min(last.l,b.l);last.c=b.c;last.v+=b.v;}
        else shown.push({...b,t});
      }
    }
    if(rebuild)chartBars=shown.map(visual);
    else {
      const b=visual(shown.at(-1)),last=chartBars.at(-1);
      if(last?.time===b.time)chartBars[chartBars.length-1]=b;
      else if(!last||b.time>last.time){chartBars.push(b);if(chartBars.length>800)chartBars.shift();}
    }
    chart.paint(tf,chartBars,rebuild);dirty=false;rebuild=false;lastDraw=Date.now();
  }
  async function seed(interval){
    requests.get(interval)?.abort();
    const controller=new AbortController();requests.set(interval,controller);attempts.set(interval,Date.now());
    const timer=setTimeout(()=>controller.abort(),12000), started=Date.now();
    try{
      const url='https://fapi.binance.com/fapi/v1/klines?symbol='+symbol+'&interval='+interval+'&limit=720';
      const response=await fetch(url,{signal:controller.signal});
      if(!response.ok)throw Error('HTTP '+response.status);
      const raw=await response.json();
      if(closed||requests.get(interval)!==controller||!Array.isArray(raw))return;
      const data=raw.map(BTC10.fromRest).filter(BTC10.valid);
      if(!data.length)throw Error('ไม่มีแท่งราคา');
      const cached=histories.get(interval)||[];
      // Only streaming bars observed during this request can supersede REST history.
      histories.set(interval,merge(data,cached.filter(b=>b.t>=data.at(-1).t&&b._seen>=started),800));
      if(interval==='1m'){
        const complete=raw.filter(r=>+r[6]<started).map(BTC10.fromRest).filter(BTC10.valid);
        const joined=merge(complete,finalBars.filter(b=>b.t>=(complete.at(-1)?.t??0)),BTC10.WINDOW+2);
        finalBars.splice(0,finalBars.length,...joined);auction.levels(finalBars);stash(true);
      }
      if(interval===chartFeed){rebuild=true;dirty=true;set('chart-status','');draw();}
    }catch(e){if(!closed&&requests.get(interval)===controller && interval===chartFeed)set('chart-status','โหลดประวัติไม่ได้ · รอแท่งสด');}
    finally{clearTimeout(timer);if(requests.get(interval)===controller)requests.delete(interval);}
  }
  function waitRecord(candidate,reason,waiting){
    const v={...candidate.view,reason,waiting};show(v,'WAIT',reason,v.regime==='unready'&&finalBars.length<BTC10.WINDOW?'สะสมแท่งปิด '+finalBars.length+' / '+BTC10.WINDOW+' แท่ง':waiting);
    if(journal&&!storageError)void changed(journal.record(candidate.boundary,{...v,action:'WAIT'},null));
  }
  function finalMinute(b){
    if(!sources||b.t+BTC10.MINUTE<=lastBoundary)return;
    clearTimeout(deadline);
    const t=b.t+BTC10.MINUTE;
    awaiting={b,live:{...sources.pressure.snapshot(t),auction:auction.at(t)}};
    auction.levels(finalBars);
    pendingEntry=null;
    show(null,'WAIT','รอแท่ง Spot และ Futures ปิดตรงกัน','รอไม่เกิน 4 วินาที');
    deadline=setTimeout(()=>tryPair(true),Math.max(0,b.t+64000-Date.now()));
    tryPair(false);
  }
  function tryPair(force){
    if(!awaiting||closed)return;
    const {b,live}=awaiting;
    if(!force&&sources.spot.at(-1)?.t!==b.t)return;
    awaiting=null;clearTimeout(deadline);
    evaluatePair(b,live);
  }
  function evaluatePair(b,live){
    if(symbol!=='BTCUSDT')return;
    const boundary=b.t+BTC10.MINUTE;
    if(boundary<=lastBoundary)return;
    lastBoundary=boundary;pendingEntry=null;
    view=BTC10.assess(finalBars,boundary,sources.spot,live,journal?.memory);set('observed','แท่งปิด '+clock(boundary)+' น.');
    const candidate={boundary,view,close:b.c};
    if(storageError){unavailable('สมุดบันทึกไม่พร้อม');return;}
    if(Date.now()-boundary>5000||Date.now()<boundary-1000){unavailable('ข้อมูลแท่งปิดมาช้า');return;}
    if(view.evidence&&!storageError)void changed(journal.observe(boundary,view,b.c));
    if(view.action==='WAIT'){waitRecord(candidate,Realtime.explain(view),'ข้ามรอบนี้ · ดูผลระหว่างแท่งที่แผงวิเคราะห์สด');return;}
    pendingEntry=candidate;show(view,'WAIT',view.reason,view.waiting);
  }
  function finish(row,result){
    if(!journal||settling.has(row.boundary))return;
    settling.add(row.boundary);
    void changed(journal.resolve(row,result),true).finally(()=>settling.delete(row.boundary));
  }
  function capture(tick){
    if(!Number.isSafeInteger(tick.id)||!Number.isFinite(tick.t)||!(tick.p>0)||!Number.isFinite(tick.p)||lastTick&&(tick.id<=lastTick.id||tick.t<lastTick.t))return;
    previous=lastTick;lastTick=tick;
    for(const row of pending){
      if(tick.t<row.expires)break;
      if(settling.has(row.boundary))continue;
      const outcome=BTC10.settle(row,tick,previous);
      if(outcome)finish(row,outcome);
    }
    if(!pendingEntry||tick.t<pendingEntry.boundary)return;
    const c=pendingEntry;pendingEntry=null;
    if(tick.t>c.boundary+5000||Math.abs(Date.now()-tick.t)>5000||!previous||previous.id+1!==tick.id||tick.t-previous.t>5000){
      waitRecord(c,'ราคาเข้าไม่สดหรือข้อมูลซื้อขายขาดช่วง','รอจุดเข้าใหม่');return;
    }
    const checked=BTC10.recheck(c,tick,sources.pressure,auction,journal.memory);
    if(!checked.ok){waitRecord(c,checked.reason.includes('โมเดลไม่ถึง')?'น้ำหนักทิศทางลดลงก่อนยืนยันราคา':checked.reason,'รอจุดเข้าใหม่');return;}
    c.view=checked.view;
    const entryEpoch=epoch;
    void (async()=>{
      await changed(journal.record(c.boundary,c.view,tick));
      if(!closed&&entryEpoch===epoch&&lastBoundary===c.boundary&&latest?.boundary===c.boundary&&ws?.readyState===1&&!storageError)
        show(c.view,latest.direction,c.view.reason,'รอวัดผลเวลา '+clock(latest.expires)+' น.');
    })();
  }
  function onData(d){
    if(!d)return;
    lastEvent=Date.now();
    if(d.e==='aggTrade'){
      const tick={t:+d.T,p:+d.p,id:+d.a,q:+d.q,m:d.m};
      if(sources){sources.pressure.trade(d);auction.trade(tick);}
      capture(tick);return;
    }
    if(d.e==='forceOrder'){if(d.o){chart.liquidation(d.o);sources?.pressure.liquidation(d.o);}return;}
    if(d.e!=='kline')return;
    const k=d.k, interval=k.i;
    if(interval!=='1m'&&interval!==chartFeed)return;
    const b={t:+k.t,o:+k.o,h:+k.h,l:+k.l,c:+k.c,v:+k.v,n:+k.n,buy:+k.V,quote:k.q==null?NaN:+k.q,_seen:Date.now()};
    if(!BTC10.valid(b))return;
    if(interval==='1m'&&!k.x&&(!openFutures||b.t>=openFutures.t))openFutures=b;
    if(!histories.has(interval))histories.set(interval,[]);
    insert(histories.get(interval),b);
    if(interval===chartFeed){dirty=true;if($('chart-status').textContent.includes('โหลดประวัติไม่ได้'))set('chart-status','ใช้แท่ง Futures สดและประวัติที่มีในเครื่อง');}
    if(k.x&&interval==='1m'){
      const last=finalBars.at(-1);
      if(last&&b.t>last.t+60000&&!requests.has('1m'))void seed('1m');
      insert(finalBars,b,BTC10.WINDOW+2);stash();finalMinute(b);
    }
  }
  function disconnect(){
    epoch++;openFutures=null;clearTimeout(deadline);awaiting=null;sources?.pressure.reset();auction.reset();auction.levels(finalBars);clearTimeout(retry);retry=null;
    if(ws){ws.onclose=ws.onmessage=ws.onerror=ws.onopen=null;ws.close();ws=null;}
    lastTick=null;previous=null;pendingEntry=null;
  }
  function connect(){
    disconnect();if(closed)return;
    const generation=epoch;
    if(symbol==='BTCUSDT')unavailable('กำลังเชื่อมต่อข้อมูลตลาด');
    feed('กำลังเชื่อมต่อ');lastEvent=Date.now();
    const channels=[stream+'@aggTrade',stream+'@kline_1m',stream+'@forceOrder'];
    if(chartFeed!=='1m')channels.push(stream+'@kline_'+chartFeed);
    ws=new WebSocket('wss://fstream.binance.com/market/stream?streams='+channels.join('/'));
    ws.onopen=()=>{if(generation!==epoch)return;lastEvent=Date.now();feed('รอราคาสด');if(!requests.has('1m')&&Date.now()-(attempts.get('1m')||0)>5000)void seed('1m');if(chartFeed!=='1m')void seed(chartFeed);};
    ws.onmessage=e=>{if(generation!==epoch)return;try{const msg=JSON.parse(e.data);if(msg.data){backoff=1000;onData(msg.data);}}catch(err){console.error('Market message',err);}};
    ws.onerror=()=>ws?.close();
    ws.onclose=()=>{if(generation!==epoch||closed)return;ws=null;lastTick=null;previous=null;clearTimeout(deadline);awaiting=null;
      feed('ขาดการเชื่อมต่อ');if(symbol==='BTCUSDT')unavailable('ขาดการเชื่อมต่อข้อมูลสด');
      retry=setTimeout(connect,backoff);backoff=Math.min(30000,backoff*2);};
  }
  $('chart-tf-select').onchange=e=>{
    const prev=chartFeed;tf=e.target.value;chartFeed=tf==='10m'?'1m':tf;rebuild=true;dirty=true;
    if(chartFeed!==prev&&ws?.readyState===1){
      const send=(method,i)=>ws.send(JSON.stringify({method,params:[stream+'@kline_'+i],id:sequence++}));
      if(prev!=='1m')send('UNSUBSCRIBE',prev);
      if(chartFeed!=='1m')send('SUBSCRIBE',chartFeed);
    }else if(chartFeed!==prev&&ws?.readyState===0)connect();
    if(histories.get(chartFeed)?.length)draw();else set('chart-status','กำลังเปลี่ยนไทม์เฟรม');
    void seed(chartFeed);
  };
  $('reconnect').onclick=connect;
  void seed('1m');connect();
  const timer=setInterval(()=>{
    const now=Date.now(),fresh=lastTick&&Math.abs(now-lastTick.t)<=5000;
    preview(now);
    if(dirty && now-lastDraw>=250)draw();
    if(lastTick){set('price',price(lastTick.p));feed(fresh?'ข้อมูลสด':'ราคาไม่อัปเดต',!!fresh);}
    if(ws&&now-lastEvent>25000){connect();return;}
    if(!fresh&&view){unavailable('ราคาซื้อขายล่าสุดเก่าเกิน 5 วินาที');}
    else if(view&&now>lastBoundary+65000){unavailable('ยังไม่ได้รับแท่งปิดรอบล่าสุด');}
    if(pendingEntry&&now>pendingEntry.boundary+5000){const c=pendingEntry;pendingEntry=null;waitRecord(c,'หมดเวลารอราคาเข้า','รอแท่งถัดไป');}

    if(latest?.result==='pending'){
      const sec=Math.max(0,Math.ceil((latest.expires-now)/1000));
      set('countdown',Math.floor(sec/60)+':'+String(sec%60).padStart(2,'0'));
    }
    for(const row of pending){
      if(now<=row.expires+20000)break;
      finish(row,{result:'missing'});
    }
  },250);
  document.addEventListener('visibilitychange',()=>{if(!document.hidden&&!closed){rebuild=true;dirty=true;void refresh();}});
  window.addEventListener('pagehide',()=>{closed=true;sources?.close();stash(true);disconnect();clearInterval(timer);for(const c of requests.values())c.abort();chart.destroy();channel?.close();journal?.close();},{once:true});
  window.addEventListener('pageshow',e=>{if(e.persisted)location.reload();});
})().catch(error=>{document.getElementById('feed').textContent='เปิดหน้าตลาดไม่สำเร็จ';document.getElementById('reason').textContent=error.message;});
