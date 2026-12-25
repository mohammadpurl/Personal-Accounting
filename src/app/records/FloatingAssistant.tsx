'use client';

import {useEffect,useRef,useState,type ReactNode,type RefObject} from 'react';
import type {SupabaseClient} from '@supabase/supabase-js';

import {useConfirmation} from '@/components/confirm-dialog';
import type {Dossier,RecordItem} from '@/lib/dossier';
import {VoiceRecorder} from './Voice';
import {invalidMessage,manualTypes,sendMessage,startDraft} from './intake';
import s from './assistant.module.css';

function AssistantMark(){
  return <svg viewBox="0 0 64 64" width="44" height="44" aria-hidden="true" fill="none">
    <g strokeLinecap="round" strokeLinejoin="round" strokeWidth="3.4">
      <path className={s.page} pathLength="1" stroke="#80ecda" d="M30 51C23 44 16 43 6 43V17Q15 17 21 21M12 26v11q10 0 18 8"/>
      <path className={s.page} pathLength="1" stroke="#f4d29c" d="M34 51Q40 45 47 44l8 5-1-7 4-1V17Q50 17 44 21M52 26v10q-10 0-18 9"/>
    </g>
    <path className={s.star} fill="#ffedc8" d="M32 4C33.7 17 35 19 45 22 35 24 34 27 32 39 30 27 29 24 19 22 29 19 30 17 32 4Z"/>
    <path fill="#89edda" d="M45 6q.6 5 5 5-4.4.6-5 6-.6-5.4-5-6 4.4 0 5-5"/>
  </svg>
}

type Request={action:string};
type Props={
  db:SupabaseClient;ledger:string;project:string;busy:boolean;dirty:RefObject<boolean>;
  changed:()=>void;apply:(request:Request)=>Promise<string>;
  review:(item:RecordItem,data:Dossier,busy:boolean,submit:(body:Request)=>void)=>ReactNode;
};
function Glyph({path}:{path:string}){
  return <svg width="21" height="21" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="1.8" fill="none" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={path}/></svg>
}

export default function FloatingAssistant({db,ledger,project,busy,dirty:dirtyRef,changed,apply,review}:Props){
  const dialog=useRef<HTMLDialogElement>(null), input=useRef<HTMLInputElement>(null);
  const upload=useRef('');
  const ask=useConfirmation();
  const [open,setOpen]=useState(false),[large,expand]=useState(false);
  const [ai,mode]=useState<boolean>(),[attempt,retry]=useState(0);
  const [text,write]=useState(''),[files,attach]=useState<File[]>([]),[voice,record]=useState<File>();
  const [recording,listen]=useState(false),[working,wait]=useState(false);
  const [id,message]=useState(''),[data,show]=useState<Dossier>(),[notice,finish]=useState('');
  const [error,fail]=useState(''),[readError,setReadError]=useState('');
  const item=data?.items.find(i=>i.id===id);
  const pending=item?.status==='queued'||item?.status==='processing';
  const locked=busy||working;
  const draft=!!(text||files.length||voice||recording);
  useEffect(()=>{
    dirtyRef.current=draft||working;
    return ()=>{dirtyRef.current=false};
  },[dirtyRef,draft,working]);
  useEffect(()=>{if(notice)dialog.current?.scrollTo(0,0)},[notice]);

  useEffect(()=>{
    if(!open||id)return;
    let active=true;
    db.rpc('project_ai',{p_ledger:ledger}).then(({data,error})=>{
      if(!active)return;
      if(error||typeof data!=='boolean')setReadError('تنظیمات هوش مصنوعی خوانده نشد.');
      else mode(data);
    });
    return ()=>{active=false};
  },[open,id,attempt,db,ledger]);

  useEffect(()=>{
    if(!open||!id||notice||item&&!pending)return;
    const controller=new AbortController();
    let timer:ReturnType<typeof setTimeout>;
    async function load(){
      const result=await db.rpc('dossier',{p_ledger:ledger,p_request:{action:'queue',offset:0}})
        .abortSignal(controller.signal);
      if(controller.signal.aborted)return;
      const queue:Dossier=result.data;
      const found=queue?.items?.find(i=>i.id===id);
      if(result.error||!found){
        setReadError('پیام ذخیره شده است. برای دیدن نتیجه دوباره تلاش کنید یا صندوق پیام را بررسی کنید.');
        return;
      }
      setReadError('');
      show(queue);
    }
    if(pending)timer=setTimeout(load,3000);
    else void load();
    return ()=>{controller.abort();clearTimeout(timer)};
  },[open,id,notice,db,ledger,attempt,item,pending]);

  const hint=draft?'ادامهٔ پیش‌نویس':id&&!notice?'ادامهٔ بررسی پیام':'ثبت با عکس، متن یا ویس';
  function edit(){upload.current='';fail('')}
  function close(){
    if(recording||working)return;
    dialog.current?.querySelectorAll('audio').forEach(a=>a.pause());
    dialog.current?.close();setOpen(false);
  }
  async function send(){
    if(locked||recording||ai===undefined)return;
    const body=new FormData();
    body.set('text',text);
    const all=voice?[...files,voice]:files;
    const invalid=invalidMessage(body,all);
    if(invalid)return fail(invalid);
    all.forEach(file=>body.append('files',file));
    wait(true);fail('');
    try{
      upload.current ||= crypto.randomUUID();
      const stored=await sendMessage(db,ledger,ai,upload.current,body,all);
      if(!stored)throw Error();
      message(stored);edit();write('');attach([]);record(undefined);changed();
      dialog.current?.scrollTo(0,0);
    }catch(e){
      fail(e instanceof Error&&e.message.startsWith('خطا')?e.message:'ارسال انجام نشد. اتصال را بررسی و دوباره تلاش کنید.');
    }finally{wait(false)}
  }
  async function choose(kind:string){
    if(locked)return;
    wait(true);fail('');
    try{
      await startDraft(db,ledger,id,kind);
      show(undefined);changed();
    }catch{fail('پیش‌نویس ساخته نشد. پیوست‌ها و نوع سند را بررسی و دوباره تلاش کنید.')}
    finally{wait(false)}
  }
  async function submit(body:Request){
    if(locked)return;
    wait(true);fail('');
    try{
      finish(await apply(body));changed();
    }catch{fail('تغییرات ثبت نشد. اطلاعات و آخرین وضعیت پیش‌نویس در صندوق را بررسی کنید.')}
    finally{wait(false)}
  }
  async function reset(){
    if(dialog.current?.querySelector('[data-review-dirty]')&&!await ask())return;
    mode(undefined);message('');show(undefined);finish('');fail('');setReadError('');
    dialog.current?.scrollTo(0,0);
  }
  const retryRead=readError&&<div role="alert">{readError} <button className={s.link} onClick={()=>{setReadError('');retry(n=>n+1)}}>تلاش دوباره</button></div>;
  return <>
    <button className={s.launch} data-assistant-launcher="" aria-label="باز کردن دستیار دفتر پروژه" aria-haspopup="dialog"
      aria-describedby="assistant-hint" data-open={open||undefined} data-draft={draft||!!id&&!notice||undefined}
      onClick={()=>{
        const live=document.querySelector<HTMLElement>('#content [data-phase]:not([data-phase=idle])');
        if(live){live.scrollIntoView({block:'center'});live.querySelector('button')?.focus();return}
        if(!id){mode(undefined);setReadError('')}
        dialog.current?.showModal();setOpen(true);
      }}>
      <span className={s.orbit} aria-hidden="true"/>
      <AssistantMark/>
      <span className={s.hint} id="assistant-hint">{hint}</span>
    </button>
    <dialog data-assistant="" ref={dialog} className={s.panel} data-large={large} dir="rtl" aria-label="دستیار دفتر پروژه"
      onCancel={e=>{e.preventDefault();close()}}>
      <header className={s.bar}>
        <AssistantMark/><div><strong>دستیار دفتر پروژه</strong><small title={project}>{project}</small></div>
        <button aria-label={large?'اندازهٔ معمولی':'بزرگ کردن دستیار'} onClick={()=>expand(!large)}>
          <Glyph path={large?'M9 3v6H3m12 12v-6h6':'M9 4H4v5m11 11h5v-5M4 4l6 6m10 10-6-6'}/></button>
        <button aria-label="کوچک کردن دستیار" disabled={working||recording} onClick={close}><Glyph path="M6 6l12 12M6 18 18 6"/></button>
      </header>
      {!id?<div className={s.compose}>
        <div className={s.intro}>
          <div className={s.seal}><AssistantMark/></div>
          <h2>چی برات ثبت کنم؟</h2>
          <p>عکس رسید، چک یا فاکتور رو بفرست. می‌تونی توضیحاتت رو بنویسی یا ویس ضبط کنی.</p>
          <span>{ai===undefined?(readError?'':'در حال بررسی تنظیمات…'):ai?'پیشنهاد هوش مصنوعی · تأیید با شما':'ثبت دستی · نوع سند را بعد از ارسال انتخاب کن'}</span>
        </div>
        {retryRead}
        <div className={s.box}>
          {files.map((file,i)=><div className={s.chip} key={i}><bdi>{file.name}</bdi>
            <button disabled={locked} aria-label={'حذف '+file.name} onClick={()=>{edit();attach(files.filter((_,j)=>i!==j))}}>×</button></div>)}
          <textarea aria-label="متن پیام" placeholder="پیامت رو اینجا بنویس…" rows={2} maxLength={8000} disabled={locked} value={text}
            onChange={e=>{edit();write(e.target.value)}}
            onKeyDown={e=>{if(e.key==='Enter'&&!e.nativeEvent.isComposing&&(e.metaKey||e.ctrlKey)){e.preventDefault();void send()}}}/>
          <div className={s.tools}>
            <input hidden ref={input} aria-label="پیوست پیام" type="file" multiple disabled={locked}
              onChange={e=>{edit();attach([...files,...Array.from(e.target.files||[])]);e.target.value=''}}/>
            <button title="افزودن پیوست" aria-label="افزودن پیوست" disabled={locked} onClick={()=>input.current?.click()}>
              <Glyph path="M20 11 11 20a6 6 0 0 1-8-9l9-9a4 4 0 0 1 6 6l-9 9a2 2 0 0 1-3-3l9-9"/></button>
            <VoiceRecorder voice={voice} busy={locked} onChange={f=>{edit();record(f)}} onRecording={listen}/>
            <button className={s.send} aria-label="ارسال پیام" title="ارسال پیام" disabled={locked||recording||!draft||ai===undefined} onClick={send}>
              <Glyph path="M12 20V4m-7 7 7-7 7 7"/></button>
          </div>
        </div>
        {working&&<span role="status">در حال ارسال…</span>}
        {error&&<div role="alert">{error}</div>}
        <small>{ai?'برای پیشنهاد ثبت، پیام و پیوست‌ها به OpenAI ارسال می‌شوند.':'ثبت نهایی فقط با تأیید شما انجام می‌شود.'}</small>
      </div>:<div className={s.thread}>
        {notice?<strong role="status">{notice}</strong>:<>
          {retryRead}
          {!readError&&(!item||pending)&&<p role="status">{pending?'در حال بررسی پیام…':'پیام ذخیره شد. در حال دریافت اطلاعات…'}</p>}
          {item&&data&&!pending&&<>
            {item.text&&<p className={s.bubble}>{item.text}</p>}
            {ai&&!!item.cards.length&&item.status==='ready'&&<strong>پیشنهاد هوش مصنوعی را بررسی کن</strong>}
            {review(item,data,locked,submit)}
            {!item.cards.length&&<>
              {ai&&<p>تشخیص خودکار انجام نشد. دستی ادامه بده.</p>}
              <strong>این پیام مربوط به چیست؟</strong>
              <div className={s.options}>{Object.entries(manualTypes).map(([kind,title])=>
                <button key={kind} disabled={locked} onClick={()=>choose(kind)}>{title}</button>)}</div>
            </>}
          </>}
          {error&&<div role="alert">{error}</div>}
          <small>پیام در صندوق پروژه هم در دسترس است.</small>
        </>}
        <button className={s.link} disabled={locked} onClick={reset}>پیام جدید</button>
      </div>}
    </dialog>
  </>
}
