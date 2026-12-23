'use client';

import {useEffect, useState} from 'react';
import type {SupabaseClient} from '@supabase/supabase-js';
import type {Work} from '@/lib/dossier';
import {formatShortToman, formatToman, toPersianDigits} from '@/lib/money';
import {formatJalali} from '@/lib/jalali';
import {Icon} from '@/components/ui';

type Project = {db:SupabaseClient; ledger:string};
type Props = Project & {reviews:(refresh:()=>void)=>React.ReactNode;go:(tab:'followups'|'accounts'|'reports'|'inbox'|'people'|'cheques',filter?:'tasks'|'ready')=>void; pending?:number|null;retryPending:()=>void};
type Transaction = {id:string; description:string; amount_rial:string; occurred_on:string};

import {Skeleton} from '@/components/loading';
export function Transactions({db,ledger,more}:{more?:()=>void} & Project) {
  const [rows,setRows]=useState<Transaction[]>();
  const [error,setError]=useState(false);
  const limit=more?4:20;
  const [offset,page]=useState(0);
  const [retry,setRetry]=useState(0);
  useEffect(()=>{
    let active=true;
    db.from('transactions').select('id,description,amount_rial::text,occurred_on')
      .eq('ledger_id',ledger).is('voided_at',null).order('occurred_on',{ascending:false})
      .order('created_at',{ascending:false}).order('id').range(offset,offset+limit).returns<Transaction[]>().then(result=>{
        if(!active)return;
        setError(!!result.error);
        if(result.data)setRows(result.data);
      });
    return ()=>{active=false};
  },[db,ledger,limit,retry,offset]);
  return <section className="glass" aria-label="تراکنش‌های پروژه">
    <header><h2><Icon name="wallet"/>{more?'تراکنش‌های اخیر':'تراکنش‌های پروژه'}</h2>
      {more?<button onClick={more}>حساب‌ها <Icon name="left" size="sm"/></button>:
        <div>{offset>0&&<button onClick={()=>{setRows(undefined);page(offset-limit)}}>قبلی</button>}
        {rows&&rows.length>limit&&<button onClick={()=>{setRows(undefined);page(offset+limit)}}>بعدی</button>}</div>}
    </header>
    {error?<p role="alert">دریافت تراکنش‌ها ممکن نشد. <button className="btn sm" onClick={()=>{setError(false);setRetry(n=>n+1)}}>تلاش دوباره</button></p>:
      !rows?<Skeleton rows={2}/>:!rows.length?<p>هنوز تراکنشی برای این پروژه ثبت نشده است.</p>:
      <ol>{rows.slice(0,limit).map(row=>{
        const amount=BigInt(row.amount_rial);
        return <li key={row.id}><div><bdi className={amount<0n?"outgoing":"incoming"} aria-hidden="true">{amount<0n?"↗":"↙"}</bdi><span>{row.description||(amount<0n?'پرداخت':'دریافت')}<small>{formatJalali(row.occurred_on)}</small></span>
          <b className={amount<0n?"outgoing":"incoming"}><bdi dir="ltr">{formatToman(amount,{sign:true,unit:false})}</bdi> تومان</b></div></li>;
      })}</ol>}
  </section>;
}

export default function ProjectHome({db,ledger,go,pending,retryPending,reviews}:Props){
  const [work,setWork]=useState<Work>();
  const [balance,setBalance]=useState<bigint|null>();
  const [error,setError]=useState(false);
  const [retry,setRetry]=useState(0);
  const [expanded,expand]=useState(false);
  const [missing,setMissing]=useState<number|null>();
  useEffect(()=>{
    let active=true;
    db.from('cheques').select('id',{count:'exact',head:true}).eq('ledger_id',ledger).is('voided_at',null)
      .or('cheque_number.is.null,cheque_photo.is.null,sayad_registered.is.null,payee_name.is.null,description.is.null,description.eq.""')
      .then(({count,error})=>{if(active)setMissing(error?null:count)});
    return ()=>{active=false};
  },[db,ledger,retry]);
  useEffect(()=>{
    let active=true;
    db.rpc('project_work',{p_ledger:ledger,p_request:{action:'report'}}).then(report=>{
      if(!active)return;
      if(report.error)setError(true);
      else setWork(report.data);
    });
    db.from('account_balances').select('balance_rial::text').eq('ledger_id',ledger).returns<{balance_rial:string}[]>().then(accounts=>{
      if(!active)return;
      if(accounts.error)setError(true);
      else setBalance(accounts.data.length?accounts.data.reduce((total,a)=>total+BigInt(a.balance_rial),0n):null);
    });
    return ()=>{active=false};
  },[db,ledger,retry]);
  const tasks=work?.tasks.filter(t=>!t.done);
  const followups=[
    ...(work?.due.map(c=>({icon:'receipt',label:(c.direction==='issued'?'چک صادره':'چک دریافتی')+' · '+formatShortToman(BigInt(c.amount))+' تومان · '+formatJalali(c.date),urgent:true}))??[]),
    ...(tasks?.map(t=>({icon:'check-board',label:t.title+' · '+formatJalali(t.due),urgent:t.late}))??[]),
  ];
  const [amount,scale]=balance==null?[]:formatShortToman(balance).split(' ');
  return <div className="overview">
    <section className="summary-strip glass" aria-label="خلاصهٔ پروژه">
      <button onClick={()=>go('accounts')}>
        <span><Icon name="wallet"/>موجودی پروژه</span>
        <b>{balance===undefined?'—':balance===null?'افزودن حساب':<><bdi dir="ltr">{amount}</bdi> <small>{scale && scale+' '}تومان</small></>}</b>
      </button>
      <button onClick={()=>go('followups','ready')}>
        <span><Icon name="inbox"/>منتظر تأیید</span>
        <b>{pending==null?'—':toPersianDigits(pending)} <small>پیام</small></b>
      </button>
      <button onClick={()=>go('cheques')}>
        <span><Icon name="receipt"/>چک‌های ناقص</span>
        <b>{missing==null?'—':toPersianDigits(missing)} <small>چک</small></b>
      </button>
      <button onClick={()=>go('followups','tasks')}>
        <span><Icon name="check-board"/>وظایف باز</span>
        <b>{tasks?toPersianDigits(tasks.length):'—'} <small>کار</small></b>
      </button>
    </section>
    {pending===null&&<div className="dashboard-error" role="alert">تعداد پیام‌های منتظر تأیید دریافت نشد.
      <button className="btn sm" onClick={retryPending}>تلاش دوباره</button></div>}
    <div className="home-columns">
      <section className="glass quick-entry">
        <div>
          <h2>{balance===null?'شروع ثبت در پروژه':'ثبت در پروژه'}</h2>
          <p>رسید، متن یا ویس بفرستید. ثبت نهایی با تأیید شما انجام می‌شود.</p>
        </div>
        <div className="entry-actions">
          {balance===null&&<button className="btn" onClick={()=>go('accounts')}>افزودن حساب</button>}
          <button className="btn primary" onClick={()=>go('inbox')}><Icon name="plus"/>ارسال رسید یا متن</button>
        </div>
      </section>
      <section className="glass">
        <header><h2><Icon name="check-board"/>کارها و سررسیدها</h2>{followups.length>3?<button onClick={()=>expand(!expanded)} aria-expanded={expanded}>{expanded?'نمایش کمتر':'نمایش همه'}</button>:<button onClick={()=>go('reports')}>گزارش پروژه</button>}</header>
        {(error||missing===null)&&<p role="alert">بخشی از اطلاعات پروژه در دسترس نیست. <button className="btn sm" onClick={()=>{setError(false);setRetry(n=>n+1)}}>تلاش دوباره</button></p>}
        {!!followups.length&&<ul>{followups.slice(0,expanded?undefined:3).map((item,n)=><li key={n}>
          <button onClick={()=>go(item.icon==='receipt'?'cheques':'reports')}>
            <Icon name={item.icon} className={item.urgent?'urgent':''}/><span>{item.label}</span><Icon name="left" size="sm"/>
          </button>
        </li>)}</ul>}
        {!followups.length&&work&&missing!==null&&<p>کار باز یا چک نزدیک سررسید ندارید.</p>}
      </section>
      <Transactions key={retry} db={db} ledger={ledger} more={()=>go('accounts')}/>
    </div>
    {reviews(()=>{setRetry(x=>x+1);retryPending()})}
    {!!work?.progress?.length&&<section className="glass stage-summary">
      <header><h2><Icon name="bars"/>پیشرفت مراحل</h2><button onClick={()=>go('reports')}>همهٔ مراحل</button></header>
      <ul>{work.progress.slice(0,4).map(stage=><li key={stage.id??stage.name}>
        <span>{stage.name}</span><bdi>{toPersianDigits(stage.pct)}٪</bdi>
        <progress aria-label={stage.name} value={stage.pct} max={100}/>
      </li>)}</ul>
    </section>}
  </div>;
}
