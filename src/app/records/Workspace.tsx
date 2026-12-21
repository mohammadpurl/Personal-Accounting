'use client';
import {useCallback,useEffect,useState,useRef, type RefObject,type FormEvent} from 'react';
import {usePathname} from 'next/navigation';
import ProjectHome, {Transactions} from './ProjectHome';
import ReportQuestion from './ReportQuestion';
import Auth from './Auth';
import Bots from './Bots';
import {Icon,Dropdown} from '@/components/ui';
import {ShellFrame} from '@/components/shell-frame';
import {EmptyState} from '@/components/table';
import {formatJalali,todayTehran} from '@/lib/jalali';
import {includesFa,initialsFa} from '@/lib/text';
import {formatToman,toPersianDigits} from '@/lib/money';
import {createClient,type Session,type SupabaseClient} from '@supabase/supabase-js';
import {VoiceMessage,VoiceRecorder} from './Voice';
import {labels,summary,sourceText,entryLine,workLines,type Work,type Dossier,type RecordItem,type Named} from '@/lib/dossier';
import {toLatinDigits} from '@/lib/money';
import {moneyText,approvable,approval,destination as suggestedTarget,projectAllowed} from '@/lib/review-text';
import {DOC_CATEGORIES} from '@/lib/drafts';
import s from './records.module.css';

const url=process.env.NEXT_PUBLIC_SUPABASE_URL, key=process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
const fields:Record<string,string[]>={
  payment:['amount_rial','account_id','stage_id','occurred_on','description','settles'],
  receipt:['amount_rial','account_id','occurred_on','description'],
  work_log:['headcount','wage_rial','paid','account_id','stage_id','work_date','description'],
  cheque:['direction','amount_rial','account_id','due_date','bank','sayad_no','settles'],
  document:['title','synopsis','category_code','stage_id','block','floor','unit','material','measure','quantity'],
  daily_note:['body','note_date','stage_id','material','measure','quantity'],stage_progress:['stage_id','progress_pct'],
  transfer:['amount_rial','from_account_id','to_account_id','occurred_on']
};
const names={...labels,block:'بلوک',floor:'طبقه',unit:'واحد',material:'مصالح',measure:'واحد اندازه‌گیری',quantity:'مقدار (+ ورود، − خروج)'} as Record<string,string>;
function options(list:Named[]){return list.map(x=><option key={x.id} value={x.id}>{x.name} {x.role||labels[x.kind||'']} · {x.id.slice(0,8)}</option>)}
function check<T>(r:{error:unknown;data:T}):T { if(r.error) throw r.error; return r.data }
type Run=(fn:()=>Promise<void>)=>void;

const tabs=[
  ['home','grid','داشبورد'],
  ['people','users','اشخاص'],['inbox','inbox','پیام‌ها'],['reports','bars','گزارش‌ها'],['bots','msg','ربات‌ها'],['accounts','wallet','حساب‌ها']
] as const;
type Tab=typeof tabs[number][0];
const paths:Record<Tab,string>={home:'/',people:'/people',inbox:'/inbox',accounts:'/transactions',reports:'/reports',bots:'/bots'};
const legacy:Record<string,Tab>={'/archive':'inbox','/documents':'inbox','/notes':'inbox','/workers':'people','/cheques':'reports','/stages':'reports','/guide':'inbox'};
type Props={db:SupabaseClient;run:Run;say:(v:string)=>void;busy:boolean};
const brand=<div className={s.brand}><span><Icon name="folder"/></span>دفتر پروژه</div>;
export default function Records(){
  const [client,setClient]=useState<SupabaseClient>();
  const [session,setSession]=useState<Session|null>(null);
  const [recovery,setRecovery]=useState(false);
  const [notice,setNotice]=useState('');
  const [busy,setBusy]=useState(false);
  useEffect(()=>{
    if(!url||!key)return;
    const db=createClient(url,key);
    const {data}=db.auth.onAuthStateChange((event,v)=>{
      setClient(db);setSession(v);
      if(event==='PASSWORD_RECOVERY'){sessionStorage.setItem('records-recovery','1');setRecovery(true)}
      if(event==='INITIAL_SESSION'&&v&&sessionStorage.getItem('records-recovery'))setRecovery(true);
      if(event==='SIGNED_OUT'){sessionStorage.removeItem('records-recovery');setRecovery(false);setNotice('')}
    });
    return ()=>data.subscription.unsubscribe();
  },[]);
  useEffect(()=>{
    if(!notice||busy)return;
    const t=setTimeout(()=>setNotice(''),10000);
    return ()=>clearTimeout(t)
  },[notice,busy]);
  const run:Run=async fn=>{
    if(busy)return;
    setBusy(true);setNotice('');
    try{await fn()}catch(e){setNotice(e instanceof Error&&e.message.startsWith('خطا')?e.message:'عملیات انجام نشد. اتصال و دسترسی خود را بررسی کنید.')}
    finally{setBusy(false)}
  };
  if(!client)return <main className={s.loading}>{brand}<p role="status">{!url||!key?'اتصال به دفتر تنظیم نشده است.':'در حال باز کردن دفتر…'}</p></main>;
  if(!session||recovery)return <Auth db={client} recovery={recovery} onRecovered={()=>{sessionStorage.removeItem('records-recovery');setRecovery(false)}}/>;
  return <main className={s.shell}>
    {busy&&<div role="status" className={s.progress}>در حال انجام…</div>}
    {notice&&<div role="status" className={s.notice}>{notice}<button aria-label="بستن پیام" onClick={()=>setNotice('')}><Icon name="x"/></button></div>}
    <Office key={session.user.id} session={session} db={client} run={run} say={setNotice} busy={busy}/>
  </main>
}
function Office({db,run,say,session,busy}:Props&{session:Session}){
  const [projects,setProjects]=useState<Named[]>();
  const [ledger,setLedger]=useState('');
  const [retry,setRetry]=useState(0);
  const [failed,setFailed]=useState(false);
  const [create,setCreate]=useState(false);
  const [construction,setConstruction]=useState(false);
  const [pending,setPending]=useState({ledger:'',count:0});
  useEffect(()=>{
    if(!ledger)return;
    let active=true;
    const update=async()=>{
      const {count,error}=await db.from('inbox_items').select('id',{count:'exact',head:true}).eq('ledger_id',ledger).eq('status','ready');
      if(active)setPending(error||count===null?{ledger:'',count:0}:{ledger,count});
    };
    void update();
    const timer=setInterval(()=>{if(!document.hidden)void update()},20000);
    return ()=>{active=false;clearInterval(timer)};
  },[db,ledger,busy]);
  const path=usePathname();
  const tab=tabs.find(([id])=>paths[id]===path)?.[0]??legacy[path]??'home';
  const projectKey='active-project:'+session.user.id;
  const [projectError,setProjectError]=useState('');
  const startIntent=useRef(false);
  const draft=useRef(false);
  const canLeave=useCallback(()=>{
    if(busy)return false;
    if(draft.current&&!window.confirm('پیام ارسال نشده است. از این بخش خارج می‌شوید؟'))return false;
    draft.current=false;
    return true;
  },[busy]);
  useEffect(()=>{
    const unload=(event:BeforeUnloadEvent)=>{
      if(draft.current||busy){event.preventDefault();event.returnValue=true}
    };
    // A browser traversal can activate the new route before popstate reaches React.
    const navigation=(window as Window & {navigation?:EventTarget}).navigation;
    const traverse=(event:Event)=>{
      const e=event as Event & {navigationType:string;destination:{url:string}};
      if(e.navigationType!=='traverse'||!e.cancelable||new URL(e.destination.url).pathname===path)return;
      if(!canLeave())e.preventDefault();
    };
    const back=(event:PopStateEvent)=>{
      if(location.pathname===path)return;
      if(!canLeave()){
        event.stopImmediatePropagation();
        window.history.pushState(null,'',path);
        return;
      }
      setCreate(false);
    };
    navigation?.addEventListener('navigate',traverse);
    window.addEventListener('beforeunload',unload);
    window.addEventListener('popstate',back,true);
    return ()=>{
      navigation?.removeEventListener('navigate',traverse);
      window.removeEventListener('beforeunload',unload);
      window.removeEventListener('popstate',back,true);
    };
  },[path,busy,canLeave]);
  useEffect(()=>{
    let active=true;
    db.from('ledgers').select('id,name,workspace_id,memberships!inner(role,user_id)').eq('kind','project').eq('memberships.role','owner').eq('memberships.user_id',session.user.id)
      .is('archived_at',null).order('created_at').then(({data,error})=>{
        if(!active)return;
        setFailed(!!error);
        if(!data)return;
        let saved='';
        try{saved=sessionStorage.getItem(projectKey)||''}catch{}
        setProjects(data);setLedger(prev=>data.some(x=>x.id===prev)?prev:data.find(x=>x.id===saved)?.id||data[0]?.id||'');
      });
    return ()=>{active=false};
  },[db,retry,session.user.id,projectKey]);
  useEffect(()=>{
    if(ledger)try{sessionStorage.setItem(projectKey,ledger)}catch{}
  },[ledger,projectKey]);
  const project=projects?.find(x=>x.id===ledger);
  const destination=project?.name||'';
  const onboarding=create||!ledger;
  function selectTab(id:Tab,record=false){
    if(id!==tab&&canLeave()){
      startIntent.current=record;
      window.history.pushState(null,'',paths[id]);
      window.scrollTo(0,0);
      say('');
    }
  }
  const logout=()=>{if(canLeave())run(async()=>{const {error}=await db.auth.signOut({scope:'local'});if(error)throw error})};
  const owner=session.user.email||session.user.phone||'صاحب‌کار';
  const menu=Object.fromEntries(tabs.map(([id,icon,label])=>[id,{id,icon,label,action:()=>selectTab(id)}]));
  if(failed||!projects||onboarding)return <div className={s.root}>
    <header className={s.header}>{brand}
      <button className={s.ghost} onClick={logout}><Icon name="out"/>خروج</button>
    </header>
    {failed?<section className={s.start}><h2>پروژه‌ها بارگذاری نشدند</h2><button onClick={()=>{setFailed(false);setRetry(n=>n+1)}}>تلاش دوباره</button></section>:
      !projects?<div role="status" className={s.start}>در حال دریافت پروژه‌ها…</div>:
      onboarding?<section className={s.start}>
        <span className={s.stamp}><Icon name="building"/></span>
        <h1>{projects.length?'پروژهٔ جدید':'اولین پروژه‌ات را بساز'}</h1>
        <p>هر پروژه دفتر مستقلی برای اشخاص، اسناد و حساب‌ها دارد.</p>
        <form onSubmit={e=>{e.preventDefault();const input=new FormData(e.currentTarget);const name=String(input.get('name')).trim();
          if(!name){setProjectError('نام پروژه را بنویسید.');return}
          run(async()=>{
            setProjectError('');
            const stages=String(input.get('stages')||'').split('\n').map(x=>x.trim()).filter(Boolean);
            const {data:id,error}=await (construction?db.rpc('open_project',{p_name:name}):
              db.rpc('open_general_project',{p_name:name,p_stages:stages}));
            if(error||!id){setProjectError('ساخت پروژه انجام نشد. اتصال را بررسی و دوباره تلاش کنید.');return}
            setProjects([...projects,{id,name}]);setLedger(id);window.history.replaceState(null,'','/');setCreate(false);setRetry(n=>n+1)
          })}}>
          <label>نام پروژه<input name="name" maxLength={120} required placeholder="مثلاً راه‌اندازی فروشگاه یا تولید محتوا"/></label>
          <label>الگوی پروژه<select value={construction?'building':'general'} onChange={e=>setConstruction(e.target.value==='building')}>
            <option value="general">عمومی با مراحل دلخواه</option><option value="building">ساختمان با مراحل آماده</option>
          </select></label>
          {!construction&&<label>مراحل پروژه، هر مرحله در یک خط (اختیاری)
            <textarea name="stages" rows={4} defaultValue={'برنامه‌ریزی\nاجرا\nتحویل'}/></label>}
          {projectError&&<strong role="alert">{projectError}</strong>}
          <button type="submit" disabled={busy}>ساخت پروژه<Icon name="left"/></button>
          {ledger&&<button type="button" onClick={()=>setCreate(false)}>انصراف</button>}
        </form>
      </section>:null}
  </div>;
  return <ShellFrame calm active={tab} workspaceName={destination} ownerName={owner}
    title={tab==='people'?'پرونده اشخاص':tabs.find(x=>x[0]===tab)![2]}
    subtitle={formatJalali(todayTehran(),{weekday:true})}
    pending={pending.ledger===ledger?pending.count:0}
    main={[menu.home,{...menu.inbox,badge:'inbox'},menu.people,menu.accounts]}
    project={[menu.reports,menu.bots,{icon:'plus',label:'پروژهٔ جدید',action:()=>{if(canLeave())setCreate(true)}}]}
    footer={<li><button type="button" title="خروج" onClick={logout}><Icon name="out"/><span className="lbl">خروج</span></button></li>}
    toolbar={<>
      <span className="sr-only" id="projectDdLbl">پروژهٔ فعال</span>
      <Dropdown className="project-dd" labelledBy="projectDdLbl" value={ledger}
        options={[...projects.map(x=>({value:x.id,label:'پروژه: '+x.name})),{value:'new',label:'＋ ساخت پروژه'}]}
        onChange={id=>{if(id===ledger||!canLeave())return;if(id==='new'){setCreate(true);return}setLedger(id);say('')}}/>
      {tab!=='inbox'&&<button className="btn capture-top primary" onClick={()=>selectTab('inbox',true)}><Icon name="mic"/>ضبط ویس</button>}
    </>}>
    {tab==='home'?<ProjectHome key={ledger} reviews={refresh=><OpenReviews {...{db,ledger,run,say,busy,refresh}} inbox={()=>selectTab('inbox')}/>}  db={db} ledger={ledger} go={selectTab} pending={pending.ledger===ledger?pending.count:undefined}/>:<div className={s.root}>
      {tab==='bots'?<Bots key={ledger} {...{db,ledger,destination,run,say}}/>:
        <Desk key={ledger+tab} {...{startIntent,ledger,db,run,say,busy,tab,destination}} markDraft={value=>{draft.current=value}}/>}
    </div>}
  </ShellFrame>
}
const kinds=['worker','crew','supplier','contractor','designer','supervisor','office','partner','other'];
function category(k?:string){return !k||k==='other'?'سایر':labels[k]||k}
function Directory({data,work,open,add}:{data:Dossier;work?:Work;open:(id:string)=>void;add:(v:object)=>Promise<void>}){
  const [term,filter]=useState('');
  const [type,choose]=useState('');
  const [error,fail]=useState('');
  const [saving,save]=useState(false);
  const dialog=useRef<HTMLDialogElement>(null);
  const people=data.people.filter(p=>(!type||p.kind===type)&&includesFa([p.name,p.role,category(p.kind)].join(' '),term.trim()));
  const balances=new Map(work?.balances.map(x=>[x.person,BigInt(x.amount)]));
  function show(){fail('');dialog.current?.querySelector('form')?.reset();dialog.current?.showModal()}
  return <>
    <div className={s.heading}><div className={s.identity}><Icon name="users"/><h2>فهرست اشخاص</h2><span className={s.tag}>{toPersianDigits(data.people.length)} نفر</span></div>
      <button className="btn primary" onClick={show}><Icon name="plus"/>پرونده جدید</button></div>
    <section className={`glass panel ${s.directory}`}>{data.people.length?<>
      <div className={s.tools}><label><Icon name="search"/><input aria-label="جست‌وجوی اشخاص" type="search" placeholder="جست‌وجوی نام یا تخصص" value={term} onChange={e=>filter(e.target.value)}/></label>
        <select aria-label="فیلتر نوع همکاری" value={type} onChange={e=>choose(e.target.value)}><option value="">همهٔ اشخاص</option>{kinds.map(k=><option key={k} value={k}>{category(k)}</option>)}</select></div>
      <div className={s.cols}><span>نام و تخصص</span><span>نوع همکاری</span><span>مانده حساب</span></div>
      {!people.length&&<p className={s.noResults}>شخصی با این مشخصات پیدا نشد.</p>}
      {people.map(p=>{
        const amount=balances.get(p.id)||0n;
        return <button key={p.id} className={s.contact} onClick={()=>open(p.id)}>
          <span className={s.identity}><span className={s.avatar}>{initialsFa(p.name)}</span><span><b>{p.name}</b><small>{p.role||category(p.kind)}</small></span></span>
          <span className={s.tag}>{category(p.kind)}</span>
          <span className={s.balance}>{!work?'—':amount===0n?'تسویه':formatToman(amount<0n?-amount:amount)}<small>{amount>0n?'طلب از پروژه':amount<0n?'پیش‌پرداخت':''}</small></span>
          <Icon name="left"/></button>})}
    </>:<EmptyState icon="users" title="هنوز پرونده‌ای ثبت نشده است" text="برای افزودن همکار، مشتری یا شرکت، «پرونده جدید» را بزنید. اسناد و پرداخت‌های تأییدشده در پروندهٔ هر شخص نمایش داده می‌شوند."/>}</section>
    <dialog ref={dialog} className={s.dialog} aria-labelledby="new-person" onCancel={e=>{if(saving)e.preventDefault()}}>
      <div className={s.heading}><div><h2 id="new-person">پرونده جدید</h2><p>{data.project}</p></div><button className={s.ghost} disabled={saving} onClick={()=>dialog.current?.close()} aria-label="بستن"><Icon name="x"/></button></div>
      <form onSubmit={async e=>{
        e.preventDefault();const form=e.currentTarget;
        const input=new FormData(form);
        const name=String(input.get('name')).trim();
        if(!name){fail('نام شخص را وارد کنید.');return}
        save(true);fail('');
        try{await add({action:'add',name,role:String(input.get('role')).trim(),kind:input.get('kind')})}
        catch{fail('ذخیرهٔ پرونده انجام نشد. اطلاعات شما حفظ شده است. دوباره تلاش کنید.')}
        finally{save(false)}
      }}>
        <label>نام و نام خانوادگی یا نام شرکت<input name="name" required maxLength={120} placeholder="مثلاً رضا محمدی" autoComplete="off"/></label>
        <label>نوع همکاری<select required name="kind" defaultValue=""><option value="" disabled>انتخاب کنید</option>{kinds.map(k=><option key={k} value={k}>{category(k)}</option>)}</select></label>
        <label>تخصص یا سمت (اختیاری)<input name="role" maxLength={100} placeholder="مثلاً مدیر فروش"/></label>
        {error&&<strong role="alert">{error}</strong>}
        <div className={s.row}><button type="submit" disabled={saving}>{saving?'در حال ثبت…':'ایجاد پرونده'}</button><button disabled={saving} type="button" onClick={()=>dialog.current?.close()}>انصراف</button></div>
      </form>
    </dialog>
  </>
}
function Desk({startIntent,busy,ledger,db,run,say,tab,destination,markDraft}:Props&{ledger:string;tab:Tab;destination:string;startIntent:RefObject<boolean>;markDraft:(v:boolean)=>void}){
  const [loadError,setLoadError]=useState(false);
  const [person,pick]=useState(''),[offset,page]=useState(0),[tick,refresh]=useState(0);
  const [data,setData]=useState<Dossier>();
  const [q,search]=useState('');
  const [archive,setArchive]=useState('');
  const [work,setWork]=useState<Work>();
  const upload=useRef('');
  const [recording,setRecording]=useState(false);
  const [voice,setVoice]=useState<File>();
  const composer=useRef<HTMLFormElement>(null);
  function hasDraft(file?:File){
    return Boolean(file||composer.current?.querySelector('textarea')?.value||composer.current?.querySelector('input')?.files?.length);
  }
  const processing=data?.items.some(i=>['queued','processing'].includes(i.status));
  const reload=()=>refresh(x=>x+1);
  useEffect(()=>{
    if(tab!=='inbox'||person||archive)return;
    const timer=setInterval(()=>{
      if(!document.hidden&&!document.activeElement?.closest('article form')&&!document.querySelector('article form[data-editing],article [data-choosing]'))refresh(x=>x+1);
    },processing?4000:15000);
    return ()=>clearInterval(timer);
  },[tab,person,archive,processing]);
  useEffect(()=>{
    let active=true;
    if(tab==='reports'){
      const controller=new AbortController();
      db.rpc('dossier',{p_ledger:ledger,p_request:{action:'report'}}).abortSignal(controller.signal).then(({data,error})=>{
        if(controller.signal.aborted)return;
        const report:Work|undefined=data?.work;
        setLoadError(!!error||!report);
        setWork(report);
        setData(report?{...data,items:[],entries:[],accounts:[],stages:report.progress.filter(stage=>stage.id)}:undefined);
      });
      return ()=>controller.abort();
    }
    db.rpc('project_work',{p_ledger:ledger,p_request:{action:'report'}}).then(r=>{if(active&&!r.error)setWork(r.data)});
    db.rpc('dossier',{p_ledger:ledger,p_request:{action:archive?'search':person?'history':'queue',person,offset,q:archive}}).then(r=>{
      if(!active)return;
      setLoadError(!!r.error);
      if(r.error)return;
      setData(r.data);
    });
    return ()=>{active=false};
  },[db,ledger,person,offset,tick,say,archive,tab]);
  const request=async (p_request:object)=>check(await db.rpc('dossier',{p_ledger:ledger,p_request}));
  function navigate(id:string,n=0,term=''){setData(undefined);pick(id);page(n);search('');setArchive(term);reload()}
  function task(p_request:object){run(async()=>{
    setWork(check(await db.rpc('project_work',{p_ledger:ledger,p_request})));
    reload();
  })}
  const readBlob=(id:string)=>readAttachment(db,ledger,id);
  async function download(id:string){
    const {blob,path}=await readBlob(id);
    const a=document.createElement('a');a.href=URL.createObjectURL(blob);a.download=path.split('/').pop();a.click();
    setTimeout(()=>URL.revokeObjectURL(a.href),30000);
  }

  const current=data?.people.find(x=>x.id===person);
  if(loadError&&!data&&tab!=='inbox'&&tab!=='reports')return <section role="alert"><h2>دریافت اطلاعات پروژه ممکن نشد</h2><p>اتصال اینترنت و دسترسی به پروژه را بررسی کنید.</p><button onClick={()=>{setLoadError(false);reload()}}>تلاش دوباره</button></section>
  if(tab==='people'&&!person)return data?<Directory data={data} work={work} open={id=>navigate(id)} add={async body=>{
    const {id}=await request(body);navigate(id);say('پرونده با موفقیت ایجاد شد.')
  }}/>:<p role="status">در حال دریافت اشخاص…</p>;
  return <>
    <div className={s.heading}>
      <div>{person&&<button className={s.ghost} onClick={()=>navigate('')}><Icon name="right"/>همهٔ اشخاص</button>}
      {person&&<h2>{current?.name||'پرونده شخص'}</h2>}
      <p>{person?[current?.role||category(current?.kind),destination].join(' · '):destination}</p></div>
      <button onClick={reload}>تازه‌سازی</button>
    </div>
    {tab==='inbox'&&<section className="glass panel"><h2>ارسال پیام، رسید یا سند</h2>
      <p hidden={recording}>ویس به متن تبدیل می‌شود. از تصویر رسید، مبلغ و طرف حساب استخراج می‌شود. برای خلاصهٔ سند، فایل PDF، Word یا متن بفرستید.</p>
      {loadError&&<p role="alert">دریافت پیام‌ها ممکن نشد. تازه‌سازی را بزنید.</p>}
      <form ref={composer} onChange={()=>{upload.current='';markDraft(true)}} onSubmit={e=>{e.preventDefault();const form=e.currentTarget;const body=new FormData(form);
        if(recording||busy)return;
        if(voice)body.append('files',voice);
        const files=body.getAll('files').filter((f):f is File=>typeof f!=='string'&&f.size>0);
        if(files.length>10)return say('حداکثر ۱۰ فایل با احتساب ویس ضبط‌شده بفرستید.');
        if(files.some(f=>f.size>25*1024*1024))return say('حجم هر فایل باید حداکثر ۲۵ مگابایت باشد.');
        if(files.reduce((sum,f)=>sum+f.size,0)>=32*1024*1024)return say('حجم پیام باید کمتر از ۳۲ مگابایت باشد. پیوست‌ها را جداگانه بفرستید.');
        run(async()=>{
          upload.current ||= crypto.randomUUID();body.set('upload',upload.current);body.set('ledger',ledger);
          const token=(await db.auth.getSession()).data.session?.access_token;
          const result=await fetch('/api/records',{method:'POST',headers:{Authorization:'Bearer '+token},body});
          if(result.status===413)throw Error('خطا در ارسال. حجم پیام از حد مجاز بیشتر است. پیوست‌ها را جداگانه بفرستید.');
          if(!result.ok)throw Error('خطا در دریافت پیام. نوع و حجم فایل یا تنظیمات سرور را بررسی کنید.');
          form.reset();setVoice(undefined);upload.current='';markDraft(false);navigate('');say('پیام در صف پردازش است. نتیجه در همین صفحه نمایش داده می‌شود.');
        })}}>
        <VoiceRecorder {...{voice,busy,startIntent}}
          onRecording={active=>{setRecording(active);markDraft(active||hasDraft(voice))}}
          onChange={file=>{upload.current='';setVoice(file);markDraft(hasDraft(file))}}/>
        <div style={{display:recording?'none':'grid',gap:12,minWidth:0,gridTemplateColumns:'minmax(0,1fr)'}}>
          <textarea disabled={busy} name="text" maxLength={8000} placeholder="شرح رسید، نام شخص یا توضیح فایل…"/>
          <input disabled={busy} name="files" type="file" multiple aria-label="ویس، تصویر یا سند"/>
          <button disabled={recording||busy} type="submit">ارسال برای بررسی</button>
        </div>
      </form><small>تا ۱۰ فایل، هر تصویر تا ۱۵، مجموع تصاویر تا ۳۰ و هر ویس تا ۲۵ مگابایت. کل پیام کمتر از ۳۲ مگابایت باشد. پیام و فایل‌های قابل خواندن برای پردازش به OpenAI فرستاده می‌شوند. ثبت مالی فقط با تأیید شما انجام می‌شود.</small>
</section>}
    {tab==='accounts'&&<section className="glass panel"><h2>حساب‌های در دسترس</h2>
      {data?.accounts.map(a=><p key={a.id}>{a.name}</p>)}{data?.accounts.length===0&&<p>هنوز حسابی ثبت نشده است.</p>}
      <details open><summary>افزودن حساب پروژه</summary><form onSubmit={e=>{e.preventDefault();const f=e.currentTarget;
        run(async()=>{check(await db.from('accounts').insert({ledger_id:ledger,...Object.fromEntries(new FormData(f))}));f.reset();reload();say('حساب اضافه شد.')})}}>
        <input name="name" required placeholder="نام حساب"/><select name="kind"><option value="bank">بانک</option><option value="cash">نقد</option></select><button type="submit">افزودن</button></form></details>
    </section>}
    {tab==='accounts'&&<div className="overview"><Transactions db={db} ledger={ledger}/></div>}
    {tab==='reports'&&<ReportQuestion key={tick} db={db} ledger={ledger}/>}
    {tab==='reports'&&loadError&&<p role="alert">دریافت فهرست پروژه ممکن نشد. تازه‌سازی را بزنید.</p>}
    {data&&<>
      {tab==='reports'&&work&&<section className="glass panel">
        <details open><summary>برنامهٔ کار، سررسیدها، مقادیر اسناد و هزینهٔ مراحل</summary>
        <form onSubmit={e=>{e.preventDefault();task({action:'task',...Object.fromEntries(new FormData(e.currentTarget))})}}>
          <input required name="title" placeholder="شرح کار"/><input required name="due" type="date" aria-label="موعد"/>
          <select required name="person" defaultValue=""><option value="">مسئول</option>{options(data.people)}</select>
          <select name="stage"><option value="">مرحله</option>{options(data.stages)}</select><button type="submit">ثبت کار</button>
        </form>
        {work.tasks.filter(t=>!person||person===t.person).map(t=><div key={t.id} className={s.row}>
          <button onClick={()=>task({action:'toggle',id:t.id,done:!t.done})}>{t.done?'بازگشایی':'انجام شد'}</button>
          {t.title} · {data.people.find(p=>p.id===t.person)?.name} · {t.due} {t.late&&<strong>عقب‌افتاده</strong>}
        </div>)}
        {workLines({...work,tasks:[]},data.people).map((line,n)=><p key={n}>{line}</p>)}
      </details></section>}

      {(tab==='inbox'||person)&&<>
      <section className="glass panel">
        {tab==='inbox'&&<>        <form onSubmit={e=>{e.preventDefault();navigate('',0,toLatinDigits(String(new FormData(e.currentTarget).get('term'))).trim())}}>
          <input required name="term" placeholder="نام سند، شماره واحد یا متن ویس"/><button type="submit">جست‌وجو در کل بایگانی تأییدشده</button></form>

        {archive&&<button onClick={()=>navigate('')}>بازگشت به پیام‌های ورودی</button>}</>}
        <input value={q} onChange={e=>search(e.target.value)} placeholder="جست‌وجو در متن ویس، نام، واحد و شرح این صفحه"/>
        {person&&<><h2>گردش حساب، تعهدات و چک‌ها</h2>{!data.entries.length&&<p>هنوز تراکنشی برای این شخص ثبت نشده است.</p>}{data.entries.filter(x=>entryLine(x).includes(q)).map(x=><p key={x.id}>{entryLine(x)}</p>)}</>}
      </section>
      <h2>{archive?'نتایج جست‌وجوی «'+archive+'»':person?'پیام‌ها و فایل‌های تأییدشده':'بررسی و انتساب به پرونده'}</h2>
      {!data.items.length&&<p>پیامی برای نمایش وجود ندارد.</p>}
      {data.items.filter(i=>[sourceText(i),...i.cards.map(c=>summary(c,data))].join(' ').includes(q)).map(i=>
        <article className="glass panel" key={i.id}>
          <small>{new Date(i.date).toLocaleString('fa-IR')} · {i.channel} · {i.status==='ready'&&i.cards.some(c=>c.fields.temporary)?'ثبت موقت · نیاز به تأیید':labels[i.status]}</small>
          {(person||archive)&&moneyText(i,data)&&<p>{moneyText(i,data)}</p>}
          {i.files.filter(f=>f.kind==='voice').map(f=><VoiceMessage key={f.id} file={f} status={i.status} load={async()=>(await readBlob(f.id)).blob}/>)}
          {i.files.some(f=>f.ocr)?<details><summary>اصل پیام و متن استخراج‌شده</summary><p>{sourceText(i,false)}</p></details>:sourceText(i,false)&&<p>{sourceText(i,false)}</p>}
          {!i.cards.length&&['ready','failed'].includes(i.status)&&<button onClick={()=>run(async()=>{await request({action:'manual',id:i.id});reload()})}>ساخت پیش‌نویس دستی برای این پیام</button>}
          <div className={s.row}>{i.files.map((f,n)=><button key={f.id} onClick={()=>run(()=>download(f.id))}>دریافت {labels[f.kind]} {n+1}</button>)}</div>
          {person||archive?i.cards.map(c=><p key={c.id}>{summary(c,data)}</p>):i.status==='ready'&&
          <Review busy={busy} key={i.revision} item={i} data={data} submit={body=>run(async()=>{await request(body);reload();say('بررسی انجام شد.')})}/>}
        </article>)}
      <div className={s.row}>{offset>0&&<button onClick={()=>navigate(person,offset-20,archive)}>قبلی</button>}
        {(data.items.length===20||data.entries.length===20)&&<button onClick={()=>navigate(person,offset+20,archive)}>بعدی</button>}</div>
    </>}
    </>}
  </>
}

async function readAttachment(db:SupabaseClient,ledger:string,id:string){
  const path=check(await db.rpc('dossier',{p_ledger:ledger,p_request:{action:'file',id}}));
  const blob=check(await db.storage.from('archive').download(path));
  if(!blob)throw Error();
  return {blob,path};
}

function OpenReviews({db,ledger,run,say,busy,refresh,inbox}:Props&{ledger:string;refresh:()=>void;inbox:()=>void}){
  const [data,setData]=useState<Dossier>();
  const [failed,setFailed]=useState(false);
  const [tick,reload]=useState(0);
  const [more,expand]=useState(false);
  const list=useRef<HTMLDivElement>(null);
  useEffect(()=>{
    let active=true;
    let timer:ReturnType<typeof setTimeout>;
    async function load(){
      if(!active)return;
      let delay=15000;
      if(!document.hidden&&!list.current?.querySelector('form,[data-choosing]')){
        const result=await db.rpc('dossier',{p_ledger:ledger,p_request:{action:'queue'}});
        if(!active)return;
        if(list.current?.querySelector('form,[data-choosing]')){timer=setTimeout(load,delay);return}
        setFailed(!!result.error);
        if(!result.error){
          const queue:Dossier=result.data;
          setData(queue);
          if(queue.items.some(i=>['queued','processing'].includes(i.status)))delay=4000;
        }
      }
      timer=setTimeout(load,delay);
    }
    void load();
    return ()=>{active=false;clearTimeout(timer)};
  },[db,ledger,tick]);
  if(failed)return <section className="glass"><header>دریافت کارهای باز ممکن نشد.<button onClick={()=>reload(x=>x+1)}>تلاش دوباره</button></header></section>;
  if(!data?.items.length)return null;
  return <section className="glass">
    <header><h2>کارهای باز · بررسی پیام‌ها</h2><button onClick={inbox}>همهٔ پیام‌ها</button></header>
    <div ref={list} className={s.root}>
      {data.items.slice(0,more?20:3).map(item=><article className={s.openItem} key={item.id}>
        <small>{item.files.some(f=>f.kind==='voice')?'ویس':'پیام'} · {new Date(item.date).toLocaleString('fa-IR')} · {labels[item.status]}</small>
        {item.files.some(f=>f.kind==='voice')&&<details><summary>صدا و متن ویس</summary>
          {item.files.filter(f=>f.kind==='voice').map(f=><VoiceMessage key={f.id} file={f} status={item.status} load={async()=>(await readAttachment(db,ledger,f.id)).blob}/>)}
        </details>}
        {item.status==='ready'&&item.cards.length?<Review key={item.revision} {...{item,data,busy}} submit={body=>run(async()=>{
          const result=await db.rpc('dossier',{p_ledger:ledger,p_request:body});
          if(result.error){reload(x=>x+1);throw Error('خطا در ثبت. اطلاعات پیام را دوباره بررسی کنید.')}
          setData(old=>old&&({...old,items:old.items.filter(i=>i.id!==item.id)}));
          reload(x=>x+1);refresh();say(body.action==='reject'?'پیام رد شد.':'در مقصد انتخاب‌شده ثبت شد.');
        })}/>:item.status==='failed'||item.status==='ready'?<button onClick={inbox}>بررسی اصل پیام</button>:<span role="status">در حال تحلیل و یافتن مقصد…</span>}
      </article>)}
      {data.items.length>3&&<button className={s.ghost} onClick={()=>expand(!more)}>{more?'نمایش کمتر':'نمایش بیشتر'}</button>}
    </div>
  </section>
}

const sections:Record<string,string>={payment:'حسابداری · پرداخت',receipt:'حسابداری · دریافت',transfer:'حسابداری · انتقال',work_log:'کارکرد و دستمزد',cheque:'چک‌ها',stage_progress:'پیشرفت پروژه',daily_note:'یادداشت‌های پروژه',document:'اسناد پروژه'};
function Review({item,data,submit,busy}:{item:RecordItem;data:Dossier;busy:boolean;submit:(body:{action:string;id:string;revision:string;people?:FormDataEntryValue[];edits?:object;files?:object})=>void}){
  const [editing,edit]=useState(false);
  const [choice,choose]=useState('');
  const [invalid,setInvalid]=useState(false);
  const first=item.cards[0];
  const missing=first&&item.cards.length===1&&!suggestedTarget(first)&&data.people.length>0;
  function assigned(id:string){
    const guess_reason={...first.guess_reason};
    delete guess_reason.person_id;delete guess_reason.crew_person_id;
    return {...item,cards:[{...first,guess_reason,fields:{...first.fields,[first.kind==='work_log'?'crew_person_id':'person_id']:id}}]};
  }
  const chooseOnly=missing&&approvable(assigned(choice||data.people[0].id),data);
  const proposal=chooseOnly&&choice?assigned(choice):item;
  const quick=approvable(proposal,data);
  const temporary=item.cards.some(c=>c.fields.temporary);
  const duplicate=item.files.some(f=>f.duplicate);
  const key={id:item.id,revision:item.revision};
  function save(e:FormEvent<HTMLFormElement>){
    e.preventDefault();
    const form=new FormData(e.currentTarget);
    const people=form.getAll('person');
    const edits=Object.fromEntries(item.cards.map(c=>[c.id,Object.fromEntries((fields[c.kind]||[]).map(k=>{
      const v=String(form.get(c.id+k)??'');
      return [k,['settles','paid'].includes(k)?v==='true':v?toLatinDigits(v):null]
    }))]));
    const files=Object.fromEntries(item.cards.map(c=>[c.id,form.getAll('file-'+c.id)]));
    if(people.every(p=>p==='skip')){setInvalid(true);return}
    submit({...key,action:'confirm',people,edits,files});
  }
  if(!item.cards.length)return <button disabled={busy} onClick={()=>{if(window.confirm('کل پیام رد شود؟'))submit({...key,action:'reject'})}}> رد پیام</button>;
  if(!editing)return <>
    {temporary&&<b>ثبت موقت · نیاز به بررسی</b>}
    {duplicate&&<strong>این فایل قبلاً ارسال شده است.</strong>}
    {proposal.cards.map(c=>{
      const id=suggestedTarget(c);
      const name=id==='project'?data.project:data.people.find(p=>p.id===id)?.name;
      return <div key={c.id}>
        <b>{sections[c.kind]||labels[c.kind]} · {name||'نیاز به انتخاب شخص'}</b>
        {moneyText(proposal,data)?<p className={s.proposal}>
          <bdi>{/^[0-9]+$/.test(String(c.fields.amount_rial))?BigInt(String(c.fields.amount_rial)).toLocaleString('fa-IR')+' ریال':'مبلغ نامشخص'}</bdi>
          {' · '}{data.accounts.find(a=>a.id===c.fields.account_id)?.name||'حساب نامشخص'}
          <small>{c.fields.occurred_on&&<bdi dir="ltr">{toPersianDigits(String(c.fields.occurred_on))}</bdi>}
            {c.kind==='payment'&&(c.fields.settles?' · تسویه بدهی':' · هزینه جدید')}
            {c.fields.description&&' · '+c.fields.description}
          </small>
          {Object.values(c.guess_reason).map((reason,n)=><small key={n}>{reason}</small>)}
        </p>:c.kind==='daily_note'&&String(c.fields.body).length>180?<details><summary>{String(c.fields.body).slice(0,180)}… نمایش کامل</summary><p>{summary(c,data)}</p></details>:
          <p className={s.proposal}>{summary(c,data)}</p>}
        {moneyText(proposal,data)&&!!c.fields.stage_id&&<small>مرحله · {data.stages.find(x=>x.id===c.fields.stage_id)?.name}</small>}
      </div>
    })}
    {chooseOnly&&<label data-choosing={choice||undefined}>برای چه کسی ثبت شود؟
      <select value={choice} onChange={e=>choose(e.target.value)}><option value="">انتخاب شخص</option>{options(data.people)}</select>
    </label>}
    <div className={s.row}>
      {quick&&<button className={s.primary} disabled={busy} onClick={()=>submit(approval(proposal))}>تأیید و ثبت</button>}
      <button disabled={busy} onClick={()=>edit(true)}>{quick?'اصلاح':'بررسی جزئیات'}</button>
    </div>
  </>;
  return <form onSubmit={save} onChange={e=>{setInvalid(false);e.currentTarget.dataset.editing='true'}}>
    {item.cards.map(c=><fieldset key={c.id} style={{width:'100%'}}>
      <legend>مقصد پیشنهادی · {sections[c.kind]||labels[c.kind]}</legend>{c.kind!=='daily_note'&&<p>{summary(c,data)}</p>}
      {item.files.length>0&&<div className={s.row}>پیوست‌های این ردیف
        {item.files.map((f,n)=><label key={f.id}><input type="checkbox" name={'file-'+c.id} value={f.id}
          defaultChecked={f.kind==='voice'||!Array.isArray(c.fields.media_ids)||c.fields.media_ids.includes(f.id)}/>{labels[f.kind]} {n+1}</label>)}</div>}
      <label>پروندهٔ این ردیف<select name="person" required defaultValue={choice||suggestedTarget(c)}>
        <option value="">انتخاب شخص</option>{projectAllowed(c)&&<option value="project">خود پروژه · {data.project}</option>}{options(data.people)}<option value="skip">کنار گذاشتن این ردیف</option></select></label>
      <div className={s.fields}>{fields[c.kind]?.map(k=>{
        const props={name:c.id+k,defaultValue:String(c.fields[k]??'')};
        const list=k.endsWith('account_id')?data.accounts:k==='stage_id'?data.stages:null;
        return <label key={k}>{names[k]||k}
          {k==='synopsis'||k==='body'?<textarea {...props} rows={5}/>:list?<select {...props}><option value="">انتخاب کنید</option>{options(list)}</select>:
          k==='category_code'?<select {...props}><option value="">انتخاب دسته</option>{Object.entries(DOC_CATEGORIES).map(([v,l])=><option key={v} value={v}>{l}</option>)}</select>:
          k==='direction'?<select {...props}><option value="">انتخاب</option><option value="issued">صادره</option><option value="received">دریافتی</option></select>:
          ['paid','settles'].includes(k)?<select {...props}><option value="false">خیر</option><option value="true">بله</option></select>:
          <input {...props} type={k.endsWith('_on')||k.endsWith('_date')?'date':'text'}/>}</label>
      })}</div>
    </fieldset>)}
    {invalid&&<strong role="alert">دست‌کم یک ردیف را برای ثبت انتخاب کنید.</strong>}
    {item.cards.length>0&&<button type="submit" disabled={busy}>تأیید و ثبت</button>}
    <button type="button" disabled={busy} onClick={()=>edit(false)}>بازگشت</button>
    <button type="button" onClick={()=>{if(window.confirm('کل پیام رد شود؟'))submit({...key,action:'reject'})}}>رد پیام</button>
  </form>
}
