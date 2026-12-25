// Run against a local build, with the same NEXT_PUBLIC_SUPABASE_URL as that build.
// Chrome executes the real app. Session, inbox data and all backend responses are simulated.
import {strict as assert} from 'node:assert';
import {mkdir} from 'node:fs/promises';
import {chromium} from 'playwright-core';

const origin='http://localhost:'+(process.env.TEST_PORT||34827);
const backend=new URL(process.env.NEXT_PUBLIC_SUPABASE_URL);
const key='sb-'+backend.hostname.split('.')[0]+'-auth-token';
const user={id:crypto.randomUUID(),email:'qa@example.test',aud:'authenticated',role:'authenticated',app_metadata:{},user_metadata:{}};
const exp=Date.parse('2026-12-25T15:00:00Z')/1000;
const enc=o=>Buffer.from(JSON.stringify(o)).toString('base64url');
const session={access_token:[enc({alg:'HS256',typ:'JWT'}),enc({sub:user.id,exp,role:user.role}),'cWE'].join('.'),
  token_type:'bearer',expires_in:3600,expires_at:exp,refresh_token:'fixture-only',user};

async function check(browser,width,height,mobile){
  const p=await browser.newPage({viewport:{width,height},colorScheme:width===390?'dark':'light',isMobile:mobile,hasTouch:mobile,serviceWorkers:'block',reducedMotion:'reduce'});
  p.setDefaultTimeout(8000);
  await p.clock.setFixedTime(new Date('2026-12-25T14:00:00Z'));
  const received=iso=>new Intl.DateTimeFormat('sv-SE',{timeZone:'Asia/Tehran'}).format(new Date(iso));
  const ledger=crypto.randomUUID(),person=crypto.randomUUID(),bank=crypto.randomUUID();
  const project='ساختمان نسترن';
  const errors=[];
  p.on('pageerror',e=>errors.push(e.message));
  // Six seconds of silent PCM. The Persian transcript is a separate display fixture.
  const wav=Buffer.alloc(44+6*8000,128);
  wav.write('RIFF');wav.writeUInt32LE(wav.length-8,4);wav.write('WAVEfmt ',8);
  wav.writeUInt32LE(16,16);wav.writeUInt16LE(1,20);wav.writeUInt16LE(1,22);
  wav.writeUInt32LE(8000,24);wav.writeUInt32LE(8000,28);wav.writeUInt16LE(1,32);wav.writeUInt16LE(8,34);
  wav.write('data',36);wav.writeUInt32LE(wav.length-44,40);
  let failVoice=true;
  const items=[
    ['telegram','ready','','تصویر فیش واریزی خرید مصالح، برای آقای محمدی','image'],
    ['web','confirmed','cheque','چک دریافتی بابت قسط دوم قرارداد','image'],
    ['telegram','ready','work_log','کارکرد امروز گروه بتن‌ریزی، ۴ نفر','voice'],
    ['web','confirmed','payment','پرداخت هزینه حمل به مبلغ ۱۲ میلیون ریال','image'],
    ['telegram','confirmed','document','فاکتور خرید سیمان و ماسه','document'],
    ['web','processing','','گزارش پیشرفت طبقهٔ دوم','voice'],
    ['telegram','rejected','','فایل تکراری','document']
  ].map(([channel,status,kind,text,media],i)=>({
    id:crypto.randomUUID(),channel,status,text,date:new Date(Date.UTC(2026,11,i<3?25:24,12-i,28)).toISOString(),revision:'a',
    files:[{id:crypto.randomUUID(),kind:media,duplicate:false,transcript:i===2?'این تست دوم است.':undefined}],
    cards:kind?[{id:crypto.randomUUID(),kind,fields:{person_id:person,description:text,...(kind==='payment'?{account_id:bank,amount_rial:'12000000'}:{})},guess_reason:{},
      result:{created:[{table:kind==='payment'?'transactions':kind==='cheque'?'cheques':'documents',id:crypto.randomUUID()}]}}]:[]
  }));
  await p.addInitScript(([key,s])=>localStorage.setItem(key,JSON.stringify(s)),[key,session]);
  const calls=[];
  await p.route('**/*',async route=>{
    const req=route.request(),url=new URL(req.url());
    if(url.origin===origin&&!url.pathname.startsWith('/api/'))return route.continue();
    if(url.origin===origin)return route.fulfill({json:{billing:'platform',configured:true,model:'gpt-5.4-mini'}});
    if(url.origin!==backend.origin)return route.abort();
    const path=url.pathname.split('/').pop();
    if(path==='sample.png')return route.fulfill({contentType:'image/png',body:Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=','base64')});
    if(path==='sample.wav')return route.fulfill({body:wav,contentType:'audio/wav'});
    if(path==='dossier'){
      const body=req.postDataJSON();
      if(body.p_request.action==='file'){
        if(items.some(i=>i.files.some(f=>f.id===body.p_request.id&&f.kind==='image')))return route.fulfill({json:'demo/sample.png'});
        if(failVoice){failVoice=false;return route.fulfill({status:400,json:{message:'fixture'}})}
        return route.fulfill({json:'demo/sample.wav'});
      }
      if(body.p_ledger!==ledger)errors.push('ledger mismatch');
      const q=body.p_request;calls.push(q);
      if(q.action==='restore_rejected'){
        const item=items.find(i=>i.id===q.id);
        assert.equal(item.status,'rejected');item.status='ready';
        return route.fulfill({json:{ok:true}});
      }
      if(q.action!=='messages')errors.push(q.action);
      const filtered=items.filter(i=>(!q.channel||i.channel===q.channel)&&(!q.kind||i.cards.some(c=>c.kind===q.kind))
        &&(!q.status||i.status===q.status)&&(!q.term||i.text.includes(q.term))&&(!q.day||(received(i.date)>=q.day&&received(i.date)<=(q.end_day||q.day))));
      return route.fulfill({json:{project,people:[{id:person,name:'امیر محمدی'}],accounts:[{id:bank,name:'بانک ملت'}],entries:[],stages:[],items:filtered}});
    }
    return route.fulfill({json:({ledgers:[{id:ledger,name:project}],project_ai:false,user})[path]??[],headers:{'content-range':'0-0/1'}});
  });
  const click=loc=>mobile?loc.tap():loc.click();
  const button=name=>p.getByRole('button',{name,exact:true});
  const row=n=>p.locator('[data-request="'+items[n].id+'"]');
  const shot=async name=>{
    await p.evaluate(()=>document.fonts.ready);
    assert(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),'page overflow');
    if(process.env.QA_SHOTS){
      await mkdir(process.env.QA_SHOTS,{recursive:true});
      await p.screenshot({path:process.env.QA_SHOTS+'/messages-'+width+'-'+name+'.png'});
    }
  };
  try{
    await p.goto(origin+'/inbox');
    await row(0).waitFor({timeout:20000});
    await p.waitForTimeout(4500);
    await shot('list');
    await click(row(2));
    const voice=p.locator('article:visible');
    await voice.getByText('این تست دوم است.',{exact:true}).waitFor();
    await click(voice.getByRole('button',{name:'تلاش دوباره برای پخش'}));
    await voice.locator('time').filter({hasText:'۰۰:۰۶'}).waitFor();
    assert(await voice.locator('audio').evaluate(el=>el.paused));
    await click(voice.getByRole('button',{name:'پخش ویس'}));
    await p.waitForFunction(()=>document.querySelector('article audio')?.currentTime>0);
    await click(voice.getByRole('button',{name:'مکث ویس'}));
    await voice.locator('time').filter({hasText:'۰۰:۰۶'}).waitFor();
    const slider=voice.getByRole('slider');
    assert((await slider.boundingBox()).width>35);
    await shot('voice');
    const download=p.waitForEvent('download');
    await click(voice.getByRole('button',{name:'دانلود ویس'}));
    assert.equal(await (await download).failure(),null);
    if(mobile)await click(button('فهرست پیام‌ها'));
    await click(row(3));
    const detail=p.locator('article:visible');
    await detail.getByText('محل ثبت').waitFor();
    assert((await detail.innerText()).includes('بانک ملت'));
    assert.equal(await button('ثبت درخواست').count(),0);
    await shot('destination');
    if(mobile)await click(button('فهرست پیام‌ها'));
    await click(p.locator('[data-field=day] .dd-btn'));
    await click(p.locator('.dp').getByText('میلادی',{exact:true}));
    const day=p.locator('.dp .today');
    const iso=await day.getAttribute('data-iso');
    await Promise.all([p.waitForResponse(res=>res.url().endsWith('/dossier')&&res.request().postData()?.includes(iso)),click(day)]);
    assert.equal(calls.at(-1).day,iso);
    const calendar=p.locator('[data-field=day] .dd-btn');
    const apply=button('اعمال بازه');
    const dateButton=day=>p.locator('.dp [data-iso="'+day+'"]');
    await row(0).waitFor();
    await click(calendar);
    await click(button('بازهٔ تاریخ'));
    await click(dateButton('2026-12-24'));
    assert(await apply.isDisabled());
    await p.keyboard.press('Escape');
    assert.equal(await calendar.getAttribute('aria-expanded'),'false');
    assert.equal(calls.at(-1).day,iso);
    await click(calendar);
    await click(button('بازهٔ تاریخ'));
    await click(dateButton('2026-12-24'));
    await click(button('ماه بعد'));
    await click(dateButton('2027-01-02'));
    await click(button('شمسی'));
    assert(await apply.isEnabled());
    assert.equal(calls.at(-1).day,iso);
    await shot('calendar');
    const box=await apply.boundingBox();
    assert(box.y+box.height<=height+1,'Range submit button clipped');
    await click(apply);
    await row(6).waitFor();
    assert.equal(calls.at(-1).day,'2026-12-24');
    assert.equal(calls.at(-1).end_day,'2027-01-02');
    await shot('range');
    await click(calendar);
    await click(button('یک روز'));
    await click(dateButton('2026-12-24'));
    await row(0).waitFor({state:'detached'});
    await row(6).waitFor();
    assert.equal(calls.at(-1).end_day,'');
    await click(calendar);
    await click(button('بازهٔ تاریخ'));
    await click(dateButton('2026-12-25'));
    await p.keyboard.press('ArrowRight');
    await p.keyboard.press('Enter');
    await click(apply);
    await row(0).waitFor();
    assert.equal(calls.at(-1).day,'2026-12-24');
    assert.equal(calls.at(-1).end_day,'2026-12-25');
    await click(button('امروز'));
    await row(6).waitFor({state:'detached'});
    await row(0).waitFor();
    assert.equal(calls.at(-1).end_day,'');
    await click(button('پاک کردن فیلترها'));
    await row(0).waitFor();
    for(const [key,value] of [['channel','telegram'],['status','ready']]){
      await click(p.locator('[data-field=filter-'+key+'] button'));
      await click(p.locator('[role=option][data-value='+value+']:visible'));
      await row(0).waitFor();
    }
    assert.equal(await p.locator('[data-request]').count(),2);
    await click(button('امروز'));
    await row(0).waitFor();
    await click(calendar);
    await click(button('پاک کردن'));
    await row(0).waitFor();
    assert.equal(calls.at(-1).channel,'telegram');
    assert.equal(calls.at(-1).status,'ready');
    assert.equal(calls.at(-1).day,'');
    await click(button('پاک کردن فیلترها'));
    await row(1).waitFor();
    await click(p.locator('[data-field=filter-kind] button'));
    await click(p.locator('[role=option][data-value=cheque]:visible'));
    await row(1).waitFor();
    assert.equal(await p.locator('[data-request]').count(),1);
    await click(button('پاک کردن فیلترها'));
    await row(0).waitFor();
    await p.getByLabel('جست‌وجوی پیام‌ها').fill('تکراری');
    await click(button('جست‌وجو'));
    await row(6).waitFor();
    assert.equal(await p.locator('[data-request]').count(),1);
    await click(row(6));
    await click(button('بازگرداندن به بررسی'));
    await button('ساخت پیش‌نویس دستی').waitFor();
    await click(button('بستن فرم'));
    if(mobile)await click(button('فهرست پیام‌ها'));
    await click(button('پاک کردن فیلترها'));
    await click(row(0));
    await click(button('ثبت درخواست'));
    await button('ساخت پیش‌نویس دستی').waitFor();
    await shot('register');
    assert(calls.some(q=>q.kind==='cheque'));
    assert.deepEqual(errors,[]);
    console.log('Inbox passed',width);
  }finally{await p.close()}
}
const browser=await chromium.launch({channel:'chrome'});
try{
  for(const [width,height] of [[1440,900],[390,844],[320,640]])await check(browser,width,height,width<500);
}finally{await browser.close()}
