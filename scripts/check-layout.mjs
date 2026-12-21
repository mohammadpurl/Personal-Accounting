// Run against a locally built app. Only browser layout is real; project data and session are fixtures.
import {chromium} from 'playwright-core';
import {strict as assert} from 'node:assert';
import {join} from 'node:path';
import {mkdir} from 'node:fs/promises';

const origin='http://127.0.0.1:'+(process.env.TEST_PORT||34827);
const shots=process.env.LAYOUT_SHOTS;
if(shots)await mkdir(shots,{recursive:true});
const host=new URL(process.env.NEXT_PUBLIC_SUPABASE_URL).hostname;
const id=crypto.randomUUID(),name='شرکت ساختمانی کریمی و همکاران اجرای پروژه‌های عمرانی شمال تهران',exp=Math.floor(Date.now()/1000)+3600;
const user={id,email:'qa@example.test',aud:'authenticated',role:'authenticated',created_at:new Date().toISOString(),app_metadata:{provider:'email'},user_metadata:{}};
const enc=x=>Buffer.from(JSON.stringify(x)).toString('base64url');
const session={access_token:[enc({alg:'HS256',typ:'JWT'}),enc({sub:id,exp,role:'authenticated'}),'cWE'].join('.'),token_type:'bearer',expires_in:3600,expires_at:exp,refresh_token:'test-only',user};

const browser=await chromium.launch({channel:'chrome',headless:true,args:['--use-fake-device-for-media-stream','--use-fake-ui-for-media-stream']});
const issues=[];
async function check(width,height,mobile,theme){
const p=await browser.newPage({viewport:{width,height},isMobile:mobile,hasTouch:mobile,colorScheme:theme,serviceWorkers:'block',reducedMotion:'reduce'});
p.setDefaultTimeout(4000);
const tag=[width,height,mobile?'mobile':'desktop',theme].join('-');
const capture=async label=>{
  if(shots)await p.screenshot({path:join(shots,tag+'-'+label+'.png')});
};
async function measure(label,scope='.main'){
  await p.evaluate(()=>document.fonts.ready);
  const bad=await p.evaluate(selector=>{
    const root=document.querySelector(selector);
    const problems=[];
    if(document.documentElement.scrollWidth>innerWidth+1)problems.push('page '+document.documentElement.scrollWidth);
    if(!root)return ['missing '+selector];
    for(const el of [root,...root.querySelectorAll('*')]){
      if(!el.clientWidth||el.closest('[hidden],.sr-only,.skip-link')||el.matches('svg *,input,textarea,select,option'))continue;
      const css=getComputedStyle(el);
      // Color previews intentionally crop decorative shapes inside a swatch.
      if(css.textOverflow==='ellipsis'||el.matches('.hue-prev')||css.position==='absolute'&&el.matches('svg'))continue;
      if(el.scrollWidth>el.clientWidth+2)problems.push(el.tagName+'.'+el.classList[0]+' '+el.scrollWidth+'/'+el.clientWidth);
    }
    return problems.slice(0,8);
  },scope);
  if(bad.length)issues.push([tag,label,bad]);
}
const tap=async loc=>mobile?loc.tap():loc.click();
const open=async()=>{if(width<=960){await tap(p.locator('.menu-btn'));await p.waitForTimeout(400)}};
p.on('pageerror',e=>issues.push([tag,e.message.slice(0,100)]));
try{
await p.route('**/*',r=>{const url=new URL(r.request().url());return url.origin===origin?r.continue():r.abort()});
await p.goto(origin);
await p.locator('#account-email').waitFor();
await measure('login','body');
await capture('login');
await p.addInitScript(([h,s])=>localStorage.setItem('sb-'+h.split('.')[0]+'-auth-token',JSON.stringify(s)),[host,session]);
let audio;
let approved;
let reportAttempt=0,slow=false,finishSlow;
let scenario=width===390?'missing':width===1600?'project':'clear';
await p.route('https://'+host+'/**',async r=>{
const path=new URL(r.request().url()).pathname.split('/').pop();
if(path==='dossier'&&r.request().postDataJSON()?.p_request?.action==='report'&&!r.request().postDataJSON().p_request.topic)
  return r.fulfill({json:{project:name,people:[{id,name}],work:{progress:[],balances:[],tasks:[],due:[],stock:[]}}});
if(path==='dossier'&&r.request().postDataJSON()?.p_request?.topic){
  const {p_ledger,p_request}=r.request().postDataJSON();
  assert.equal(p_request.action,'report');
  const {topic}=p_request;
  if(++reportAttempt===1)return r.fulfill({status:400,json:{code:'08000',message:'test'}});
  if(slow)await new Promise(resolve=>{finishSlow=resolve});
  return r.fulfill({json:{project:p_ledger===id?name:'پروژه دوم',people:[{name:'علی احمدی',id:'aaaaaaaa'},{name:'علی حسینی',id:'bbbbbbbb'}],
    work:{today:'2026-03-21',topic,progress:[{id,name:'اسکلت',pct:40,budget:'100000000',spent:'115000000'}],
      tasks:[{person:'aaaaaaaa',title:'بازدید',due:'2026-03-17',late:true,done:false}],stock:[],balances:[],due:[]}}}).catch(()=>{});
}
if(path==='report_sources')return r.fulfill({json:[{id,day:'2026-03-01',source:'obligation',amount:'115000000'}]});
if(path==='voice.webm'&&audio)return r.fulfill({body:audio,contentType:'audio/webm'});
if(path==='dossier'&&r.request().postDataJSON()?.p_request?.action==='file')return r.fulfill({json:'fixture/voice.webm'});
if(path==='dossier'&&r.request().postDataJSON()?.p_request?.action==='confirm'){
  approved=r.request().postDataJSON().p_request;
  scenario='held';
  return r.fulfill({json:{ok:true}});
}
const data={ledgers:[{id,name},{id:'other',name:'پروژه دوم'}],account_balances:[{balance_rial:'880000'}],transactions:[{id,amount_rial:'10000',occurred_on:'2026-11-02',description:'TX_CHECK'}],project_work:{tasks:[],progress:[],balances:[],stock:[],due:[]},inbox_items:[],user,
dossier:{project:name,people:[{id,name}],accounts:[{id,name}],stages:[],entries:[],items:[{id,revision:'a',date:new Date().toISOString(),channel:'telegram',status:'ready',files:[{id,kind:'voice',transcript:'نمونه متن ویس '.repeat(40)}],cards:[scenario==='project'?{id,kind:'daily_note',fields:{body:'جلسه در دفتر پروژه'},guess_reason:{}}:{id,kind:'payment',fields:{amount_rial:'450000',account_id:id,person_id:scenario==='missing'?undefined:id,occurred_on:'2026-12-01',temporary:scenario==='held'},guess_reason:{}}]}]}}[path];
await r.fulfill({json:data||[],headers:{'content-range':'0-0/23','access-control-expose-headers':'Content-Range'}})
});
await p.route('**/api/telegram-bot',r=>r.fulfill({json:{bot:null,configured:true}}));

await p.reload();
await p.getByText('TX_CHECK',{exact:false}).first().waitFor();
const confirm=p.getByRole('button',{name:'تأیید و ثبت',exact:true});
const expected=scenario==='project'?'project':id;
if(scenario==='missing'){
  const person=p.getByLabel('برای چه کسی ثبت شود؟');
  await person.waitFor();
  assert.equal(await confirm.count(),0);
  await person.selectOption(id);
}
await confirm.waitFor();
await measure('home');
await capture('proposal');
assert.equal(approved,undefined);
await tap(confirm);
await p.getByRole('button',{name:'بررسی جزئیات'}).waitFor();
assert.deepEqual(approved,{action:'confirm',id,revision:'a',people:[expected]});
assert.equal(await confirm.count(),0);
await tap(p.getByRole('button',{name:'بررسی جزئیات'}));
await measure('edit proposal');
await tap(p.locator('article').getByRole('button',{name:'بازگشت'}));
assert((await p.locator('.skip-link').boundingBox()).y<0);
await tap(p.locator('.project-dd .dd-btn'));
await p.locator('.project-dd [role=option]').first().waitFor();
await measure('projects','.project-dd');
await p.keyboard.press('Escape');
await capture('home');
await open();
const box=await p.locator('#sidebar').boundingBox();
const main=await p.locator('.topbar').boundingBox();
assert(Math.abs(box.x+box.width-width)<1,'sidebar not flush right');
assert(width<=960||Math.abs(box.x-main.x-main.width-16)<1,'unexpected gap');
assert(width>960||box.width<=width,'drawer too wide');
await measure('sidebar','#sidebar');
await capture('sidebar');
if(width>960){
  await tap(p.locator('.collapse-btn'));await p.waitForTimeout(400);
  await measure('collapsed','#sidebar');
  await tap(p.locator('.collapse-btn'));await p.waitForTimeout(400);
}else{
  await tap(p.locator('.drawer-close'));await p.waitForTimeout(400);await open();
}
for(const [title,selector] of [['ربات‌ها','#telegram-token'],['پیام‌ها','article'],['اشخاص',null],['حساب‌ها','.overview'],['گزارش‌ها','input[name=question]'],['داشبورد','.summary-strip']]){
  await tap(p.locator('.nav button[title="'+title+'"]'));
  if(!selector)await p.getByRole('button',{name:'پرونده جدید'}).waitFor();
  else await p.locator(selector).first().waitFor();
  await measure(title);
  if(width===135)await capture(title);
  if(title==='گزارش‌ها'&&width>=320){
    const input=p.getByLabel('پرسش شما');
    async function ask(q){await input.fill(q);await input.press('Enter')}
    await ask('هزینه اسکلت');
    await tap(p.getByRole('button',{name:'تلاش دوباره',exact:true}));
    await p.getByText(/اضافه‌هزینه ۱۵٬۰۰۰٬۰۰۰ ریال/).waitFor();
    await tap(p.getByText(/ردیف‌های مبنا/));
    await p.getByText(/شناسهٔ ردیف/).waitFor();
    await measure('report sources');
    await capture('report');
    await ask('کارهای علی');
    await tap(p.getByRole('button',{name:/علی احمدی/}));
    await p.getByText(/بازدید · علی احمدی/).waitFor();
    assert(await input.evaluate(el=>el===document.activeElement));
    await ask('موجودی شن');
    await p.getByText(/ردیفی با این شرایط/).waitFor();
    slow=true;
    await ask('هزینه اسکلت');
    await p.getByText(/در حال دریافت گزارش تازه/).waitFor();
    await tap(p.locator('.project-dd .dd-btn'));
    await tap(p.locator('.project-dd [role=option]').nth(1));
    await p.waitForFunction(()=>document.querySelector('[name=question]')?.value==='');
    assert(finishSlow);
    finishSlow();
    slow=false;
    await ask('چک');
    await p.getByRole('region',{name:'پرسش از گزارش پروژه'}).getByText(/پروژه دوم/).waitFor();
    assert.equal(await p.getByText(/اضافه‌هزینه/).count(),0);
  }
  if(title==='پیام‌ها'&&[135,390,1600].includes(width)){
    const button=name=>p.getByRole('button',{name,exact:true});
    const live=p.locator('[data-phase=live]');
    await tap(button('ضبط ویس'));
    await live.waitFor({timeout:4000});
    await p.waitForFunction(()=>document.querySelector('[data-phase=live] time')?.textContent==='۰۰:۰۱',null,{timeout:4000});
    await measure('recording');
    // A narrow canvas may only retain the silence between two synthetic mic pulses.
    await p.waitForFunction(()=>{
      const c=document.querySelector('[data-phase=live] canvas');
      const pixels=c.getContext('2d').getImageData(0,0,c.width,Math.floor(c.height*.4)).data;
      return pixels.some((x,i)=>i%4===3&&x>0);
    },null,{timeout:4000});
    await capture('recording');
    await tap(button('توقف ضبط'));
    const preview=p.locator('[data-phase=idle] audio');
    await preview.waitFor({timeout:3000});
    await measure('preview');
    audio=Buffer.from(await preview.evaluate(async el=>Array.from(new Uint8Array(await (await fetch(el.src)).arrayBuffer()))));
    assert(audio.length>1000);
    await tap(button('ضبط دوباره'));
    await live.waitFor({timeout:4000});
    await tap(button('لغو ضبط'));
    await preview.waitFor({timeout:3000});
    let uploaded=false;
    await p.route('**/api/records',r=>{
      uploaded=r.request().postDataBuffer()?.includes('filename="voice.webm"');
      return r.fulfill({status:200,json:{}});
    });
    await tap(button('ارسال برای بررسی'));
    await preview.waitFor({state:'detached',timeout:4000});
    assert(uploaded,'voice missing from form');
    await tap(p.locator('article').getByRole('button',{name:/پخش ویس/}));
    await p.waitForFunction(()=>document.querySelector('article audio')?.readyState>=2,null,{timeout:4000});
    const transcript=p.locator('article p').filter({hasText:'نمونه متن ویس'}).first();
    assert((await transcript.innerText()).length<=221);
    await tap(button('نمایش بیشتر'));
    assert((await transcript.innerText()).length>500);
    await tap(button('نمایش کمتر'));
    assert((await transcript.innerText()).length<=221);
  }
  if(title==='داشبورد'&&[390,1600].includes(width)){
    await tap(p.locator('.capture-top'));
    await p.locator('[data-phase=live]').waitFor({timeout:4000});
    await tap(p.getByRole('button',{name:'لغو ضبط'}));
    await p.locator('[data-phase=idle]').waitFor({timeout:4000});
  }
  if(title==='اشخاص'){
    await tap(p.getByRole('button',{name:'پرونده جدید'}));
    await measure('new person','dialog[open]');
    await p.keyboard.press('Escape');
  }
  await open();
}
await tap(p.locator('.nav button[title="تنظیمات"]'));
await p.locator('.sheet').waitFor();
await measure('settings','.sheet');
console.log(tag,'edge',Math.round(width-box.x-box.width),'sidebar',Math.round(box.width));
} catch(e){issues.push([tag,e.message.slice(0,200)])}finally{await p.close()}
}
const sizes=[[135,680,true],[320,640,true],[339,740,true],[390,844,true],[568,320,true],[768,1024,true],[960,640,false],[961,640,false],[1350,768,false],[1600,735,false],[1920,1080,false]];
try{
for(const [width,height,mobile] of sizes){
  if(process.argv.length>2&&!process.argv.slice(2).includes(String(width)))continue;
  await check(width,height,mobile,width%2?'light':'dark');
}
}finally{await browser.close()}
if(issues.length){console.error(JSON.stringify(issues));process.exitCode=1}
