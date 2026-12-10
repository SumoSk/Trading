'use strict';
window.createMarketChart = function(SYMBOL) {
  const $ = id => document.getElementById(id);
  const clip = (v,lo,hi)=>Math.max(lo,Math.min(hi,v));
  const money = x=>x.toLocaleString('en-US',{minimumFractionDigits:2,maximumFractionDigits:2});
  const clockMs = t=>new Date(t).toLocaleTimeString('en-GB',{timeZone:'Asia/Bangkok'});
  const state={bars:{},selectedTf:'1m',chartReady:false,indicatorsExpanded:false,fibOverlayVisible:false};
  function ema(values, period) {
    if (!values.length) return [];
    const alpha = 2 / (period + 1);
    let current = values[0];
    return values.map((v, i) => {
      current = i === 0 ? v : v * alpha + current * (1 - alpha);
      return current;
    });
  }
  const DRAW_STORE=SYMBOL==='BTCUSDT'?'btc-chart-drawings-v1':'btc-chart-drawings-v1:'+SYMBOL;
  let drawings=[];try{const d=JSON.parse(localStorage.getItem(DRAW_STORE)||'[]');if(Array.isArray(d))drawings=d.filter(x=>x&&['trend','horizontal'].includes(x.type)&&x.p1&&Number.isFinite(x.p1.time)&&Number.isFinite(x.p1.price));}catch{}
  let drawingMode=null,drawingScopeAll=false,drawingDraft=null,selectedDrawingId=null,drawingDrag=null,drawingRenderFrame=0;
  
  const saveDrawings=()=>{try{localStorage.setItem(DRAW_STORE,JSON.stringify(drawings.slice(-300)));}catch{}};
  const drawingVisible=d=>d.global||d.tf===state.selectedTf;
  const normalChartTime=t=>{
   if(Number.isFinite(t))return Number(t);
   if(t&&Number.isFinite(t.year)&&Number.isFinite(t.month)&&Number.isFinite(t.day))return Date.UTC(t.year,t.month-1,t.day)/1000;
   return null;
  };
  function chartPointFromClient(clientX,clientY){
   if(!state.chartReady||!state.chart||!state.candleSeries)return null;
   const svg=$('drawing-overlay'),rect=svg?.getBoundingClientRect();if(!rect)return null;
   const x=clip(clientX-rect.left,0,Math.max(0,rect.width)),y=clip(clientY-rect.top,0,Math.max(0,rect.height));
   const time=normalChartTime(state.chart.timeScale().coordinateToTime(x)),price=state.candleSeries.coordinateToPrice(y);
   if(!Number.isFinite(time)||!Number.isFinite(price))return null;
   return {x,y,time,price};
  }
  function drawingScreenPoint(p){
   if(!state.chartReady||!p)return null;
   const x=state.chart.timeScale().timeToCoordinate(p.time),y=state.candleSeries.priceToCoordinate(p.price);
   return Number.isFinite(x)&&Number.isFinite(y)?{x,y}:null;
  }
  function applyDrawingDrag(p){
   if(!drawingDrag||!p)return false;
   const d=drawings.find(x=>x.id===drawingDrag.id);if(!d)return false;
   if(drawingDrag.endpoint==='whole'){
    const start=drawingDrag.start;if(!start)return false;
    const dp=p.price-start.price;
    if(d.type==='horizontal'){
     d.p1={time:drawingDrag.originalP1.time,price:drawingDrag.originalP1.price+dp};
     d.p2={...d.p1};
    }else{
     const dt=p.time-start.time;
     d.p1={time:drawingDrag.originalP1.time+dt,price:drawingDrag.originalP1.price+dp};
     d.p2={time:drawingDrag.originalP2.time+dt,price:drawingDrag.originalP2.price+dp};
    }
   }else if(d.type==='horizontal'){
    d.p1={time:d.p1.time,price:p.price};d.p2={...d.p1};
   }else{
    d[drawingDrag.endpoint]={time:p.time,price:p.price};
   }
   return true;
  }
  function setDrawingMode(mode){
   drawingMode=mode;drawingDraft=null;
   const svg=$('drawing-overlay'),box=$('drawing-tools'),status=$('drawing-status');
   svg?.classList.toggle('drawing-active',!!mode);
   box?.classList.toggle('active',!!mode);
   $('draw-trend')?.classList.toggle('active',mode==='trend');
   $('draw-horizontal')?.classList.toggle('active',mode==='horizontal');
   if(status)status.textContent=mode==='trend'?'ลากจากจุดแรกไปจุดที่สอง':mode==='horizontal'?'แตะราคาที่ต้องการ':'เลือกเครื่องมือ';
   renderDrawingOverlay();
  }
  function renderAutoFibOverlay(svg,make,w,h) {
    if(!state.fibOverlayVisible)return;
    const sample=(state.bars[state.selectedTf]||[]).slice(-61,-1);
    if(sample.length<8)return;
    const high=sample.reduce((a,b)=>a.high>b.high?a:b), low=sample.reduce((a,b)=>a.low<b.low?a:b);
    const start=high.time<low.time?high.high:low.low, end=start===high.high?low.low:high.high;
    for(const ratio of [0,.236,.382,.5,.618,.786,1]){
      const y=state.candleSeries.priceToCoordinate(end+(start-end)*ratio);
      if(!Number.isFinite(y)||y<0||y>h)continue;
      svg.append(make('line',{x1:0,y1:y,x2:w-55,y2:y,stroke:'#9b916d','stroke-dasharray':'3 5'}));
      const label=make('text',{x:8,y:y-3,fill:'#c9bf96','font-size':10});
      label.textContent=Number((ratio*100).toFixed(1))+'%';svg.append(label);
    }
  }
  function renderDrawingOverlay(){
   // All overlay callers share one animation frame, including both heatmaps.
   if(drawingRenderFrame || document.hidden)return;
   drawingRenderFrame=requestAnimationFrame(()=>{
    drawingRenderFrame=0;
    state.heatmap?.render();
    state.estimatedHeatmap?.render();
    const svg=$('drawing-overlay');if(!svg||!state.chartReady)return;
    const rect=svg.getBoundingClientRect(),w=Math.max(1,rect.width),h=Math.max(1,rect.height);svg.setAttribute('viewBox',`0 0 ${w} ${h}`);
    const ns='http://www.w3.org/2000/svg';
    const make=(name,attrs={})=>{const el=document.createElementNS(ns,name);for(const [k,v]of Object.entries(attrs))el.setAttribute(k,String(v));return el;};
    const frame=document.createDocumentFragment();
    renderAutoFibOverlay(frame,make,w,h);
    const visible=drawings.filter(drawingVisible);
    if(selectedDrawingId&&!visible.some(d=>d.id===selectedDrawingId)){selectedDrawingId=null;$('drawing-delete')&&( $('drawing-delete').disabled=true );}
    for(const d of visible){
     const p1=drawingScreenPoint(d.p1);if(!p1)continue;
     let p2=d.type==='horizontal'?{x:w,y:p1.y}:drawingScreenPoint(d.p2);if(!p2)continue;
     const x1=d.type==='horizontal'?0:p1.x,y1=p1.y,x2=p2.x,y2=p2.y,selected=d.id===selectedDrawingId;
     const hit=make('line',{x1,y1,x2,y2,class:'drawing-hit','data-drawing-id':d.id});
     hit.addEventListener('pointerdown',ev=>{
      if(drawingMode)return;
      const start=chartPointFromClient(ev.clientX,ev.clientY);if(!start)return;
      ev.preventDefault();ev.stopPropagation();selectedDrawingId=d.id;$('drawing-delete').disabled=false;
      drawingDrag={
       id:d.id,endpoint:'whole',pointerId:ev.pointerId,start,
       originalP1:{...d.p1},originalP2:{...(d.p2||d.p1)}
      };
      hit.setPointerCapture?.(ev.pointerId);
      renderDrawingOverlay();
     });
     frame.append(hit);
     frame.append(make('line',{x1,y1,x2,y2,class:'drawing-line'+(d.global?' global':'')+(selected?' selected':'')}));
     if(selected){
      const pts=d.type==='horizontal'?[{key:'p1',p:{x:Math.min(w-12,Math.max(12,w*.82)),y:p1.y}}]:[{key:'p1',p:p1},{key:'p2',p:p2}];
      for(const hp of pts){
       const c=make('circle',{cx:hp.p.x,cy:hp.p.y,r:5,class:'drawing-handle'+(d.global?' global':'')});
       c.addEventListener('pointerdown',ev=>{if(drawingMode)return;ev.stopPropagation();drawingDrag={id:d.id,endpoint:hp.key,pointerId:ev.pointerId};c.setPointerCapture?.(ev.pointerId);});
       frame.append(c);
      }
      const tagX=clip((x1+x2)/2-25,2,w-54),tagY=clip((y1+y2)/2-17,2,h-16);
      frame.append(make('rect',{x:tagX,y:tagY,width:52,height:14,rx:4,class:'drawing-tag'}));
      const tx=make('text',{x:tagX+5,y:tagY+10,class:'drawing-tag-text'});tx.textContent=d.global?'ทุก TF':state.selectedTf;frame.append(tx);
     }
    }
    if(drawingDraft){
     const a=drawingScreenPoint(drawingDraft.p1),b=drawingDraft.p2?drawingScreenPoint(drawingDraft.p2):null;
     if(a&&b)frame.append(make('line',{x1:a.x,y1:a.y,x2:b.x,y2:b.y,class:'drawing-preview'}));
    }
    svg.replaceChildren(frame);
   });
  }
  function createDrawing(type,p1,p2=null){
   const d={id:(crypto.randomUUID?.()||('d'+Date.now()+Math.random().toString(16).slice(2))),type,tf:state.selectedTf,global:drawingScopeAll,p1:{time:p1.time,price:p1.price}};
   if(type==='trend'&&p2)d.p2={time:p2.time,price:p2.price};else if(type==='horizontal')d.p2={time:p1.time,price:p1.price};
   drawings.push(d);selectedDrawingId=d.id;saveDrawings();$('drawing-delete').disabled=false;renderDrawingOverlay();
  }
  function makeChart(){
    const L=window.LightweightCharts;if(!L)throw new Error('โหลดไลบรารีกราฟไม่สำเร็จ');
    const chart=L.createChart($('chart'),{autoSize:true,layout:{background:{type:L.ColorType.Solid,color:'#101824'},textColor:'#899bb4',fontFamily:'Segoe UI, Tahoma, sans-serif',fontSize:11,attributionLogo:true,panes:{separatorColor:'#243043',separatorHoverColor:'#3a4b63',enableResize:true}},grid:{vertLines:{visible:false},horzLines:{visible:false}},rightPriceScale:{borderColor:'#283449',scaleMargins:{top:.08,bottom:.06}},timeScale:{borderColor:'#283449',timeVisible:true,secondsVisible:false,rightOffset:5,barSpacing:9,tickMarkFormatter:t=>clockMs(t*1000).slice(0,5)},crosshair:{mode:L.CrosshairMode.Normal},localization:{locale:'en-US',timeFormatter:t=>new Date(t*1000).toLocaleString('th-TH',{timeZone:'Asia/Bangkok'}),priceFormatter:money}});
    state.chart=chart;
    state.candleSeries=chart.addSeries(L.CandlestickSeries,{upColor:'#44dfb5',downColor:'#ff708a',borderVisible:false,wickUpColor:'#44dfb5',wickDownColor:'#ff708a',priceFormat:{type:'price',precision:2,minMove:.01}});
    const opt={lineWidth:1,lastValueVisible:false,priceLineVisible:false,crosshairMarkerVisible:false};
    state.emaFast=chart.addSeries(L.LineSeries,{...opt,color:'#a899ff'});
    state.emaSlow=chart.addSeries(L.LineSeries,{...opt,color:'#dfb875'});
    chart.subscribeCrosshairMove(p=>{const b=p.seriesData.get(state.candleSeries);if(b&&b.open!==undefined)$('ohlc').textContent=`O ${money(b.open)}   H ${money(b.high)}   L ${money(b.low)}   C ${money(b.close)}`;});
    chart.timeScale().subscribeVisibleLogicalRangeChange(()=>renderDrawingOverlay());
    $('chart')?.addEventListener('wheel',()=>requestAnimationFrame(renderDrawingOverlay),{passive:true});
    $('chart')?.addEventListener('pointerup',()=>requestAnimationFrame(renderDrawingOverlay),{passive:true});
    state.chartReady=true;
    try{if(window.ArisLiquidationHeatmap)state.heatmap=window.ArisLiquidationHeatmap.create({chart,series:state.candleSeries,canvas:$('liq-heatmap-canvas'),toggle:$('liq-heatmap-toggle'),status:$('liq-heatmap-note'),symbol:SYMBOL});}catch(err){console.warn('Liquidation Heatmap unavailable',err);}
    try{if(window.ArisEstimatedLiq)state.estimatedHeatmap=window.ArisEstimatedLiq.create({chart,series:state.candleSeries,canvas:$('estimated-liq-canvas'),toggle:$('estimated-liq-toggle'),status:$('estimated-liq-status'),symbol:SYMBOL});}catch(err){console.warn('Estimated liquidation scenario unavailable',err);}
    setIndicatorsExpanded(state.indicatorsExpanded);
    // Safari sometimes measures the auto-sized canvas before grid/font layout settles.
    requestAnimationFrame(()=>{const el=$('chart');if(state.chart&&el?.clientWidth>0&&el.clientHeight>0)state.chart.resize(el.clientWidth,el.clientHeight);});
  }
  function emaPoints(arr,period){const values=ema(arr.map(b=>b.close),period);return arr.map((b,i)=>({time:b.time,value:values[i]}));}
  function rsiPoints(arr,period=14){
    if(arr.length<=period)return [];
    const out=[];let gain=0,loss=0;
    for(let i=1;i<=period;i++){const d=arr[i].close-arr[i-1].close;gain+=Math.max(0,d);loss+=Math.max(0,-d);}
    gain/=period;loss/=period;
    const value=()=>loss?100-100/(1+gain/loss):gain?100:50;
    out.push({time:arr[period].time,value:value()});
    for(let i=period+1;i<arr.length;i++){const d=arr[i].close-arr[i-1].close;gain=(gain*(period-1)+Math.max(0,d))/period;loss=(loss*(period-1)+Math.max(0,-d))/period;out.push({time:arr[i].time,value:value()});}
    return out;
  }
  function macdPoints(arr){
    if(arr.length<26)return {macd:[],signal:[],hist:[]};
    const closes=arr.map(b=>b.close),fast=ema(closes,12),slow=ema(closes,26),m=closes.map((_,i)=>fast[i]-slow[i]),sig=ema(m,9);
    const macd=[],signal=[],hist=[];
    for(let i=25;i<arr.length;i++){const time=arr[i].time,v=m[i],s=sig[i],h=v-s;macd.push({time,value:v});signal.push({time,value:s});hist.push({time,value:h,color:h>=0?'#22524a':'#543143'});}
    return {macd,signal,hist};
  }
  function setIndicatorData(arr){
    if(!state.volumeSeries||!state.rsiSeries||!state.rsiUpper||!state.rsiLower||!state.macdSeries||!state.macdSignalSeries||!state.macdHistSeries)return;
    state.volumeSeries.setData(arr.map(b=>({time:b.time,value:b.volume,color:b.close>=b.open?'#22524a':'#543143'})));
    const r=rsiPoints(arr),m=macdPoints(arr);
    state.rsiSeries.setData(r);
    state.rsiUpper.setData(r.map(x=>({time:x.time,value:70})));
    state.rsiLower.setData(r.map(x=>({time:x.time,value:30})));
    state.macdSeries.setData(m.macd);state.macdSignalSeries.setData(m.signal);state.macdHistSeries.setData(m.hist);
  }
  function createIndicatorPanes(){
   if(!state.chart||state.volumeSeries)return;
   const L=window.LightweightCharts,opt={lineWidth:1,lastValueVisible:false,priceLineVisible:false,crosshairMarkerVisible:false};
   state.volumeSeries=state.chart.addSeries(L.HistogramSeries,{priceScaleId:'volume',priceFormat:{type:'volume'},lastValueVisible:false,priceLineVisible:false},1);
   state.volumeSeries.priceScale().applyOptions({scaleMargins:{top:.08,bottom:.04},visible:false});
   state.rsiSeries=state.chart.addSeries(L.LineSeries,{...opt,color:'#a899ff',priceFormat:{type:'price',precision:1,minMove:.1}},2);
   state.rsiUpper=state.chart.addSeries(L.LineSeries,{...opt,color:'#5f6c80',lineStyle:L.LineStyle.Dashed},2);
   state.rsiLower=state.chart.addSeries(L.LineSeries,{...opt,color:'#5f6c80',lineStyle:L.LineStyle.Dashed},2);
   state.rsiSeries.priceScale().applyOptions({scaleMargins:{top:.12,bottom:.12}});
   state.macdHistSeries=state.chart.addSeries(L.HistogramSeries,{lastValueVisible:false,priceLineVisible:false,priceFormat:{type:'price',precision:2,minMove:.01}},3);
   state.macdSeries=state.chart.addSeries(L.LineSeries,{...opt,color:'#72b7ff',priceFormat:{type:'price',precision:2,minMove:.01}},3);
   state.macdSignalSeries=state.chart.addSeries(L.LineSeries,{...opt,color:'#dfb875',priceFormat:{type:'price',precision:2,minMove:.01}},3);
   state.macdHistSeries.createPriceLine({price:0,color:'#536176',lineWidth:1,lineStyle:L.LineStyle.Dashed,axisLabelVisible:false,title:''});
   state.macdHistSeries.priceScale().applyOptions({scaleMargins:{top:.15,bottom:.15}});
   const panes=state.chart.panes();
   if(panes[0])panes[0].setStretchFactor(5);
   if(panes[1])panes[1].setStretchFactor(1);
   if(panes[2])panes[2].setStretchFactor(1.25);
   if(panes[3])panes[3].setStretchFactor(1.5);
   const arr=state.bars[state.selectedTf];if(arr?.length)setIndicatorData(arr);
  }
  function removeIndicatorPanes(){
   if(!state.chart)return;
   for(const key of ['macdSignalSeries','macdSeries','macdHistSeries','rsiLower','rsiUpper','rsiSeries','volumeSeries']){
    const s=state[key];if(s){try{state.chart.removeSeries(s);}catch{}state[key]=null;}
   }
   while(state.chart.panes().length>1){
    try{state.chart.removePane(state.chart.panes().length-1);}catch{break;}
   }
   const main=state.chart.panes()[0];if(main)main.setStretchFactor(12);
  }
  function setIndicatorsExpanded(expanded){
   state.indicatorsExpanded=!!expanded;
   const btn=$('indicator-toggle');
   if(btn){btn.setAttribute('aria-pressed',String(state.indicatorsExpanded));btn.textContent=state.indicatorsExpanded?'อินดิเคเตอร์ ▾':'อินดิเคเตอร์ ▸';}
   if(!state.chartReady)return;
   if(state.indicatorsExpanded)createIndicatorPanes();
   else removeIndicatorPanes();
  }
  function setFibOverlayVisible(visible){
   state.fibOverlayVisible=!!visible;
   const btn=$('fib-overlay-toggle');
   if(btn){
    btn.setAttribute('aria-pressed',String(state.fibOverlayVisible));
    btn.textContent=state.fibOverlayVisible?'ปิดฟิโบ':'เปิดฟิโบ';
    btn.title=state.fibOverlayVisible?'ปิดเส้น Fibonacci บนกราฟ':'เปิดเส้น Fibonacci บนกราฟ';
   }
   renderDrawingOverlay();
  }
  const chartToolbar=$('chart-toolbar'),chartToolbarSlot=$('chart-toolbar-slot'),toolbarMore=$('toolbar-more'),drawingTools=$('drawing-tools');
  document.body.classList.add('toolbar-floating');
  document.addEventListener('click',ev=>{if(toolbarMore?.open&&!toolbarMore.contains(ev.target))toolbarMore.open=false;if(drawingTools?.open&&!drawingTools.contains(ev.target))drawingTools.open=false;});
  $('drawing-all-tf')?.addEventListener('change',e=>{drawingScopeAll=!!e.target.checked;});
  $('draw-trend')?.addEventListener('click',()=>{setDrawingMode(drawingMode==='trend'?null:'trend');drawingTools.open=false;});
  $('draw-horizontal')?.addEventListener('click',()=>{setDrawingMode(drawingMode==='horizontal'?null:'horizontal');drawingTools.open=false;});
  $('drawing-cancel')?.addEventListener('click',()=>setDrawingMode(null));
  $('drawing-delete')?.addEventListener('click',()=>{
   if(!selectedDrawingId)return;
   drawings=drawings.filter(d=>d.id!==selectedDrawingId);selectedDrawingId=null;saveDrawings();$('drawing-delete').disabled=true;renderDrawingOverlay();
  });
  $('drawing-clear-tf')?.addEventListener('click',()=>{
   if(!drawings.some(d=>!d.global&&d.tf===state.selectedTf))return;
   if(!confirm('ล้างเส้นเฉพาะ '+state.selectedTf+' ทั้งหมด?'))return;
   drawings=drawings.filter(d=>d.global||d.tf!==state.selectedTf);selectedDrawingId=null;saveDrawings();$('drawing-delete').disabled=true;renderDrawingOverlay();
  });
  const drawingOverlay=$('drawing-overlay');
  drawingOverlay?.addEventListener('pointerdown',ev=>{
   if(drawingDrag||!drawingMode)return;
   const p=chartPointFromClient(ev.clientX,ev.clientY);if(!p)return;
   ev.preventDefault();drawingOverlay.setPointerCapture?.(ev.pointerId);
   drawingDraft={pointerId:ev.pointerId,p1:p,p2:p};
   renderDrawingOverlay();
  });
  drawingOverlay?.addEventListener('pointermove',ev=>{
   const p=chartPointFromClient(ev.clientX,ev.clientY);if(!p)return;
   if(drawingDrag){
    ev.preventDefault();
    if(applyDrawingDrag(p))renderDrawingOverlay();
    return;
   }
   if(!drawingDraft||drawingDraft.pointerId!==ev.pointerId)return;
   ev.preventDefault();drawingDraft.p2=p;renderDrawingOverlay();
  });
  drawingOverlay?.addEventListener('pointerup',ev=>{
   if(drawingDrag){
    const d=drawings.find(x=>x.id===drawingDrag.id);if(d&&d.type==='horizontal')d.p2={...d.p1};
    drawingDrag=null;saveDrawings();renderDrawingOverlay();return;
   }
   if(!drawingDraft||drawingDraft.pointerId!==ev.pointerId)return;
   const p=chartPointFromClient(ev.clientX,ev.clientY)||drawingDraft.p2,start=drawingDraft.p1;
   drawingDraft=null;
   if(!p)return renderDrawingOverlay();
   if(drawingMode==='horizontal')createDrawing('horizontal',p);
   else if(drawingMode==='trend'){
    const a=drawingScreenPoint(start),b=drawingScreenPoint(p);
    if(a&&b&&Math.hypot(a.x-b.x,a.y-b.y)>=8)createDrawing('trend',start,p);
   }
  });
  drawingOverlay?.addEventListener('pointercancel',()=>{drawingDraft=null;drawingDrag=null;renderDrawingOverlay();});
  makeChart();
  let shownTime=null, indicatorsAt=0, entryLine=null, markerApi=null, recentRows=[];
  let showLines=false,showMarkers=false,showEntry=true;
  try {showEntry=localStorage.getItem('btc10:show-entry')!=='0';} catch {}
  $('entry-marker').setAttribute('aria-pressed',String(showEntry));
  const periodSeconds={'1m':60,'5m':300,'10m':600,'15m':900,'1h':3600,'4h':14400,'1d':86400,'1w':604800};
  function decorate(){
    if(entryLine){state.candleSeries.removePriceLine(entryLine);entryLine=null;}
    const active=recentRows.find(r=>r.result==='pending');
    if(showLines&&active)entryLine=state.candleSeries.createPriceLine({price:active.price,color:'#e4bd84',lineWidth:1,axisLabelVisible:true,title:active.direction});
    if(!markerApi && (showMarkers||showEntry))markerApi=LightweightCharts.createSeriesMarkers(state.candleSeries,[]);
    if(!markerApi)return;
    const bars=state.bars[state.selectedTf]||[],items=[];
    const latest=recentRows[0];
    for(const row of recentRows){
      const entry=showEntry && (row===latest || row.result==='pending');
      const result=showMarkers && ['win','loss','tie'].includes(row.result);
      if(!entry&&!result)continue;
      const seconds=row.time/1000;
      const bar=bars.findLast(b=>b.time<=seconds);
      if(!bar||seconds>=bar.time+periodSeconds[state.selectedTf])continue;
      const high=row.direction==='HIGH';
      const outcome=result?{win:'ชนะ',loss:'แพ้',tie:'เสมอ'}[row.result]:'';
      items.push({time:bar.time,position:high?'belowBar':'aboveBar',
        shape:entry?(high?'arrowUp':'arrowDown'):'circle',
        color:entry?(high?'#7ee1b7':'#ff94a8'):row.result==='win'?'#7ee1b7':row.result==='loss'?'#f68fa4':'#d0bb91',
        text:[entry?'เข้า':'',row.direction,outcome].filter(Boolean).join(' ')});
    }
    markerApi.setMarkers(items.sort((a,b)=>a.time-b.time));
  }
  $('entry-marker').onclick=e=>{
    showEntry=!showEntry;
    e.currentTarget.setAttribute('aria-pressed',String(showEntry));
    try {localStorage.setItem('btc10:show-entry',showEntry?'1':'0');} catch {}
    decorate();
  };
  $('order-lines').onclick=e=>{showLines=!showLines;e.currentTarget.setAttribute('aria-pressed',String(showLines));decorate();};
  $('markers').onclick=e=>{showMarkers=!showMarkers;e.currentTarget.setAttribute('aria-pressed',String(showMarkers));decorate();};
  $('fib-overlay-toggle').onclick=()=>setFibOverlayVisible(!state.fibOverlayVisible);
  $('indicator-toggle').onclick=()=>setIndicatorsExpanded(!state.indicatorsExpanded);
  $('ema').onclick=e=>{const visible=e.currentTarget.getAttribute('aria-pressed')!=='true';e.currentTarget.setAttribute('aria-pressed',String(visible));state.emaFast.applyOptions({visible});state.emaSlow.applyOptions({visible});};
  $('latest').onclick=()=>state.chart.timeScale().scrollToRealTime();
  function paint(tf,arr,full=false) {
    if(!arr.length)return;
    const changed=tf!==state.selectedTf;
    state.selectedTf=tf; state.bars[tf]=arr;
    const last=arr.at(-1);
    if(full||changed||shownTime===null){state.candleSeries.setData(arr);decorate();}
    else {state.candleSeries.update(last);if(shownTime!==last.time)decorate();}
    if(full||changed||shownTime!==last.time||Date.now()-indicatorsAt>1000){
      indicatorsAt=Date.now();
      for(const [series,period] of [[state.emaFast,8],[state.emaSlow,21]]){
        const points=emaPoints(arr,period);
        if(full||changed||shownTime===null)series.setData(points);else series.update(points.at(-1));
      }
      if(state.indicatorsExpanded)setIndicatorData(arr);
      if(drawings.length||state.fibOverlayVisible||full||changed)renderDrawingOverlay();
    }
    if(changed||shownTime===null)state.chart.timeScale().setVisibleLogicalRange({from:Math.max(0,arr.length-85),to:arr.length+3});
    shownTime=last.time;
    $('ohlc').textContent='O '+money(last.open)+'   H '+money(last.high)+'   L '+money(last.low)+'   C '+money(last.close);
  }
  return {paint,history(rows){recentRows=rows;decorate();},liquidation(order){
    const price=+order.ap||+order.p, quantity=+order.z;
    if(price>0 && quantity>0)state.heatmap?.add({ts:+order.T,price,notional:quantity*price,side:order.S==='SELL'?'LONG':'SHORT'});
  },destroy(){cancelAnimationFrame(drawingRenderFrame);state.heatmap?.destroy();state.estimatedHeatmap?.destroy();state.chart.remove();}};
};
