'use client';

import {useEffect,useRef,useState,type ReactNode,type RefObject} from 'react';
import type {SupabaseClient} from '@supabase/supabase-js';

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
  media:(item:RecordItem|undefined,files:File[])=>ReactNode;
  review:(item:RecordItem,data:Dossier,busy:boolean,submit:(body:Request)=>void)=>ReactNode;
};
function Glyph({path}:{path:string}){
  return <svg width="21" height="21" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="1.8" fill="none" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={path}/></svg>
}

type Sent={id:string;text:string;ai:boolean;files:File[]};
type TurnProps=Pick<Props,'db'|'ledger'|'busy'|'changed'|'apply'|'review'|'media'> & {
  sent:Sent;open:boolean;onWorking:(delta:number)=>void
};

function ConversationTurn({sent,open,db,ledger,busy,changed,apply,review,media,onWorking}:TurnProps){
  const [data,show]=useState<Dossier>();
  const [notice,finish]=useState(''),[error,fail]=useState('');
  const [readError,setReadError]=useState(false),[attempt,retry]=useState(0);
  const [working,wait]=useState(false),[expanded,expand]=useState(false);
  const [visited,visit]=useState(false);
  const root=useRef<HTMLDivElement>(null);
  const {id}=sent;
  const item=data?.items[0];
  const pending=item?.status==='queued'||item?.status==='processing';
  const locked=busy||working;
  useEffect(()=>{
    if(!open||notice||item&&!pending)return;
    const controller=new AbortController();
    const timer=setTimeout(async()=>{
      const result=await db.rpc('dossier',{p_ledger:ledger,p_request:{action:'messages',item_id:id,offset:0}})
        .abortSignal(controller.signal);
      if(controller.signal.aborted)return;
      const page:Dossier=result.data;
      const found=page?.items?.find(i=>i.id===id);
      if(result.error||!found){setReadError(true);return}
      setReadError(false);
      show({...page,items:[found]});
    },pending?3000:0);
    return ()=>{controller.abort();clearTimeout(timer)};
  },[open,id,notice,db,ledger,attempt,item,pending]);
  async function act(action:()=>Promise<void>,message:string){
    if(locked)return;
    wait(true);onWorking(1);fail('');
    try{await action();changed()}
    catch{fail(message)}
    finally{wait(false);onWorking(-1)}
  }
  function choose(kind:string){
    return act(async()=>{
      await startDraft(db,ledger,id,kind);
      show(undefined);
    },'پیش‌نویس ساخته نشد. پیوست‌ها و نوع سند را بررسی و دوباره تلاش کنید.');
  }
  function submit(body:Request){
    return act(async()=>{
      const result=await apply(body);
      if(body.action==='save'){show(undefined);expand(false)}
      else finish(result);
    },'تغییرات ثبت نشد. اطلاعات و آخرین وضعیت پیش‌نویس در صندوق را بررسی کنید.');
  }
  const ready=item?.status==='ready'&&!notice;
  const cards=!!item?.cards.length;
  return <div ref={root} className={s.turn} data-turn={id}>
    <div className={s.bubble}>
      {sent.text&&<div dir="auto">{sent.text}</div>}
      {media(item,sent.files)}
    </div>
    {notice?<strong role="status">{notice}</strong>:readError?
      <div role="alert">پیام ذخیره شد. دریافت وضعیت ممکن نشد. <button className={s.link} onClick={()=>{setReadError(false);retry(n=>n+1)}}>تلاش دوباره</button></div>
      :!item||pending?<small role="status">{pending?'در حال بررسی پیام…':'پیام ذخیره شد. در حال دریافت اطلاعات…'}</small>
      :ready?<>
        <button type="button" className={s.link} aria-expanded={expanded} disabled={locked} onClick={()=>{
          visit(true);expand(!expanded);
          if(!expanded)root.current?.scrollIntoView({block:'start'});
        }}>{expanded?'بستن بررسی':cards?(sent.ai?'بررسی پیشنهاد هوش مصنوعی':'بررسی پیش‌نویس'):'انتخاب نوع و ثبت'}</button>
        {visited&&cards&&data&&<div className={s.content} hidden={!expanded}>{review(item,data,locked,submit)}</div>}
        {expanded&&!cards&&<>
          <strong>این پیام مربوط به چیست؟</strong>
          <div className={s.options}>{Object.entries(manualTypes).map(([kind,title])=>
            <button key={kind} disabled={locked} onClick={()=>choose(kind)}>{title}</button>)}</div>
        </>}
      </>:<small>{item.status==='confirmed'?'ثبت شد':item.status==='rejected'?'رد شد':'برای بررسی این پیام به صندوق پروژه بروید.'}</small>}
    {error&&<div role="alert">{error}</div>}
  </div>
}

export default function FloatingAssistant({db,ledger,project,busy,dirty:dirtyRef,changed,apply,review,media}:Props){
  const dialog=useRef<HTMLDialogElement>(null), input=useRef<HTMLInputElement>(null);
  const upload=useRef('');
  const thread=useRef<HTMLDivElement>(null),editor=useRef<HTMLTextAreaElement>(null);
  const follow=useRef(true);
  const [open,setOpen]=useState(false),[large,expand]=useState(false);
  const [ai,mode]=useState<boolean>(),[attempt,retry]=useState(0);
  const [text,write]=useState(''),[files,attach]=useState<File[]>([]),[voice,record]=useState<File>();
  const [recording,listen]=useState(false),[working,wait]=useState(false);
  const [history,append]=useState<Sent[]>([]);
  const [actions,count]=useState(0);
  const [error,fail]=useState(''),[readError,setReadError]=useState('');
  const chatting=history.length>0;
  const locked=busy||working;
  const draft=!!(text||files.length||voice||recording);
  useEffect(()=>{
    dirtyRef.current=draft||working||actions>0;
    return ()=>{dirtyRef.current=false};
  },[dirtyRef,draft,working,actions]);
  useEffect(()=>{
    if(!history.length)return;
    const list=thread.current;
    if(!list)return;
    follow.current=true;
    list.scrollTop=list.scrollHeight;
    if(!matchMedia('(pointer: coarse)').matches)editor.current?.focus({preventScroll:true});
    const observer=new ResizeObserver(()=>{
      if(follow.current&&!list.querySelector('[aria-expanded=true]'))list.scrollTop=list.scrollHeight;
    });
    observer.observe(list);
    for(const turn of list.children)observer.observe(turn);
    return ()=>observer.disconnect();
  },[history]);

  useEffect(()=>{
    if(!open)return;
    let active=true;
    db.rpc('project_ai',{p_ledger:ledger}).then(({data,error})=>{
      if(!active)return;
      if(error||typeof data!=='boolean')setReadError('تنظیمات هوش مصنوعی خوانده نشد.');
      else mode(data);
    });
    return ()=>{active=false};
  },[open,attempt,db,ledger]);

  const hint=draft?'ادامهٔ پیش‌نویس':chatting?'ادامهٔ گفتگو':'ثبت با عکس، متن یا ویس';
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
      const sent={id:stored,text:text.trim(),ai,files:all};
      append(list=>list.some(m=>m.id===stored)?list:[...list,sent]);
      edit();write('');attach([]);record(undefined);changed();
    }catch(e){
      fail(e instanceof Error&&e.message.startsWith('خطا')?e.message:'ارسال انجام نشد. اتصال را بررسی و دوباره تلاش کنید.');
    }finally{wait(false)}
  }
  const retryRead=readError&&<div role="alert">{readError} <button className={s.link} onClick={()=>{setReadError('');retry(n=>n+1)}}>تلاش دوباره</button></div>;
  return <>
    <button className={s.launch} data-assistant-launcher="" aria-label="باز کردن دستیار دفتر پروژه" aria-haspopup="dialog"
      aria-describedby="assistant-hint" data-open={open||undefined} data-draft={draft||chatting||undefined}
      onClick={()=>{
        const live=document.querySelector<HTMLElement>('#content [data-phase]:not([data-phase=idle])');
        if(live){live.scrollIntoView({block:'center'});live.querySelector('button')?.focus();return}
        mode(undefined);setReadError('');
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
      {chatting&&<div ref={thread} className={s.thread} aria-label="پیام‌های این گفتگو" role="region"
        onScroll={({currentTarget:list})=>{follow.current=list.scrollHeight-list.scrollTop-list.clientHeight<24}}>
        {history.map(sent=><ConversationTurn key={sent.id} {...{sent,db,ledger,open,busy,changed,apply,review,media}}
          onWorking={delta=>count(n=>n+delta)}/>)}
      </div>}
      <div className={s.compose} data-chat={chatting}>
        {!chatting&&<div className={s.intro}>
          <div className={s.seal}><AssistantMark/></div>
          <h2>چی برات ثبت کنم؟</h2>
          <p>عکس رسید، چک یا فاکتور رو بفرست. می‌تونی توضیحاتت رو بنویسی یا ویس ضبط کنی.</p>
          <span>{ai===undefined?(readError?'':'در حال بررسی تنظیمات…'):ai?'پیشنهاد هوش مصنوعی · تأیید با شما':'ثبت دستی · نوع سند را بعد از ارسال انتخاب کن'}</span>
        </div>}
        {retryRead}
        <div className={s.box}>
          {!!files.length&&<div className={s.files}>{files.map((file,i)=><div className={s.chip} key={i}><bdi>{file.name}</bdi>
            <button disabled={locked} aria-label={'حذف '+file.name} onClick={()=>{edit();attach(files.filter((_,j)=>i!==j))}}>×</button></div>)}</div>}
          <textarea ref={editor} aria-label="متن پیام" placeholder="پیامت رو اینجا بنویس…" rows={chatting?1:2} maxLength={8000} disabled={locked} value={text}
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
      </div>
    </dialog>
  </>
}
