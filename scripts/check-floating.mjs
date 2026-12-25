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
  const p=await browser.newPage({viewport:{width,height},isMobile:mobile,hasTouch:mobile,serviceWorkers:'block',reducedMotion:width===320?'reduce':'no-preference'});
  p.setDefaultTimeout(8000);
  const errors=[],attempts=[];
  p.on('pageerror',e=>errors.push(e.message));
  const [ledger,id,person,bank,file,draft]=Array.from({length:6},()=>crypto.randomUUID());
  const item={id,revision:'a',channel:'web',status:'ready',date:new Date().toISOString(),text:'رسید آزمایشی',
    files:[{id:file,kind:'image',duplicate:false}],cards:[]};
  const followup={...item,id:crypto.randomUUID(),text:'پیام دوم بدون انتظار',files:[]};
  const project='دفتر آزمایشی';
  const png=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=','base64');
  const confirmations=[],drafts=[],rejections=[];
  let enabled=false,uploaded=false,polls=0;
  await p.addInitScript(([key,s])=>localStorage.setItem(key,JSON.stringify(s)),[key,session]);
  await p.route('**/*',async route=>{
    const req=route.request(),url=new URL(req.url());
    if(url.origin===origin&&!url.pathname.startsWith('/api/'))return route.continue();
    if(url.origin===origin&&url.pathname==='/api/project-ai'&&req.method()==='GET')
      return route.fulfill({json:{billing:'platform',configured:true,model:'gpt-5.4-mini',invalid:false}});
    if(url.origin===origin&&url.pathname==='/api/records'){
      const form=await new Response(req.postDataBuffer(),{headers:{'content-type':req.headers()['content-type']}}).formData();
      attempts.push(form);
      if(attempts.length===1)return route.fulfill({status:503,json:{}});
      if(form.get('text')===followup.text)return route.fulfill({json:{id:followup.id}});
      uploaded=true;
      return route.fulfill({json:{id:item.id}});
    }
    if(url.origin!==backend.origin){
      if(url.pathname.startsWith('/api/')||url.hostname.endsWith('openai.com'))errors.push(url.pathname);
      return route.abort();
    }
    const path=url.pathname.split('/').pop();
    const body=req.method()==='POST'?req.postDataJSON():{};
    if(path==='dossier'&&body.p_request.action==='file')
      return route.fulfill({json:ledger+'/inbox/preview.png'});
    if(path==='preview.png')return route.fulfill({contentType:'image/png',body:png});
    if(path==='project_ai')return route.fulfill({json:enabled});
    if(path==='manual_draft'){
      drafts.push(body);
      item.cards=[{id:draft,kind:body.p_kind,fields:{occurred_on:'2026-12-25',description:item.text,manual_entry:true},guess_reason:{}}];
      item.revision='b';
      return route.fulfill({json:draft});
    }
    if(path==='dossier'&&body.p_request.action==='confirm'){
      confirmations.push(body.p_request);
      uploaded=false;
      return route.fulfill({json:{ok:true}});
    }
    if(path==='edit_proposal'&&body.p_request.action==='reject'){
      rejections.push(body.p_request);
      uploaded=false;
      return route.fulfill({json:{ok:true}});
    }
    if(path==='dossier'&&body.p_request.action==='messages'&&body.p_request.item_id===item.id&&enabled&&uploaded&&++polls===2){
      item.status='ready';
      item.revision='d';
      item.cards=[{id:crypto.randomUUID(),kind:'payment',fields:{amount_rial:'450000',account_id:bank,person_id:person,
        occurred_on:'2026-12-01',description:'نمونه پرداخت'},guess_reason:{}}];
    }
    const data={ledgers:[{id:ledger,name:project}],user,inbox_items:[],account_balances:[{balance_rial:'880000'}],
      transactions:[{id,amount_rial:confirmations.length?'123456':'10000',occurred_on:'2026-11-02',description:confirmations.length?'رسید تأییدشده':'دریافت از مشتری'}],
      project_work:{tasks:[],progress:[],balances:[],stock:[],due:[]},
      dossier:{project,people:[{id:person,name:'مشتری نمونه'}],accounts:[{id:bank,name:'حساب نمونه'}],
        entries:[],stages:[],items:body.p_request?.item_id===followup.id?[followup]:uploaded?[item]:[]}};
    return route.fulfill({json:data[path]??[],headers:{'content-range':'0-0/1','access-control-expose-headers':'Content-Range'}});
  });
  const click=loc=>mobile?loc.tap():loc.click();
  const launch=p.getByRole('button',{name:'باز کردن دستیار دفتر پروژه'});
  const dialog=p.getByRole('dialog',{name:'دستیار دفتر پروژه'});
  const button=name=>dialog.getByRole('button',{name});
  const snapshot=name=>process.env.QA_SHOTS?p.screenshot({path:process.env.QA_SHOTS+'/float-'+width+'-'+name+'.png'}):undefined;
  const layout=async()=>{
    await p.evaluate(()=>document.fonts.ready);
    assert(await dialog.evaluate(node=>{
      const b=node.getBoundingClientRect();
      return b.left>=-1&&b.top>=-1&&b.bottom<=innerHeight+1&&b.right<=innerWidth+1&&node.scrollWidth<=node.clientWidth+1;
    }),'Assistant clipped or overflowing at '+width);
  };
  const pick=async(field,value)=>{
    await click(dialog.locator('[data-field="'+field+'"] button'));
    await click(p.locator('[role=option][data-value="'+value+'"]:visible'));
  };
  try{
    await p.goto(origin+'/',{timeout:60000});
    await launch.waitFor({timeout:20000});
    await p.locator('.home-columns').waitFor();
    assert.equal(await p.locator('.capture-top,.quick-entry').count(),0);
    assert.equal(await p.locator('.home-columns > section').count(),2);
    assert.equal(await p.locator('[data-assistant-launcher]').count(),1);
    if(mobile){
      const bounds=await launch.boundingBox();
      const more=await p.locator('.mobile-tabs button').last().boundingBox();
      assert(bounds.x+bounds.width<=more.x&&bounds.y>=more.y-3);
    }
    const motion=await launch.evaluate(node=>node.getAnimations({subtree:true}).map(a=>a.effect.getTiming().iterations));
    if(width===320)assert.equal(motion.length,0);
    else assert(motion.length>0&&motion.every(n=>n===1));
    if(process.env.QA_SHOTS){
      await p.evaluate(()=>document.fonts.ready);
      await p.waitForTimeout(800);
      await snapshot('dashboard');
    }
    await click(launch);
    const message=dialog.getByLabel('متن پیام');
    assert(await button('ارسال پیام').isDisabled());
    if(!mobile){
      await click(button('بزرگ کردن دستیار'));
      await layout();
      await click(button('اندازهٔ معمولی'));
    }
    await dialog.getByText(/ثبت دستی ·/).waitFor();
    await snapshot('compose');
    await message.fill(item.text);
    await dialog.getByLabel('پیوست پیام').setInputFiles({name:'fixture.png',mimeType:'image/png',buffer:png});
    await layout();
    await click(button('کوچک کردن دستیار'));
    const nav=p.locator(mobile?'.mobile-tabs':'#sidebar');
    await click(nav.getByRole('button',{name:/پیام‌ها/}));
    await p.waitForURL('**/inbox');
    await click(launch);
    assert.equal(await message.inputValue(),item.text);
    await click(button('کوچک کردن دستیار'));
    await click(nav.getByRole('button',{name:/داشبورد/}));
    await p.waitForURL(origin+'/');
    await click(launch);
    assert.equal(await message.inputValue(),item.text);
    await click(button('ارسال پیام'));
    await dialog.getByText(/خطا در دریافت پیام/).waitFor();
    await click(button('ارسال پیام'));
    const photo=dialog.getByRole('img',{name:/تصویر پیوست/});
    await photo.waitFor();
    await photo.evaluate(el=>el.decode());
    assert.equal(await dialog.getByText('fixture.png').count(),0);
    await click(button('انتخاب نوع و ثبت'));
    await click(button('رسید دریافت وجه'));
    assert.equal(attempts.length,2);
    assert(attempts[0].get('upload'));
    for(const form of attempts){
      assert.equal(form.get('ai'),'false');
      assert.equal(form.get('ledger'),ledger);
      assert.equal(form.get('upload'),attempts[0].get('upload'));
      assert.equal(form.get('text'),item.text);
      assert.equal(form.get('files')?.name,'fixture.png');
    }
    const amount=dialog.locator('input[name="'+draft+'amount_rial"]');
    const edit=button(/ویرایش/);
    await edit.or(amount).first().waitFor();
    if(!await amount.isVisible())await click(edit);
    assert.deepEqual(drafts,[{p_ledger:ledger,p_id:id,p_kind:'receipt'}]);
    await layout();
    await pick('person',person);
    await pick(draft+'account_id',bank);
    await amount.fill('۱۲۳٬۴۵۶');
    await snapshot('review');
    assert.equal(confirmations.length,0);
    await click(button('تأیید و ثبت'));
    await dialog.getByText('در مقصد انتخاب‌شده ثبت شد.').waitFor();
    await p.locator('.home-columns').getByText('رسید تأییدشده').waitFor({state:'attached'});
    assert.equal(confirmations.length,1);
    assert.equal(confirmations[0].id,id);
    assert.deepEqual(confirmations[0].people,[person]);
    assert.equal(confirmations[0].edits[draft].amount_rial,'123456');
    assert.equal(confirmations[0].edits[draft].account_id,bank);
    assert.deepEqual(confirmations[0].files[draft],[file]);
    assert.equal(await message.inputValue(),'');

    enabled=true;
    Object.assign(item,{id:crypto.randomUUID(),status:'queued',revision:'c',text:'',cards:[],
      files:[{id:crypto.randomUUID(),kind:'voice',duplicate:false}]});
    await p.reload();
    await click(launch);
    await dialog.evaluate(el=>Promise.all(el.getAnimations().map(a=>a.finished)));
    const mic=await button('ضبط ویس').boundingBox();
    await click(button('ضبط ویس'));
    await p.waitForFunction(()=>document.querySelector('[data-phase=live] time')?.textContent==='۰۰:۰۱');
    const stop=await button('توقف ضبط').boundingBox();
    assert(mic&&stop&&Math.abs(mic.x-stop.x)<1&&Math.abs(mic.y-stop.y)<1&&stop.width===44&&stop.height===44,JSON.stringify({mic,stop}));
    await snapshot('live');
    assert(await button('ارسال پیام').isDisabled());
    assert(await button('کوچک کردن دستیار').isDisabled());
    await click(button('توقف ضبط'));
    await button('پخش پیش‌نمایش').waitFor();
    await snapshot('preview');
    await click(button('پخش پیش‌نمایش'));
    await click(button('مکث پیش‌نمایش'));
    await click(button('حذف ویس'));
    assert(await button('ارسال پیام').isDisabled());
    await click(button('ضبط ویس'));
    await p.waitForFunction(()=>document.querySelector('[data-phase=live] time')?.textContent==='۰۰:۰۱');
    await click(button('توقف ضبط'));
    await button('پخش پیش‌نمایش').waitFor();
    await layout();
    await click(button('ارسال پیام'));
    await dialog.getByText('در حال بررسی پیام…').waitFor();
    await click(button('پخش ویس'));
    await p.waitForFunction(()=>document.querySelector('[data-turn] audio')?.currentTime>0);
    assert.equal(await message.inputValue(),'');
    assert(await button('ضبط ویس').isEnabled());
    await message.fill(followup.text);
    await click(button('ارسال پیام'));
    const second=dialog.locator('[data-turn="'+followup.id+'"]');
    await second.getByText(followup.text).waitFor();
    await message.fill('پیش‌نویس سوم');
    await button('بررسی پیشنهاد هوش مصنوعی').waitFor({timeout:20000});
    assert.equal(await message.inputValue(),'پیش‌نویس سوم');
    assert.equal(await dialog.locator('[data-turn]').count(),2);
    assert(await message.evaluate(el=>el.getBoundingClientRect().bottom<=innerHeight));
    await snapshot('conversation');
    await click(button('بررسی پیشنهاد هوش مصنوعی'));
    await button('تأیید و ثبت').waitFor({timeout:20000});
    await layout();
    assert(polls>=2);
    assert.equal(attempts.length,4);
    assert.equal(attempts[3].get('text'),followup.text);
    assert.equal(attempts[3].getAll('files').length,0);
    const voice=attempts[2];
    assert.equal(voice.get('ai'),'true');
    assert.equal(voice.get('ledger'),ledger);
    assert.notEqual(voice.get('upload'),attempts[0].get('upload'));
    assert.equal(voice.getAll('files').length,1);
    assert.match(voice.get('files').type,/^audio\//);
    assert(voice.get('files').size>1000);
    assert.equal(rejections.length,0);
    const remove=button('حذف پیش‌نویس');
    const confirm=p.getByRole('alertdialog',{name:'حذف پیش‌نویس؟'});
    await click(remove);
    await click(confirm.getByRole('button',{name:'انصراف'}));
    assert.equal(rejections.length,0);
    await click(remove);
    await click(confirm.getByRole('button',{name:'حذف پیش‌نویس'}));
    await dialog.getByText('پیش‌نویس از صف بررسی حذف شد.').waitFor();
    assert.equal(await message.inputValue(),'پیش‌نویس سوم');
    assert(await second.isVisible());
    assert.deepEqual(rejections,[{action:'reject',id:item.id,revision:item.revision}]);
    assert.equal(confirmations.length,1);
    assert.equal(drafts.length,1);
    assert.deepEqual(errors,[]);
    console.log('Passed floating assistant',width,height);
  }catch(e){
    console.error(width,errors,(await p.locator('body').innerText()).slice(-900));
    throw e;
  }finally{await p.close();}
}

const browser=await chromium.launch({channel:'chrome',args:['--use-fake-device-for-media-stream','--use-fake-ui-for-media-stream']});
try{
  await check(browser,1366,900,false);
  await check(browser,390,844,true);
  await check(browser,320,568,true);
}finally{await browser.close();}
