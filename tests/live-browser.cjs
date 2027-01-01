'use strict';
const assert=require('node:assert/strict');
const {chromium,webkit,devices}=require('playwright');
const base=process.env.SITE_URL||'http://127.0.0.1:4173/';
const published=Boolean(process.env.SITE_URL);
async function check(type,options,name){
  const browser=await type.launch(process.env.CHROME?{executablePath:process.env.CHROME,args:['--no-sandbox']}:{});
  try{
    const page=await browser.newPage(options);
    const errors=[];page.on('pageerror',e=>errors.push(e.message));
    const spotCalls=[];
    page.on('request',r=>{if(r.url().includes('binance.vision'))spotCalls.push(r.url());});
    page.on('websocket',s=>{if(s.url().includes('binance.vision'))spotCalls.push(s.url());});
    const boundary=Date.UTC(2025,0,1,1),minute=60000;
    let peer;
    const sockets=new Set();
    function raw(i){const t=boundary+(i-241)*minute,p=100+i/100;return [t,p,p+1,p,p+1,10,t+minute-1,10*(p+.5),10,8,8*(p+.5),0];}
    async function send(d){peer.send(JSON.stringify({data:d}));}
    const tick=(a,T,p)=>send({e:'aggTrade',a,T,p:String(p)});
    if(!published){
      await page.clock.install({time:new Date(boundary-500)});
      await page.route(/^https:\/\//,route=>route.fulfill({json:route.request().url().includes('openInterest')?{time:boundary-100,openInterest:10}:Array.from({length:240},(_,i)=>raw(i)),headers:{'access-control-allow-origin':'*'}}));
      if(name==='mobile'){
        await page.route('**/fapi/v1/klines?**',route=>route.fulfill({status:503,headers:{'access-control-allow-origin':'*'}}));
        await page.route('**/fapi/v1/openInterest?**',route=>route.fulfill({status:503,headers:{'access-control-allow-origin':'*'}}));
      }
      await page.routeWebSocket( /^wss:/,s=>{if(s.url().includes('/market/'))peer=s;sockets.add(s);s.onClose(()=>sockets.delete(s));});
    }
    await page.goto(base,{waitUntil:'domcontentloaded'});
    await page.waitForFunction(()=>window.BTC10?.VERSION==='BTC10-3.6' && document.querySelector('#chart canvas'),{},{timeout:25000});
    const box=await page.evaluate(()=>{
      const toolbar=document.querySelector('.dock'),children=[...toolbar.children].map(e=>e.getBoundingClientRect());
      return {page:document.documentElement.scrollWidth,viewport:innerWidth,chart:document.querySelector('#chart').clientWidth,
        tops:children.map(r=>r.y+r.height/2),toolbar:toolbar.getBoundingClientRect().toJSON(),legacy:typeof window.EventSignalV6};
    });
    assert.equal(box.legacy,'undefined');assert.ok(box.page<=box.viewport+1);
    assert.ok(box.chart>box.viewport*.9);assert.ok(Math.max(...box.tops)-Math.min(...box.tops)<4);
    assert.ok(box.toolbar.x>=0&&box.toolbar.right<=box.viewport+1);
    await page.locator('#indicator-toggle').click();assert.equal(await page.locator('#indicator-toggle').getAttribute('aria-pressed'),'true');
    await page.locator('#indicator-toggle').click();
    await page.locator('#drawing-tools summary').click();await page.locator('#draw-horizontal').click();
    await page.locator('#toolbar-more summary').click();await page.locator('#latest').click();
    await page.locator('#toolbar-more summary').click();
    if(!published){
      await page.waitForFunction(()=>!document.querySelector('#ohlc').textContent.includes('กำลัง'));
      if(name==='mobile'){
        await page.waitForFunction(()=>JSON.parse(localStorage.getItem('btc10:g34:closed:BTCUSDT')||'[]').length===240);
        await page.waitForFunction(()=>document.querySelector('#now-panel').dataset.oi==='unavailable');
      }
      assert.ok(peer&&sockets.size===2);
      await tick(1,boundary-10,103);
      await page.clock.setSystemTime(boundary+30);
      const bar={e:'kline',k:{x:true,t:boundary-minute,o:103,h:104,l:102,c:103,v:10,n:10,V:4,q:1030,i:'1m'}};
      await send(bar);

      await tick(2,boundary+31,103);
      assert.equal(await page.locator('.decision').count(),1);
      assert.equal(await page.locator('#now-action').textContent(),'รอ');
      const partial={e:'kline',k:{...bar.k,t:boundary,x:false}};
      await page.clock.setSystemTime(boundary+11000);
      await send(partial);
      await send({e:'aggTrade',a:3,T:boundary+11000,p:'103',m:false,q:'2'});
      await page.waitForFunction(()=>!document.querySelector('#warmup').hidden,null,{timeout:5000});
      assert.ok((await page.locator('#now-reason').textContent()).includes('อีกประมาณ'));
      assert.equal(await page.locator('#now-action').textContent(),'รอ');
      await page.locator('#now-details > summary').click();
      assert.ok(await page.locator('#raw-data').isHidden());
      assert.ok(!(await page.locator('#now-panel').innerText()).includes('56%'));
      await page.locator('#now-details > summary').click();
      assert.ok(!(await page.locator('#now-reason').textContent()).includes('56%'));
      const state=await page.evaluate(async t=>{
        const j=await openLiveJournal();
        const v={action:'HIGH',reason:'test',setup:'test'};
        const record=async n=>j.record(t+n*60000,v,{t:t+n*60000+100,p:100});
        await record(1);await record(2);
        const duplicate=await record(2);
        const rows=(await j.snapshot()).state.pending;
        await j.resolve(rows[0],{result:'win',exit:101});
        await j.resolve(rows[1],{result:'loss',exit:99});
        const {state}=await j.snapshot();j.close();
        return [duplicate,state.win,state.loss,state.groups.overlap.loss,state.pending.length,state.versions[BTC10.VERSION].win,state.versions[BTC10.VERSION].loss];
      },boundary);
      assert.deepEqual(state,[false,1,1,1,0,1,1]);
      await page.reload();
      await page.waitForFunction(()=>document.querySelector('#stats').textContent.includes('ชนะ 1'));
      // Supply deterministic eligible signals to exercise WebSocket -> journal -> banner.
      for(const [i,direction] of ['HIGH','LOW'].entries()){
        const t=boundary+(3+i)*minute;
        await page.clock.setSystemTime(t+15000);
        await page.waitForTimeout(900);
        await page.evaluate(d=>{
          Realtime.preview=(engine,args)=>args.tick&&Math.abs(args.now-args.tick.t)<5000?({action:d,view:{action:d,direction:d,reason:'fixture'}}):{action:'WAIT',reason:'no tick'};
          window.BTC10={...BTC10,recheck:c=>({ok:true,view:c.view})};
        },direction);
        const part={e:'kline',k:{...partial.k,t}};
        await send(part);
        await tick(10+2*i,t+15000,103);
        await page.waitForFunction(()=>document.querySelector('#now-label').textContent==='กำลังยืนยัน',null,{timeout:3500});
        await tick(11+2*i,t+15100,103);
        await page.waitForFunction(d=>!document.querySelector('#signal-alert').hidden&&document.querySelector('#alert-side').textContent.includes(d),direction,{timeout:4000});
        await page.locator('#alert-close').click();
        await page.waitForTimeout(500);
        assert.ok(await page.locator('#signal-alert').isHidden());
        const saved=await page.evaluate(async()=>{const j=await openLiveJournal();const s=await j.snapshot();j.close();return s.state.last;});
        assert.equal(saved.time,t+15100);assert.equal(saved.expires-saved.time,600000);assert.equal(saved.direction,direction);
      }
    }else{
      await page.waitForFunction(()=>document.querySelector('#feed').dataset.live==='true' && document.querySelector('#ohlc').textContent.startsWith('O '),{},{timeout:45000});
      console.log(name,'public feed:',await page.locator('#feed').textContent(),'chart:',await page.locator('#chart-status').textContent());
    }
    const oiUnavailable=await page.locator('#now-panel').getAttribute('data-oi')==='unavailable';
    const reason=await page.locator('#now-reason').textContent();
    const historyWaiting=reason.includes('รอประวัติต่อเนื่อง')&&await page.locator('#now-action').textContent()==='รอ';
    if(published)console.log(name,'status',reason,'OI unavailable',oiUnavailable);
    await page.screenshot({path:'btc10-'+name+'.png',fullPage:true});
    await page.getByRole('link',{name:'ห้องวิเคราะห์ ↗'}).click();await page.waitForSelector('table');
    // WebKit surfaces a handled cross-origin HTTP failure as a pageerror. Only accept this precise diagnostic after proving the fallback actually painted live Futures candles.
    const expectedNetworkError='fapi.binance.com/fapi/v1/klines?symbol=BTCUSDT&interval=1m&limit=720 due to access control checks.';
    const fallbackError='fapi.binance.com/fapi/v1/continuousKlines?pair=BTCUSDT&contractType=PERPETUAL&interval=1m&limit=300 due to access control checks.';
    const oiError='fapi.binance.com/fapi/v1/openInterest?symbol=BTCUSDT due to access control checks.';
    const unexpected=published ? errors.filter(message=>!message.endsWith(expectedNetworkError)&&
      !(message.endsWith(fallbackError)&&historyWaiting)&&!(message.endsWith(oiError)&&oiUnavailable)) : errors;
    assert.deepEqual(spotCalls,[]);assert.deepEqual(unexpected,[]);console.log(name,'layout, chart tools, navigation and app assertions passed');
  }finally{await browser.close();}
}
(async()=>{await check(chromium,{viewport:{width:1440,height:900}},'desktop');await check(process.env.CHROME?chromium:webkit,{...devices['iPhone 13']},'mobile');})().catch(e=>{console.error(e);process.exitCode=1;});
