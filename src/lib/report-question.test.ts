import {expect,it,vi} from 'vitest';
import {askReport,parseQuestion} from './report-question';
import {handleDossier,type Dossier,type Work} from './dossier';
import {handleUpdate,type Core} from './bots/conversation';
import {todayTehran,formatJalali} from './jalali';
import {extractWithOpenAI} from './ai/providers';

const people=[{name:'علی کریمی',id:'abcdef01'},{name:'احمد',id:'12345678'}];
const today='2026-03-21';
const stage='هزینهٔ اسکلت چقدر شد و چقدر از بودجه مانده؟';
const tasks='کدام کارهای علی بیشتر از سه روز عقب افتاده؟';
const checks='تا هفت روز دیگه چه چک‌هایی دارم؟';
const stock='موجودی سیمان چقدره؟';
const balance='مانده حساب احمد چقدره؟';
const pay='بدهی علی را پرداخت کن';
const task={id:'1',title:'بازدید',person:people[0].id,due:'2026-03-17',late:true,done:false};
const progress={id:'abcdef02',name:'اسکلت',pct:25,spent:'115000000',budget:'100000000'};
const cheque={person:people[0].id,amount:'100',direction:'issued',date:today};
const w:Work={today,progress:[progress],tasks:[task,{...task,due:'2026-03-18',title:'سه روز'},{...task,done:true,title:'بسته'}],
  due:[cheque,{...cheque,date:'2026-03-20',direction:'received'},{...cheque,date:'2026-03-28',amount:'9007199254740993'},
    {...cheque,date:'2026-03-29',amount:'888'}],
  balances:[{person:people[1].id,amount:'-120'}],
  stock:[{material:'سیمان',measure:'کیلو',qty:'5.5'},{material:'سیمان',measure:'پاکت',qty:'-2'},{material:'گچ',measure:'پاکت',qty:'4'}]};
function reader(work=w,persons=people){
  return vi.fn(async(request:object)=>{
    const {topic}=request as {topic:string};
    expect(request).toEqual({action:'report',topic});
    return {project:'پروژه',people:persons,work:{...work,topic}} as Dossier;
  });
}

it('uses exact rial arithmetic including missing and zero budgets',async()=>{
  expect((await askReport(stage,reader())).text).toContain('اضافه‌هزینه ۱۵٬۰۰۰٬۰۰۰ ریال');
  for(const [budget,label] of [[null,'بودجه تعیین نشده'],['0','اضافه‌هزینه ۱۱۵٬۰۰۰٬۰۰۰'],['115000001','مانده ۱ ریال']] as const){
    expect((await askReport(stage,reader({...w,progress:[{...progress,budget}]}))).text).toContain(label);
  }
  expect((await askReport('هزینه ناشناس',reader())).text).not.toContain('اسکلت');
  expect((await askReport(stage,reader({...w,progress:[progress,{...progress,id:'bbbbbbbb'}]}))).choices).toHaveLength(2);
});
it('groups pending cheques through day seven with exact large totals and Jalali cutoff',async()=>{
  const a=await askReport(checks,reader());
  expect(a.rows).toHaveLength(3);
  expect(a.text).toContain('دریافتی ۱ فقره، ۱۰۰ ریال');
  expect(a.text).toContain('امروز · صادره ۱ فقره، ۱۰۰ ریال');
  expect(a.text).toContain('آینده · صادره ۱ فقره، ۹٬۰۰۷٬۱۹۹٬۲۵۴٬۷۴۰٬۹۹۳ ریال');
  expect(a.text).toContain(formatJalali('2026-03-28'));
  expect((await askReport('چک تا ۱۴۰۵/۱/۱',reader())).rows).toHaveLength(2);
  expect((await askReport('چک تا ۱۴۰۵/۱۲/۳۱',reader())).text).toContain('معتبر نیست');
  expect((await askReport('چک تا 8 روز',reader())).rows).toBeUndefined();
  expect(todayTehran(new Date('2026-03-20T20:29:59Z'))).toBe('2026-03-20');
  expect(todayTehran(new Date('2026-03-20T20:30:00Z'))).toBe(today);
});
it('filters open tasks strictly and resolves only scoped choices',async()=>{
  for(const q of [tasks,'كارهاي علي بيشتر از ۳ روز عقب‌افتاده','وظایف علی بیش از 3 روز تاخیر']){
    const a=await askReport(q,reader());
    expect(a.text).toContain('بازدید · علی کریمی · موعد');
    expect(a.text).toContain('۴ روز تأخیر');
    expect(a.text).not.toMatch(/بسته|سه روز/);
  }
  const call=reader(w,[...people,{name:'علی کریمی',id:'abcdef09'}]);
  const a=await askReport(tasks,call);
  expect(a.choices).toHaveLength(2);
  expect(a.text).not.toContain('بازدید');
  expect((await askReport(a.choices![0].query,call)).text).toContain('بازدید');
  expect((await askReport('کارهای حمید',call)).text).not.toContain('بازدید');
});
it('keeps units distinct and does not claim warehouse certainty',async()=>{
  const a=await askReport(stock,reader());
  expect(a.text).toContain('۵.۵\u2069 کیلو');
  expect(a.text).toContain('۲\u2069 پاکت');
  expect(a.text).not.toContain('گچ');
  expect(a.text).toContain('موجودی قطعی انبار نیست');
  expect((await askReport('موجودی شن',reader())).sources).toHaveLength(0);
});
it('distinguishes direction, zero, missing and failures',async()=>{
  for(const [amount,label] of [['-120','پیش‌پرداخت'],['120','بدهی پروژه'],['0','تسویه ۰ ریال']]){
    expect((await askReport(balance,reader({...w,balances:[{person:people[1].id,amount}]}))).text).toContain(label);
  }
  expect((await askReport(balance,reader({...w,balances:[]}))).text).toContain('سابقه‌ای');
  expect((await askReport(balance,async()=>{throw {code:'42501'}})).text).toContain('دسترسی');
  expect((await askReport(balance,async()=>{throw Error('secret')})).text).toContain('دریافت گزارش');
});
it('declines action and forecast, never calls an unavailable or malformed model',async()=>{
  const call=reader();
  expect((await askReport('ماه آینده برای چک‌ها کسری داریم؟',call)).text).toContain('همهٔ تعهدات');
  expect((await askReport(pay,call)).text).toContain('پرداختی ثبت نشده');
  expect(call.mock.calls).toEqual([[{action:'report',topic:'notice'}],[{action:'report',topic:'notice'}]]);
  const parse=vi.fn().mockRejectedValueOnce(Error('offline')).mockResolvedValueOnce({output_parsed:null});
  const client={responses:{parse}} as unknown as Parameters<typeof extractWithOpenAI>[0];
  const extract=()=>extractWithOpenAI(client,{text:'test',context:{today,people:[],stages:[],accounts:[]}});
  await expect(extract()).rejects.toThrow('offline');
  expect((await askReport(stage,call)).text).toContain('اضافه‌هزینه');
  await expect(extract()).rejects.toThrow('no records');
  expect((await askReport(checks,call)).rows).toHaveLength(3);
  expect(parse).toHaveBeenCalledTimes(2);
  const invalid=vi.fn(async()=>({action:'toggle'} as unknown as Dossier));
  expect((await askReport(stage,invalid)).error).toBe(true);
  expect(invalid).toHaveBeenCalledOnce();
});
it('keeps /ask private and never ingests commands, including addressed commands',async()=>{
  const send=vi.fn(),call=reader();
  const core:Core={linked:async()=>true,link:vi.fn(),ingest:vi.fn(),dossier:(_,req)=>call(req)};
  for(const [type,id] of [['group',-1],['private',8],['private',7]] as const)
    await handleUpdate({update_id:1,message:{message_id:2,chat:{type,id},from:{id:7},text:'/ask@bot '+pay}},
      {send,download:vi.fn(),getUpdates:vi.fn()},core,new Map());
  expect(call).toHaveBeenCalledOnce();
  expect(send).toHaveBeenCalledWith('7',expect.stringContaining('پرداختی ثبت نشده'));
  expect(core.ingest).not.toHaveBeenCalled();
});
it('matches web and bot and summarizes long lists only after complete totals',async()=>{
  for(const q of [stage,tasks,checks,balance,stock,pay]){
    const send=vi.fn();
    await handleDossier('/ask '+q,reader(),send);
    expect(send.mock.calls[0][0]).toContain((await askReport(q,reader())).text);
  }
  const send=vi.fn();
  await handleDossier('/ask '+checks,reader({...w,due:Array(300).fill(cheque)}),send);
  expect(send.mock.calls[0][0]).toContain('۳۰۰ فقره، ۳۰٬۰۰۰ ریال');
  expect(send.mock.calls[0][0]).toContain('فهرست کامل');
  expect(send.mock.calls[0][0].length).toBeLessThan(3500);
  expect(parseQuestion('هزینهٔ اسكلت').topic).toBe('progress');
});

it('preserves compound names and interprets or rejects explicit periods',async()=>{
  for(const [q,topic,term] of [
    ['بودجهٔ مرحلهٔ خرید مصالح چقدره؟','progress','خرید مصالح'],
    ['هزینهٔ مرحلهٔ کارهای اداری','progress','کارهای اداری'],
    ['هزینه طراحی و اجرا','progress','طراحی و اجرا'],
    ['کارهای بازاری','tasks','بازاری'],
    ['مانده حساب کسری رو نشون بده','balances','کسری'],
    ['موجودی قلم ۱.۵','stock','قلم 1.5']
  ])expect(parseQuestion(q)).toMatchObject({topic,term});
  expect((await askReport('چک‌های امروز و فردا',reader())).text).toContain('یک بازه');
  expect((await askReport('چک‌های معوق و امروز',reader())).text).toContain('یک بازه');
  expect((await askReport('چک‌های فردا',reader())).rows).toHaveLength(0);
  expect((await askReport('چک‌های معوق',reader())).rows).toHaveLength(1);
  expect((await askReport('چک‌های صادره و دریافتی',reader())).rows).toHaveLength(3);
});
