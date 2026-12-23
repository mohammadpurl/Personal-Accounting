'use client';

import { useRef, useState, type FormEvent } from 'react';
import type { AuthError, SupabaseClient } from '@supabase/supabase-js';
import { ThemeSwitch } from '@/components/shell-frame';
import { Icon } from '@/components/ui';
import { toLatinDigits } from '@/lib/money';
import s from './Auth.module.css';

type Props = { db: SupabaseClient; recovery: boolean; onRecovered: () => void };
type Step = 'login' | 'signup' | 'forgot' | 'reset' | 'confirm' | 'sent' | 'phone' | 'otp';
const copy: Record<Step, [string, string, string]> = {
  login: ['ورود به حساب', 'برای دسترسی به پروژه‌ها، ایمیل و رمز عبورتان را وارد کنید.', 'ورود به دفتر'],
  signup: ['ساخت حساب', 'با ایمیل خود یک دفتر برای مدیریت پروژه‌ها بسازید.', 'ساخت حساب'],
  forgot: ['بازیابی رمز عبور', 'ایمیل حسابتان را وارد کنید تا لینک بازیابی را بفرستیم.', 'ارسال لینک بازیابی'],
  reset: ['انتخاب رمز جدید', 'رمز تازه‌ای برای ورود به دفترتان انتخاب کنید.', 'ذخیره رمز و ورود'],
  confirm: ['ایمیلتان را بررسی کنید', 'برای تکمیل ثبت‌نام، لینک تأیید را در ایمیل زیر باز کنید.', 'ارسال دوباره لینک تأیید'],
  sent: ['ایمیلتان را بررسی کنید', 'اگر حسابی با این نشانی وجود داشته باشد، لینک بازیابی به آن ارسال می‌شود.', 'ارسال دوباره لینک بازیابی'],
  phone: ['ورود با پیامک', 'شماره موبایل خود را برای دریافت کد ورود وارد کنید.', 'دریافت کد ورود'],
  otp: ['تأیید شماره موبایل', 'کد پیامک‌شده به این شماره را وارد کنید.', 'تأیید و ورود'],
};

function errorText(error: AuthError, step: Step) {
  if (error.status === 429) return 'تعداد درخواست‌ها زیاد است. کمی صبر کنید و دوباره امتحان کنید.';
  if (error.status === 0 || error.status == null || error.status >= 500) return 'اتصال به سرور برقرار نشد. اینترنت را بررسی و دوباره تلاش کنید.';
  switch (error.code) {
    case 'invalid_credentials': return 'ایمیل یا رمز عبور درست نیست. دوباره بررسی کنید.';
    case 'weak_password': return 'رمز قوی‌تری با ترکیبی از حروف و اعداد انتخاب کنید.';
    case 'same_password': return 'رمز جدید باید با رمز قبلی فرق داشته باشد.';
    case 'otp_expired': return 'کد معتبر نیست یا منقضی شده است. کد تازه بگیرید.';
    case 'email_address_invalid': return 'نشانی ایمیل را بررسی کنید.';
    case 'user_already_exists': return 'با این ایمیل حساب دارید. از بخش ورود استفاده کنید.';
    default: return step === 'otp' ? 'کد پیامک را بررسی کنید.' : 'درخواست انجام نشد. اطلاعات را بررسی کنید و دوباره تلاش کنید.';
  }
}

/** Axonometric apartment block, projected onto the two street elevations. */
function Drawing() {
  return (
    <svg className={s.drawing} viewBox="0 0 540 490" fill="none" stroke="#b3d9ce" strokeWidth="1" strokeLinejoin="round" aria-hidden="true">
      <defs>
        <pattern id="roof-hatch" width="5" height="5" patternUnits="userSpaceOnUse" patternTransform="rotate(35)">
          <path d="M0 0V5" stroke="#a4d5c4" strokeWidth="1" />
        </pattern>
        <g id="floor">
          {[0, 1, 2].map(n => <g key={n} transform={`translate(${n * 65} 0)`}>
            <path d="M0 0H65V46H0Z" fill="#144849" />
            <path d="M7 5H58V40H7Z" fill="#0a3438" />
            <path d="M10 8H55V40H10ZM25 8V40M40 8V40" strokeWidth=".8" />
            <path d="M0 26H65V42H0Z" fill="#3c7770" fillOpacity=".58" />
            <path d="M0 28H65M16 28V42M32 28V42M49 28V42" strokeWidth=".75" />
            <path d="M0 42H65V46H0Z" fill="#86b9a9" fillOpacity=".5" />
          </g>)}
        </g>
      </defs>
      <g strokeWidth=".7" opacity=".6">
        <path d="M-15 306L468 494M60 495L554 274M-32 245L479 444M23 410L575 163M73 32V401M268 22V486M412 0V409" />
        <path d="M26 82L438 243M120 205L498 36M25 371L288 473L500 378M181 14V278" strokeDasharray="5 5" />
        <path d="M281 17L500 102M443 83V346M436 87L450 79M436 350L450 342M39 91V352M32 96L46 86M32 357L46 347" />
      </g>
      <g fill="#badcd1" stroke="none" fontFamily="monospace" fontSize="10" textAnchor="middle">
        <text transform="translate(32 222) rotate(-90)">+18.40</text>
        <text transform="translate(453 214) rotate(90)">+18.40</text>
      </g>
      <path d="M49 341L223 263L461 356L287 434Z" fill="#133e40"/>
      <path d="M66 343L283 427L433 360M66 350L283 434L433 367M66 357L283 441L433 374"/>
      <g transform="matrix(1 .39 0 1 73 75)">
        <path d="M0 0H195V263H0Z" fill="#16474a"/>
        {[0,1,2,3,4].map(i => <use href="#floor" y={i*46} key={i}/>)}
        <path d="M6 232H189V263H6ZM39 232V263M69 232V263M100 232V263M130 232V263M160 232V263" fill="#0c3537"/>
        <path d="M94 237H124V263H94ZM109 237V263" fill="#d6a660" fillOpacity=".57"/>
        <path d="M72 231H82V263H72ZM136 231H146V263H136Z" fill="#64978c"/>
      </g>
      <g transform="matrix(1 -.445 0 1 268 151)">
        <path d="M0 0H144V263H0Z" fill="#0d363d"/>
        <path d="M0 0H28V263H0ZM83 0H94V263H83ZM129 0H144V263H129Z" fill="url(#roof-hatch)"/>
        {[0,1,2,3,4].map(i=><g key={i} transform={`translate(0 ${46*i})`}>
          <path d="M28 0H83V46H28ZM33 6H78V40H33ZM48 6V40M63 6V40M94 0H129V46H94ZM101 6H122V40H101ZM111 6V40"/>
          <path d="M33 6H48V40H33Z" fill={i===1||i===3?'#f5be72':'#6faba3'} fillOpacity=".52"/>
          <path d="M24 39H87V44H24Z" fill="#46877f"/>
        </g>)}
        <path d="M28 232H129V263H28Z M48 232V263M68 232V263M88 232V263M108 232V263"/>
      </g>
      <path d="M73 75L217 11L412 87L268 151Z" fill="#457b73"/>
      <path d="M86 75L217 17L399 87L268 145Z" fill="#194f4e"/>
      <path d="M111 76L209 32L367 94L269 138Z" fill="url(#roof-hatch)"/>
      <path d="M153 71V48L240 82V105Z" fill="#2f6a64"/>
      <path d="M240 82L289 60V83L240 105Z" fill="#12383a"/>
      <path d="M153 48L202 26L289 60L240 82Z" fill="#50877d"/>
      <path d="M162 56L230 82M162 61L230 87M162 66L230 92"/>
      <g stroke="#f6c280" strokeWidth="1.35"><path d="M73 65V85M63 75H83M268 403V425M257 414H279M412 77V97M402 87H422"/></g>
    </svg>
  );
}

function Glyph({ kind }: { kind: 'mail' | 'lock' | 'eye' | 'hidden' | 'mobile' }) {
  return <svg aria-hidden="true" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.65" strokeLinecap="round" strokeLinejoin="round">
    {kind === 'mail' ? <><rect x="3" y="5" width="18" height="14" rx="3"/><path d="m4 7 8 6 8-6"/></>
      : kind === 'lock' ? <><rect x="4.5" y="10" width="15" height="11" rx="3"/><path d="M8 10V7a4 4 0 0 1 8 0v3m-4 5v2"/></>
      : kind === 'mobile' ? <><rect x="6" y="2" width="12" height="20" rx="3"/><path d="M11 18h2"/></>
      : <><path d="M2 12Q12-3 22 12Q12 27 2 12Z"/><circle cx="12" cy="12" r="3.1"/>{kind === 'hidden' && <path d="M3 3l18 18"/>}</>}
  </svg>;
}

export default function Auth({ db, recovery, onRecovered }: Props) {
  const [mode,setMode] = useState<Step>('login');
  const step = recovery ? 'reset' : mode;
  const [email,setEmail] = useState('');
  const [phone,setPhone] = useState('');
  const [visible,setVisible] = useState(false);
  const [pending,setPending] = useState(false);
  const [problem,setProblem] = useState('');
  const [notice,setNotice] = useState('');
  const heading = useRef<HTMLHeadingElement>(null);
  const [title,lead,submitLabel] = copy[step];
  const enteringEmail = ['login','signup','forgot'].includes(step);
  const enteringPassword = ['login','signup','reset'].includes(step);
  const checkingMail = step==='sent'||step==='confirm';
  const sms = step==='otp'||step==='phone';

  function go(next:Step, notice='') {
    setMode(next); setVisible(false); setProblem(''); setNotice(notice);
    requestAnimationFrame(()=>heading.current?.focus());
  }

  async function submit(event:FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending) return;
    const input = new FormData(event.currentTarget);
    const password = String(input.get('password') ?? '');
    const address = email.trim();
    const redirectTo = window.location.origin+'/records';
    setProblem(''); setNotice(''); setPending(true);
    try {
      if (step==='reset') {
        const {error} = await db.auth.updateUser({password});
        if (error) return setProblem(errorText(error,step));
        onRecovered();
      } else if (step==='phone' || step==='otp') {
        const number = toLatinDigits(phone).replace(/[\s-]/g,'').replace(/^09/,'+989');
        if(!/^\+989\d{9}$/.test(number)) return setProblem('شمارهٔ همراه را به صورت ۰۹۱۲۱۲۳۴۵۶۷ وارد کنید.');
        if(step==='phone'){
          const {error}=await db.auth.signInWithOtp({phone:number});
          if(error) return setProblem(errorText(error,step));
          go('otp');
        } else {
          const token=toLatinDigits(String(input.get('code'))).trim();
          const {error}=await db.auth.verifyOtp({phone:number,token,type:'sms'});
          if(error) setProblem(errorText(error,step));
        }
      } else if (step==='forgot'||step==='sent') {
        const {error} = await db.auth.resetPasswordForEmail(address,{redirectTo});
        if(error) return setProblem(errorText(error,step));
        go('sent',step==='sent'?'درخواست ارسال دوباره ثبت شد.':'');
      } else if(step==='confirm'){
        const {error}=await db.auth.resend({type:'signup',email:address,options:{emailRedirectTo:redirectTo}});
        if(error) return setProblem(errorText(error,step));
        setNotice('درخواست ارسال دوباره ثبت شد.');
      } else if(step==='signup'){
        const {data,error}=await db.auth.signUp({email:address,password,options:{emailRedirectTo:redirectTo}});
        if(error) return setProblem(errorText(error,step));
        if(!data.session) go('confirm');
      } else {
        const {error}=await db.auth.signInWithPassword({email:address,password});
        if(error?.code==='email_not_confirmed') go('confirm','ابتدا ایمیل حسابتان را تأیید کنید.');
        else if(error) setProblem(errorText(error,step));
      }
    } catch {
      setProblem('ارتباط برقرار نشد. اتصال اینترنت را بررسی و دوباره تلاش کنید.');
    } finally { setPending(false); }
  }

  return <main className={s.page}>
    <div className={s.shell}>
      <section className={s.content} aria-labelledby="auth-title">
        <div className={s.brand}><span><Icon name="folder"/></span>دفتر پروژه<ThemeSwitch /></div>
        <h1 id="auth-title" ref={heading} tabIndex={-1}>{title}</h1>
        <p className={s.lead}>{lead}</p>
        {(checkingMail||step==='otp')&&<p className={s.address}><bdi dir="ltr">{checkingMail?email:phone}</bdi></p>}
        <form onSubmit={submit} key={step} aria-busy={pending}>
          {enteringEmail&&<div>
            <label htmlFor="account-email">ایمیل</label>
            <div className={s.field}>
              <Glyph kind="mail"/>
              <input id="account-email" name="email" required type="email" dir="ltr" autoComplete="username" autoCapitalize="none" spellCheck={false}
                value={email} onChange={e=>setEmail(e.target.value)} placeholder="name@example.com" readOnly={pending}/>
            </div>
          </div>}
          {enteringPassword&&<div>
            <div className={s.row}>
              <label htmlFor="account-password">{step==='reset'?'رمز عبور جدید':'رمز عبور'}</label>
              {step==='login'&&<button type="button" disabled={pending} onClick={()=>go('forgot')}>رمزتان را فراموش کرده‌اید؟</button>}
            </div>
            <div className={s.field}>
              <Glyph kind="lock"/>
              <input id="account-password" type={visible?'text':'password'} dir="ltr" autoComplete={step==='login'?'current-password':'new-password'}
                required minLength={step==='login'?undefined:8} name="password" placeholder="••••••••" readOnly={pending} aria-describedby={step==='login'?undefined:'password-hint'}/>
              <button type="button" className={s.eye} aria-label={visible?'پنهان کردن رمز عبور':'نمایش رمز عبور'} onClick={()=>setVisible(!visible)}>
                <Glyph kind={visible?'hidden':'eye'}/>
              </button>
            </div>
            {step!=='login'&&<p id="password-hint" className={s.hint}>حداقل ۸ نویسه وارد کنید.</p>}
          </div>}
          {sms&&<div>
            <label htmlFor="account-mobile">{step==='phone'?'شماره موبایل':'کد ورود'}</label>
            <div className={s.field}><Glyph kind="mobile"/>
              {step==='phone'?<input id="account-mobile" required type="tel" dir="ltr" autoComplete="tel" value={phone} readOnly={pending} onChange={e=>setPhone(e.target.value)} placeholder="0912 123 4567"/>:
                <input id="account-mobile" required name="code" dir="ltr" autoComplete="one-time-code" inputMode="numeric" readOnly={pending}/>}
            </div>
          </div>}
          {problem&&<p role="alert" className={s.error}>{problem}</p>}
          {notice&&<p role="status" className={s.hint}>{notice}</p>}
          <button type="submit" className={s.primary} disabled={pending}>{pending?'لطفاً صبر کنید…':submitLabel}<Icon name="left"/></button>
          {process.env.NEXT_PUBLIC_SUPABASE_PHONE_ENABLED==='true'&&step==='login'&&
            <button type="button" disabled={pending} onClick={()=>go('phone')}>ورود با پیامک</button>}
        </form>
        {step!=='reset'&&<div className={s.switch}>
          {step==='login'?'حساب ندارید؟':step==='signup'?'قبلاً ثبت‌نام کرده‌اید؟':''}
          <button type="button" disabled={pending} onClick={()=>go(step==='login'?'signup':step==='otp'?'phone':'login')}>
            {step==='login'?'ساخت حساب جدید':step==='otp'?'تغییر شماره یا دریافت کد تازه':'بازگشت به ورود'}
          </button>
        </div>}
      </section>
      <aside className={s.plan} aria-hidden="true">
        <div className={s.caption}><span/>دفتر مدیریت پروژه</div>
        <p>از اولین نقشه<br/>تا آخرین پرداخت</p>
        <Drawing/>
        <div className={s.scale}><span/>۱ : ۱۰۰</div>
      </aside>
    </div>
  </main>;
}
