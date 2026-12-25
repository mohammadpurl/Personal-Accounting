'use client';
import {useEffect,useState} from 'react';
import type {SupabaseClient} from '@supabase/supabase-js';
import {Icon} from '@/components/ui';
import s from './records.module.css';

type Result={bot:null|{username:string;ledger:string;linked:boolean;updatedAt:string};configured:boolean;linkUrl?:string;error?:string};
type Props={db:SupabaseClient;ledger:string;projects?:{id:string;name:string}[];destination:string;run:(fn:()=>Promise<void>)=>void;say:(s:string)=>void};
async function api(db:SupabaseClient,method='GET',body?:object){
  const token=(await db.auth.getSession()).data.session?.access_token;
  const res=await fetch('/api/telegram-bot',{method,signal:AbortSignal.timeout(20000),cache:'no-store',headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},body:body?JSON.stringify(body):undefined}).catch(()=>null);
  const result:Result|null=await res?.json().catch(()=>null);
  if(!res||!result)throw Error('ارتباط با سرور برقرار نشد. دوباره تلاش کنید.');
  if(!res.ok)throw new Error(result.error||'خطا در ارتباط با ربات');
  return result;
}
export default function Bots({db,ledger,projects,destination,run,say}:Props){
  const [state,setState]=useState<Result>();
  const [error,setError]=useState('');
  const [busy,setBusy]=useState(false);
  const [link,setLink]=useState('');
  const [visible,show]=useState(false);
  const [disconnect,confirm]=useState(false);
  const [code,setCode]=useState('');
  useEffect(()=>{
    if(!code)return;
    const timer=setTimeout(()=>setCode(''),600000);
    return ()=>clearTimeout(timer)
  },[code]);
  const bot=state?.bot;
  useEffect(()=>{
    if(!link||!bot)return;
    const timer=setTimeout(()=>setLink(''),Math.max(0,Date.parse(bot.updatedAt)+600000-Date.now()));
    return ()=>clearTimeout(timer);
  },[link,bot]);
  useEffect(()=>{
    let active=true;
    api(db).then(data=>{if(active)setState(data)}).catch(e=>{if(active)setError(e.message)});
    return ()=>{active=false}
  },[db]);
  async function act(method:string,token?:string){
    setBusy(true);setError('');
    try{
      const data=await api(db,method,token?{token,ledger}:undefined);
      setState(data);confirm(false);show(false);
      setLink(old=>data.linkUrl||(!data.bot||data.bot.linked?'':old));
    }catch(e){setError(e instanceof Error?e.message:'اتصال انجام نشد.')}
    finally{setBusy(false)}
  }
  return <>
    <div className={s.heading}><div><p>ویس، تصویر قبض، فیش واریزی یا فایل PDF را در گفت‌وگوی خصوصی تلگرام یا بخش «پیام‌ها» بفرستید. فقط در صورت فعال بودن هوش مصنوعی پروژه، پیام برای تحلیل به OpenAI فرستاده می‌شود. ثبت مالی پس از تأیید شما انجام می‌شود.</p></div></div>
    <section className={`glass panel ${s.bot}`}>
      <div className={s.identity}><svg width="48" height="48" viewBox="0 0 48 48" aria-hidden="true"><circle cx="24" cy="24" r="24" fill="#259edb"/><path fill="white" d="M9 23 37 12Q39 11 38 15L33 36Q32 38 30 36L21 29Q20 28 22 26L32 17 17 27 9 25Q7 24 9 23Z"/></svg>
        <div><h2>تلگرام</h2><small>{bot?<bdi dir="ltr">@{bot.username}</bdi>:'ربات شخصی'}</small></div>
        {state&&<span role="status" className={s.tag}>{bot?.linked?'پیوند فعال':bot?'منتظر شروع در تلگرام':'متصل نشده'}</span>}
      </div>
      {error&&<strong role="alert">{error}</strong>}
      {!state&&(!error?<p>در حال بررسی اتصال…</p>:<button onClick={()=>act('GET')}>تلاش دوباره</button>)}
      {state&&!state.configured&&<strong>برای ذخیرهٔ توکن، کلید رمزنگاری سرور باید تنظیم شود.</strong>}
      {state&&!bot&&<form onSubmit={e=>{e.preventDefault();const input=e.currentTarget.elements.namedItem('token') as HTMLInputElement;const value=input.value.trim();show(false);void act('POST',value)}}>
        <p>اگر ربات دارید، توکن همان ربات را وارد کنید. برای ساخت اولین ربات به <a href="https://t.me/BotFather" target="_blank" rel="noopener noreferrer">BotFather</a> دستور <bdi dir="ltr">/newbot</bdi> را بفرستید.</p>
        <label>پروژهٔ مقصد<input value={destination} readOnly/></label>
        <label htmlFor="telegram-token">توکن ربات تلگرام</label>
        <div className={s.secret}><input id="telegram-token" name="token" dir="ltr" autoComplete="off" type={visible?'text':'password'} placeholder="123456789:AA…" required maxLength={126} spellCheck={false}/>
          <button type="button" onClick={()=>show(!visible)}>{visible?'پنهان کردن':'نمایش'}</button></div>
        <small>توکن به‌صورت رمزگذاری‌شده ذخیره می‌شود. برای تغییر مقصد، پروژهٔ فعال را پیش از ثبت عوض کنید.</small>
        <button type="submit" disabled={busy||!state.configured}>{busy?'در حال بررسی…':'بررسی و اتصال ربات'}<Icon name="left"/></button>
      </form>}
      {bot&&<>
        <p>مقصد تلگرام • <bdi dir="auto">{projects?.find(p=>p.id===bot.ledger)?.name||'پروژهٔ دیگری از حساب شما'}</bdi></p>
        {bot.ledger!==ledger&&<strong role="status">پروژهٔ باز در اپ با مقصد تلگرام متفاوت است. برای دیدن پیام‌های ربات، پروژهٔ مقصد را باز کنید.</strong>}
        {bot.linked?<><a className={s.primary} href={'https://t.me/'+bot.username} target="_blank" rel="noopener noreferrer">باز کردن تلگرام</a>
          <p>متن، ویس و عکس‌های یک موضوع را پشت سر هم بفرستید و «پایان و بررسی» را بزنید. برای ادامهٔ موضوع باز از <bdi dir="ltr">/pending</bdi> استفاده کنید. پیش‌نویس را در تلگرام یا «پیام‌ها» بررسی کنید.</p>
          <details><summary>پرسش از گزارش پروژه</summary><p>در گفت‌وگوی خصوصی بنویسید «<bdi dir="ltr">/ask</bdi> کارهای عقب‌افتاده». تغییر پروژه در اپ، مقصد ربات را عوض نمی‌کند.</p></details></>:
          <><p>{link?'از حساب خودتان وارد تلگرام شوید و «شروع» را بزنید. سپس به این صفحه برگردید و «بررسی وضعیت» را بزنید.':'برای ادامه لینک جدید بسازید.'} لینک اتصال یک‌بارمصرف است و ده دقیقه اعتبار دارد. آن را به اشتراک نگذارید.</p>
          <div className={s.row}>{link&&<a className={s.primary} target="_blank" rel="noreferrer" href={link}>شروع در تلگرام</a>}
            <button disabled={busy} onClick={()=>act('PATCH')}>ساخت لینک جدید</button>
            <button disabled={busy} onClick={()=>act('GET')}>بررسی وضعیت</button></div></>}
        {disconnect?<div className={s.row}><p>توکن ذخیره‌شده حذف و دریافت پیام متوقف می‌شود. ادامه می‌دهید؟</p>
          <button className={s.danger} disabled={busy} onClick={()=>act('DELETE')}>تأیید قطع اتصال</button><button onClick={()=>confirm(false)}>انصراف</button></div>
          :<button className={s.danger} onClick={()=>confirm(true)}>قطع اتصال</button>}
      </>}
    </section>
    <section className="glass panel"><details><summary>اتصال بله</summary>
      <p>برای حساب دارای شمارهٔ تأییدشده، پس از ارسال شماره به ربات بله، کد اتصال را وارد کنید.</p>
      {code&&<div className={s.row}><bdi>{code}</bdi><small>اعتبار کد از زمان صدور ۱۰ دقیقه است.</small>
        <button onClick={()=>run(async()=>{await navigator.clipboard.writeText(code);say('کد کپی شد.')})}>کپی کد</button></div>}
      <div className={s.row}><button onClick={()=>run(async()=>{const r=await db.rpc('create_link_code');if(r.error)throw r.error;setCode(r.data)})}>دریافت کد اتصال</button>
      <button onClick={()=>run(async()=>{const r=await db.rpc('dossier',{p_ledger:ledger,p_request:{action:'default'}});if(r.error)throw r.error;say('پروژهٔ پیش‌فرض تغییر کرد.')})}>انتخاب «{destination}» برای بله</button></div></details>
      <details><summary>دریافت از واتساپ</summary><p>این قابلیت به شمارهٔ تأییدشده و وب‌هوک واتساپ نیاز دارد.</p>
      <div className={s.row}>{[true,false].map(enabled=><button key={String(enabled)} onClick={()=>run(async()=>{const r=await db.rpc('whatsapp_access',{p_ledger:ledger,p_enabled:enabled});if(r.error)throw r.error;say('انتخاب شما ذخیره شد.')})}>{enabled?'اتصال به این پروژه':'قطع اتصال'}</button>)}</div></details></section>
  </>
}
