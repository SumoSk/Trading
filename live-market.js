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
  const regimeText={unready:'รอข้อมูล',trend:'มีแนวโน้ม',range:'แกว่งในกรอบ',shock:'ผันผวนสูง'};
  const resultText={pending:'รอผล',win:'ชนะ',loss:'แพ้',tie:'เสมอ',missing:'ข้อมูลขาด'};
  let journal,latest=null,channel=null,closed=false,storageError=false;
  let view=null,pendingEntry=null,previous=null,lastTick=null,lastEvent=0,settling=false;
  let ws=null,retry=null,backoff=1000,epoch=0,sequence=1,tf='1m',chartFeed='1m';
  let lastBoundary=0,lastDraw=0,dirty=false,rebuild=true,snapshotId=0;
  const histories=new Map(),requests=new Map(),finalBars=[],attempts=new Map();
  const cacheKey='btc10:closed:'+symbol;let savedMinute=0;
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

  // Read-only market commentary. Never writes the decision, journal or order-entry state.
  const intelligence=document.createElement('section');
  intelligence.className='btc-insight wide';
  intelligence.setAttribute('aria-label','วิเคราะห์ตลาดต่อเนื่อง');
  intelligence.innerHTML='<div class="btc-insight-head"><b>BTC10 · วิเคราะห์ตลาดต่อเนื่อง</b><small id="insight-clock">รอข้อมูล</small></div><strong id="insight-title">กำลังเชื่อมต่อตลาด</strong><p id="insight-story">รอแท่งเทียนและราคาซื้อขายสด</p><div class="btc-insight-grid"><div><small>ความชัดของทิศทาง</small><b id="insight-eff">—</b><div class="btc-meter"><i id="insight-eff-bar"></i><em style="left:40%"></em></div><small>เกณฑ์ ≥ 40%</small></div><div><small>ระยะเคลื่อนเทียบช่วงปกติ</small><b id="insight-move">—</b><small>เกณฑ์ ≥ 1.5 เท่า</small></div><div><small>แรงซื้อขายสุทธิ 3 นาที</small><b id="insight-flow">—</b><div class="btc-meter btc-flow-meter"><i id="insight-flow-bar"></i><em style="left:50%"></em></div><small>เกณฑ์ ≥ 5% ตามทิศทาง</small></div></div><div class="btc-insight-live"><small>แท่ง 1 นาทีที่กำลังก่อตัว · ไม่ใช่สัญญาณ</small><b id="insight-preview">—</b><span id="insight-tick">—</span></div><small id="insight-next">ประเมินสัญญาณจริงเมื่อแท่งปิด</small><small>ตัวเลขคือค่าจากกฎ BTC10 ไม่ใช่โอกาสชนะ</small>';
  document.querySelector('.context').append(intelligence);
  const directionLabel=$('direction').previousElementSibling;
  if(directionLabel)directionLabel.textContent='แนวโน้มราคา 12 นาที';
  const insightStyle=document.createElement('style');
  insightStyle.textContent=`
    .context .btc-insight{display:grid;gap:10px;padding:14px;border:1px solid #30434d;border-radius:12px;background:#0e1821;min-width:0}
    .context .btc-insight-head{display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap}
    .btc-insight-head b{font-size:12px;letter-spacing:.03em;color:#83d7c1}
    #insight-title{font-size:clamp(16px,1.8vw,21px);line-height:1.4;color:#eaf1f3}
    #insight-story{margin:0;color:#b9cbd3;font-size:13px;overflow-wrap:anywhere}
    .context .btc-insight-grid{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:8px}
    .context .btc-insight-grid>div{padding:10px;background:#16232d;border:1px solid #283a46;border-radius:8px;gap:4px;min-width:0}
    .btc-insight-grid b{font-size:17px;overflow-wrap:anywhere}
    .btc-insight-grid small{font-size:11px}
    .context .btc-meter{display:block;position:relative;background:#293b47;height:6px;border-radius:8px;overflow:hidden;margin:3px 0}
    .btc-meter i{display:block;height:100%;width:0;background:#82d9bf;border-radius:8px}
    .btc-meter em{position:absolute;top:0;bottom:0;width:2px;background:#e5e9ed;opacity:.8}
    .btc-flow-meter i{position:absolute;left:50%}
    .context .btc-insight-live{border-top:1px solid #293b47;padding-top:9px;gap:4px}
    #insight-preview{font-size:13px}#insight-tick{font-size:12px;color:#b9cbd3}#insight-next{color:#eac491}
    @media(max-width:600px){.context .btc-insight{padding:11px;gap:8px}.context .btc-insight-grid{gap:5px}.context .btc-insight-grid>div{padding:7px}.btc-insight-grid b{font-size:14px}.btc-insight-grid small{font-size:10px}}
  `;
  document.head.append(insightStyle);
  let insightView=null,insightAction='WAIT',insightReason='',insightWaiting='',openMinute=null,lastInsight=0;
  const signed=n=>Number.isFinite(n)?(n>0?'+':'')+price(n):'—';
  function marketTitle(v){
    if(v?.regime==='shock')return 'ตลาดผันผวนผิดปกติ';
    if(v?.regime==='range')return 'ตลาดยังไม่มีทิศทางชัดเจน';
    if(v?.regime==='trend')return v.direction==='HIGH'?'ตลาดมีแนวโน้มขึ้น':'ตลาดมีแนวโน้มลง';
    return 'ข้อมูลยังไม่พร้อมประเมิน';
  }
  function renderInsight(now=Date.now()){
    const v=insightView,e=v?.evidence;
    const fresh=!!(lastTick&&Math.abs(now-lastTick.t)<=5000&&ws?.readyState===1);
    set('insight-title',marketTitle(v));
    set('insight-clock',v&&lastBoundary?'แท่งปิด '+clock(lastBoundary)+' น.':'รอข้อมูลยืนยัน');
    let story=insightReason||'รอข้อมูล Futures ที่ต่อเนื่อง';
    if(e){
      const movement=e.move>0?'ขึ้น':e.move<0?'ลง':'ไม่เปลี่ยน';
      const flow=e.flow===null?'ยังไม่มีข้อมูลแรงซื้อขาย':e.flow>0?'แรงซื้อสุทธิมากกว่าแรงขาย':e.flow<0?'แรงขายสุทธิมากกว่าแรงซื้อ':'แรงซื้อและขายสมดุล';
      story='ใน 12 นาที ราคาสุทธิ '+movement+' '+price(Math.abs(e.move))+' USDT · '+flow+' · '+story;
    }
    set('insight-story',story);
    set('insight-eff',e?(100*e.efficiency).toFixed(1)+'%':'—');
    $('insight-eff-bar').style.width=e?Math.min(100,100*e.efficiency)+'%':'0%';
    $('insight-eff-bar').style.background=e&&e.efficiency>=.4?'#82d9bf':'#eac491';
    set('insight-move',e?(Math.abs(e.move)/e.scale).toFixed(2)+'×':'—');
    const flow=e?.flow;
    set('insight-flow',Number.isFinite(flow)?(flow>0?'+':'')+(100*flow).toFixed(1)+'%':'—');
    const bar=$('insight-flow-bar');
    bar.style.left=Number.isFinite(flow)&&flow<0?(50+50*flow)+'%':'50%';
    bar.style.width=Number.isFinite(flow)?50*Math.abs(flow)+'%':'0%';
    bar.style.background=flow<0?'#ff95a7':'#82d9bf';
    // A provisional assessment uses the very same engine on an unfinished bar.
    // It is never passed to capture(), finalMinute() or the journal.
    const b=openMinute;
    const current=!!(symbol==='BTCUSDT'&&fresh&&b&&now>=b.t&&now<b.t+BTC10.MINUTE&&now-b._seen<=5000);
    if(current){
      const prior=finalBars.filter(x=>x.t<b.t).slice(-(BTC10.WINDOW-1));
      const preview=BTC10.assess([...prior,b],b.t+BTC10.MINUTE);
      set('insight-preview',preview.evidence?marketTitle(preview)+' · '+preview.reason:'รอแท่งปิดย้อนหลังครบ');
      const seconds=Math.max(0,Math.ceil((b.t+BTC10.MINUTE-now)/1000));
      set('insight-tick','ราคาล่าสุด '+price(lastTick.p)+' · จากราคาเปิด '+signed(lastTick.p-b.o)+' USDT · เหลือ '+seconds+' วินาทีก่อนปิดแท่ง');
    }else{
      set('insight-preview',symbol!=='BTCUSDT'?'รองรับ BTCUSDT เท่านั้น':'รอแท่งสดและราคาที่ต่อเนื่อง');
      set('insight-tick','—');
    }
    set('insight-next',(insightAction==='WAIT'?'กำลังรอ: ':'สถานะ: ')+(insightWaiting||'รอข้อมูลสด'));
  }
  function show(view,action,reason,waiting){
    set('action',action);$('action').dataset.side=action;
    set('regime',regimeText[view?.regime]||'รอข้อมูล');
    set('direction',view?.direction==='HIGH'?'มองขึ้น':view?.direction==='LOW'?'มองลง':'ยังไม่ชัด');
    set('reason',reason||view?.reason||'กำลังเตรียมข้อมูล');
    set('waiting',waiting||view?.waiting||'รอข้อมูลสด');
    insightView=view;insightAction=action;insightReason=reason||view?.reason||'กำลังเตรียมข้อมูล';insightWaiting=waiting||view?.waiting||'รอข้อมูลสด';
    renderInsight();
    const e=view?.evidence;
    set('evidence',e?'ระยะสุทธิ 12 นาที '+price(e.move)+' USDT · ช่วงปกติ '+price(e.scale)+' USDT · แรงซื้อขายสุทธิ '+(e.flow===null?'—':(100*e.flow).toFixed(1)+'%'):'—');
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
      latest=s.state.last;
      const r=latest;
      set('side',r?.direction||'—');set('entry',price(r?.price));set('result',r?resultText[r.result]:'—');
      if(!r||r.result!=='pending')set('countdown','—');
      const {win,loss,tie,missing}=s.state;
      set('stats','ชนะ '+win+' · แพ้ '+loss+' · เสมอ '+tie+' · ข้อมูลขาด '+missing+' · อัตราชนะ '+(win+loss?(100*win/(win+loss)).toFixed(1)+'%':'—'));
      const byMinute=new Map(s.signals.map(r=>[r.boundary,r]));
      const list=s.minutes.map(m=>{const li=document.createElement('li'),r=byMinute.get(m.boundary);
        li.textContent=new Date(m.boundary).toLocaleDateString('th-TH',{timeZone:'Asia/Bangkok'})+' '+clock(m.boundary)+' · '+m.action+' · '+m.reason+(r?' · '+price(r.price)+' → '+price(r.exit)+' · '+resultText[r.result]:'');return li;});
      if(!list.length){const li=document.createElement('li');li.textContent='ยังไม่มีรอบที่บันทึก';list.push(li);}
      $('history').replaceChildren(...list);chart.history(s.signals);
    }catch{if(!closed)failJournal();}
  }
  async function changed(op) {
    try{if(await op){channel?.postMessage(1);await refresh();}}catch{if(!closed)failJournal();}
  }
  if(symbol==='BTCUSDT'){
    try{journal=await openLiveJournal();if('BroadcastChannel' in window){channel=new BroadcastChannel('btc10:journal');channel.onmessage=refresh;}await refresh();}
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
        finalBars.splice(0,finalBars.length,...joined);stash(true);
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
    if(symbol!=='BTCUSDT')return;
    const boundary=b.t+BTC10.MINUTE;
    if(boundary<=lastBoundary)return;
    lastBoundary=boundary;pendingEntry=null;
    view=BTC10.assess(finalBars,boundary);set('observed','แท่งปิด '+clock(boundary)+' น.');
    const candidate={boundary,view,close:b.c};
    if(storageError){unavailable('สมุดบันทึกไม่พร้อม');return;}
    if(Date.now()-boundary>5000||Date.now()<boundary-1000){unavailable('ข้อมูลแท่งปิดมาช้า');return;}
    if(view.action==='WAIT'){waitRecord(candidate,view.reason,view.waiting);return;}
    if(latest&&(latest.result==='pending'||boundary-latest.boundary<11*60000)){waitRecord(candidate,'มีสัญญาณรอบก่อนอยู่','รอประเมินในรอบถัดไป');return;}
    pendingEntry=candidate;show(view,'WAIT',view.reason,view.waiting);
  }
  function capture(tick){
    if(!Number.isSafeInteger(tick.id)||!Number.isFinite(tick.t)||!(tick.p>0)||!Number.isFinite(tick.p)||lastTick&&(tick.id<=lastTick.id||tick.t<lastTick.t))return;
    previous=lastTick;lastTick=tick;
    if(latest?.result==='pending' && !settling && journal && tick.t>=latest.expires){
      const result=BTC10.settle(latest,tick,previous);
      if(result){settling=true;void changed(journal.resolve(latest,result)).finally(()=>{settling=false;});}
    }
    if(!pendingEntry||tick.t<pendingEntry.boundary)return;
    const c=pendingEntry;pendingEntry=null;
    if(tick.t>c.boundary+5000||Math.abs(Date.now()-tick.t)>5000||!previous||previous.id+1!==tick.id||tick.t-previous.t>5000){
      waitRecord(c,'ราคาเข้าไม่สดหรือข้อมูลซื้อขายขาดช่วง','รอจุดเข้าใหม่');return;
    }
    if(!BTC10.entryOK(c.view,c.close,tick.p)){waitRecord(c,'ราคาขยับพ้นจุดเข้าหลังแท่งปิด','รอจุดเข้าใหม่');return;}
    const entryEpoch=epoch;
    void (async()=>{
      await changed(journal.record(c.boundary,c.view,tick));
      if(!closed&&entryEpoch===epoch&&lastBoundary===c.boundary&&latest?.boundary===c.boundary&&ws?.readyState===1&&!storageError)
        show(c.view,c.view.action,c.view.reason,'รอวัดผลเวลา '+clock(latest.expires)+' น.');
    })();
  }
  function onData(d){
    if(!d)return;
    lastEvent=Date.now();
    if(d.e==='aggTrade'){capture({t:+d.T,p:+d.p,id:+d.a});return;}
    if(d.e==='forceOrder'){if(d.o)chart.liquidation(d.o);return;}
    if(d.e!=='kline')return;
    const k=d.k, interval=k.i;
    if(interval!=='1m'&&interval!==chartFeed)return;
    const b={t:+k.t,o:+k.o,h:+k.h,l:+k.l,c:+k.c,v:+k.v,buy:+k.V,_seen:Date.now()};
    if(!BTC10.valid(b))return;
    if(interval==='1m'){
      if(k.x){if(openMinute&&openMinute.t<=b.t)openMinute=null;}
      else if(!openMinute||b.t>=openMinute.t)openMinute=b;
    }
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
    epoch++;clearTimeout(retry);retry=null;
    if(ws){ws.onclose=ws.onmessage=ws.onerror=ws.onopen=null;ws.close();ws=null;}
    lastTick=null;previous=null;pendingEntry=null;openMinute=null;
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
    if(dirty && now-lastDraw>=250)draw();
    if(lastTick){set('price',price(lastTick.p));feed(fresh?'ข้อมูลสด':'ราคาไม่อัปเดต',!!fresh);}
    if(ws&&now-lastEvent>25000){connect();return;}
    if(!fresh&&view){unavailable('ราคาซื้อขายล่าสุดเก่าเกิน 5 วินาที');}
    else if(view&&now>lastBoundary+65000){unavailable('ยังไม่ได้รับแท่งปิดรอบล่าสุด');}
    if(pendingEntry&&now>pendingEntry.boundary+5000){const c=pendingEntry;pendingEntry=null;waitRecord(c,'หมดเวลารอราคาเข้า','รอแท่งถัดไป');}
    if(now-lastInsight>=1000&&!document.hidden){lastInsight=now;renderInsight(now);}
    if(latest?.result==='pending'){
      const sec=Math.max(0,Math.ceil((latest.expires-now)/1000));
      set('countdown',Math.floor(sec/60)+':'+String(sec%60).padStart(2,'0'));
      if(now>latest.expires+20000&&!settling&&journal){settling=true;void changed(journal.resolve(latest,{result:'missing'})).finally(()=>{settling=false;});}
    }
  },250);
  document.addEventListener('visibilitychange',()=>{if(!document.hidden&&!closed){rebuild=true;dirty=true;void refresh();}});
  window.addEventListener('pagehide',()=>{closed=true;stash(true);disconnect();clearInterval(timer);for(const c of requests.values())c.abort();chart.destroy();channel?.close();journal?.close();},{once:true});
  window.addEventListener('pageshow',e=>{if(e.persisted)location.reload();});
})().catch(error=>{document.getElementById('feed').textContent='เปิดหน้าตลาดไม่สำเร็จ';document.getElementById('reason').textContent=error.message;});
