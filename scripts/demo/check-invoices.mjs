// Real project UI, temporary demo data only.
import {chromium} from 'playwright-core';
import assert from 'node:assert/strict';

const browser=await chromium.launch({channel:'chrome'});
try{
  for(const width of [1350,390,320]){
    const p=await browser.newPage({viewport:{width,height:844},isMobile:width<600,hasTouch:width<600,colorScheme:width===390?'dark':'light'});
    p.setDefaultTimeout(5000);
    const errors=[];
    p.on('pageerror',e=>errors.push(e.message));
    const button=name=>p.getByRole('button',{name});
    const tab=name=>p.getByRole('tab',{name});
    async function shot(name){
      await p.evaluate(()=>document.fonts.ready);
      assert(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));
      if(process.env.QA_SHOTS)await p.screenshot({path:process.env.QA_SHOTS+'/invoices-'+width+'-'+name+'.png'});
    }
    async function pick(field,label){
      await p.locator('[data-field="'+field+'"] button.dd-btn').click();
      await p.getByRole('option',{name:label}).first().click();
    }
    try{
      await p.goto('http://127.0.0.1:3012/invoices');
      await button(/فاکتور خرید جدید/).click();
      await p.locator('[name=invoice_no]').fill('1001');
      await pick('party',/رضا محمدی.*فروش مصالح/);
      await pick('product-0',/سیمان سفید/);
      await p.getByLabel(/مقدار/).fill('۱٫۵');
      await p.getByLabel(/بهای واحد/).fill('۱۰۰');
      await button(/افزودن ردیف/).click();
      await button(/کالای جدید/).last().click();
      const modal=p.getByRole('dialog',{name:'کالای جدید'});
      await modal.getByLabel('نام کالا').fill('چسب کاشی');
      await modal.locator('[name=unit]').fill('کیلوگرم');
      const bytes=await (await p.request.get('http://127.0.0.1:3012/samples/payment.png')).body();
      await modal.locator('input[type=file]').setInputFiles({name:'fixture.png',mimeType:'image/png',buffer:bytes});
      await modal.locator('img').waitFor();
      await modal.getByRole('button',{name:'ذخیره کالا'}).click();
      await modal.waitFor({state:'detached'});
      await p.getByLabel(/مقدار/).last().fill('۲');
      await p.getByLabel(/بهای واحد/).last().fill('۷۵');
      await p.getByText('جمع فاکتور · ۳۰۰ ریال').waitFor();
      await shot('edit');
      await button(/^ثبت فاکتور$/).click();
      await p.getByText(/شماره فاکتور تکراری/).waitFor();
      await p.locator('[name=invoice_no]').fill('3010');
      await button(/^ثبت فاکتور$/).click();
      await p.locator('summary').filter({hasText:'۳۰۱۰'}).click();
      await p.getByText(/چسب کاشی/).first().waitFor();
      await shot('saved');
      async function navigate(name){
        if(width<600)await button(/^بیشتر$/).click();
        await p.locator('button[title="'+name+'"]').click();
      }
      assert.equal(await tab('کالاها').count(),0);
      await navigate('کالاها');
      await p.waitForURL('**/products');
      await p.getByText(/چسب-کاشی/).waitFor();
      await button(/ویرایش/).first().waitFor();
      await p.waitForTimeout(500);
      await shot('products');
      await button(/کالای جدید/).click();
      await modal.getByLabel('نام کالا').fill('آجر نسوز');
      await modal.locator('[name=unit]').fill('عدد');
      await modal.getByRole('button',{name:'ذخیره کالا'}).click();
      await modal.waitFor({state:'detached'});
      await p.getByText('آجر-نسوز').waitFor();
      await navigate('فاکتورها');
      await p.waitForURL('**/invoices');
      await tab('فاکتور فروش').click();
      await button(/فاکتور فروش جدید/).click();
      await p.locator('[name=invoice_no]').fill('404');
      await pick('party',/مریم/);
      await pick('product-0',/آجر نسوز/);
      await pick('product-0',/چسب کاشی/);
      await p.getByLabel(/بهای واحد/).fill('۲۰۰');
      await button(/^ثبت فاکتور$/).click();
      await p.locator('summary').filter({hasText:'۴۰۴'}).waitFor();
      assert.deepEqual(errors,[]);
      console.log('Invoice demo passed',width);
    }catch(e){console.log(errors,(await p.locator('body').innerText()).slice(-520));throw e}
    finally{await p.close()}
  }
}finally{await browser.close()}
