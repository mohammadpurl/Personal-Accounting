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
async function pickValue(button,value){
  await tap(button);
  await tap(p.locator('[role=option][data-value="'+value+'"]:visible'));
}
async function measure(label,scope='.main'){
  await p.evaluate(()=>document.fonts.ready);
  const bad=await p.evaluate(selector=>{
    const root=document.querySelector(selector);
    const problems=[];
    if(document.documentElement.scrollWidth>innerWidth+1)problems.push('page '+document.documentElement.scrollWidth);
    if(!root)return ['missing '+selector];
    for(const list of root.querySelectorAll('[role=tablist]')){
      const panel=list.nextElementSibling;
      if(!list.clientWidth||!panel?.matches('[role=tabpanel]'))continue;
      const group=list.getBoundingClientRect(),area=panel.getBoundingClientRect();
      const tabs=list.querySelectorAll('[role=tab]');
      if(Math.abs(group.right-area.right)>2)problems.push('RTL tab alignment');
      if(tabs.length===2&&area.width>600&&group.width>area.width*.75)problems.push('stretched tabs');
      for(const tab of tabs){
        if(tab.offsetHeight<44||tab.scrollHeight>tab.clientHeight+1)problems.push('tab size '+tab.textContent);
      }
    }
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
const scheme=()=>p.evaluate(()=>getComputedStyle(document.documentElement).colorScheme);
assert.equal(await scheme(),theme);
assert.equal(await p.locator('html').getAttribute('data-hue'),'green');
if(width===390||width===961){
  const night=p.getByRole('switch',{name:'حالت شب'});
  await tap(night);
  const next=theme==='light'?'dark':'light';
  assert.equal(await scheme(),next);
  await p.reload();
  await night.waitFor();
  assert.equal(await scheme(),next);
  assert.equal(await night.getAttribute('aria-checked'),String(next==='dark'));
  await tap(night);
  assert.equal(await scheme(),theme);
}
await p.addInitScript(([h,s])=>localStorage.setItem('sb-'+h.split('.')[0]+'-auth-token',JSON.stringify(s)),[host,session]);
// The inbox preloads a selected voice before any recording has taken place.
let audio=Buffer.alloc(8044,128);
audio.write('RIFF');audio.writeUInt32LE(8036,4);audio.write('WAVEfmt ',8);
audio.writeUInt32LE(16,16);audio.writeUInt16LE(1,20);audio.writeUInt16LE(1,22);
audio.writeUInt32LE(8000,24);audio.writeUInt32LE(8000,28);audio.writeUInt16LE(1,32);audio.writeUInt16LE(8,34);
audio.write('data',36);audio.writeUInt32LE(8000,40);
let approved;
let dashboard=true;
let personAttempts=0;
const banks=[{id,kind:'bank',ownership:'person',holder_person_id:id,bank_name:'بانک اول',name:'بانک اول'}],books=[],issued=[];
const newPerson={id:crypto.randomUUID(),name:'رضا محمدی',kind:'worker',role:'بنا'};
let failPage=false;
let countFailed=width===390;
let reportAttempt=0,slow=false,finishSlow;
let scenario=width===390?'missing':width===1600?'project':'clear';
await p.route('https://'+host+'/**',async r=>{
const path=new URL(r.request().url()).pathname.split('/').pop();
const params=new URL(r.request().url()).searchParams;
if(path==='work_logs'||(path==='transactions'&&params.has('person_id'))){
  const work=path==='work_logs',out=params.get('amount_rial')==='lt.0';
  const match=params.get(work?'crew_person_id':'person_id')==='eq.'+newPerson.id&&params.get('ledger_id')==='eq.'+id&&params.get('voided_at')==='is.null';
  return r.fulfill({json:!match?[]:work?[{id,work_date:'2026-12-01',description:'کار دیوار',headcount:2,total_rial:'10000',paid:false}]:
    [{id,occurred_on:'2026-12-02',description:out?'پرداخت مزد':'دریافت وجه',amount_rial:out?'-3000':'4000'}]});
}
if(path==='accounts'||path==='cheque_books'||path==='cheques'){
  const rows=path==='accounts'?banks:path==='cheques'?issued:books;
  if(r.request().method()==='POST'){
    const row={id:crypto.randomUUID(),...r.request().postDataJSON()};
    if(path==='cheques')Object.assign(row,{payee_name:row.payee_name||newPerson.name,status:'pending'});
    rows.push(row);
    return r.fulfill({json:row});
  }
  if(path==='accounts'){
    const params=new URL(r.request().url()).searchParams;
    const owner=params.get('ownership'),person=params.get('holder_person_id');
    return r.fulfill({json:rows.filter(a=>(!owner||(owner==='neq.person'?a.ownership!=='person':owner==='eq.'+a.ownership))&&
      (!person||person==='eq.'+a.holder_person_id))});
  }
  if(path==='cheques'&&params.has('person_id'))return r.fulfill({json:rows.filter(row=>'eq.'+row.person_id===params.get('person_id'))});
  return r.fulfill({json:rows});
}
if(path==='bank_suggestion')return r.fulfill({json:banks[2]&&r.request().postDataJSON().p_account===banks[2].id?[{suggested_iban:'IR123456789012345678901234'}]:[]});
if(path==='bank_receipts')return r.fulfill({json:r.request().postDataJSON().p_account===banks[1]?.id?
  [{file_id:id,received:'2026-12-22',confirmed:true}]:[]});
if(path==='dossier'&&r.request().postDataJSON()?.p_request?.action==='add'){
  const {p_request}=r.request().postDataJSON();
  assert.deepEqual(p_request,{action:'add',name:newPerson.name,kind:newPerson.kind,role:newPerson.role});
  if(++personAttempts===1)return r.fulfill({status:400,json:{message:'test'}});
  return r.fulfill({json:{id:newPerson.id}});
}
if(path==='dossier'&&personAttempts===2&&['history','queue','people'].includes(r.request().postDataJSON()?.p_request?.action)){
  return r.fulfill({json:{project:name,people:[{id,name},newPerson,...(issued.length===2?[{...newPerson,id:'same-name',role:'مهندس'}]:[])],items:[],entries:[],accounts:banks,stages:[]}});
}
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
if(path==='voice.webm'&&audio)return r.fulfill({body:audio,contentType:audio.toString('ascii',0,4)==='RIFF'?'audio/wav':'audio/webm'});
if(path==='dossier'&&r.request().postDataJSON()?.p_request?.action==='file')return r.fulfill({json:'fixture/voice.webm'});
if(path==='dossier'&&r.request().postDataJSON()?.p_request?.action==='confirm'){
  approved=r.request().postDataJSON().p_request;
  scenario='held';
  return r.fulfill({json:{ok:true}});
}
if(path==='inbox_items'&&countFailed)return r.fulfill({status:400,json:{message:'fixture'}});
if(path==='project_ai')return r.fulfill({json:true});
if(path==='account_balances'&&width===320)return r.fulfill({json:[]});
const data={ledgers:[{id,name},{id:'other',name:'پروژه دوم'}],account_balances:[{balance_rial:'880000'}],transactions:[{id,amount_rial:'10000',occurred_on:'2026-11-02',description:'TX_CHECK'}],project_work:{tasks:[],progress:[],balances:[],stock:[],due:[]},inbox_items:[],user,
dossier:{project:name,people:[{id,name}],accounts:[{id,name}],stages:[],entries:[],items:[{id,revision:'a',date:new Date().toISOString(),channel:'telegram',status:'ready',files:[{id,kind:'voice',transcript:'نمونه متن ویس '.repeat(40)}],cards:[scenario==='project'?{id,kind:'daily_note',fields:{body:'جلسه در دفتر پروژه'},guess_reason:{}}:{id,kind:'payment',fields:{amount_rial:'450000',account_id:id,person_id:scenario==='missing'?undefined:id,occurred_on:'2026-12-01',temporary:scenario==='held'},guess_reason:{}}]}]}}[path];
if(dashboard&&path==='project_work'){
  data.balances=[{person:id,amount:'2500000'}];
  data.tasks=[{id,person:id,title:'بازدید کارگاه',due:'2026-10-10',late:true,done:false}];
}
if(dashboard&&path==='dossier'&&r.request().postDataJSON()?.p_request?.action==='queue'){
  const first=data.items[0];
  const offset=r.request().postDataJSON().p_request.offset||0;
  if(offset===20&&failPage){failPage=false;return r.fulfill({status:400,json:{message:'fixture'}})}
  const items=Array.from({length:width===961?20:23},(_,i)=>i===0?first:{...first,id:'fixture-'+i,files:[],
    cards:[{id,kind:i%2?'cheque':'receipt',fields:{amount_rial:String(250000*i),description:'شرح آزمایشی '+i},guess_reason:{}}]});
  if(items.length>3&&[390,1350].includes(width)){
    items[2].cards=[{id,kind:'document',fields:{title:'فاکتور سیمان',category_code:'purchase',invoice_total_rial:'200',
      line_items:[{name:'سیمان',quantity:'2',unit:'کیسه',unit_price_rial:'100',line_total_rial:'200'}]},guess_reason:{}}];
  }
  const {term,filter,preview}=r.request().postDataJSON().p_request;
  const needle=term?.replace(/[۰-۹]/g,d=>'۰۱۲۳۴۵۶۷۸۹'.indexOf(d));
  data.items=items.filter(item=>(!filter||filter===item.status)&&(!needle||JSON.stringify(item).includes(needle))).slice(offset,offset+(preview?5:20));
}
await r.fulfill({json:data||[],headers:{'content-range':'0-0/23','access-control-expose-headers':'Content-Range'}})
});
await p.route('**/api/project-ai?*',r=>r.fulfill({json:{configured:true,billing:'platform',model:'gpt-5.4-mini'}}));
await p.route('**/api/telegram-bot',r=>r.fulfill({json:{bot:null,configured:true}}));

await p.reload();
await p.getByText('TX_CHECK',{exact:false}).first().waitFor();
if(width===390){
  await p.getByText(/تعداد پیام‌های منتظر تأیید دریافت نشد/).waitFor();
  countFailed=false;
  await tap(p.locator('.dashboard-error button'));
  await p.locator('.summary-strip button').nth(1).getByText(/۲۳/).waitFor();
}
if(width===320)await p.getByRole('button',{name:'افزودن حساب',exact:true}).waitFor();
const previews=p.locator('article button[aria-controls^=review-]');
await previews.nth(4).waitFor();
assert.equal(await previews.count(),5);
await measure('review list');
const cards=await p.locator('.home-columns > section').evaluateAll(nodes=>nodes.map(n=>n.getBoundingClientRect().top));
assert.equal(cards.length,2);
const lane=await p.locator('.home-columns').boundingBox();
const reviews=await previews.first().evaluate(n=>n.closest('section').getBoundingClientRect().toJSON());
assert(Math.abs(reviews.width-lane.width)<1 && reviews.top>=lane.y+lane.height);
if(lane.width>=900)assert(cards.every(top=>Math.abs(top-cards[0])<1));
await previews.first().scrollIntoViewIfNeeded();
await capture('reviews');
if([390,961,1350,1600].includes(width)){
  await tap(p.getByRole('button',{name:'نمایش همه',exact:true}));
  await p.waitForURL('**/follow-ups');
  if(width===1350)await p.reload();
  await previews.nth(19).waitFor();
  assert.equal(await p.locator('.home-columns').count(),0);
}
if([390,1350,1600].includes(width)){
  const board=p.getByRole('region',{name:'وضعیت پیگیری‌ها'});
  const choose=label=>tap(board.getByRole('button',{name:label,exact:true}));
  await choose('مطالبات');
  await board.getByText('طلب از پروژه',{exact:true}).waitFor();
  await choose('همه پرونده‌ها');
  await board.getByText('پرونده شخص',{exact:true}).waitFor();
  await choose('واریزی‌ها');
  await board.getByText('TX_CHECK').waitFor();
  await choose('کارها');
  await board.getByText('بازدید کارگاه').waitFor();
  await choose('کارهای باز');
  await board.getByRole('searchbox').fill('شرح آزمایشی ۲۲');
  await previews.first().waitFor();
  assert.equal(await previews.count(),1);
  await board.getByRole('searchbox').fill('');
  await previews.nth(4).waitFor();
  await board.getByRole('searchbox').blur();
  const tabs=p.getByRole('navigation',{name:'بخش‌های پیگیری'});
  await tap(tabs.getByRole('button',{name:/پیام‌های ارسالی/}));
  await choose('ناموفق');
  await board.getByText('پیامی با این شرایط وجود ندارد.').waitFor();
  await choose('منتظر تأیید');
  await previews.nth(4).waitFor();
  await tap(tabs.getByRole('button',{name:'گردش حساب'}));
  await board.getByText('TX_CHECK').waitFor();
  await choose('چک‌ها');
  await board.getByText('موردی برای نمایش وجود ندارد.').waitFor();
  await tap(tabs.getByRole('button',{name:'اولویت پیگیری'}));
  await previews.nth(4).waitFor();
  await tabs.evaluate(el=>el.scrollIntoView({block:'start'}));
  await capture('tracking');
  failPage=width===390;
}
if([390,961,1600].includes(width)){
  await previews.nth(19).waitFor();
  assert.equal(await previews.count(),20);
  await tap(p.getByRole('button',{name:'بعدی',exact:true}));
  if(width===390)await tap(p.getByRole('alert').getByRole('button',{name:'تلاش دوباره'}));
  if(width===961){
    await p.getByText('به آخر فهرست رسیدید.').waitFor();
  }else{
    await previews.nth(2).waitFor();
    assert.equal(await previews.count(),3);
    await tap(p.getByRole('button',{name:'قبلی',exact:true}));
  }
  await previews.nth(19).waitFor();
}
if([390,961,1350,1600].includes(width)){
  await p.goBack();
  await p.waitForURL(origin+'/');
  if(width===1350){
    await p.getByRole('button',{name:/وظایف باز/}).click();
    await p.getByRole('button',{name:'کارها',exact:true,pressed:true}).waitFor();
    await p.goBack();
    await p.getByRole('button',{name:/منتظر تأیید.*پیام/}).click();
    await p.getByRole('button',{name:'منتظر تأیید',exact:true,pressed:true}).waitFor();
    await p.goBack();
    await previews.nth(4).waitFor();
    // Start the remaining dashboard tests without a cached route in the DOM.
    await p.reload();
  }
  await previews.nth(4).waitFor();
}
await tap(previews.first());
const confirm=p.getByRole('button',{name:'تأیید و ثبت',exact:true});
const expected=scenario==='project'?'project':id;
if(scenario==='missing'){
  const person=p.locator('[data-choosing],label').filter({hasText:'برای چه کسی ثبت شود؟'}).locator('.dd-btn').first();
  await person.waitFor();
  assert.equal(await confirm.count(),0);
  await pickValue(person,id);
}
await confirm.waitFor();
await measure('home');
await capture('proposal');
if([390,1350].includes(width)){
  await tap(p.getByRole('button',{name:'حذف پیش‌نویس',exact:true}));
  const removal=p.getByRole('alertdialog',{name:'حذف پیش‌نویس؟'});
  await tap(removal.getByRole('button',{name:'انصراف'}));
  await removal.waitFor({state:'detached'});
}
assert.equal(approved,undefined);
await tap(confirm);
await p.locator('#review-'+id).waitFor({state:'attached'});
await tap(p.locator('button[aria-controls="review-'+id+'"]'));
await p.getByRole('button',{name:'بررسی جزئیات'}).waitFor();
assert.deepEqual(approved,{action:'confirm',id,revision:'a',people:[expected]});
assert.equal(await confirm.count(),0);
await tap(p.getByRole('button',{name:'بررسی جزئیات'}));
await measure('edit proposal');
await tap(p.locator('article').getByRole('button',{name:'بازگشت'}));
assert((await p.locator('.skip-link:visible').boundingBox()).y<0);
await tap(p.locator('.project-dd .dd-btn'));
await p.locator('.project-dd [role=option]').first().waitFor();
await measure('projects','.project-dd');
await p.keyboard.press('Escape');
await p.getByText('در مقصد انتخاب‌شده ثبت شد.',{exact:true}).waitFor();
await capture('home');
if([390,1350].includes(width)){
  const row=p.locator('button[aria-controls="review-fixture-2"]');
  await tap(row);
  const panel=p.locator('#review-fixture-2');
  await panel.getByText(/جمع ردیف‌ها/).waitFor();
  await tap(panel.getByRole('button',{name:/ویرایش/}));
  await panel.getByLabel('شرح کالا').fill('سیمان سفید');
  await panel.getByLabel('مبلغ ردیف (ریال)').fill('۲۵۰');
  await panel.getByText(/مغایرت مبلغ/).waitFor();
  await measure('invoice rows','#review-fixture-2');
  await tap(panel.getByRole('button',{name:'بازگشت'}));
  const discard=p.getByRole('button',{name:'خروج بدون ذخیره'});
  if(await discard.isVisible())await tap(discard);
}
dashboard=false;
await open();
const box=await p.locator('#sidebar:visible').boundingBox();
const main=await p.locator('.topbar:visible').boundingBox();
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
for(const [title,selector] of [['ربات‌ها','#telegram-token'],['پیام‌ها','[data-request]'],['اشخاص',null],['حساب‌ها','.overview'],['چک‌ها','section h2'],['گزارش‌ها','input[name=question]'],['داشبورد','.summary-strip']]){
  await tap(p.locator('.nav button[title="'+title+'"]'));
  if(!selector)await p.getByRole('button',{name:'شخص جدید'}).waitFor();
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
    await tap(button('ارسال پیام و تنظیمات'));
    const text=p.locator('textarea[name=text]');
    let submissions=0;
    await p.route('**/api/records',r=>{submissions++;return r.fulfill({status:503})});
    await text.fill('   ');
    await tap(button('ارسال برای بررسی'));
    await p.getByRole('alert').filter({hasText:'متنی بنویسید'}).waitFor();
    assert.equal(submissions,0);
    await text.fill('پیام آزمایشی');
    await tap(button('ارسال برای بررسی'));
    await p.getByRole('alert').filter({hasText:'خطا در دریافت پیام'}).waitFor();
    assert.equal(await text.inputValue(),'پیام آزمایشی');
    assert.equal(submissions,1);
    await text.fill('');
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
    await button('پخش پیش‌نمایش').waitFor({timeout:3000});
    await measure('preview');
    audio=Buffer.from(await preview.evaluate(async el=>Array.from(new Uint8Array(await (await fetch(el.src)).arrayBuffer()))));
    assert(audio.length>1000);
    await tap(button('ضبط دوباره'));
    await live.waitFor({timeout:4000});
    await tap(button('لغو ضبط'));
    await button('پخش پیش‌نمایش').waitFor({timeout:3000});
    let uploaded=false;
    await p.route('**/api/records',r=>{
      uploaded=r.request().postDataBuffer()?.includes('filename="voice.webm"');
      return r.fulfill({status:200,json:{id}});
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
    const assistant=p.getByRole('dialog',{name:'دستیار دفتر پروژه'});
    await tap(p.locator('[data-assistant-launcher]'));
    await assistant.locator('[data-phase=idle]').waitFor();
    await tap(assistant.getByRole('button',{name:'ضبط ویس'}));
    await assistant.locator('[data-phase=live]').waitFor({timeout:4000});
    await tap(assistant.getByRole('button',{name:'لغو ضبط'}));
    await assistant.locator('[data-phase=idle]').waitFor({timeout:4000});
    await tap(assistant.getByRole('button',{name:'کوچک کردن دستیار'}));
  }
  if(title==='حساب‌ها'&&[390,1350].includes(width)){
    await tap(p.getByRole('button',{name:/حساب جدید/}));
    const modal=p.getByRole('dialog',{name:'حساب جدید'});
    await modal.getByLabel('نام بانک').fill('ملت');
    await modal.getByLabel('شماره حساب').fill('۰۰۱۲۳۴۵۶');
    await modal.getByLabel('نام صاحب حساب').fill(newPerson.name);
    await modal.getByLabel('توضیحات').fill('حساب پروژه');
    await measure('bank dialog','dialog[open]');
    await capture('bank-dialog');
    await tap(modal.getByRole('button',{name:'ثبت حساب'}));
    await p.getByRole('button',{name:/دریافت رسید/}).waitFor();
    await p.getByRole('dialog').getByRole('status').filter({hasText:'حساب ثبت شد'}).waitFor();
    assert.equal(banks[1].account_number,'00123456');
    assert.equal(banks[1].ownership,'own');
    await p.keyboard.press('Escape');
    await tap(p.getByRole('button',{name:/حساب جدید/}));
    await pickValue(modal.locator('label').filter({hasText:'مالکیت حساب'}).locator('.dd-btn'),'person');
    await pickValue(modal.locator('label').filter({hasText:'انتخاب از اشخاص'}).locator('.dd-btn'),newPerson.id);
    await modal.getByLabel('نام بانک').fill('تجارت');
    await modal.getByLabel('شماره کارت').fill('۶۰۳۷ ۹۹۰۰ ۰۰۰۰ ۱۲۳۴');
    await tap(modal.getByRole('button',{name:'ثبت حساب'}));
    await tap(p.getByRole('button',{name:'بررسی و تکمیل حساب'}));
    assert.equal(banks[2].card_number,'6037990000001234');
    assert.equal(banks[2].holder_person_id,newPerson.id);
    assert.equal(await p.getByLabel('شماره شبا').inputValue(),'IR123456789012345678901234');
    await p.keyboard.press('Escape');
    await p.getByRole('button',{name:'ویرایش حساب'}).waitFor();
    await p.keyboard.press('Escape');
    await p.getByRole('button',{name:/ملت.*جزئیات/}).waitFor();
    assert.equal(await p.getByRole('button',{name:/تجارت|بانک اول/}).count(),0);
    await tap(p.getByRole('tab',{name:'حساب‌های اشخاص'}));
    await p.getByRole('button',{name:/تجارت.*جزئیات/}).waitFor();
    assert.equal(await p.getByRole('button',{name:/ملت.*جزئیات/}).count(),0);
    await measure('partner accounts');
    await capture('partner-accounts');
    await open();
    await tap(p.locator('.nav button[title="اشخاص"]'));
    await p.getByLabel('جست‌وجوی اشخاص').fill('محمدي');
    await tap(p.getByRole('button',{name:/رضا محمدی/}));
    await p.getByRole('tab',{name:'اطلاعات و حساب‌ها'}).waitFor();
    await measure('person tabs');
    for(const [tab,description] of [['کارکرد','کار دیوار'],['پرداختی‌ها','پرداخت مزد'],['دریافتی‌ها','دریافت وجه']]){
      await tap(p.getByRole('tab',{name:tab,exact:true}));
      await p.getByText(description,{exact:true}).waitFor();
    }
    await tap(p.getByRole('tab',{name:'اطلاعات و حساب‌ها'}));
    const section=p.locator('section').filter({has:p.getByRole('heading',{name:'حساب‌های بانکی شخص'})}).last();
    await section.getByRole('button',{name:/تجارت/}).waitFor();
    assert.equal(await section.getByText(/ملت|بانک اول/).count(),0);
    await tap(section.getByRole('button',{name:/تجارت/}));
    await p.getByRole('button',{name:'ویرایش حساب'}).waitFor();
    await p.keyboard.press('Escape');
    await tap(section.getByRole('button',{name:/حساب جدید/}));
    await modal.getByLabel('نام بانک').fill('سامان');
    await modal.getByLabel('شماره کارت').fill('۶۰۳۷ ۹۹۰۰ ۰۰۰۰ ۵۶۷۸');
    await tap(modal.getByRole('button',{name:'ثبت حساب'}));
    await p.getByText('حساب در پروندهٔ شخص ثبت شد',{exact:true}).waitFor();
    assert.equal(banks[3].holder_person_id,newPerson.id);
    assert.equal(banks[3].ownership,'person');
    await p.keyboard.press('Escape');
    await open();
    await tap(p.locator('.nav button[title="حساب‌ها"]'));
    await p.getByRole('button',{name:/ملت.*جزئیات/}).waitFor();
    assert.equal(await p.getByRole('button',{name:/تجارت|سامان|بانک اول/}).count(),0);
  }
  if(title==='چک‌ها'&&[390,568,1350].includes(width)){
    await tap(p.getByRole('button',{name:/دسته‌چک جدید/}));
    // On the landscape phone there is no eligible bank yet.
    if(width===568){
      const account=p.getByRole('dialog',{name:'حساب جدید'});
      await account.getByLabel('نام بانک').fill('ملت');
      await account.getByLabel('شماره حساب').fill('۰۰۱۲۳۴۵۶');
      await account.getByLabel('نام صاحب حساب').fill(newPerson.name);
      await tap(account.getByRole('button',{name:'ثبت حساب'}));
    }
    const modal=p.getByRole('dialog',{name:'دسته‌چک جدید'});
    await tap(modal.locator('[data-field=account] .dd-btn'));
    assert.equal(await modal.getByRole('option').count(),1);
    await tap(modal.getByRole('option'));
    await modal.getByLabel('شماره اولین برگ').fill('۰۰۱۰');
    await modal.getByLabel('تعداد برگ').fill('۱۰');
    assert.equal(await modal.getByLabel('شماره آخرین برگ').inputValue(),'0019');
    await modal.locator('input[type=file]').setInputFiles({name:'private.png',mimeType:'image/png',buffer:await p.screenshot()});
    await measure('book dialog','dialog[open]');
    await capture('book-dialog');
    await tap(modal.getByRole('button',{name:'ثبت دسته‌چک'}));
    await p.locator('.app-toast').getByText('دسته‌چک ثبت شد',{exact:true}).waitFor();
    await tap(p.getByRole('button',{name:'بستن اعلان'}));
    await tap(p.getByRole('button',{name:'برگ بعدی'}));
    assert.equal(books[0].holder,newPerson.name);
    assert.deepEqual(Object.keys(books[0]).sort(),['account_id','first_no','holder','hue','id','last_no','ledger_id']);
    await tap(p.getByRole('button',{name:'ثبت چک روی این برگ'}));
    const form=p.locator('#new-cheque');
    assert.equal(await form.locator('[name=account_id]').inputValue(),banks[1].id);
    assert.equal(await form.locator('[name=leaf]').inputValue(),'0011');
    await pickValue(form.locator('[data-field=person] .dd-btn'),newPerson.id);
    await tap(form.locator('[data-field=issued_on] .dd-btn'));
    const calendar=form.locator('.dp');
    const day=await calendar.locator('.sel').getAttribute('data-iso');
    await tap(calendar.getByText('میلادی',{exact:true}));
    assert.equal(await calendar.locator('.sel').getAttribute('data-iso'),day);
    await capture('gregorian');
    await tap(calendar.locator('.sel'));
    await tap(form.locator('[data-field=due_date] .dd-btn'));
    await tap(calendar.getByRole('button',{name:'ماه بعد'}));
    await capture('calendar');
    await tap(calendar.locator('[data-d="15"]'));
    await form.locator('[name=amount_rial]').fill('۱۵۰۰۰');
    await form.locator('[name=description]').fill('خرید مصالح');
    await tap(form.locator('button[type=submit]'));
    await form.waitFor({state:'detached'});
    assert.equal(issued[0].cheque_number,'0011');
    assert(issued[0].issued_on<issued[0].due_date);
    await p.getByRole('button',{name:/۰۰۱۱ ✓/}).waitFor();
    await p.getByText('در وجه '+newPerson.name,{exact:true}).first().waitFor();
    await p.getByRole('heading',{name:'دسته‌چک‌ها'}).evaluate(el=>el.closest('section').scrollIntoView({block:'start'}));
    await capture('book');
    await tap(p.getByRole('button',{name:'ثبت چک جدید'}));
    const direction=form.locator('[data-field=direction] .dd-btn');
    await pickValue(direction,'issued');
    await pickValue(form.locator('[data-field=account_id] .dd-btn'),banks[1].id);
    await pickValue(form.locator('[data-field=person] .dd-btn'),newPerson.id);
    await pickValue(direction,'received');
    assert.equal(await form.locator('[name=account_id]').inputValue(),'');
    assert.equal(await form.locator('[name=person]').inputValue(),'');
    await pickValue(form.locator('[data-field=person] .dd-btn'),newPerson.id);
    await form.locator('[name=payee_name]').fill('گیرنده');
    await form.locator('[name=bank]').fill('ملت');
    await form.locator('[name=leaf]').fill('0011');
    await form.locator('[name=amount_rial]').fill('1200');
    await form.locator('[name=description]').fill('بابت قرارداد');
    const cancelForm=p.getByRole('button',{name:'انصراف',exact:true});
    await tap(cancelForm);
    const prompt=p.getByRole('alertdialog');
    await prompt.waitFor();
    await prompt.evaluate(el=>Promise.all(el.getAnimations().map(a=>a.finished)));
    assert(await prompt.getByRole('button',{name:'ادامهٔ ویرایش'}).evaluate(el=>document.activeElement===el));
    await p.waitForTimeout(300);
    await capture('discard');
    await p.keyboard.press('Escape');
    await prompt.waitFor({state:'detached'});
    assert.equal(await form.locator('[name=description]').inputValue(),'بابت قرارداد');
    const preview=form.getByRole('group',{name:'پیش‌نمایش چک'});
    await preview.getByText('گیرنده',{exact:true}).waitFor();
    await preview.getByText(newPerson.name,{exact:true}).waitFor();
    await preview.getByText('۱٬۲۰۰',{exact:true}).waitFor();
    await preview.evaluate(el=>el.scrollIntoView({block:'center'}));
    await capture('received');
    await tap(form.locator('[data-field=due_date] .dd-btn'));
    await tap(calendar.locator('.today'));
    await tap(form.locator('button[type=submit]'));
    await form.waitFor({state:'detached'});
    await p.locator('.app-toast').getByText(/چک ثبت اولیه شد/).waitFor();
    await capture('success');
    await tap(p.getByRole('button',{name:'بستن اعلان'}));
    const saved=p.getByRole('group',{name:'مشخصات چک'}).filter({hasText:'چک دریافتی'});
    await saved.getByText('گیرنده',{exact:true}).waitFor();
    await saved.getByText(newPerson.name,{exact:true}).waitFor();
    await saved.evaluate(el=>el.scrollIntoView({block:'center'}));
    await measure('saved cheques');
    await capture('saved-cheques');
    assert.equal(issued[1].direction,'received');
    assert.equal(issued[1].account_id,null);
    assert.equal(issued[1].cheque_number,'0011');
    assert.equal(await p.getByRole('heading',{name:'دسته‌چک‌ها'}).count(),0);
    const search=p.getByLabel('جست‌وجوی نام طرف چک یا ذی‌نفع');
    await search.fill('گیرنده');
    await saved.waitFor();
    await search.fill('ناشناس');
    await p.getByText('چکی با این نام پیدا نشد.').waitFor();
    await tap(p.getByRole('tab',{name:'چک‌های صادره'}));
    await p.getByRole('button',{name:/۰۰۱۱ ✓/}).waitFor();
    await search.fill('محمدي');
    await p.getByRole('group',{name:'مشخصات چک'}).waitFor();
    await search.clear();
    await tap(p.getByRole('button',{name:'برگ بعدی'}));
    await tap(p.getByRole('button',{name:'ثبت چک روی این برگ'}));
    await form.locator('[name=description]').fill('پیش‌نویس');
    await tap(cancelForm);
    await tap(prompt.getByRole('button',{name:'خروج بدون ذخیره'}));
    await form.waitFor({state:'detached'});
    assert.equal(issued.length,2);
    if(width===390){
      await tap(p.getByRole('button',{name:/پروندهٔ رضا محمدی/}));
      await tap(p.getByRole('tab',{name:'چک‌ها',exact:true}));
      await p.getByRole('group',{name:'مشخصات چک'}).nth(1).waitFor();
      await measure('person cheques');
      await capture('person-cheques');
      await pickValue(p.getByLabel('تغییر شخص',{exact:true}),'same-name');
      await p.getByText('چکی ثبت نشده است.').waitFor();
      assert.equal(await p.getByRole('group',{name:'مشخصات چک'}).count(),0);
    }
    if(width===1350){
      await tap(p.getByRole('button',{name:'ثبت چک جدید'}));
      await form.locator('[name=description]').fill('آزمون بازگشت');
      await p.evaluate(()=>history.back());
      await tap(prompt.getByRole('button',{name:'ادامهٔ ویرایش'}));
      assert.equal(await form.locator('[name=description]').inputValue(),'آزمون بازگشت');
      await p.evaluate(()=>history.back());
      await tap(prompt.getByRole('button',{name:'خروج بدون ذخیره'}));
      await p.waitForURL('**/transactions');
    }
  }
  if(title==='اشخاص'){
    await tap(p.getByRole('button',{name:'شخص جدید'}));
    const modal=p.getByRole('dialog',{name:'شخص جدید'});
    const field=modal.locator('input[name=name]');
    assert(await field.evaluate(el=>el===document.activeElement));
    await measure('new person','dialog[open]');
    await p.keyboard.press('Escape');
    await modal.waitFor({state:'hidden'});
    if([390,568,1350].includes(width)){
      await tap(p.getByRole('button',{name:'شخص جدید'}));
      await field.fill('  ');
      await pickValue(modal.locator('[data-field=kind] .dd-btn'),newPerson.kind);
      const submit=modal.getByRole('button',{name:'ثبت شخص'});
      await tap(submit);
      await modal.getByText('نام شخص یا شرکت را وارد کنید.').waitFor();
      await field.fill(newPerson.name);
      await modal.locator('input[name=role]').fill(newPerson.role);
      await tap(submit);
      await modal.getByText(/ثبت شخص انجام نشد/).waitFor();
      assert.equal(await field.inputValue(),newPerson.name);
      await tap(submit);
      await p.getByRole('heading',{name:newPerson.name,exact:true}).waitFor();
      await tap(p.getByRole('button',{name:'همهٔ اشخاص'}));
      await p.getByRole('button',{name:/رضا محمدی/}).waitFor();
    }
  }
  await open();
}
await tap(p.locator('.nav button[title="تنظیمات"]'));
await p.locator('.sheet').waitFor();
await measure('settings','.sheet');
if(width===390||width===961){
  await tap(p.locator('.mode-seg [data-k=system]'));
  await p.emulateMedia({colorScheme:theme==='dark'?'light':'dark'});
  assert.notEqual(await scheme(),theme);
  await p.emulateMedia({colorScheme:theme});
  assert.equal(await scheme(),theme);
  await tap(p.locator('.hue-card[data-k=gold]'));
  await tap(p.locator('.hue-card[data-k=green]'));
  assert.equal(await p.evaluate(()=>localStorage.getItem('hue')),'green');
}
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
