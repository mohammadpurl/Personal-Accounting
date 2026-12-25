'use client';

import {useEffect,useRef,useState} from 'react';
import type {SupabaseClient} from '@supabase/supabase-js';
import {askReport,reportFailure,rial,type Answer,type Source} from '@/lib/report-question';
import {labels} from '@/lib/dossier';
import {formatJalali} from '@/lib/jalali';
import {toPersianDigits as fa} from '@/lib/money';
import s from './records.module.css';

type Props={db:SupabaseClient;ledger:string};
type Row={id:string;day:string;source:string;amount:string;unit:string|null};

function Evidence({db,ledger,source}:{source:Source}&Props){
  const [rows,setRows]=useState<Row[]>();
  const [offset,setOffset]=useState(0);
  const [loading,setLoading]=useState(false);
  const [error,setError]=useState('');
  const current=useRef<AbortController|null>(null);
  useEffect(()=>()=>current.current?.abort(),[]);
  const summary=useRef<HTMLElement>(null);
  async function load(start:number){
    summary.current?.focus();
    current.current?.abort();
    const request=current.current=new AbortController();
    setLoading(true);
    setError('');
    setOffset(start);
    setRows(undefined);
    try{
      const {data,error}=await db.rpc('report_sources',{p_ledger:ledger,p_topic:source.topic,p_key:source.key,p_offset:start})
        .abortSignal(AbortSignal.any([request.signal,AbortSignal.timeout(20000)]));
      if(error||!Array.isArray(data))throw error;
      if(!request.signal.aborted)setRows(data);
    }catch(e){
      if(!request.signal.aborted)setError(reportFailure(e).text);
    }finally{
      if(!request.signal.aborted)setLoading(false);
    }
  }
  return <details onToggle={e=>{
    if(e.currentTarget.open)void load(0);
    else {current.current?.abort();setRows(undefined);setError('')}
  }}>
    <summary ref={summary}>ردیف‌های مبنا · <bdi>{source.label}</bdi></summary>
    {loading&&<p role="status">در حال دریافت ردیف‌ها…</p>}
    {error&&<div role="alert">{error}<button onClick={()=>load(offset)}>تلاش دوباره برای دریافت ردیف‌ها</button></div>}
    {rows&&<>
      <small role="status">صفحهٔ {fa(1+offset/20)} · داده‌های زمان باز کردن ردیف‌ها. پس از تغییر سوابق دوباره بپرسید.{source.topic==='stock'?' · تاریخ ایجاد پیش‌نویس':''}</small>
      {!rows.length&&<p>ردیفی پیدا نشد.</p>}
      <ol start={offset+1}>{rows.slice(0,20).map(r=><li key={r.id}>
        {labels[r.source]} · {formatJalali(r.day)} · {source.topic==='stock'?<><bdi dir="ltr">{fa(r.amount)}</bdi> {r.unit||'واحد نامشخص'}</>:rial(BigInt(r.amount))}
        <small>شناسهٔ ردیف <bdi dir="ltr">{r.id}</bdi></small>
      </li>)}</ol>
      <div className={s.row}>
        {offset>0&&<button onClick={()=>load(offset-20)}>صفحهٔ قبل</button>}
        {rows.length>20&&<button onClick={()=>load(offset+20)}>صفحهٔ بعد</button>}
      </div>
    </>}
  </details>
}

export default function ReportQuestion({db,ledger,ai}:Props&{ai:boolean}){
  const [query,setQuery]=useState('');
  const [answer,setAnswer]=useState<Answer>();
  const [busy,setBusy]=useState(false);
  const current=useRef<AbortController|null>(null);
  const last=useRef('');
  const input=useRef<HTMLInputElement>(null);
  useEffect(()=>()=>current.current?.abort(),[]);
  function edit(value:string){
    current.current?.abort();
    setQuery(value);
    setBusy(false);
    setAnswer(undefined);
  }
  const [submitted,setSubmitted]=useState("");
  async function submit(value:string){
    setSubmitted(value);
    last.current=value;
    edit(value.replace(/ #[a-f0-9-]{8,36}$/i,''));
    const request=current.current=new AbortController();
    setBusy(true);
    const result=await askReport(value,async p_request=>{
      const {data,error}=await db.rpc('dossier',{p_ledger:ledger,p_request})
        .abortSignal(AbortSignal.any([request.signal,AbortSignal.timeout(20000)]));
      if(error)throw error;
      return data;
    });
    if(!request.signal.aborted){setAnswer(result);setBusy(false)}
  }
  return <section dir="rtl" aria-labelledby="ask-title" className={'glass panel '+s.ask}>
    <div className={s.heading}><h2 id="ask-title">پرسش از گزارش پروژه</h2><small>فقط خواندنی · مبالغ به ریال</small></div>
    <form onSubmit={e=>{e.preventDefault();if(!busy&&query.trim())void submit(answer?.error?last.current:query)}}>
      <label>پرسش شما
        <input ref={input} name="question" value={query} onChange={e=>edit(e.target.value)} autoComplete="off"
          maxLength={400} required placeholder="مثلاً هزینهٔ اسکلت چقدر شد؟"/>
      </label>
      <button type="submit" disabled={!query.trim()||busy}>{busy?'در حال بررسی…':answer?.error?'تلاش دوباره':'دریافت پاسخ'}</button>
    </form>
    {!answer&&!busy&&<div className={s.row}><small>نمونه پرسش</small>
      {['تا هفت روز دیگه چه چک‌هایی دارم؟','کارهای عقب‌افتاده','مانده حساب احمد چقدره؟'].map(x=>
        <button key={x} onClick={()=>{edit(x);input.current?.focus()}}>{x}</button>)}</div>}
    <div role="status" className={busy?'':'sr-only'}>
      {busy?'در حال دریافت گزارش تازه…':answer&&!answer.error?(answer.choices?'یک گزینه را انتخاب کنید.':'پاسخ آماده است.') :''}
    </div>
    {answer&&<div className={s.answer} role={answer.error?'alert':undefined}>{answer.text}</div>}
    {ai&&process.env.NEXT_PUBLIC_REPORT_AI==='1'&&answer&&!answer.error&&!answer.choices&&
      <Explanation db={db} ledger={ledger} query={submitted}/>}
    {answer?.choices?.map(c=><button key={c.query} onClick={()=>{input.current?.focus();void submit(c.query)}}>
      <bdi>{c.label}</bdi><bdi dir="ltr">#{c.code}</bdi>
    </button>)}
    {!!answer?.rows?.length&&<details><summary>ردیف‌های چک ({fa(answer.rows.length)})</summary>
      <ul>{answer.rows.map((line,i)=><li key={i}>{line}</li>)}</ul>
    </details>}
    {answer?.sources?.map(source=><Evidence key={source.key} {...{db,ledger,source}}/>)}
  </section>
}

function Explanation({db,ledger,query}:Props&{query:string}){
  const [text,setText]=useState('');
  const [busy,setBusy]=useState(false);
  const controller=useRef<AbortController|null>(null);
  useEffect(()=>()=>controller.current?.abort(),[]);
  async function explain(){
    const request=controller.current=new AbortController();
    setBusy(true);
    setText('');
    try{
      const {data:{session}}=await db.auth.getSession();
      if(!session)throw Error();
      const response=await fetch('/api/report-explanation',{method:'POST',
        headers:{Authorization:'Bearer '+session.access_token,'Content-Type':'application/json'},
        body:JSON.stringify({ledger,query}),signal:AbortSignal.any([request.signal,AbortSignal.timeout(60000)])});
      if(!response.ok||!response.body)throw Error();
      const reader=response.body.pipeThrough(new TextDecoderStream()).getReader();
      while(true){
        const {done,value}=await reader.read();
        if(done)break;
        setText(t=>t+value);
      }
    }catch{if(!request.signal.aborted)setText('توضیح دریافت نشد. کمی بعد دوباره تلاش کنید.')}
    finally{if(!request.signal.aborted)setBusy(false)}
  }
  return <div>
    <small>برای توضیح هوش مصنوعی، متن پاسخ بالا به OpenAI ارسال می‌شود.</small>
    <button type="button" disabled={busy} onClick={explain}>{busy?'در حال دریافت…':'ارسال و دریافت توضیح'}</button>
    <p aria-live="polite" aria-busy={busy}>{text}</p>
  </div>
}
