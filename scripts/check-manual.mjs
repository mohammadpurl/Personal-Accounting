// Run against a local build, with the same NEXT_PUBLIC_SUPABASE_URL as that build.
// Chrome executes the real app. Session, inbox data and all backend responses are simulated.
import {strict as assert} from 'node:assert';
import {chromium} from 'playwright-core';

const origin='http://localhost:'+(process.env.TEST_PORT||34827);
const backend=new URL(process.env.NEXT_PUBLIC_SUPABASE_URL);
const key='sb-'+backend.hostname.split('.')[0]+'-auth-token';
const user={id:crypto.randomUUID(),email:'qa@example.test',aud:'authenticated',role:'authenticated',app_metadata:{},user_metadata:{}};
const exp=Math.floor(Date.now()/1000)+3600;
const enc=o=>Buffer.from(JSON.stringify(o)).toString('base64url');
const session={access_token:[enc({alg:'HS256',typ:'JWT'}),enc({sub:user.id,exp,role:user.role}),'cWE'].join('.'),
  token_type:'bearer',expires_in:3600,expires_at:exp,refresh_token:'fixture-only',user};

async function check(browser,width,height,mobile){
  const p=await browser.newPage({viewport:{width,height},isMobile:mobile,hasTouch:mobile,serviceWorkers:'block',reducedMotion:'reduce'});
  p.setDefaultTimeout(8000);
  const errors=[],attempts=[];
  p.on('pageerror',e=>errors.push(e.message));
  const [ledger,id,person,bank,file,draft]=Array.from({length:6},()=>crypto.randomUUID());
  const item={id,revision:'a',channel:'web',status:'ready',date:new Date().toISOString(),text:'رسید آزمایشی',
    files:[{id:file,kind:'image',duplicate:false}],cards:[]};
  const project='دفتر آزمایشی';
  let confirmed,modeError=!mobile,enabled=!mobile,uploaded=false;
  await p.addInitScript(([key,s])=>localStorage.setItem(key,JSON.stringify(s)),[key,session]);
  await p.route('**/*',async route=>{
    const req=route.request(),url=new URL(req.url());
    if(url.origin===origin&&!url.pathname.startsWith('/api/'))return route.continue();
    if(url.origin===origin&&url.pathname==='/api/project-ai'&&req.method()==='GET')
      return route.fulfill({json:{billing:'platform',configured:true,model:'gpt-5.4-mini',invalid:false}});
    if(url.origin===origin&&url.pathname==='/api/records'){
      const form=await new Response(req.postDataBuffer(),{headers:{'content-type':req.headers()['content-type']}}).formData();
      if(enabled||form.get('ai')!=='false'||form.get('ledger')!==ledger||form.get('text')!==item.text||
        form.get('files')?.name!=='fixture.png')errors.push('invalid manual submission');
      uploaded=true;
      confirmed=undefined;
      return route.fulfill({json:{id}});
    }
    if(url.origin!==backend.origin){
      if(url.pathname.startsWith('/api/')||url.hostname.endsWith('openai.com'))errors.push(url.pathname);
      return route.abort();
    }
    const path=url.pathname.split('/').pop();
    const body=req.method()==='POST'?req.postDataJSON():{};
    if(path==='products')return route.fulfill({json:req.method()==='POST'?{...body,id:'new-brick'}:[{id:'brick',name:'آجر',unit:'عدد',slug:'brick'}]});
    if(path==='dossier'&&body.p_request.action==='file'){
      assert.equal(body.p_request.id,file);
      return route.fulfill({json:ledger+'/inbox/preview.png'});
    }
    if(path==='preview.png')return route.fulfill({contentType:'image/png',body:Buffer.from(
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=','base64')});
    if(path==='project_ai'){
      if(modeError)return route.fulfill({status:400,json:{message:'fixture'}});
      if(body.p_ledger!==ledger||body.p_enabled===true)errors.push('unexpected AI mode request');
      if(body.p_enabled===false)enabled=false;
      return route.fulfill({json:enabled});
    }
    if(path==='manual_draft'){
      attempts.push(body);
      if(attempts.length===1)return route.fulfill({status:400,json:{message:'fixture'}});
      item.cards=[{id:draft,kind:body.p_kind,fields:{occurred_on:'2026-12-25',description:item.text,manual_entry:true},guess_reason:{}}];
      item.revision='b';
      return route.fulfill({json:draft});
    }
    if(path==='manual_purchase'){
      if(body.p_ledger!==ledger||body.p_id!==id)errors.push('wrong invoice');
      item.cards=[{id:draft,kind:'document',fields:{manual_entry:true,category_code:'purchase',line_items:[]},guess_reason:{}}];
      item.revision='c';
      return route.fulfill({json:draft});
    }
    if(path==='dossier'&&body.p_request.action==='confirm'){
      confirmed=body.p_request;
      return route.fulfill({json:{ok:true}});
    }
    const data={ledgers:[{id:ledger,name:project}],user,inbox_items:[],
      dossier:{project,people:[{id:person,name:'مشتری نمونه'}],accounts:[{id:bank,name:'حساب نمونه'}],
        entries:[],stages:[],items:uploaded&&!confirmed?[item]:[]}};
    return route.fulfill({json:data[path]??[],headers:{'content-range':'0-0/1','access-control-expose-headers':'Content-Range'}});
  });
  const click=loc=>mobile?loc.tap():loc.click();
  const pick=async (button,value)=>{
    await click(button);
    await click(p.locator('[role=option][data-value="'+value+'"]:visible'));
  };
  const checkLayout=async()=>{
    await p.evaluate(()=>document.fonts.ready);
    assert(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),'Horizontal overflow');
  };
  try{
    await p.goto(origin+'/inbox',{timeout:60000});
    await click(p.getByRole('button',{name:'ارسال پیام و تنظیمات'}));
    if(!mobile){
      const alert=p.getByRole('alert').filter({hasText:'وضعیت پردازش'});
      await alert.waitFor({timeout:20000});
      assert(await p.getByRole('button',{name:'ارسال برای بررسی'}).isDisabled());
      modeError=false;
      await click(alert.getByRole('button'));
      await click(p.getByRole('button',{name:'خاموش کردن هوش مصنوعی'}));
    }
    const save=p.getByRole('button',{name:'ذخیره برای ثبت دستی'});
    await save.waitFor();
    await p.locator('textarea[name=text]').fill(item.text);
    await p.locator('input[name=files]').setInputFiles({name:'fixture.png',mimeType:'image/png',buffer:Buffer.from('fixture')});
    if(mobile)await click(p.getByRole('button',{name:'رسید دریافت وجه'}));
    await click(mobile?p.getByRole('button',{name:'ذخیره و تکمیل اطلاعات'}):save);
    const article=p.locator('article').filter({hasText:item.text});
    const create=article.getByRole('button',{name:/ساخت پیش‌نویس/});
    await create.waitFor();
    await checkLayout();
    if(!mobile){
      await pick(article.locator('button[aria-haspopup=listbox]'),'receipt');
      await click(create);
    }
    await p.getByText(/عملیات انجام نشد|خطا در ساخت/).first().waitFor();
    await click(create);
    const edit=article.getByRole('button',{name:/ویرایش/});
    const amount=article.locator('input[name="'+draft+'amount_rial"]');
    await edit.or(amount).first().waitFor();
    if(!await amount.isVisible())await click(edit);
    const image=article.getByRole('img',{name:/تصویر پیوست/});
    await image.waitFor();
    await image.evaluate(node=>node.decode());
    await click(image);
    await p.getByRole('button',{name:'بستن تصویر'}).click();
    assert(!enabled&&uploaded);
    assert.deepEqual(attempts,Array(2).fill({p_ledger:ledger,p_id:id,p_kind:'receipt'}));
    await checkLayout();
    await pick(article.locator('[data-field=person] button'),person);
    await pick(article.locator('[data-field="'+draft+'account_id"] button'),bank);
    await amount.fill('۱۲۳٬۴۵۶');
    await article.locator('input[name="'+draft+'tracking_no"]').fill('۰۰۱۲۳');
    await article.locator('input[name="'+draft+'bank"]').fill('بانک نمونه');
    await article.locator('input[name="'+draft+'bank_number"]').fill('۰۰۰۱۲۳۴');
    await checkLayout();
    await click(article.getByRole('button',{name:'تأیید و ثبت'}));
    await article.waitFor({state:'detached'});
    assert.equal(confirmed.id,id);
    assert.deepEqual(confirmed.people,[person]);
    assert.equal(confirmed.edits[draft].amount_rial,'123456');
    assert.equal(confirmed.edits[draft].tracking_no,'00123');
    assert.equal(confirmed.edits[draft].bank,'بانک نمونه');
    assert.equal(confirmed.edits[draft].bank_number,'0001234');
    assert.equal(confirmed.edits[draft].account_id,bank);
    assert.deepEqual(confirmed.files[draft],[file]);
    await click(p.getByRole('button',{name:'ارسال پیام و تنظیمات'}));
    await p.locator('textarea[name=text]').fill(item.text);
    await p.locator('input[name=files]').setInputFiles({name:'fixture.png',mimeType:'image/png',buffer:Buffer.from('fixture')});
    await click(p.getByRole('button',{name:'فاکتور خرید',exact:true}));
    await click(p.getByRole('button',{name:'ذخیره و تکمیل اطلاعات'}));
    await article.locator('input[name="'+draft+'title"]').fill('خرید مصالح');
    await pick(article.locator('[data-field=person] button'),person);
    await click(article.getByRole('button',{name:'افزودن ردیف'}));
    if(mobile){
      await click(article.getByRole('button',{name:/کالای جدید/}));
      const modal=p.getByRole('dialog',{name:'کالای جدید'});
      await modal.getByLabel('نام کالا').fill('آجر');
      await modal.locator('[name=unit]').fill('عدد');
      await click(modal.getByRole('button',{name:'ذخیره کالا'}));
      await modal.waitFor({state:'detached'});
    }else await pick(article.locator('[data-field="'+draft+'-product-0"] button'),'brick');
    const fields=article.locator('fieldset fieldset input:not(.control-proxy)');
    assert.equal(await fields.nth(0).inputValue(),'آجر');
    assert.equal(await fields.nth(2).inputValue(),'عدد');
    for(const [i,value] of [[1,'۲'],[3,'۱۰۰'],[4,'۲۰۰']])await fields.nth(i).fill(value);
    await article.locator('input[name="'+draft+'total"]').fill('۲۰۰');
    await checkLayout();
    await click(article.getByRole('button',{name:'تأیید و ثبت'}));
    await article.waitFor({state:'detached'});
    assert.equal(confirmed.edits[draft].category_code,'purchase');
    assert.equal(confirmed.edits[draft].line_items[0].line_total_rial,'200');
    assert.deepEqual(confirmed.files[draft],[file]);
    assert.deepEqual(errors,[]);
    console.log(width+'px: manual receipt, retry, invoice, attachment, confirmation passed (simulated API)');
  }finally{
    await p.close();
  }
}

const browser=await chromium.launch({channel:'chrome',headless:true});
try{
  await check(browser,1366,900,false);
  await check(browser,390,844,true);
}finally{
  await browser.close();
}
