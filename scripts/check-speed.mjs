import {chromium} from 'playwright-core';
import {readFileSync} from 'node:fs';
const origin='http://127.0.0.1:'+(process.env.TEST_PORT||3001);
const browser=await chromium.launch({channel:'chrome',headless:true});
try{
 const page=await browser.newPage({viewport:{width:390,height:844},isMobile:true,hasTouch:true,serviceWorkers:'block'});
 const c=await page.context().newCDPSession(page);
 await c.send('Network.enable');
 await c.send('Network.emulateNetworkConditions',{offline:false,latency:400,downloadThroughput:1600000/8,uploadThroughput:750000/8});
 await c.send('Emulation.setCPUThrottlingRate',{rate:4});
 await page.route('**/*',r=>new URL(r.request().url()).origin===origin?r.continue():r.abort());
 const mock=readFileSync('scripts/check-layout.mjs','utf8');
 const fixture=mock.slice(mock.indexOf('const host='),mock.indexOf('const browser='))+
   mock.slice(mock.indexOf('await p.addInitScript'),mock.indexOf('await p.reload();',mock.indexOf('await p.addInitScript')));
 await new (Object.getPrototypeOf(async function(){}).constructor)('p','width',fixture)(page,391);
 const calls={};
 page.on('request',r=>{const url=new URL(r.url());if(url.origin!==origin){const key=url.pathname.split('/').pop();calls[key]=(calls[key]||0)+1}});
 await page.goto(origin,{timeout:90000,waitUntil:'commit'});
 await page.getByText('TX_CHECK',{exact:false}).first().waitFor({timeout:90000});
 const ready=await page.evaluate(()=>Math.round(performance.now()));
 await page.locator('button[aria-controls^="review-"]').first().waitFor({timeout:15000});
 const reviewsReady=await page.evaluate(()=>Math.round(performance.now()));
 await page.waitForTimeout(800);
 console.log(JSON.stringify({ready,reviewsReady,calls,...await page.evaluate(()=>({
  firstPaint:Math.round(performance.getEntriesByName('first-contentful-paint')[0]?.startTime),
  scripts:performance.getEntriesByType('resource').filter(r=>r.initiatorType==='script').reduce((n,r)=>n+r.encodedBodySize,0),
  skeleton:!!document.querySelector('[data-skeleton]'),overflow:document.documentElement.scrollWidth>innerWidth
 }))}));
}finally{await browser.close()}
