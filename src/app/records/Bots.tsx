'use client';
import {useEffect,useState} from 'react';
import type {SupabaseClient} from '@supabase/supabase-js';
import {Icon} from '@/components/ui';
import s from './records.module.css';

type Result={bot:null|{username:string;ledger:string;linked:boolean;updatedAt:string};configured:boolean;linkUrl?:string;error?:string};
type Props={db:SupabaseClient;ledger:string;destination:string;run:(fn:()=>Promise<void>)=>void;say:(s:string)=>void};
async function api(db:SupabaseClient,method='GET',body?:object){
  const token=(await db.auth.getSession()).data.session?.access_token;
  const res=await fetch('/api/telegram-bot',{method,cache:'no-store',headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},body:body?JSON.stringify(body):undefined});
  const result:Result=await res.json();
  if(!res.ok)throw new Error(result.error||'خطا در ارتباط با ربات');
  return result;
}
export default function Bots({db,ledger,destination,run,say}:Props){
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
    <div className={s.heading}><div><p>در گفت‌وگوی خصوصی، ویس، رسید یا سند بفرستید. فایل‌ها برای پردازش به OpenAI ارسال می‌شوند. با «ثبت موقت» پیش‌نویس در بخش پیام‌ها منتظر تأیید می‌ماند.</p></div></div>
    <section className={`glass panel ${s.bot}`}>
      <div className={s.identity}><svg width="48" height="48" viewBox="0 0 48 48" aria-hidden="true"><circle cx="24" cy="24" r="24" fill="#259edb"/><path fill="white" d="M9 23 37 12Q39 11 38 15L33 36Q32 38 30 36L21 29Q20 28 22 26L32 17 17 27 9 25Q7 24 9 23Z"/></svg>
        <div><h2>تلگرام</h2><small>{bot?<bdi>@{bot.username}</bdi>:'ربات شخصی'}</small></div>
        {state&&<span className={s.tag}>{bot?.linked?'پیوند فعال':bot?'منتظر شروع در تلگرام':'متصل نشده'}</span>}
      </div>
      {error&&<strong role="alert">{error}</strong>}
      {!state&&(!error?<p>در حال بررسی اتصال…</p>:<button onClick={()=>act('GET')}>تلاش دوباره</button>)}
      {state&&!state.configured&&<strong>برای ذخیرهٔ توکن، کلید رمزنگاری سرور باید تنظیم شود.</strong>}
      {state&&!bot&&<form onSubmit={e=>{e.preventDefault();const input=e.currentTarget.elements.namedItem('token') as HTMLInputElement;const value=input.value.trim();show(false);void act('POST',value)}}>
        <p>در <a href="https://t.me/BotFather" target="_blank" rel="noopener noreferrer">BotFather</a> دستور <bdi>/newbot</bdi> را بفرستید. نام و شناسهٔ ربات را انتخاب و توکن دریافتی را اینجا وارد کنید.</p>
        <label>پروژهٔ مقصد<input value={destination} readOnly/></label>
        <label htmlFor="telegram-token">توکن ربات تلگرام</label>
        <div className={s.secret}><input id="telegram-token" name="token" dir="ltr" autoComplete="off" type={visible?'text':'password'} placeholder="123456789:AA…" required maxLength={126} spellCheck={false}/>
          <button type="button" onClick={()=>show(!visible)}>{visible?'پنهان کردن':'نمایش'}</button></div>
        <small>توکن به‌صورت رمزگذاری‌شده ذخیره می‌شود. برای تغییر مقصد، پروژهٔ فعال را پیش از ثبت عوض کنید.</small>
        <button type="submit" disabled={busy||!state.configured}>{busy?'در حال بررسی…':'بررسی و اتصال ربات'}<Icon name="left"/></button>
      </form>}
      {bot&&<>
        <p>پروژهٔ مقصد • {bot.ledger===ledger?destination:'پروژهٔ دیگری از حساب شما'}</p>
        {bot.linked?<p>یک پیام آزمایشی به ربات بفرستید و بخش «پیام‌ها» را در پروژهٔ مقصد بررسی کنید.</p>:
          <><p>از حساب خودتان وارد تلگرام شوید و «شروع» را بزنید. لینک اتصال یک‌بارمصرف است و ده دقیقه اعتبار دارد. آن را به اشتراک نگذارید.</p>
          <div className={s.row}>{link&&<a className={s.primary} target="_blank" rel="noreferrer" href={link}>شروع در تلگرام</a>}
            <button disabled={busy} onClick={()=>act('PATCH')}>ساخت لینک جدید</button>
            <button disabled={busy} onClick={()=>act('GET')}>بررسی وضعیت</button></div></>}
        {disconnect?<div className={s.row}><p>توکن ذخیره‌شده حذف و دریافت پیام متوقف می‌شود. ادامه می‌دهید؟</p>
          <button className={s.danger} disabled={busy} onClick={()=>act('DELETE')}>تأیید قطع اتصال</button><button onClick={()=>confirm(false)}>انصراف</button></div>
          :<button className={s.danger} onClick={()=>confirm(true)}>قطع اتصال</button>}
      </>}
    </section>
    <section className="glass panel"><details><summary>ربات مشترک تلگرام و بله</summary>
      <p>برای حساب دارای شمارهٔ تأییدشده، پس از ارسال شماره به ربات مشترک، کد اتصال را وارد کنید.</p>
      {code&&<div className={s.row}><bdi>{code}</bdi><small>اعتبار کد از زمان صدور ۱۰ دقیقه است.</small>
        <button onClick={()=>run(async()=>{await navigator.clipboard.writeText(code);say('کد کپی شد.')})}>کپی کد</button></div>}
      <div className={s.row}><button onClick={()=>run(async()=>{const r=await db.rpc('create_link_code');if(r.error)throw r.error;setCode(r.data)})}>دریافت کد اتصال</button>
      <button onClick={()=>run(async()=>{const r=await db.rpc('dossier',{p_ledger:ledger,p_request:{action:'default'}});if(r.error)throw r.error;say('پروژهٔ پیش‌فرض تغییر کرد.')})}>انتخاب «{destination}» برای همهٔ ربات‌های مشترک</button></div></details>
      <details><summary>دریافت از واتساپ</summary><p>این قابلیت به شمارهٔ تأییدشده و وب‌هوک واتساپ نیاز دارد.</p>
      <div className={s.row}>{[true,false].map(enabled=><button key={String(enabled)} onClick={()=>run(async()=>{const r=await db.rpc('whatsapp_access',{p_ledger:ledger,p_enabled:enabled});if(r.error)throw r.error;say('انتخاب شما ذخیره شد.')})}>{enabled?'اتصال به این پروژه':'قطع اتصال'}</button>)}</div></details></section>
  </>
}
    <section className="glass panel">
      <h2>پرسش خصوصی از گزارش</h2>
      <p>پس از اتصال، این نمونه را در گفت‌وگوی خصوصی بفرستید. ربات شخصی از پروژهٔ متصل و ربات مشترک از پروژهٔ پیش‌فرض گزارش می‌گیرد. تغییر پروژه در وب مقصد ربات را عوض نمی‌کند.</p>
      <bdi dir="ltr">/ask کارهای عقب‌افتاده</bdi>
    </section>
