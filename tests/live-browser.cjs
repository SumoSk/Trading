'use strict';
const assert=require('node:assert/strict');
const {chromium,webkit,devices}=require('playwright');
const base=process.env.SITE_URL||'http://127.0.0.1:4173/';
const published=Boolean(process.env.SITE_URL);
async function check(type,options,name){
  const browser=await type.launch();
  try{
    const page=await browser.newPage(options);
    const errors=[];page.on('pageerror',e=>errors.push(e.message));
    const boundary=Date.UTC(2025,0,1,1),minute=60000;
    let peer;
    const sockets=new Set();
    function raw(i){const t=boundary+(i-31)*minute,p=100+i;return [t,p,p+1,p,p+1,10,t+minute-1,10*(p+.5),10,8,8*(p+.5),0];}
    async function send(d){peer.send(JSON.stringify({data:d}));}
    const tick=(a,T,p)=>send({e:'aggTrade',a,T,p:String(p)});
    if(!published){
      await page.clock.install({time:new Date(boundary-500)});
      await page.route('https://fapi.binance.com/**',route=>route.fulfill({json:Array.from({length:30},(_,i)=>raw(i)),headers:{'access-control-allow-origin':'*'}}));
      await page.routeWebSocket('wss://fstream.binance.com/**',s=>{peer=s;sockets.add(s);s.onClose(()=>sockets.delete(s));});
    }
    await page.goto(base,{waitUntil:'domcontentloaded'});
    await page.waitForFunction(()=>window.BTC10?.VERSION==='BTC10-2.0' && document.querySelector('#chart canvas'),{},{timeout:25000});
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
      await tick(1,boundary-10,130.9);
      await page.clock.setSystemTime(boundary+30);
      await send({e:'kline',k:{i:'1m',t:boundary-minute,o:'130',h:'131',l:'129',c:'129.5',v:'10',V:'8',q:'1300',x:true}});
      await tick(2,boundary+35,129.5);
      await page.waitForFunction(()=>document.querySelector('#action').textContent==='LOW');
      await page.clock.setSystemTime(boundary+60000);
      await tick(3,boundary+59990,129.5);
      const secondClose={e:'kline',k:{i:'1m',t:boundary,o:'129.5',h:'130',l:'128',c:'129',v:'10',V:'8',q:'1290',x:true}};
      await send(secondClose);await tick(4,boundary+60035,129);
      await send(secondClose);await tick(5,boundary+60036,129);
      await page.waitForFunction(()=>document.querySelector('#groups').textContent.includes('รอผล 2 ไม้'));
      // A second tab racing to claim the same candle must not add another entry.
      assert.equal(await page.evaluate(async boundary=>{
        const journal=await openLiveJournal();
        try{return await journal.record(boundary,{action:'HIGH'},{t:boundary+40,p:129});}
        finally{journal.close();}
      },boundary+60000),false);
      await page.clock.setSystemTime(boundary+600034);
      await tick(1000,boundary+600034,131.9);
      await tick(1001,boundary+600035,129);
      await page.waitForFunction(()=>document.querySelector('#stats').textContent.includes('ชนะ 1') && document.querySelector('#groups').textContent.includes('รอผล 1 ไม้'));
      assert.equal(await page.locator('#result').textContent(),'รอผล');
      for(let i=0;i<12000;i++)peer.send(JSON.stringify({data:{e:'aggTrade',a:1002+i,T:boundary+600036+Math.floor(i/100),p:i===11999?'132.37':'132'}}));
      await page.waitForFunction(()=>document.querySelector('#price').textContent==='132.37');
      console.log(name,'12,000 WebSocket trade events reached the final quote');
      const controls=await page.locator('#controls').textContent();
      assert.ok(controls.includes('HIGH ตลอดชนะ 0') && controls.includes('LOW ตลอดชนะ 1'));
      const wins=await page.locator('#stats').textContent();assert.ok(wins.includes('ชนะ 1'));
      // A fresh trade alone cannot keep a decision from an old candle actionable.
      await page.clock.setSystemTime(boundary+660000);
      await tick(14000,boundary+660034,132);
      await tick(14001,boundary+660035,132);
      await page.waitForFunction(()=>document.querySelector('#result').textContent==='แพ้' && document.querySelector('#groups').textContent.includes('ไม้ซ้อน 0 ชนะ / 1 แพ้'));
      assert.ok((await page.locator('#groups').textContent()).includes('ไม้แรก 1 ชนะ / 0 แพ้'));
      await page.waitForFunction(()=>document.querySelector('#action').textContent==='WAIT');
      await page.locator('#toolbar-more summary').click();
      await page.locator('#reconnect').click();
      await page.waitForTimeout(400);
      assert.equal(sockets.size,1,'one active socket after reconnect');
      await page.reload();await page.waitForFunction(()=>document.querySelector('#stats').textContent.includes('ชนะ 1'));
    }else{
      await page.waitForFunction(()=>document.querySelector('#feed').dataset.live==='true' && document.querySelector('#ohlc').textContent.startsWith('O '),{},{timeout:45000});
      console.log(name,'public feed:',await page.locator('#feed').textContent(),'chart:',await page.locator('#chart-status').textContent());
    }
    await page.screenshot({path:'btc10-'+name+'.png',fullPage:true});
    await page.getByRole('link',{name:'ห้องวิเคราะห์ ↗'}).click();await page.waitForSelector('table');
    // WebKit surfaces a handled cross-origin HTTP failure as a pageerror. Only accept this precise diagnostic after proving the fallback actually painted live Futures candles.
    const expectedNetworkError='fapi.binance.com/fapi/v1/klines?symbol=BTCUSDT&interval=1m&limit=720 due to access control checks.';
    const unexpected=published ? errors.filter(message=>!message.endsWith(expectedNetworkError)) : errors;
    assert.deepEqual(unexpected,[]);console.log(name,'layout, chart tools, navigation and app assertions passed');
  }finally{await browser.close();}
}
(async()=>{await check(chromium,{viewport:{width:1440,height:900}},'desktop');await check(webkit,{...devices['iPhone 13']},'mobile');})().catch(e=>{console.error(e);process.exitCode=1;});
