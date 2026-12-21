'use client';

import {useEffect, useState} from 'react';
import type {SupabaseClient} from '@supabase/supabase-js';
import type {Work} from '@/lib/dossier';
import {formatShortToman, formatToman, toPersianDigits} from '@/lib/money';
import {formatJalali} from '@/lib/jalali';
import {Icon} from '@/components/ui';

type Project = {db:SupabaseClient; ledger:string};
type Props = Project & {reviews:(refresh:()=>void)=>React.ReactNode;go:(tab:'accounts'|'reports'|'inbox'|'people')=>void; pending?:number};
type Transaction = {id:string; description:string; amount_rial:string; occurred_on:string};

export function Transactions({db,ledger,more}:{more?:()=>void} & Project) {
  const [rows,setRows]=useState<Transaction[]>();
  const [error,setError]=useState(false);
  const [limit,setLimit]=useState(more?4:20);
  const [retry,setRetry]=useState(0);
  useEffect(()=>{
    let active=true;
    db.from('transactions').select('id,description,amount_rial::text,occurred_on')
      .eq('ledger_id',ledger).is('voided_at',null).order('occurred_on',{ascending:false})
      .order('created_at',{ascending:false}).limit(limit+1).returns<Transaction[]>().then(result=>{
        if(!active)return;
        setError(!!result.error);
        if(result.data)setRows(result.data);
      });
    return ()=>{active=false};
  },[db,ledger,limit,retry]);
  return <section className="glass" aria-label="تراکنش‌های پروژه">
    <header><h2>{more?'تراکنش‌های اخیر':'تراکنش‌های پروژه'}</h2>
      {more?<button onClick={more}>حساب‌ها <Icon name="left" size="sm"/></button>:
        rows&&rows.length>limit&&<button onClick={()=>setLimit(n=>n+20)}>نمایش بیشتر</button>}
    </header>
    {error?<p role="alert">دریافت تراکنش‌ها ممکن نشد. <button className="btn sm" onClick={()=>setRetry(n=>n+1)}>تلاش دوباره</button></p>:
      !rows?<p role="status">در حال دریافت تراکنش‌ها…</p>:!rows.length?<p>هنوز تراکنشی برای این پروژه ثبت نشده است.</p>:
      <ol>{rows.slice(0,limit).map(row=>{
        const amount=BigInt(row.amount_rial);
        return <li key={row.id}><div><span>{row.description||(amount<0n?'پرداخت':'دریافت')}<small>{formatJalali(row.occurred_on)}</small></span>
          <b><bdi dir="ltr">{formatToman(amount,{sign:true,unit:false})}</bdi> تومان</b></div></li>;
      })}</ol>}
  </section>;
}

export default function ProjectHome({db,ledger,go,pending,reviews}:Props){
  const [work,setWork]=useState<Work>();
  const [balance,setBalance]=useState<bigint|null>();
  const [error,setError]=useState(false);
  const [retry,setRetry]=useState(0);
  const [expanded,expand]=useState(false);
  useEffect(()=>{
    let active=true;
    const load=async()=>{
      const [report,accounts]=await Promise.all([
        db.rpc('project_work',{p_ledger:ledger,p_request:{action:'report'}}),
        db.from('account_balances').select('balance_rial::text').eq('ledger_id',ledger).returns<{balance_rial:string}[]>(),
      ]);
      if(!active)return;
      setError(!!report.error||!!accounts.error);
      setWork(report.data??undefined);
      setBalance(accounts.error?undefined:accounts.data.length?accounts.data.reduce((total,a)=>total+BigInt(a.balance_rial),0n):null);
    };
    void load();
    return ()=>{active=false};
  },[db,ledger,retry]);
  const tasks=work?.tasks.filter(t=>!t.done);
  const followups=[
    ...(work?.due.map(c=>({icon:'receipt',label:(c.direction==='issued'?'چک صادره':'چک دریافتی')+' · '+formatShortToman(BigInt(c.amount))+' تومان · '+formatJalali(c.date),urgent:true}))??[]),
    ...(tasks?.map(t=>({icon:'check-board',label:t.title+' · '+formatJalali(t.due),urgent:t.late}))??[]),
  ];
  return <div className="overview">
    <section className="glass summary-strip" aria-label="خلاصهٔ پروژه">
      <button onClick={()=>go('accounts')}>موجودی پروژه<b>{balance===undefined?'—':balance===null?'افزودن حساب':<>{formatShortToman(balance)} <small>تومان</small></>}</b></button>
      <button onClick={()=>go('inbox')}>منتظر تأیید<b>{pending===undefined?'—':toPersianDigits(pending)} <small>پیام</small></b></button>
      <button onClick={()=>go('reports')}>وظایف باز<b>{tasks?toPersianDigits(tasks.length):'—'} <small>کار</small></b></button>
    </section>
    {reviews(()=>setRetry(x=>x+1))}
    <section className="glass">
      <header><h2>کارها و سررسیدها</h2>{followups.length>3?<button onClick={()=>expand(!expanded)} aria-expanded={expanded}>{expanded?'نمایش کمتر':'نمایش همه'}</button>:<button onClick={()=>go('reports')}>گزارش پروژه</button>}</header>
      {error&&<p role="alert">بخشی از اطلاعات پروژه در دسترس نیست. <button className="btn sm" onClick={()=>setRetry(n=>n+1)}>تلاش دوباره</button></p>}
      {!!followups.length&&<ul>{followups.slice(0,expanded?undefined:3).map((item,n)=><li key={n}>
        <button onClick={()=>go('reports')}>
          <Icon name={item.icon} className={item.urgent?'urgent':''}/><span>{item.label}</span><Icon name="left" size="sm"/>
        </button>
      </li>)}</ul>}
      {!followups.length&&work&&<p>کار یا چکی برای پیگیری ندارید.</p>}
      {pending===undefined&&<p>تعداد پیام‌های منتظر تأیید هنوز در دسترس نیست.</p>}
    </section>
    <Transactions key={retry} db={db} ledger={ledger} more={()=>go('accounts')}/>
  </div>;
}
