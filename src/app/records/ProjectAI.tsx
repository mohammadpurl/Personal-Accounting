'use client';
import {useEffect,useRef,useState} from 'react';
import type {SupabaseClient} from '@supabase/supabase-js';
import {FormDropdown} from '@/components/form-controls';
import {DEFAULT_MODEL} from '@/lib/ai/models';
import s from './records.module.css';

type Settings={configured:boolean;billing:'personal'|'platform';model:string;invalid:boolean};
type Props={db:SupabaseClient;ledger:string;ai:boolean|undefined;busy:boolean};

export default function ProjectAI({db,ledger,ai,busy}:Props){
  const [saved,setSaved]=useState<Settings>();
  const [selection,select]=useState(DEFAULT_MODEL);
  const [pending,setPending]=useState(false);
  const [error,setError]=useState('');
  const [message,setMessage]=useState('');
  const [remove,confirmRemove]=useState(false);
  const form=useRef<HTMLFormElement>(null);
  const personal=saved?.billing==='personal';
  const disabled=pending||busy;
  const initialized=useRef(false);
  useEffect(()=>{
    if(initialized.current)return;
    initialized.current=true;
    void Promise.resolve().then(()=>update('GET'));
  });
  async function update(method:'GET'|'PUT'|'DELETE'){
    if(pending)return;
    const values=method==='PUT'&&form.current?new FormData(form.current):null;
    const body=values?JSON.stringify({model:selection==='custom'?values.get('model'):selection,token:values.get('token')}):undefined;
    setPending(true);setError('');setMessage('');
    try{
      const session=(await db.auth.getSession()).data.session;
      if(!session)throw Error();
      const response=await fetch('/api/project-ai?ledger='+encodeURIComponent(ledger),{
        method,body,headers:{Authorization:'Bearer '+session.access_token,'Content-Type':'application/json'},
        cache:'no-store',signal:AbortSignal.timeout(25000),redirect:'error'});
      const result=await response.json();
      if(!response.ok){setError(result.error||'درخواست انجام نشد.');return}
      setSaved(result);confirmRemove(false);
      form.current?.reset();
      select(result.model===DEFAULT_MODEL?DEFAULT_MODEL:'custom');
      if(method!=='GET')setMessage(method==='PUT'?'دسترسی به مدل بررسی و کلید ذخیره شد.':'کلید حذف شد. مدل پیش‌فرض انتخاب شد.');
    }catch{setError('ارتباط برقرار نشد. وضعیت تنظیمات را دوباره بررسی کنید.')}
    finally{setPending(false)}
  }
  return <details onToggle={e=>{
    if(!e.currentTarget.open){form.current?.reset();confirmRemove(false)}
  }}>
    <summary>تنظیمات پروژه · مدل و هزینهٔ هوش مصنوعی
      {saved?<small><bdi dir="ltr">{saved.model}</bdi> · {personal?'هزینه با صاحب کلید شخصی':'کلید سامانه'}</small>:
        error?<small>وضعیت پرداخت مشخص نیست. برای تلاش دوباره باز کنید.</small>:null}
    </summary>
    {pending&&<p role="status">در حال بررسی تنظیمات…</p>}
    {error&&<div role="alert">{error} <button type="button" disabled={disabled} onClick={()=>void update('GET')}>تازه‌سازی وضعیت</button></div>}
    {message&&<p role="status">{message}</p>}
    {saved&&<>
      <p>مدل انتخابی <bdi dir="ltr">{saved.model}</bdi> · {personal?'کلید شخصی':'کلید سامانه'}</p>
      {!ai&&<small>ثبت دستی فعال است. ذخیرهٔ مدل، هوش مصنوعی را روشن نمی‌کند.</small>}
      {saved.invalid&&<strong>کلید شخصی در دسترس نیست. کلید سامانه جایگزین نمی‌شود.</strong>}
      {personal&&(remove?<div className={s.row}>
        <span>کلید شخصی حذف شود؟ درخواست‌های بعدی با مدل مینی و کلید سامانه انجام می‌شوند.</span>
        <button type="button" className={s.danger} disabled={disabled} onClick={()=>void update('DELETE')}>حذف و بازگشت به مینی</button>
        <button type="button" disabled={disabled} onClick={()=>confirmRemove(false)}>انصراف</button>
      </div>:<button type="button" disabled={disabled} onClick={()=>confirmRemove(true)}>حذف کلید شخصی</button>)}
      {!saved.configured?<small>ذخیرهٔ کلید شخصی هنوز روی سرور راه‌اندازی نشده است.</small>:
        <form ref={form} key={saved.model+saved.billing} autoComplete="off" onSubmit={e=>{e.preventDefault();void update('PUT')}}>
          <label>مدل با هزینهٔ شخصی<FormDropdown value={selection} disabled={disabled} onChange={select}>
            <option value={DEFAULT_MODEL}>GPT-5.4 Mini</option>
            <option value="custom">مدل دیگر از OpenAI</option>
          </FormDropdown></label>
          {selection==='custom'&&<label>شناسهٔ مدل
            <input name="model" dir="ltr" required disabled={disabled} maxLength={120}
              defaultValue={personal&&saved.model!==DEFAULT_MODEL?saved.model:''} placeholder="gpt-6-astra"/>
          </label>}
          <small>مدل باید تصویر و خروجی ساختاریافته را پشتیبانی کند. هنگام ذخیره فقط دسترسی به شناسهٔ مدل بررسی می‌شود.</small>
          <label>کلید API شخصی OpenAI
            <input dir="ltr" name="token" type="password" autoComplete="new-password" spellCheck={false}
              placeholder="sk-…" required disabled={disabled} maxLength={503}/>
          </label>
          <small>کلید به‌صورت رمزگذاری‌شده ذخیره می‌شود. تبدیل صدا مدل جداگانه دارد و از همین کلید استفاده می‌کند.</small>
          <label className={s.row}><input style={{width:20,minHeight:20}} type="checkbox" required disabled={disabled}/>
            هزینهٔ همهٔ درخواست‌های هوش مصنوعی این پروژه، از جمله پیام‌های ربات و توضیح گزارش‌ها، از حساب OpenAI من پرداخت شود.</label>
          <button type="submit" disabled={disabled}>بررسی و ذخیرهٔ کلید شخصی</button>
        </form>}
    </>}
  </details>;
}
