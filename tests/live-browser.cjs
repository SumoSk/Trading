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
    if(!published)await page.addInitScript(()=>{
      const Native=window.WebSocket;
      window.WebSocket=class extends Native{constructor(...args){super(...args);window.testMarketSocket=this;}};
    });
    const boundary=Date.UTC(2025,0,1,1),minute=60000;
    let peer;
    const sockets=new Set();
    function raw(i){const t=boundary+(i-31)*minute,p=100+i;return [t,p,p+1,p,p+1,10,t+minute-1,100,10,8,80,0];}
    async function send(d){peer.send(JSON.stringify({data:d}));}
    const tick=(a,T,p)=>send({e:'aggTrade',a,T,p:String(p)});
    if(!published){
      await page.clock.install({time:new Date(boundary-500)});
      await page.route('https://fapi.binance.com/**',route=>route.fulfill({json:Array.from({length:30},(_,i)=>raw(i)),headers:{'access-control-allow-origin':'*'}}));
      await page.routeWebSocket('wss://fstream.binance.com/**',s=>{peer=s;sockets.add(s);s.onClose(()=>sockets.delete(s));});
    }
    await page.goto(base,{waitUntil:'domcontentloaded'});
    await page.waitForFunction(()=>window.BTC10?.VERSION==='BTC10-1.0' && document.querySelector('#chart canvas'),{},{timeout:25000});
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
      await send({e:'kline',k:{i:'1m',t:boundary-minute,o:'130',h:'131',l:'130',c:'131',v:'10',V:'8',x:true}});
      await tick(2,boundary+35,131);
      await page.waitForFunction(()=>document.querySelector('#action').textContent==='HIGH');
      await page.clock.setSystemTime(boundary+600034);
      await tick(1000,boundary+600034,131.9);
      await tick(1001,boundary+600035,132);
      await page.waitForFunction(()=>document.querySelector('#result').textContent==='ชนะ');
      const burst=await page.evaluate(({boundary})=>{
        const ws=window.testMarketSocket,start=performance.now(),before=document.querySelector('#stats').textContent;
        for(let i=0;i<12000;i++)ws.dispatchEvent(new MessageEvent('message',{data:JSON.stringify({data:{e:'aggTrade',a:1002+i,T:boundary+600036+i/100,p:'132'}})}));
        return {duration:performance.now()-start,stable:before===document.querySelector('#stats').textContent};
      },{boundary});
      assert.ok(burst.stable);console.log(name,'12,000 synchronous trade events; unchanged result counters');
      const wins=await page.locator('#stats').textContent();assert.ok(wins.includes('ชนะ 1'));
      // A fresh trade alone cannot keep a decision from an old candle actionable.
      await page.clock.setSystemTime(boundary+660000);
      await tick(14000,boundary+660000,132);
      await page.waitForFunction(()=>document.querySelector('#action').textContent==='WAIT');
      await page.locator('#toolbar-more summary').click();
      await page.locator('#reconnect').click();
      await page.waitForTimeout(400);
      assert.equal(sockets.size,1,'one active socket after reconnect');
      await page.reload();await page.waitForFunction(()=>document.querySelector('#stats').textContent.includes('ชนะ 1'));
    }else{
      await page.waitForTimeout(3500);
      console.log(name,'public feed:',await page.locator('#feed').textContent(),'chart:',await page.locator('#chart-status').textContent());
    }
    await page.screenshot({path:'btc10-'+name+'.png',fullPage:true});
    await page.getByRole('link',{name:'ห้องวิเคราะห์ ↗'}).click();await page.waitForSelector('table');
    assert.deepEqual(errors,[]);console.log(name,'layout, chart tools, navigation and app assertions passed');
  }finally{await browser.close();}
}
(async()=>{await check(chromium,{viewport:{width:1440,height:900}},'desktop');await check(webkit,{...devices['iPhone 13']},'mobile');})().catch(e=>{console.error(e);process.exitCode=1;});
