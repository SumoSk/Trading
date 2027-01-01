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
  let pendingEntry=null,previous=null,lastTick=null,lastEvent=0;
  let pending=[];
  const settling=new Set();
  let ws=null,retry=null,backoff=1000,epoch=0,sequence=1,tf='1m',chartFeed='1m';
  let lastDraw=0,dirty=false,rebuild=true,snapshotId=0;
  const histories=new Map(),requests=new Map(),finalBars=[],attempts=new Map();
  const cacheKey='btc10:g34:closed:'+symbol;let savedMinute=0;
  function stash(force=false){
    const latest=finalBars.at(-1)?.t;
    if(!latest||latest===savedMinute||(!force&&latest-savedMinute<300000))return;
    const closed=finalBars.slice(-300);
    if(!closed.length)return;
    try{localStorage.setItem(cacheKey,JSON.stringify(closed));savedMinute=latest;}catch{}
  }
  try{
    const data=JSON.parse(localStorage.getItem(cacheKey)||'[]'), now=Date.now();
    const cached=Array.isArray(data)?data.filter(b=>BTC10.valid(b)&&b.t+60000<=now&&now-b.t<86400000).slice(-300):[];
    if(cached.length){histories.set('1m',cached);finalBars.push(...cached.slice(-BTC10.WINDOW-2));savedMinute=cached.at(-1).t;dirty=true;}
  }catch{}

  const auction=new Auction();
  const sources=symbol==='BTCUSDT'?behaviorFeeds():null;
  let openFutures=null,lastPreview=0,saving=false,lastSample=0,alertTimer,noticeUntil=0;
  const minute=t=>Math.floor(t/60000)*60000;
  $('now-panel').hidden=!sources;
  $('alert-close').onclick=()=>{$('signal-alert').hidden=true;};
  function announce(r){
    const high=r.direction==='HIGH';
    $('signal-alert').dataset.side=r.direction;
    set('alert-side',high?'↑ สัญญาณขึ้น · HIGH':'↓ สัญญาณลง · LOW');
    set('alert-info','เข้า '+price(r.price)+' USDT เวลา '+clock(r.time)+' · วัดผล '+clock(r.expires));
    $('signal-alert').hidden=false;
    clearTimeout(alertTimer);
    alertTimer=setTimeout(()=>{$('signal-alert').hidden=true;},12000);
  }
  function panel(action,label,reason,time){
    set('now-action',({WAIT:'รอ',HIGH:'ขึ้น',LOW:'ลง'})[action]);
    $('warmup').hidden=true;set('flow-note','');$('now-action').dataset.side=action;
    set('now-clock',time);set('now-label',label);set('now-reason',reason);
  }
  function accepted(row){
    panel(row.direction,'ออกสัญญาณแล้ว · '+clock(row.time),
      'ราคาเข้า '+price(row.price)+' USDT · วัดผล '+clock(row.expires),'บันทึกแล้ว 1 ครั้งในนาทีนี้');
    summary(row.evidence,row.reason);
  }
  function assessNow(now,tick){
    return Realtime.preview(BTC10,{now,tick,futures:finalBars,
      fbar:openFutures,pressure:sources.pressure,auction,memory:journal.memory});
  }
  function preview(now){
    if(!sources||document.hidden||now-lastPreview<250||saving)return;
    lastPreview=now;
    if(storageError||!journal){unavailable('รอสมุดบันทึกพร้อมก่อนออกสัญญาณ');return;}
    if(pendingEntry&&now-pendingEntry.boundary>5000){pendingEntry=null;unavailable('ราคายืนยันมาช้า กำลังตรวจใหม่');return;}
    const r=assessNow(now,lastTick);
    $('now-panel').dataset.oi=sources.oiStatus;
    const slot=minute(now);
    // One training sample per minute, drawn from this same stream only.
    if(r.view?.evidence&&minute(lastTick.t)===slot&&slot>lastSample&&now-slot>=10000&&now-slot<15000){
      lastSample=slot;
      void changed(journal.observe(slot,{...r.view,action:r.action},lastTick.p,lastTick.t));
    }
    if(latest&&minute(latest.time)===slot){
      pendingEntry=null;
      summary(latest.evidence,latest.reason);
      panel(latest.direction,'ออกสัญญาณแล้ว · '+clock(latest.time),
        'ราคาเข้า '+price(latest.price)+' USDT · วัดผล '+clock(latest.expires),
        'ตรวจสัญญาณใหม่ใน '+Math.ceil((slot+60000-now)/1000)+' วินาที');
      return;
    }
    summary(r.view?.evidence,r.reason);
    if(r.action==='WAIT'){
      pendingEntry=null;
      const warming=Number.isFinite(r.elapsed);
      panel('WAIT',warming?'กำลังเก็บข้อมูล · '+r.elapsed+' จาก 60 วินาที':'ยังไม่มีสัญญาณ',r.reason,r.time?'ราคาล่าสุด '+clock(r.time):'กำลังรอข้อมูล');
      if(warming){
        $('warmup').value=r.elapsed;$('warmup').hidden=false;
        const flow=r.view.evidence.live.windows[15]?.flow;
        set('flow-note',Number.isFinite(flow)?'ช่วง 15 วินาทีที่ผ่านมา '+flowText(flow)+' ยังบอกทิศทาง 10 นาทีไม่ได้':'เมื่อข้อมูลครบ ระบบจะตรวจว่ามีสัญญาณหรือยัง');
      }
      return;
    }
    if(now<noticeUntil||!lastTick)return;
    if(!pendingEntry||pendingEntry.id===lastTick.id||pendingEntry.view.action!==r.action){
      pendingEntry={boundary:lastTick.t,view:r.view,close:lastTick.p,id:lastTick.id};
    }
    panel('WAIT','กำลังยืนยัน','รอราคาซื้อขายถัดไปเพื่อตรวจแรงอีกครั้ง',clock(lastTick.t));
  }
  const pct=v=>(100*v).toFixed(1)+'%';
  function flowText(value){
    return Math.abs(value)<.02?'แรงซื้อและแรงขายใกล้กัน':value>0?'แรงซื้อมากกว่าแรงขาย':'แรงขายมากกว่าแรงซื้อ';
  }
  function summary(e,reason){
    const ready=!!(e?.live?.windows?.[60]&&e.live.book);
    $('raw-data').hidden=!ready;
    if(!ready){
      set('now-detail',e?.live?.windows?.[60]?'กำลังตรวจคำสั่งซื้อขายล่าสุด':'ต้องมีข้อมูลต่อเนื่องครบ 1 นาทีก่อนประเมินทิศทาง');
      set('evidence','');return;
    }
    const ten=e.forecasts[3],score=Math.max(ten.p,1-ten.p);
    const bias=score<.51?'ขึ้นและลงใกล้เคียงกัน':ten.p>.5?'เอนไปทางขึ้น':'เอนไปทางลง';
    set('now-detail',[
      'ตลาดตอนนี้ · '+e.adaptive.regime,
      'ช่วง 1 นาทีล่าสุด · '+flowText(e.live.windows[60].flow),
      'มุมมองอีก 10 นาที · '+bias,
      ...(e.decision.source!=='wait'&&reason&&e.confirmation?['เหตุผลที่ออกสัญญาณ · '+reason]:[])
    ].join('\n'));
    set('evidence',describe(e));
  }
  function describe(e){
    const ten=e.forecasts[3],m=e.live;
    const pair=e.equilibrium,f=pair?.futures,h=pair?.history;
    const names={balance:'อยู่ในกรอบ',extended:'ห่างฐาน ไม่ทราบเวลาเริ่ม',imbalance:'หลุดกรอบ',
      strain:'ใช้แรงมากขึ้นแต่ขยับได้น้อย',reverting:'เริ่มอ่อนแรงและย้อนกลับ',returned:'กลับถึงกรอบ',shift:'ยืนระดับใหม่'};
    const state=b=>b?names[b.state]+(b.side>0?' (ฝั่งบน)':b.side<0?' (ฝั่งล่าง)':''):'ข้อมูลไม่ครบ';
    const timing=(label,r)=>label+' '+pct(r.within10/h.n)+' ภายใน 10 นาที'+(Number.isFinite(r.median)?' · เวลากลาง '+r.median+' นาที':'');
    return [
      ...(e.adaptive.actual?['ผลสดในตลาดลักษณะนี้ '+e.adaptive.actual+' รอบ']:[]),

      ...(e.rolling?['ใช้รายการซื้อขายจริงย้อนหลัง 60 วินาที · คะแนนระหว่างแท่งยังไม่ผ่านการสอบเทียบผลสด']:[]),
      ...(e.adaptive.phase?.n?['ผลจริงช่วงวินาทีเดียวกันในตลาดแบบนี้ ชนะ '+e.adaptive.phase.wins+' จาก '+e.adaptive.phase.n+' รอบที่ไม่ซ้อนกัน']:[]),
      'คะแนนขึ้นจากโมเดล Futures ระหว่างแท่ง · '+e.forecasts.map(r=>r.h+' นาที '+pct(r.p)).join(' / '),
      'อดีตใกล้เคียง '+e.neighbors+' รอบที่ 10 นาที · ขึ้น '+ten.up+' ลง '+ten.down+' เสมอ '+(e.neighbors-ten.up-ten.down),
      'สมดุล · Futures '+state(f),
      ...(f?['ฐานอ้างอิง '+price(f.anchor)+' USDT · ระยะจากฐาน '+f.z.toFixed(2)+' เท่าของความกว้างกรอบด้านเดียว'+(f.age?' · เริ่มหลุดกรอบมา '+f.age+' นาที':'')]:[]),
      ...(f?.now?['แรงสุทธิตามฝั่งที่หลุดกรอบ '+f.before.work.toFixed(2)+' → '+f.now.work.toFixed(2)+' เท่าของปริมาณเฉลี่ยต่อนาที']:[]),
      ...(h&&h.n>=200?['เหตุการณ์เดิม '+h.n+' รอบ · '+timing('กลับถึงกรอบก่อน',h.back)+' / '+timing('ยืนพ้นกรอบก่อน',h.hold)]:[]),
      ...(e.cohort?.up+e.cohort?.down>0?['สมดุลแบบเดียวกันที่ครบผลสด ขึ้น '+e.cohort.up+' ลง '+e.cohort.down+' รอบ']:[]),
      'พื้นที่ด้านบน '+e.decision.room.up.toFixed(2)+' / ด้านล่าง '+e.decision.room.down.toFixed(2)+' เท่าของช่วงปกติ (สูงสุด 3)',
      ...e.decision.cases.map(r=>r.key+' · โอกาสขึ้นย้อนหลัง '+r.curve.map(v=>v.h+' นาที '+pct(v.p)).join(' / ')+(r.expired?' · ไม่ใช้ระบุทิศทาง':'')),
      'รูปแบบ '+(e.patterns.map(p=>p.setup).join(', ')||'ยังไม่ยืนยัน')+' · แรงสุทธิ Futures '+pct(e.x.flow3)+' (3 นาที)',
      'แรงสุทธิสด '+[15,30,60,180,300,900].map(k=>k+'s '+(m.windows[k]?pct(m.windows[k].flow):'—')).join(' / '),
      'เหตุการณ์สด · '+(m.auction?.reason||'ไม่มีการทะลุกรอบที่ยังมีผล'),
      'แรงคาดการณ์สูงสุดตามทิศ 10 นาทีที่ '+e.context.curve.peakMinute+' นาที · รอบสดคล้ายกันที่ครบผล '+(e.similar?.count??0),
      'ระดับที่ทดสอบซ้ำด้านล่าง '+price(e.liquidity.below?.price)+' / ด้านบน '+price(e.liquidity.above?.price),
      'สมุดคำสั่ง '+(m.book?'ส่วนต่าง '+m.book.spread.toFixed(2)+' bp · สมดุล '+pct(m.book.imbalance):'รอข้อมูล')+' · OI 5 นาที '+(m.oi===null?'—':m.oi.toFixed(2)+'%')+' · บังคับปิดที่พบ '+m.liqCount+' ครั้ง'
    ].join('\n\n');
  }
  $('evidence').style.whiteSpace='pre-line';
  $('evidence').style.overflowWrap='anywhere';
  function unavailable(msg){
    pendingEntry=null;panel('WAIT','ยังไม่มีสัญญาณ',msg,'กำลังรอข้อมูล');
    $('raw-data').hidden=true;set('now-detail',msg);set('evidence','');
  }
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
      set('entry-time',r?clock(r.time):'');set('side',r?.direction||'—');set('entry',price(r?.price));set('result',r?resultText[r.result]:'—');
      if(!r||r.result!=='pending')set('countdown','—');
      const {win,loss,tie,missing,alwaysHigh,alwaysLow,groups}=s.state.versions[BTC10.VERSION];
      set('controls',win+loss?'จุดเข้าเดียวกัน '+(win+loss)+' ครั้ง · รุ่นนี้ชนะ '+win+' · HIGH ตลอดชนะ '+alwaysHigh+' · LOW ตลอดชนะ '+alwaysLow:'รอสัญญาณที่ครบ 10 นาทีเพื่อเทียบกับ HIGH ตลอดและ LOW ตลอด');
      set('stats',BTC10.VERSION+' · ชนะ '+win+' · แพ้ '+loss+' · เสมอ '+tie+' · ข้อมูลขาด '+missing+' · อัตราชนะ '+(win+loss?(100*win/(win+loss)).toFixed(1)+'%':'—'));
      const groupText=(name,g)=>name+' '+g.win+' ชนะ / '+g.loss+' แพ้'+(g.win+g.loss?' ('+(100*g.win/(g.win+g.loss)).toFixed(1)+'%)':'');
      set('groups',groupText('ไม้แรก',groups.first)+' · '+groupText('ไม้ซ้อน',groups.overlap)+' · รอผล '+pending.length+' ไม้');
      const byMinute=new Map(s.signals.map(r=>[r.boundary,r]));
      const list=s.minutes.map(m=>{const li=document.createElement('li'),r=byMinute.get(m.boundary);
        li.textContent=new Date(m.boundary).toLocaleDateString('th-TH',{timeZone:'Asia/Bangkok'})+' '+clock(r?.time??m.boundary)+' · '+(r?.version?r.version+' · ':'')+m.action+' · '+m.reason+(r?' · '+price(r.price)+' → '+price(r.exit)+' · '+resultText[r.result]+' '+clock(r.expires)+(r.group==='overlap'?' · ไม้ซ้อน':r.group==='first'?' · ไม้แรก':''):'');return li;});
      if(!list.length){const li=document.createElement('li');li.textContent='ยังไม่มีรอบที่บันทึก';list.push(li);}
      $('history').replaceChildren(...list);chart.history(s.signals);
    }catch{if(!closed)failJournal();}
  }
  async function changed(op,refreshOnDuplicate=false) {
    try{if(await op){channel?.postMessage(1);await refresh();}else if(refreshOnDuplicate)await refresh();}catch{if(!closed)failJournal();}
  }
  if(symbol==='BTCUSDT'){
    try{journal=await openLiveJournal();if('BroadcastChannel' in window){channel=new BroadcastChannel('btc10:g34rt:journal');channel.onmessage=refresh;}await refresh();}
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
  async function readHistory(url,signal){
    const response=await fetch(url,{signal});
    if(!response.ok)throw Error('HTTP '+response.status);
    const rows=await response.json();
    if(!Array.isArray(rows)||!rows.length)throw Error('ไม่มีแท่งราคา');
    return rows;
  }
  async function seed(interval){
    requests.get(interval)?.abort();
    const controller=new AbortController();requests.set(interval,controller);attempts.set(interval,Date.now());
    const timer=setTimeout(()=>controller.abort(),12000), started=Date.now();
    try{
      const url='https://fapi.binance.com/fapi/v1/klines?symbol='+symbol+'&interval='+interval+'&limit=720';
      let raw;
      try{raw=await readHistory(url,controller.signal);}
      catch(err){
        if(controller.signal.aborted||symbol!=='BTCUSDT'||interval!=='1m'||/HTTP (418|429|451)/.test(err.message))throw err;
        raw=await readHistory('https://fapi.binance.com/fapi/v1/continuousKlines?pair=BTCUSDT&contractType=PERPETUAL&interval=1m&limit=300',controller.signal);
      }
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
    if(!pendingEntry||saving||tick.id<=pendingEntry.id)return;
    const c=pendingEntry;pendingEntry=null;
    if(document.hidden||storageError||!journal||minute(tick.t)!==minute(c.boundary)||
       minute(tick.t)!==minute(Date.now())||Math.abs(Date.now()-tick.t)>5000||
       !previous||previous.id+1!==tick.id||tick.t-previous.t>5000||
       !openFutures||Date.now()-openFutures._seen>5000)return;
    const checked=BTC10.recheck(c,tick,sources.pressure,auction,assessNow(Date.now(),tick));
    if(!checked.ok){noticeUntil=Date.now()+1000;unavailable(checked.reason);return;}
    saving=true;
    const slot=minute(tick.t),v={...checked.view,reason:Realtime.explain(checked.view)};
    void (async()=>{
      try{
        const wrote=await journal.record(slot,v,tick);
        if(wrote&&!closed){
          const row={time:tick.t,expires:tick.t+BTC10.HORIZON,price:tick.p,direction:v.action,reason:v.reason,evidence:v.evidence};
          accepted(row);announce(row);channel?.postMessage(1);
        }
        await refresh();
      }catch{if(!closed)failJournal();}
      finally{saving=false;}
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
    const b={t:+k.t,o:+k.o,h:+k.h,l:+k.l,c:+k.c,v:+k.v,n:+k.n,buy:+k.V,quote:k.q==null?NaN:+k.q,_seen:+d.E||Date.now()};
    if(!BTC10.valid(b))return;
    if(interval==='1m'&&!k.x&&(!openFutures||b.t>openFutures.t||b.t===openFutures.t&&b._seen>=openFutures._seen))openFutures=b;
    if(!histories.has(interval))histories.set(interval,[]);
    insert(histories.get(interval),b);
    if(interval===chartFeed){dirty=true;if($('chart-status').textContent.includes('โหลดประวัติไม่ได้'))set('chart-status','ใช้แท่ง Futures สดและประวัติที่มีในเครื่อง');}
    if(k.x&&interval==='1m'){
      const last=finalBars.at(-1);
      if(last&&b.t>last.t+60000&&!requests.has('1m'))void seed('1m');
      insert(finalBars,b,BTC10.WINDOW+2);stash();auction.levels(finalBars);
    }
  }
  function disconnect(){
    epoch++;openFutures=null;sources?.pressure.reset();auction.reset();auction.levels(finalBars);clearTimeout(retry);retry=null;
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
    ws.onclose=()=>{if(generation!==epoch||closed)return;ws=null;lastTick=null;previous=null;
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
    if(sources&&!document.hidden&&!requests.has('1m')&&now-attempts.get('1m')>=60000&&
       Realtime.contiguous(finalBars,minute(now),240)<240)void seed('1m');
    preview(now);
    if(dirty && now-lastDraw>=250)draw();
    if(lastTick){set('price',price(lastTick.p));feed(fresh?'ข้อมูลสด':'ราคาไม่อัปเดต',!!fresh);}
    if(ws&&now-lastEvent>25000){connect();return;}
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
  window.addEventListener('pagehide',()=>{closed=true;clearTimeout(alertTimer);sources?.close();stash(true);disconnect();clearInterval(timer);for(const c of requests.values())c.abort();chart.destroy();channel?.close();journal?.close();},{once:true});
  window.addEventListener('pageshow',e=>{if(e.persisted)location.reload();});
})().catch(error=>{document.getElementById('feed').textContent='เปิดหน้าตลาดไม่สำเร็จ';document.getElementById('now-reason').textContent=error.message;});
