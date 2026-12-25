// Headless Chrome against a local web server. All API responses and credentials are fixtures.
import {strict as assert} from 'node:assert';
import {chromium} from 'playwright-core';

const origin='http://127.0.0.1:'+(process.env.TEST_PORT||34827);
const backend=new URL(process.env.NEXT_PUBLIC_SUPABASE_URL);
const key='sb-'+backend.hostname.split('.')[0]+'-auth-token';
const user={id:crypto.randomUUID(),email:'qa@example.test',aud:'authenticated',role:'authenticated',app_metadata:{},user_metadata:{}};
const exp=Math.floor(Date.now()/1000)+3600;
const enc=o=>Buffer.from(JSON.stringify(o)).toString('base64url');
const session={access_token:[enc({alg:'HS256',typ:'JWT'}),enc({sub:user.id,exp,role:user.role}),'cWE'].join('.'),
  token_type:'bearer',expires_in:3600,expires_at:exp,refresh_token:'fixture-only',user};

async function check(browser,width,height,mobile){
  const p=await browser.newPage({viewport:{width,height},isMobile:mobile,hasTouch:mobile,serviceWorkers:'block',reducedMotion:'reduce'});
  p.setDefaultTimeout(12000);
  const ledger=crypto.randomUUID(),project='پروژهٔ تست',token='sk-fixture-'+crypto.randomUUID();
  const defaults={configured:true,billing:'platform',model:'gpt-5.4-mini',invalid:false};
  let saved=defaults,readFailure=!mobile;
  const errors=[],writes=[];
  p.on('pageerror',e=>errors.push(e.message));
  p.on('console',msg=>{if(msg.text().includes(token))errors.push('credential in console')});
  await p.addInitScript(([k,s])=>localStorage.setItem(k,JSON.stringify(s)),[key,session]);
  await p.route('**/*',async route=>{
    const req=route.request(),url=new URL(req.url());
    const settings=url.origin===origin&&url.pathname==='/api/project-ai';
    if(req.url().includes(token)||(!settings&&req.postData()?.includes(token)))errors.push('credential leak');
    if(settings){
      if(url.searchParams.get('ledger')!==ledger||req.headers().authorization!=='Bearer '+session.access_token)
        errors.push('missing ledger or authentication');
      if(req.method()==='GET'){
        if(readFailure)return route.fulfill({status:503,json:{error:'خطای آزمایشی خواندن'}});
      }else if(req.method()==='PUT'){
        writes.push('PUT');
        const body=req.postDataJSON();
        if(body.token!==token||body.model!=='gpt-6-astra')errors.push('unexpected credential or model');
        if(writes.length===1)return route.fulfill({status:422,json:{error:'خطای آزمایشی اعتبارسنجی'}});
        saved={...defaults,model:body.model,billing:'personal'};
      }else if(req.method()==='DELETE'){
        writes.push('DELETE');
        saved=defaults;
      }else errors.push('unexpected settings action');
      return route.fulfill({json:saved});
    }
    if(url.origin===origin&&!url.pathname.startsWith('/api/'))return route.continue();
    if(url.origin!==backend.origin){
      if(url.pathname.startsWith('/api/')||url.hostname.endsWith('openai.com'))errors.push(url.pathname);
      return route.abort();
    }
    const path=url.pathname.split('/').pop();
    if(path==='project_ai'&&req.postDataJSON().p_enabled!==undefined)errors.push('AI mode changed by settings');
    const data={ledgers:[{id:ledger,name:project}],user,inbox_items:[],project_ai:false,
      dossier:{project,people:[],accounts:[],entries:[],stages:[],items:[]}};
    return route.fulfill({json:data[path]??[],headers:{'content-range':'0-0/1','access-control-expose-headers':'Content-Range'}});
  });
  const click=locator=>mobile?locator.tap():locator.click();
  const panel=p.locator('details').filter({has:p.locator('summary').filter({hasText:/تنظیمات پروژه/})});
  const button=name=>panel.getByRole('button',{name});
  const secret=panel.locator('input[name=token]');
  const checkPrivacy=async()=>{
    assert.equal(await secret.getAttribute('type'),'password');
    assert(!await p.evaluate(value=>[document.body.innerText,document.body.innerHTML,JSON.stringify(localStorage),JSON.stringify(sessionStorage)].some(s=>s.includes(value)),token));
    await p.evaluate(()=>document.fonts.ready);
    assert(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),'Horizontal overflow');
  };
  try{
    await p.goto(origin+'/inbox',{timeout:60000,waitUntil:'domcontentloaded'});
    await click(p.getByRole('button',{name:'ارسال پیام و تنظیمات'}));
    await click(panel.locator('summary'));
    if(readFailure){
      await panel.getByText('خطای آزمایشی خواندن',{exact:false}).first().waitFor();
      readFailure=false;
      await click(button(/تازه‌سازی وضعیت/));
    }
    await secret.waitFor();
    assert((await panel.innerText()).includes('gpt-5.4-mini'));
    await click(panel.locator('button[aria-haspopup=listbox]'));
    await click(p.locator('[role=option][data-value="custom"]:visible'));
    await panel.locator('input[name=model]').fill('gpt-6-astra');
    await secret.fill(token);
    await checkPrivacy();
    const submit=panel.locator('button[type=submit]');
    await click(submit);
    assert.deepEqual(writes,[]);
    await click(panel.getByRole('checkbox'));
    await click(submit);
    await panel.getByText('خطای آزمایشی اعتبارسنجی',{exact:false}).first().waitFor();
    await checkPrivacy();
    if(!await secret.inputValue())await secret.fill(token);
    await click(submit);
    await panel.getByText(/کلید ذخیره شد/).waitFor();
    assert.equal(await secret.inputValue(),'');
    assert((await panel.innerText()).includes('gpt-6-astra'));
    await checkPrivacy();
    await click(button(/حذف کلید/));
    await click(button('انصراف'));
    assert.deepEqual(writes,['PUT','PUT']);
    await click(button(/حذف کلید/));
    await click(button(/حذف و بازگشت/));
    await panel.getByText(/کلید حذف شد/).waitFor();
    assert((await panel.innerText()).includes('gpt-5.4-mini'));
    assert.deepEqual(writes,['PUT','PUT','DELETE']);
    await checkPrivacy();
    assert.deepEqual(errors,[]);
    console.log(width+'px project model settings passed (simulated API)');
  }finally{await p.close()}
}
const browser=await chromium.launch({channel:'chrome',headless:true});
try{
  await check(browser,1366,900,false);
  await check(browser,390,844,true);
}finally{await browser.close()}
