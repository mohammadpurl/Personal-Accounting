'use client';
import {FormDropdown,FormDate} from '@/components/form-controls';

import {useCallback,useEffect,useState,useRef} from 'react';
import {usePathname} from 'next/navigation';
import dynamic from 'next/dynamic';
import Image from 'next/image';
import {READABLE_IMAGE,STT_AUDIO} from '@/lib/media-types';
import Loading,{Skeleton} from '@/components/loading';
import {clientFetch} from '@/lib/network';
import {hints,manualTypes,invalidMessage,sendMessage,startDraft} from './intake';
import MessageInbox,{noFilters,type Filters} from './MessageInbox';
import m from './messages.module.css';
import FloatingAssistant from './FloatingAssistant';
const waiting=()=><Skeleton/>;
const Invoices=dynamic(()=>import('./Invoices'),{loading:waiting});
const Products=dynamic(()=>import('./Products'),{loading:waiting});
const PeopleRows=dynamic(()=>import('./PeopleRows'),{loading:waiting}) as typeof import('./PeopleRows').default;
const FollowUp=dynamic(()=>import('./FollowUp'),{loading:waiting});
import ProjectHome, {Transactions} from './ProjectHome';
const ReportQuestion=dynamic(()=>import('./ReportQuestion'),{loading:waiting});
const Auth=dynamic(()=>import('./Auth'),{loading:waiting});
const Bots=dynamic(()=>import('./Bots'),{loading:waiting});
import {Destination,Invoice,invoiceChanges} from './Evidence';
import ProjectAI from './ProjectAI';
import {Accounts} from './Banking';
import {RecordTabs} from './RecordTabs';
import PersonActivity from './PersonActivity';
import Cheques,{ChequeFields,chequeValues} from './Cheques';
import {chequeQuestions,chequeText} from '@/lib/cheque';
import {ConfirmationProvider,useConfirmation} from '@/components/confirm-dialog';
import {Icon,Dropdown,ToastProvider,useToast} from '@/components/ui';
import {ShellFrame} from '@/components/shell-frame';
import {EmptyState} from '@/components/table';
import {formatJalali,todayTehran} from '@/lib/jalali';
import {includesFa,initialsFa} from '@/lib/text';
import {formatToman,toPersianDigits} from '@/lib/money';
import {createClient,type Session,type SupabaseClient} from '@supabase/supabase-js';
const VoiceMessage=dynamic(()=>import('./Voice').then(m=>m.VoiceMessage));
const VoiceRecorder=dynamic(()=>import('./Voice').then(m=>m.VoiceRecorder));
import {labels,summary,sourceText,entryLine,workLines,type Work,type Dossier,type RecordItem,type Named} from '@/lib/dossier';
import {toLatinDigits} from '@/lib/money';
import {moneyText,approvable,approval,destination as suggestedTarget,projectAllowed} from '@/lib/review-text';
import {DOC_CATEGORIES} from '@/lib/drafts';
import s from './records.module.css';

const url=process.env.NEXT_PUBLIC_SUPABASE_URL, key=process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
const fields:Record<string,string[]>={
  payment:['amount_rial','account_id','tracking_no','stage_id','occurred_on','description','settles'],
  receipt:['amount_rial','account_id','tracking_no','occurred_on','description'],
  work_log:['headcount','wage_rial','paid','account_id','stage_id','work_date','description'],
  document:['title','synopsis','category_code','stage_id','block','floor','unit','material','measure','quantity'],
  daily_note:['body','note_date','stage_id','material','measure','quantity'],stage_progress:['stage_id','progress_pct'],
  transfer:['amount_rial','from_account_id','to_account_id','tracking_no','occurred_on','description']
};
const names={...labels,block:'بلوک',floor:'طبقه',unit:'واحد',material:'مصالح',measure:'واحد اندازه‌گیری',quantity:'مقدار (+ ورود، − خروج)'} as Record<string,string>;
function options(list:Named[]){return list.map(x=><option key={x.id} value={x.id}>{x.name} {x.role||labels[x.kind||'']} · {x.id.slice(0,8)}</option>)}
function check<T>(r:{error:unknown;data:T}):T { if(r.error) throw r.error; return r.data }
type Run=(fn:()=>Promise<void>)=>void;

const tabs=[
  ['home','grid','داشبورد'],
  ['followups','check-board','وضعیت پیگیری‌ها'],
  ['cheques','receipt','چک‌ها'],
  ['invoices','folder','فاکتورها'],
  ['products','layers','کالاها'],
  ['people','users','اشخاص'],['inbox','inbox','پیام‌ها'],['reports','bars','گزارش‌ها'],['bots','msg','ربات‌ها'],['accounts','wallet','حساب‌ها']
] as const;
type Tab=typeof tabs[number][0];
const paths:Record<Tab,string>={home:'/',followups:'/follow-ups',people:'/people',inbox:'/inbox',accounts:'/transactions',reports:'/reports',bots:'/bots',cheques:'/cheques',invoices:'/invoices',products:'/products'};
const legacy:Record<string,Tab>={'/archive':'inbox','/documents':'inbox','/notes':'inbox','/workers':'people','/stages':'reports','/guide':'inbox'};
type Props={db:SupabaseClient;run:Run;say:(v:string)=>void;busy:boolean};
const brand=<div className={s.brand}><span><Icon name="folder"/></span>دفتر پروژه</div>;
export default function Records(){
  return <ToastProvider><Workspace/></ToastProvider>
}
function Workspace(){
  const setNotice=useToast();
  const say=useCallback((text:string)=>setNotice(text,undefined,text.includes('در صف پردازش')?'info':undefined),[setNotice]);
  const [client,setClient]=useState<SupabaseClient>();
  const [session,setSession]=useState<Session|null>(null);
  const [recovery,setRecovery]=useState(false);
  const [busy,setBusy]=useState(false);
  useEffect(()=>{
    if(!url||!key)return;
    const db=createClient(url,key,{global:{fetch:clientFetch()}});
    const {data}=db.auth.onAuthStateChange((event,v)=>{
      setClient(db);setSession(v);
      if(event==='PASSWORD_RECOVERY'){sessionStorage.setItem('records-recovery','1');setRecovery(true)}
      if(event==='INITIAL_SESSION'&&v&&sessionStorage.getItem('records-recovery'))setRecovery(true);
      if(event==='SIGNED_OUT'){sessionStorage.removeItem('records-recovery');setRecovery(false);setNotice('')}
    });
    return ()=>data.subscription.unsubscribe();
  },[setNotice]);
  const run:Run=async fn=>{
    if(busy)return;
    setBusy(true);setNotice('');
    try{await fn()}catch(e){setNotice(e instanceof Error&&e.message.startsWith('خطا')?e.message:'عملیات انجام نشد. اتصال و دسترسی خود را بررسی کنید.',undefined,'error')}
    finally{setBusy(false)}
  };
  if(!client&&url&&key)return <Loading/>;
  if(!client)return <main className={s.loading}>{brand}<p role="status">{!url||!key?'اتصال به دفتر تنظیم نشده است.':'در حال باز کردن دفتر…'}</p></main>;
  if(!session||recovery)return <Auth db={client} recovery={recovery} onRecovered={()=>{sessionStorage.removeItem('records-recovery');setRecovery(false)}}/>;
  return <main className={s.shell}>
    {busy&&<div role="status" className={s.progress}>در حال انجام…</div>}
    <ConfirmationProvider key={session.user.id}>
      <Office session={session} db={client} run={run} say={say} busy={busy}/>
    </ConfirmationProvider>
  </main>
}
function hasReviewDraft(){
  return !!document.querySelector('#content [data-review-dirty], #content [data-choosing]');
}
function Office({db,run,say,session,busy}:Props&{session:Session}){
  const ask=useConfirmation();
  const [projects,setProjects]=useState<Named[]>();
  const [ledger,setLedger]=useState('');
  const [retry,setRetry]=useState(0);
  const [failed,setFailed]=useState(false);
  const [create,setCreate]=useState(false);
  const [construction,setConstruction]=useState(false);
  const [pending,setPending]=useState<{ledger:string;count:number|null}>();
  const [pendingRetry,retryPending]=useState(0);
  useEffect(()=>{
    if(!ledger)return;
    let active=true;
    let pendingRead=false;
    const update=async()=>{
      if(pendingRead)return;
      pendingRead=true;
      const {count,error}=await db.from('inbox_items').select('id',{count:'exact',head:true}).eq('ledger_id',ledger).eq('status','ready');
      pendingRead=false;
      if(active)setPending({ledger,count:error?null:count});
    };
    void update();
    const timer=setInterval(()=>{if(!document.hidden)void update()},20000);
    return ()=>{active=false;clearInterval(timer)};
  },[db,ledger,busy,pendingRetry]);
  const path=usePathname();
  const tab=tabs.find(([id])=>paths[id]===path)?.[0]??legacy[path]??'home';
  const projectKey='active-project:'+session.user.id;
  const [projectError,setProjectError]=useState('');

  const [personIntent,setPersonIntent]=useState({ledger:'',id:''});
  const draft=useRef(false);
  const hasChanges=useCallback(()=>draft.current||hasReviewDraft(),[]);
  const assistantDirty=useRef(false);
  const canLeave=useCallback(async(changingProject=false)=>{
    if(busy)return false;
    if((hasChanges()||(changingProject&&(assistantDirty.current||document.querySelector('[data-assistant] [data-review-dirty]'))))&&!(await ask()))return false;
    draft.current=false;
    return true;
  },[busy,hasChanges,ask]);
  useEffect(()=>{
    const unload=(event:BeforeUnloadEvent)=>{
      if(hasChanges()||assistantDirty.current||document.querySelector('[data-assistant] [data-review-dirty]')||busy){event.preventDefault();event.returnValue=true}
    };
    // A browser traversal can activate the new route before popstate reaches React.
    const navigation=(window as Window & {navigation?:EventTarget & {
      traverseTo:(key:string)=>{finished:Promise<unknown>}
    }}).navigation;
    let replay='',active=true;
    const original=location.href;
    const traverse=(event:Event)=>{
      const e=event as Event & {navigationType:string;destination:{url:string;key:string}};
      if(e.navigationType!=='traverse'||!e.cancelable||e.destination.url===replay||
        new URL(e.destination.url).pathname===path||(!busy&&!hasChanges()))return;
      e.preventDefault();
      if(busy||!navigation)return;
      const {key,url}=e.destination;
      void canLeave().then(ok=>{
        if(!ok||!active)return;
        replay=url;
        navigation.traverseTo(key).finished.catch(()=>{replay=''});
      });
    };
    const back=(event:PopStateEvent)=>{
      if(location.pathname===path)return;
      if(location.href===replay){replay='';setCreate(false);return}
      if(busy||hasChanges()){
        event.stopImmediatePropagation();
        const destination=location.href;
        window.history.pushState(null,'',original);
        if(!busy)void canLeave().then(ok=>{
          if(!ok||!active)return;
          replay=destination;
          window.history.back();
        });
        return;
      }
      setCreate(false);
    };
    navigation?.addEventListener('navigate',traverse);
    window.addEventListener('beforeunload',unload);
    window.addEventListener('popstate',back,true);
    return ()=>{
      active=false;
      navigation?.removeEventListener('navigate',traverse);
      window.removeEventListener('beforeunload',unload);
      window.removeEventListener('popstate',back,true);
    };
  },[path,busy,canLeave,hasChanges]);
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
  async function selectTab(id:Tab,personId='',filter?:'tasks'|'ready'){
    if(id!==tab&&await canLeave()){
      setPersonIntent({ledger,id:personId});

      window.history.pushState(null,'',paths[id]+(filter?'?tab='+filter:''));
      window.scrollTo(0,0);
      say('');
    }
  }
  const logout=async()=>{if(await canLeave(true))run(async()=>{const {error}=await db.auth.signOut({scope:'local'});if(error)throw error})};
  const owner=session.user.email||session.user.phone||'صاحب‌کار';
  const menu=Object.fromEntries(tabs.map(([id,icon,label])=>[id,{id,icon,label,action:()=>selectTab(id)}]));
  if(failed||!projects||onboarding)return <div className={s.root}>
    <header className={s.header}>{brand}
      <button className={s.ghost} onClick={logout}><Icon name="out"/>خروج</button>
    </header>
    {failed?<section className={s.start}><h2>پروژه‌ها بارگذاری نشدند</h2><button onClick={()=>{setFailed(false);setRetry(n=>n+1)}}>تلاش دوباره</button></section>:
      !projects?<Loading/>:
      onboarding?<section className={s.start}>
        <span className={s.stamp}><Icon name="building"/></span>
        <h1>{projects.length?'پروژهٔ جدید':'اولین پروژه‌ات را بساز'}</h1>
        <p>هر پروژه دفتر مستقلی برای اشخاص، اسناد و حساب‌ها دارد. ثبت ابتدا دستی است. در بخش «پیام‌ها» می‌توانید هوش مصنوعی را فعال کنید.</p>
        <form onSubmit={e=>{e.preventDefault();const input=new FormData(e.currentTarget);const name=String(input.get('name')).trim();
          if(!name){setProjectError('نام پروژه را بنویسید.');return}
          run(async()=>{
            setProjectError('');
            const stages=String(input.get('stages')||'').split('\n').map(x=>x.trim()).filter(Boolean);
            const {data:id,error}=await db.rpc('open_manual_project',{p_name:name,p_stages:construction?null:stages});
            if(error||!id){setProjectError('ساخت پروژه انجام نشد. اتصال را بررسی و دوباره تلاش کنید.');return}
            setProjects([...projects,{id,name}]);setLedger(id);window.history.replaceState(null,'','/');setCreate(false);setRetry(n=>n+1)
          })}}>
          <label>نام پروژه<input name="name" maxLength={120} required placeholder="مثلاً راه‌اندازی فروشگاه یا تولید محتوا"/></label>
          <label>الگوی پروژه<FormDropdown value={construction?'building':'general'} onChange={next=>setConstruction(next==='building')}>
            <option value="general">عمومی با مراحل دلخواه</option><option value="building">ساختمان با مراحل آماده</option>
          </FormDropdown></label>
          {!construction&&<label>مراحل پروژه، هر مرحله در یک خط (اختیاری)
            <textarea name="stages" rows={4} defaultValue={'برنامه‌ریزی\nاجرا\nتحویل'}/></label>}
          {projectError&&<strong role="alert">{projectError}</strong>}
          <button type="submit" disabled={busy}>ساخت پروژه<Icon name="left"/></button>
          {ledger&&<button type="button" onClick={()=>setCreate(false)}>انصراف</button>}
        </form>
      </section>:null}
  </div>;
  const renderQueue=(refresh:()=>void,showAll?:()=>void)=><OpenReviews key={ledger} {...{db,ledger,run,busy,refresh,showAll}}
      pending={pending?.ledger===ledger?pending.count:undefined}
      person={id=>selectTab('people',id)} report={()=>selectTab('reports')}
      cheques={()=>selectTab('cheques')} inbox={()=>selectTab('inbox')}/>;
  return <ShellFrame calm active={tab} workspaceName={destination} ownerName={owner}
    floating={<FloatingAssistant key={ledger} {...{db,ledger,busy}} project={destination} dirty={assistantDirty}
      changed={()=>{retryPending(n=>n+1);window.dispatchEvent(new Event('assistant-change'))}}
      apply={async body=>{await applyReview(db,ledger,body);if(body.action==='confirm')window.dispatchEvent(new Event('assistant-confirmed'));return reviewNotice(body.action)}}
      media={(item,files)=>files.map((local,n)=>{
        const kind=READABLE_IMAGE.test(local.type)?'image':STT_AUDIO[local.type]?'voice':'document';
        const file=item?.files[n]??{id:String(n),kind,duplicate:false};
        return kind==='voice'||kind==='image'?<InlineMedia key={n} {...{db,ledger,file,local}} index={n+1} status={item?.status||'queued'}/>:
          <small key={n}>{local.name}</small>
      })}
      review={(item,data,working,submit)=><div className={s.root}>
        {!!item.cards.length&&<Review db={db} ledger={ledger} key={item.revision} {...{item,data,submit}} busy={working}
          startEditing={item.cards[0].fields.manual_entry===true}/>}
      </div>}/>}
    title={tab==='people'?'پرونده اشخاص':tabs.find(x=>x[0]===tab)![2]}
    subtitle={formatJalali(todayTehran(),{weekday:true})}
    pending={pending?.ledger===ledger?pending.count??undefined:undefined}
    main={[menu.home,menu.followups,{...menu.inbox,badge:'inbox'},menu.people,menu.accounts]}
    project={[menu.invoices,menu.products,menu.cheques,menu.reports,menu.bots,{icon:'plus',label:'پروژهٔ جدید',action:async()=>{if(await canLeave(true))setCreate(true)}}]}
    footer={<li><button type="button" title="خروج" onClick={logout}><Icon name="out"/><span className="lbl">خروج</span></button></li>}
    toolbar={<>
      <span className="sr-only" id="projectDdLbl">پروژهٔ فعال</span>
      <Dropdown className="project-dd" labelledBy="projectDdLbl" value={ledger}
        options={[...projects.map(x=>({value:x.id,label:'پروژه: '+x.name})),{value:'new',label:'＋ ساخت پروژه'}]}
        onChange={async id=>{if(id===ledger||!(await canLeave(true)))return;if(id==='new'){setCreate(true);return}setLedger(id);say('')}}/>

    </>}>
    {tab==='home'?<ProjectHome key={ledger} reviews={refresh=>renderQueue(refresh,()=>selectTab('followups'))}  db={db} ledger={ledger} go={(id,filter)=>selectTab(id,'',filter)} pending={pending?.ledger===ledger?pending.count:undefined} retryPending={()=>retryPending(n=>n+1)}/>:tab==='followups'?<div className="overview">{renderQueue(()=>retryPending(n=>n+1))}</div>:<div className={s.root}>
      {tab==='products'?<Products key={ledger} {...{db,ledger,say}}/>:
       tab==='invoices'?<Invoices key={ledger} {...{db,ledger,say}} draftRef={draft}/>:
        tab==='bots'?<Bots key={ledger} {...{db,ledger,destination,run,say,projects}}/>:
        <Desk openPerson={id=>selectTab("people",id)} key={ledger+tab} initialPerson={tab==='people'&&ledger===personIntent.ledger?personIntent.id:''} {...{ledger,db,run,say,busy,tab,destination}} markDraft={value=>{draft.current=value}}/>}
    </div>}
  </ShellFrame>
}
const kinds=['worker','crew','supplier','contractor','designer','supervisor','office','partner','other'];
function category(k?:string){return !k||k==='other'?'سایر':labels[k]||k}
const profileTabs=[['info','اطلاعات و حساب‌ها'],['work','کارکرد'],['payments','پرداختی‌ها'],['receipts','دریافتی‌ها'],['cheques','چک‌ها'],['history','گردش و اسناد']] as const;
function Directory({data,work,open,add,term,filter,type,choose}:{term:string;filter:(v:string)=>void;type:string;choose:(v:string)=>void;data:Dossier;work?:Work;open:(id:string)=>void;add:(v:object)=>Promise<void>}){
  const [error,fail]=useState('');
  const [saving,save]=useState(false);
  const dialog=useRef<HTMLDialogElement>(null);
  const people=data.people.filter(p=>(!type||p.kind===type)&&includesFa([p.name,p.role,category(p.kind)].join(' '),term.trim()));
  const balances=new Map(work?.balances.map(x=>[x.person,BigInt(x.amount)]));
  function show(){
    const modal=dialog.current;
    if(!modal)return;
    fail('');
    modal.querySelector('form')?.reset();
    modal.showModal();
    modal.querySelector<HTMLInputElement>('input[name=name]')?.focus();
  }
  return <>
    <div className={s.heading}><div className={s.identity}><Icon name="users"/><h2>فهرست اشخاص</h2><span className={s.tag}>{toPersianDigits(people.length)} نفر</span></div>
      <button className="btn primary" onClick={show}><Icon name="plus"/>شخص جدید</button></div>
    <section className={`glass panel ${s.directory}`}>{data.people.length?<>
      <div className={s.tools}><label><Icon name="search"/><input aria-label="جست‌وجوی اشخاص" type="search" placeholder="جست‌وجوی نام یا تخصص" value={term} onChange={e=>filter(e.target.value)}/></label>
        <FormDropdown aria-label="فیلتر نوع همکاری" value={type} onChange={next=>choose(next)}><option value="">همهٔ اشخاص</option>{kinds.map(k=><option key={k} value={k}>{category(k)}</option>)}</FormDropdown></div>
      {(term||type)&&<button className={s.ghost} onClick={()=>{filter('');choose('')}}>پاک کردن فیلترها</button>}
      <div className={s.cols}><span>نام و تخصص</span><span>نوع همکاری</span><span>مانده حساب</span></div>
      {!people.length&&<p className={s.noResults}>شخصی با این مشخصات پیدا نشد.</p>}
      <PeopleRows key={JSON.stringify([term,type])} rows={people}>{p=>{
        const amount=balances.get(p.id)||0n;
        return <button key={p.id} className={s.contact} onClick={()=>open(p.id)}>
          <span className={s.identity}><span className={s.avatar}>{initialsFa(p.name)}</span><span><b>{p.name}</b><small>{p.role||category(p.kind)}</small></span></span>
          <span className={s.tag}>{category(p.kind)}</span>
          <span className={s.balance}>{!work?'—':amount===0n?'تسویه':formatToman(amount<0n?-amount:amount)}<small>{amount>0n?'طلب از پروژه':amount<0n?'پیش‌پرداخت':''}</small></span>
          <Icon name="left"/></button>}}</PeopleRows>
    </>:<EmptyState icon="users" title="هنوز پرونده‌ای ثبت نشده است" text="برای افزودن همکار، مشتری یا شرکت، «شخص جدید» را بزنید. اسناد و پرداخت‌های تأییدشده در پروندهٔ هر شخص نمایش داده می‌شوند."/>}</section>
    <dialog ref={dialog} className={s.dialog} aria-labelledby="new-person" onCancel={e=>{if(saving)e.preventDefault()}}>
      <div className={s.heading}><div><h2 id="new-person">شخص جدید</h2><p>{data.project}</p></div><button className={s.ghost} disabled={saving} onClick={()=>dialog.current?.close()} aria-label="بستن"><Icon name="x"/></button></div>
      <form onSubmit={async e=>{
        e.preventDefault();
        if(saving)return;
        const form=e.currentTarget;
        const input=new FormData(form);
        const name=String(input.get('name')).trim();
        if(!name){fail('نام شخص یا شرکت را وارد کنید.');return}
        save(true);fail('');
        try{await add({action:'add',name,role:String(input.get('role')).trim(),kind:input.get('kind')})}
        catch{fail('ثبت شخص انجام نشد. اطلاعات شما حفظ شده است. دوباره تلاش کنید.')}
        finally{save(false)}
      }}>
        <label>نام شخص یا شرکت<input disabled={saving} name="name" required maxLength={120} placeholder="مثلاً رضا محمدی" autoComplete="off"/></label>
        <label>نوع همکاری<FormDropdown disabled={saving} required name="kind" defaultValue=""><option value="" disabled>انتخاب کنید</option>{kinds.map(k=><option key={k} value={k}>{category(k)}</option>)}</FormDropdown></label>
        <label>تخصص یا سمت (اختیاری)<input disabled={saving} name="role" maxLength={100} placeholder="مثلاً مدیر فروش"/></label>
        {error&&<strong role="alert">{error}</strong>}
        <div className={s.row}><button type="submit" disabled={saving}>{saving?'در حال ثبت…':'ثبت شخص'}</button><button disabled={saving} type="button" onClick={()=>dialog.current?.close()}>انصراف</button></div>
      </form>
    </dialog>
  </>
}
function Desk({openPerson,initialPerson,busy,ledger,db,run,say,tab,destination,markDraft}:Props&{openPerson:(id:string)=>void;initialPerson:string;ledger:string;tab:Tab;destination:string;markDraft:(v:boolean)=>void}){
  const ask=useConfirmation();
  const [loadError,setLoadError]=useState(false);
  const [person,pick]=useState(initialPerson),[offset,page]=useState(0),[tick,refresh]=useState(0);
  const [term,setTerm]=useState(''),[type,chooseType]=useState('');
  const [accountTab,showAccountTab]=useState<'project'|'partners'>('project');
  const [profile,showProfile]=useState<typeof profileTabs[number][0]>('info');
  const [data,setData]=useState<Dossier>();
  const [q,search]=useState('');
  const [filters,filter]=useState(noFilters);
  const [selected,select]=useState('');
  const selection=useRef('');
  useEffect(()=>{selection.current=selected},[selected]);
  const [pinned,pin]=useState<RecordItem>();
  const [editing,register]=useState('');
  const [compose,openComposer]=useState(false);
  const [work,setWork]=useState<Work>();
  const upload=useRef('');
  const [recording,setRecording]=useState(false);
  const [voice,setVoice]=useState<File>();
  const [sending,setSending]=useState('');
  const [ai,setAi]=useState<boolean>();
  const [manualItem,setManualItem]=useState('');
  const [manualKind,setManualKind]=useState('');
  const [queuedKind,setQueuedKind]=useState<{id:string;kind:string}>();
  const focusAfterUpload=useRef('');
  useEffect(()=>{
    const id=focusAfterUpload.current;
    if(!id||!data?.items.some(i=>i.id===id))return;
    const article=document.getElementById('inbox-'+id);
    if(!article)return;
    article.focus({preventScroll:true});
    article.scrollIntoView({block:'start'});
    focusAfterUpload.current='';
  },[data]);
  async function prepareManual(id:string,kind:string){
    await startDraft(db,ledger,id,kind);
    setManualItem(id);select(id);register(id);

    setQueuedKind(undefined);
    focusAfterUpload.current=id;
  }
  const [modeError,setModeError]=useState(false);
  const [modeAttempt,retryMode]=useState(0);
  useEffect(()=>{
    if(tab!=='inbox'&&tab!=='reports')return;
    let active=true;
    db.rpc('project_ai',{p_ledger:ledger}).then(({data,error})=>{
      if(!active)return;
      setModeError(!!error||typeof data!=='boolean');
      setAi(typeof data==='boolean'&&!error?data:undefined);
    });
    return ()=>{active=false};
  },[db,ledger,tab,modeAttempt]);
  const [sendError,setSendError]=useState('');
  const composer=useRef<HTMLFormElement>(null);
  function hasDraft(file?:File){
    return Boolean(file||composer.current?.querySelector('textarea')?.value||composer.current?.querySelector('input')?.files?.length);
  }
  const processing=data?.items?.some(i=>['queued','processing'].includes(i.status));
  const reload=()=>refresh(x=>x+1);
  useEffect(()=>{
    const update=()=>{if(!hasReviewDraft())refresh(x=>x+1)};
    window.addEventListener('assistant-change',update);
    return ()=>window.removeEventListener('assistant-change',update);
  },[]);
  useEffect(()=>{
    if(tab!=='inbox'||editing||busy)return;
    const timer=setInterval(()=>{
      if(!document.hidden&&!document.activeElement?.closest('article form')&&!document.querySelector('article form[data-editing],article [data-choosing]'))refresh(x=>x+1);
    },processing?4000:15000);
    return ()=>clearInterval(timer);
  },[tab,editing,busy,processing]);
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
    if(tab==='people')db.rpc('project_work',{p_ledger:ledger,p_request:{action:'report'}}).then(r=>{if(active&&!r.error)setWork(r.data)});
    const p_request=tab==='inbox'?{action:'messages',offset,...filters}:{action:person?'history':tab==='accounts'?'people':'queue',person,offset};
    db.rpc('dossier',{p_ledger:ledger,p_request}).then(async r=>{
      if(!active)return;
      if(r.error){setLoadError(true);return}
      // A status or type change can move the open request outside this page.
      // Keep its detail visible without altering the selected filters.
      const list:Dossier=r.data;
      const selected=selection.current;
      let outside:RecordItem|undefined;
      if(tab==='inbox'&&selected&&!list.items.slice(0,20).some(i=>i.id===selected)){
        const result=await db.rpc('dossier',{p_ledger:ledger,p_request:{action:'messages',item_id:selected}});
        if(!active)return;
        if(result.error){setLoadError(true);return}
        outside=result.data?.items?.find((i:RecordItem)=>i.id===selected);
      }
      pin(outside);setLoadError(false);setData(list);
    });
    return ()=>{active=false};
  },[db,ledger,person,offset,tick,say,filters,tab]);
  const request=async (p_request:object)=>check(await db.rpc('dossier',{p_ledger:ledger,p_request}));
  async function navigate(id:string,n=0){
    if(hasReviewDraft()&&
      !(await ask()))return;
    if(!id)showProfile('info');
    setData(undefined);pick(id);page(n);search('');reload()
  }
  async function changeMessages(next:Filters,n=0){
    if(busy||hasReviewDraft()&&!await ask())return;
    select('');register('');setManualItem('');filter(next);page(n);setLoadError(false);setData(undefined);reload();
  }
  async function chooseMessage(id:string){
    if(busy)return false;
    if(id!==selected){
      if(hasReviewDraft()&&!await ask())return false;
      register('');setManualItem('');select(id);pin(undefined);
    }
    return true;
  }
  function showMessage(i:RecordItem,d:Dossier){
    return <>
      <div className={m.original} data-media={i.files.some(f=>f.kind==='voice'||f.kind==='image')}>
        {!i.files.some(f=>f.kind==='voice'||f.kind==='image')&&<b>اصل پیام</b>}
          {i.text&&<p>{i.text}</p>}
          {i.files.map((file,n)=>(file.kind==='image'||file.kind==='voice')&&<InlineMedia key={file.id} {...{db,ledger,file}} status={i.status} index={n+1}/>)}
          {i.files.some(f=>f.duplicate)&&<strong>این فایل قبلاً ارسال شده است.</strong>}
          {i.files.map(f=><div key={f.id}>{f.caption&&<p>{f.caption}</p>}{f.ocr&&<details><summary>متن استخراج‌شده</summary><p>{f.ocr}</p></details>}</div>)}
          <div className={s.row}>{i.files.map((f,n)=>f.kind!=='voice'&&f.kind!=='image'&&<button key={f.id} onClick={()=>run(()=>download(f.id))}>دریافت {labels[f.kind]} {n+1}</button>)}</div>
      </div>
      {i.status==='confirmed'?<details><summary>جزئیات ثبت</summary>{i.cards.map(c=><div key={c.id}><p>{summary(c,d)}</p><Invoice card={c}/></div>)}</details>:
        editing===i.id&&['ready','failed'].includes(i.status)&&<div className={m.editor}>
          {!i.cards.length&&<ManualDraft initial={queuedKind?.id===i.id?queuedKind.kind:''} busy={busy} create={kind=>run(async()=>{
            await prepareManual(i.id,kind);reload();say('پیش‌نویس دستی ساخته شد. جزئیات را تکمیل کنید.');
          })}/>}
          <Review db={db} ledger={ledger} busy={busy} startEditing={manualItem===i.id||!!i.cards[0]?.fields.manual_entry}
            key={i.revision} item={i} data={d} submit={body=>run(async()=>{
              await applyReview(db,ledger,body);setManualItem('');register('');
              setData(undefined);pin(undefined);
              reload();say(reviewNotice(body.action));
            })}/>
          <button className={s.ghost} disabled={busy} onClick={async()=>{
            if(!hasReviewDraft()||await ask()){register('');setManualItem('');reload()}
          }}>بستن فرم</button>
        </div>}
    </>
  }
  function task(p_request:object){run(async()=>{
    setWork(check(await db.rpc('project_work',{p_ledger:ledger,p_request})));
    reload();
  })}
  const readBlob=(id:string)=>readAttachment(db,ledger,id);
  async function download(id:string){
    const {blob,path}=await readBlob(id);
    saveAttachment(blob,path);
  }

  const current=data?.people.find(x=>x.id===person);
  if(loadError&&!data&&tab!=='inbox'&&tab!=='reports')return <section role="alert"><h2>دریافت اطلاعات پروژه ممکن نشد</h2><p>اتصال اینترنت و دسترسی به پروژه را بررسی کنید.</p><button onClick={()=>{setLoadError(false);reload()}}>تلاش دوباره</button></section>
  if(tab==='people'&&!person)return data?<Directory {...{term,type}} filter={setTerm} choose={chooseType} data={data} work={work} open={id=>navigate(id)} add={async body=>{
    const result=await request(body);
    if(typeof result?.id!=='string'||!result.id.trim())throw new Error('Missing person id');
    navigate(result.id);
    say('شخص با موفقیت ثبت شد.')
  }}/>:<Skeleton rows={5}/>;
  return <>
    {tab!=='inbox'&&<div className={s.heading}>
      {person?<button className={s.ghost} onClick={()=>navigate('')}><Icon name="right"/>همهٔ اشخاص</button>:<p>{destination}</p>}
      <button onClick={reload}>تازه‌سازی</button>
    </div>}
    {person&&<div className={s.heading}>
      <div><h2>{current?.name||'پرونده شخص'}</h2>
        {current&&<small>{[category(current.kind),current.role].filter(Boolean).join(' · ')}</small>}</div>
      {data&&data.people.length>1&&<FormDropdown aria-label="تغییر شخص" value="" onChange={id=>{if(id&&id!==person)navigate(id)}}>
        <option value="" disabled>تغییر شخص</option>{options(data.people.filter(p=>p.id!==person))}
      </FormDropdown>}
    </div>}
    {tab==='inbox'&&<>
      {compose&&<div className={m.toolbar}>
        <button disabled={busy||!!editing} onClick={reload}>تازه‌سازی</button>
        <button disabled={recording||busy} aria-expanded={compose} aria-controls="new-message" onClick={()=>openComposer(!compose)}>
          <Icon name={compose?'x':'plus'}/>{compose?'بستن پنل ارسال':'ارسال پیام و تنظیمات'}</button>
      </div>}
      <div hidden={!compose} id="new-message"><section className="glass panel"><h2>ارسال پیام، رسید یا سند</h2>
      {modeError?<p role="alert">وضعیت پردازش پروژه دریافت نشد. <button onClick={()=>retryMode(n=>n+1)}>تلاش دوباره</button></p>:
        ai===undefined?<p role="status">در حال دریافت تنظیمات پروژه…</p>:<>
          <div className={s.row}>
            <b>{ai?'پردازش با هوش مصنوعی':'ثبت دستی'}</b>
            <button type="button" disabled={busy||recording} onClick={()=>run(async()=>{
              const next=check(await db.rpc('project_ai',{p_ledger:ledger,p_enabled:!ai}));
              if(next!==!ai)throw Error('خطا در تغییر حالت پروژه. دوباره تلاش کنید.');
              setAi(next);setManualKind('');reload();
              say(next?'پردازش پیام‌های جدید فعال شد.':'پیام‌های جدید و در صف را دستی ثبت کنید.');
            })}>{ai?'خاموش کردن هوش مصنوعی':'فعال کردن هوش مصنوعی'}</button>
          </div>
          <p hidden={recording}>{ai?'با خاموش کردن، پیام‌های در صف به بررسی دستی می‌روند. درخواست‌های ارسال‌شده قابل بازپس‌گیری نیستند.':'پیام و پیوست‌ها ذخیره می‌شوند. نوع ثبت را انتخاب و اطلاعات را تکمیل کنید. با فعال‌سازی، پیام‌های جدید این پروژه برای پردازش به OpenAI ارسال می‌شوند.'}</p>
        </>}
      <ProjectAI db={db} ledger={ledger} ai={ai} busy={busy}/>

      <form ref={composer} onChange={()=>{upload.current='';setSendError('');markDraft(hasDraft(voice))}} onSubmit={e=>{e.preventDefault();const form=e.currentTarget;const body=new FormData(form);
        if(recording||busy||ai===undefined)return;
        if(voice)body.append('files',voice);
        const files=body.getAll('files').filter((f):f is File=>typeof f!=='string'&&f.size>0);
        const invalid=invalidMessage(body,files);
        if(invalid)return setSendError(invalid);
        setSendError('');
        run(async()=>{
          let storedId='';
          setSending(String(body.get('text')||'').slice(0,140)||files.map(f=>f.name).join('، '));
          try{
            upload.current ||= crypto.randomUUID();
            storedId=await sendMessage(db,ledger,ai,upload.current,body,files);
          }catch(error){
            setSendError(error instanceof Error&&error.message.startsWith('خطا')?error.message:'ارسال انجام نشد. اتصال را بررسی کنید و دوباره تلاش کنید.');
            return;
          }finally{setSending('')}
          form.reset();setVoice(undefined);upload.current='';markDraft(false);setManualKind('');
          let notice=ai?'پیام در صف پردازش است. نتیجه در همین صفحه نمایش داده می‌شود.':'پیام ذخیره شد. نوع ثبت را انتخاب کنید.';
          if(storedId&&!ai){
            focusAfterUpload.current=storedId;
            if(manualKind){
              try{
                await prepareManual(storedId,manualKind);
                notice='پیش‌نویس آماده است. اطلاعات را تکمیل و تأیید کنید.';
              }catch{
                setQueuedKind({id:storedId,kind:manualKind});
                notice='خطا در ساخت پیش‌نویس. پیام ذخیره شد. زیر پیام دوباره تلاش کنید.';
              }
            }
          }
          if(!hasReviewDraft()){
            openComposer(false);filter(noFilters);select(storedId||'');register(!ai?storedId||'':'');
            focusAfterUpload.current=storedId||'';await navigate('');
          }
          else notice+=' پس از تکمیل ویرایش فعلی، فهرست را تازه کنید.';
          say(notice);
        })}}>
        <VoiceRecorder {...{voice,busy}}
          onRecording={active=>{setRecording(active);markDraft(active||hasDraft(voice))}}
          onChange={file=>{upload.current='';setSendError('');setVoice(file);markDraft(hasDraft(file))}}/>
        <div style={{display:recording?'none':'grid',gap:12,minWidth:0,gridTemplateColumns:'minmax(0,1fr)'}}>
          <label>شرح پیام<textarea disabled={busy} name="text" maxLength={8000} placeholder="شرح رسید، نام شخص یا توضیح فایل…"/></label>
          <input disabled={busy} name="files" type="file" multiple aria-label="ویس، تصویر یا سند"/>
          {ai===false&&<fieldset className={s.assistant}>
            <legend>این پیام یا پیوست مربوط به چیست؟</legend>
            <div className={s.choices}>{Object.entries(manualTypes).map(([kind,name])=>
              <button type="button" disabled={busy} key={kind} aria-pressed={manualKind===kind}
                onClick={()=>setManualKind(current=>current===kind?'':kind)}>{name}</button>)}</div>
            <small role="status">{hints[manualKind]||'نوع را انتخاب کنید تا فرم آن پس از ارسال باز شود. می‌توانید بعداً هم انتخاب کنید.'}</small>
          </fieldset>}
          {sending&&<p role="status" className={s.tag}>در حال ارسال · {sending}</p>}
          {sendError&&<p role="alert" className={s.sendError}>{sendError}</p>}
          <button disabled={recording||busy||ai===undefined} type="submit">{ai===false?manualKind?'ذخیره و تکمیل اطلاعات':'ذخیره برای ثبت دستی':'ارسال برای بررسی'}</button>
        </div>
      </form><small>تا ۱۰ فایل، هر تصویر تا ۱۵، هر سند یا ویس تا ۲۵ و مجموع تصاویر و اسناد تا ۳۰ مگابایت. کل پیام کمتر از ۳۲ مگابایت باشد. {ai&&'پیام و فایل‌های قابل خواندن برای پردازش به OpenAI فرستاده می‌شوند.'} ثبت مالی فقط با تأیید شما انجام می‌شود.</small>
      </section></div>
      <MessageInbox {...{data,busy,filters,offset,selected,editing,pinned}} error={loadError} change={changeMessages}
        toolbar={!compose&&<div className={m.toolbar}>
          <button disabled={busy||!!editing} onClick={reload} title="تازه‌سازی" aria-label="تازه‌سازی">
            <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" aria-hidden="true"><path d="M20 10a8 8 0 1 0-1 6M20 4v6h-6"/></svg>
          </button>
          <button disabled={busy} aria-expanded={false} aria-controls="new-message" onClick={()=>openComposer(true)}>
            <Icon name="plus"/>ارسال پیام و تنظیمات</button>
        </div>}
        choose={chooseMessage} refresh={reload} render={showMessage} register={item=>{
          if(item.status==='rejected'){
            run(async()=>{
              await request({action:'restore_rejected',id:item.id});
              select(item.id);register(item.id);setData(undefined);pin(undefined);reload();say('پیام به صف بررسی بازگشت.');
            });
          }else{select(item.id);register(item.id)}
        }}/>
    </>}
    {tab==='accounts'&&<RecordTabs<'project'|'partners'> label="مالکیت حساب" active={accountTab} change={showAccountTab}
      tabs={[['project','حساب‌های پروژه'],['partners','حساب‌های اشخاص']]}>
      <Accounts key={accountTab} {...{db,ledger,download,openPerson}} partners={accountTab==='partners'} people={data?.people||[]} refresh={reload}/>
      {accountTab==='project'&&<div className="overview"><Transactions db={db} ledger={ledger}/></div>}
    </RecordTabs>}
    {tab==='reports'&&<ReportQuestion db={db} ledger={ledger} ai={ai===true}/>}
    {tab==='reports'&&loadError&&<p role="alert">دریافت فهرست پروژه ممکن نشد. تازه‌سازی را بزنید.</p>}
    {data&&<>
      {tab==='cheques'&&<Cheques openPerson={openPerson} reloadProject={reload} refreshKey={tick} {...{db,ledger,data,busy,run,say,markDraft}}/>}
      {tab==='reports'&&work&&<section className="glass panel">
        <details open><summary>برنامهٔ کار، سررسیدها، مقادیر اسناد و هزینهٔ مراحل</summary>
        <form onSubmit={e=>{e.preventDefault();task({action:'task',...Object.fromEntries(new FormData(e.currentTarget))})}}>
          <input required name="title" placeholder="شرح کار"/><FormDate required name="due" aria-label="موعد"/>
          <FormDropdown required name="person" defaultValue=""><option value="">مسئول</option>{options(data.people)}</FormDropdown>
          <FormDropdown name="stage"><option value="">مرحله</option>{options(data.stages)}</FormDropdown><button type="submit">ثبت کار</button>
        </form>
        {work.tasks.filter(t=>!person||person===t.person).map(t=><div key={t.id} className={s.row}>
          <button onClick={()=>task({action:'toggle',id:t.id,done:!t.done})}>{t.done?'بازگشایی':'انجام شد'}</button>
          {t.title} · {data.people.find(p=>p.id===t.person)?.name} · {t.due} {t.late&&<strong>عقب‌افتاده</strong>}
        </div>)}
        {workLines({...work,tasks:[]},data.people).map((line,n)=><p key={n}>{line}</p>)}
      </details></section>}

      {person&&current&&<RecordTabs label="پروندهٔ شخص" tabs={profileTabs} active={profile} change={showProfile}>
      {profile==='info'?<Accounts key={person} {...{db,ledger,download}} personId={person} people={[current]} refresh={reload}/>:
      profile!=='history'?<PersonActivity key={person+profile+tick} kind={profile} {...{db,ledger,person,data}}/>:<>
      <section className="glass panel">
        <input value={q} onChange={e=>search(e.target.value)} placeholder="جست‌وجو در متن ویس، نام، واحد و شرح این صفحه"/>
        {person&&<><h2>گردش حساب، تعهدات و چک‌ها</h2>{!data.entries.length&&<p>هنوز تراکنشی برای این شخص ثبت نشده است.</p>}{data.entries.filter(x=>entryLine(x).includes(q)).map(x=><p key={x.id}>{entryLine(x)}</p>)}</>}
      </section>
      <h2>پیام‌ها و فایل‌های تأییدشده</h2>
      {!data.items.length&&<p>پیامی برای نمایش وجود ندارد.</p>}
      {data.items.filter(i=>[sourceText(i),...i.cards.map(c=>summary(c,data))].join(' ').includes(q)).map(i=>
        <article className="glass panel" key={i.id} tabIndex={-1} id={'inbox-'+i.id} style={{scrollMarginTop:100}}>
          <small>{new Date(i.date).toLocaleString('fa-IR')} · {i.channel} · {i.status==='ready'&&i.cards.some(c=>c.fields.temporary)?'ثبت موقت · نیاز به تأیید':labels[i.status]}</small>
          {moneyText(i,data)&&<p>{moneyText(i,data)}</p>}
          {i.files.map((file,n)=>(file.kind==='image'||file.kind==='voice')&&<InlineMedia key={file.id} {...{db,ledger,file}} status={i.status} index={n+1} lazy/>)}
          {i.files.some(f=>f.ocr)?<details><summary>اصل پیام و متن استخراج‌شده</summary><p>{sourceText(i,false)}</p></details>:sourceText(i,false)&&<p>{sourceText(i,false)}</p>}
          <div className={s.row}>{i.files.map((f,n)=>f.kind!=='voice'&&f.kind!=='image'&&<button key={f.id} onClick={()=>run(()=>download(f.id))}>دریافت {labels[f.kind]} {n+1}</button>)}</div>
          {i.cards.map(c=><div key={c.id}><p>{summary(c,data)}</p><Invoice card={c}/></div>)}
        </article>)}
      <div className={s.row}>{offset>0&&<button onClick={()=>navigate(person,offset-20)}>قبلی</button>}
        {(data.items.length===20||data.entries.length===20)&&<button onClick={()=>navigate(person,offset+20)}>بعدی</button>}</div>
    </>}
    </RecordTabs>}
    </>}
  </>
}

async function readAttachment(db:SupabaseClient,ledger:string,id:string){
  const path=check(await db.rpc('dossier',{p_ledger:ledger,p_request:{action:'file',id}}));
  const blob=check(await db.storage.from('archive').download(path));
  if(!blob)throw Error();
  return {blob,path};
}

function saveAttachment(blob:Blob,path:string){
  const a=document.createElement('a');
  a.href=URL.createObjectURL(blob);a.download=path.split('/').pop()||'attachment';a.click();
  setTimeout(()=>URL.revokeObjectURL(a.href),30000);
}

function InlineMedia({db,ledger,file,local,index,status,lazy=false}:{
  db:SupabaseClient;ledger:string;file:RecordItem['files'][number];local?:File;index:number;status:string;lazy?:boolean
}){
  const host=useRef<HTMLDivElement>(null);
  const [ready,enable]=useState(!lazy);
  const [stored,setStored]=useState<{blob:Blob;path:string}>();
  const [failed,fail]=useState(false);
  const [attempt,retry]=useState(0);
  const source=local?{blob:local,path:local.name}:stored;
  useEffect(()=>{
    if(ready||!host.current)return;
    const observer=new IntersectionObserver(entries=>{
      if(entries.some(e=>e.isIntersecting))enable(true);
    },{rootMargin:'300px'});
    observer.observe(host.current);
    return ()=>observer.disconnect();
  },[ready]);
  useEffect(()=>{
    if(!ready||local)return;
    let active=true;
    readAttachment(db,ledger,file.id).then(result=>{if(active)setStored(result)})
      .catch(()=>{if(active)fail(true)});
    return ()=>{active=false};
  },[db,ledger,file.id,local,attempt,ready]);
  const download=()=>{if(source)saveAttachment(source.blob,source.path)};
  const voice=file.kind==='voice';
  const retryButton=<button type="button" onClick={()=>{setStored(undefined);fail(false);retry(n=>n+1)}}>
    {voice?'تلاش دوباره برای پخش':'تلاش دوباره برای نمایش تصویر'}
  </button>;
  return <div className={m.media} ref={host}>
    {voice?<VoiceMessage file={file} status={status} inline={{blob:source?.blob,download,retry:failed?retryButton:null}}/>:
      failed?<div role="alert">نمایش تصویر ممکن نشد. {retryButton}</div>:
      source?<OriginalImage blob={source.blob} index={index} download={download} failed={()=>fail(true)}/>:
      <div className={m.loadingImage} role="status">در حال نمایش تصویر…</div>}
  </div>
}

function OriginalImage({blob,index,download,failed}:{blob:Blob;index:number;download:()=>void;failed:()=>void}){
  const lightbox=useRef<HTMLDialogElement>(null);
  const [zoomed,zoom]=useState(false);
  const label='تصویر پیوست '+toPersianDigits(index);
  const [src,setSrc]=useState('');
  const bind=useCallback((node:HTMLDivElement|null)=>{
    if(!node)return;
    const url=URL.createObjectURL(blob);
    setSrc(url);
    return ()=>URL.revokeObjectURL(url);
  },[blob]);
  return <div ref={bind} className={m.photo}>
    <button type="button" className={m.enlarge} aria-label={'بزرگ‌نمایی '+label} onClick={()=>lightbox.current?.showModal()}>
      {src&&<Image src={src} alt={label} width={800} height={600} unoptimized loading="eager" onError={failed}/>}
    </button>
    <button type="button" className={m.savePhoto} aria-label={'دانلود '+label} title="دانلود تصویر" onClick={download}>
      <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" aria-hidden="true"><path d="M12 3v12m-5-5 5 5 5-5M4 15v4a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-4"/></svg>
    </button>
    <dialog className={m.lightbox} ref={lightbox} aria-label={label} onClose={()=>zoom(false)} onClick={e=>{if(e.target===e.currentTarget)lightbox.current?.close()}}>
      <button type="button" aria-label="بستن تصویر" onClick={()=>lightbox.current?.close()}>×</button>
      <button type="button" aria-label={zoomed?'اندازهٔ معمولی تصویر':'بزرگ‌تر کردن تصویر'} onClick={()=>zoom(!zoomed)}>{zoomed?'−':'+'}</button>
      <div className={m.viewer} data-zoom={zoomed}>
        {src&&<Image src={src} alt={label} width={1200} height={900} unoptimized/>}
      </div>
    </dialog>
  </div>
}

const previewLimit=5;
const queuePageSize=20; // dossier queue page size
function ReviewSummary({item,data}:{item:RecordItem;data:Dossier}){
  const card=item.cards[0];
  const fields=card?.fields;
  const target=card&&suggestedTarget(card);
  const person=data.people.find(p=>p.id===target)?.name;
  const kind=item.files.some(f=>f.kind==='voice')?'ویس':labels[item.files[0]?.kind]||'پیام';
  const title=card?labels[card.kind]||'پیش‌نویس':kind;
  const amount=String(fields?.amount_rial??'');
  const description=String(fields?.description||fields?.body||fields?.title||fields?.synopsis||item.text||item.files[0]?.caption||item.files[0]?.transcript||'');
  const subtitle=[/^\d+$/.test(amount)?BigInt(amount).toLocaleString('fa-IR')+' ریال':'',description].filter(Boolean).join(' · ');
  const when=new Date(item.date).toLocaleString('fa-IR',{month:'short',day:'numeric',hour:'2-digit',minute:'2-digit'});
  return <>
    <span className={s.reviewInfo}>
      <b>{person||(target==='project'?'پرونده پروژه':card?'نیاز به انتخاب شخص':kind)}</b>
      <small>{card&&kind+' · '}<time dateTime={item.date}>{when}</time></small>
    </span>
    <span className={s.reviewText}><b>{title}{item.cards.length>1&&' + '+toPersianDigits(item.cards.length-1)}</b>{subtitle||(target==='project'?'ثبت در پروژه':card&&!target?'نیاز به انتخاب شخص':labels[item.status])}</span>
    <span className={s.reviewState}>{fields?.temporary?'ثبت موقت':labels[item.status]}</span>
  </>;
}

function OpenReviews({db,ledger,run,busy,refresh,inbox,showAll,pending,person,report,cheques}:Omit<Props,'say'>&{ledger:string;refresh:()=>void;inbox:()=>void;showAll?:()=>void;pending?:number|null;person:(id:string)=>void;report:()=>void;cheques:()=>void}){
  const toast=useToast();
  const ask=useConfirmation();
  const [data,setData]=useState<Dossier>();
  const [failed,setFailed]=useState(false);
  const [tick,reload]=useState(0);
  useEffect(()=>{
    const update=()=>{if(!hasReviewDraft())reload(x=>x+1)};
    window.addEventListener('assistant-change',update);
    return ()=>window.removeEventListener('assistant-change',update);
  },[]);
  const fullPage=!showAll;
  const [initialView]=useState<'open'|'tasks'|'ready'>(()=>{
    const tab=fullPage?new URLSearchParams(window.location.search).get('tab'):null;
    return tab==='ready'||tab==='tasks'?tab:'open';
  });
  const [filter,setFilter]=useState(initialView==='ready'?'ready':'');
  const [term,setTerm]=useState('');
  const [offset,setOffset]=useState(0);
  const [opened,open]=useState('');
  const heading=useRef<HTMLHeadingElement>(null);
  async function changeView(next:number){
    if(busy|| (hasReviewDraft()&&!(await ask())))return;
    open('');
    setResult('');
    if(next!==offset){setData(undefined);setFailed(false);setOffset(next)}
    heading.current?.focus();
  }
  const [result,setResult]=useState('');
  const feedback=result&&<div className={s.reviewResult} role="status">
    <span>{result}</span>
    <button aria-label="بستن پیام" onClick={()=>setResult('')}><Icon name="x"/></button>
  </div>;
  const list=useRef<HTMLDivElement>(null);
  useEffect(()=>{
    let active=true;
    const controller=new AbortController();
    let timer:ReturnType<typeof setTimeout>;
    async function load(){
      if(!active)return;
      let delay=15000;
      if(!document.hidden&&!list.current?.querySelector('form,[data-choosing]')){
        const result=await db.rpc('dossier',{p_ledger:ledger,p_request:{
          action:'queue',offset,filter,term,preview:!fullPage
        }}).abortSignal(controller.signal);
        if(!active)return;
        setFailed(!!result.error);
        if(!result.error){
          const queue:Dossier=result.data;
          if(!queue.items.length&&offset>0){
            setOffset(offset-queuePageSize);
            setResult(previous=>previous||'به آخر فهرست رسیدید.');
            return;
          }
          setData(queue);
          if(queue.items.some(i=>['queued','processing'].includes(i.status)))delay=4000;
        }
      }
      timer=setTimeout(load,delay);
    }
    if(term)timer=setTimeout(load,320);
    else void load();
    return ()=>{active=false;clearTimeout(timer);controller.abort()};
  },[db,ledger,tick,offset,filter,term,fullPage]);
  async function canChange(view?:string,search=''){
    if(busy||(hasReviewDraft()&&!(await ask())))return false;
    open('');
    if(view!==undefined){
      const next=['ready','failed','processing'].includes(view)?view:'';
      const text=search.trim();
      if(filter!==next||term!==text||offset>0){setData(undefined);setFailed(false)}
      setFilter(next);setTerm(text);setOffset(0);setResult('');
    }
    return true;
  }
  const renderReviews=()=>{
    const filtered=data?.items;
    const current=offset;
    const nextPage=filtered?.length===queuePageSize;
    return <div className={s.reviewList}>
    <header><h2 ref={heading} tabIndex={-1}>پیام‌های نیازمند بررسی</h2>
      {showAll&&<button disabled={busy} onClick={showAll}>نمایش همه</button>}
    </header>
    {feedback}
    {failed&&<p role="alert">دریافت پیام‌ها ممکن نشد. <button className="btn sm" onClick={()=>reload(x=>x+1)}>تلاش دوباره</button></p>}
    {!failed&&!data&&<Skeleton/>}
    <div ref={list} className={`${s.root} ${s.reviewGrid}`}>
      {!failed&&filtered?.length===0&&<p>پیامی با این شرایط وجود ندارد.</p>}
      {data&&filtered?.slice(0,fullPage?queuePageSize:previewLimit).map(item=><article className={s.openItem} key={item.id}>
        <button type="button" className={s.reviewRow} aria-expanded={opened===item.id} aria-controls={'review-'+item.id}
          disabled={busy} onClick={async()=>{
            if(hasReviewDraft()&&!(await ask()))return;
            open(opened===item.id?'':item.id);
          }}>
          <ReviewSummary item={item} data={data}/>
          <span className={s.reviewAction}>{opened===item.id?'بستن':'بررسی'}<Icon name="left" size="sm"/></span>
        </button>
        <div id={'review-'+item.id} hidden={opened!==item.id}>
        {opened===item.id&&<div className={s.reviewDetails}>
        {sourceText(item,false)&&<p>{sourceText(item,false)}</p>}
        {item.files.some(f=>f.kind==='voice')&&<details><summary>صدا و متن ویس</summary>
          {item.files.filter(f=>f.kind==='voice').map(f=><VoiceMessage key={f.id} file={f} status={item.status} load={async()=>(await readAttachment(db,ledger,f.id)).blob}/>)}
        </details>}
        {item.status==='ready'&&item.cards.length?<Review db={db} ledger={ledger} key={item.revision} {...{item,data,busy}} submit={body=>run(async()=>{
          await applyReview(db,ledger,body);
          open('');
          if(body.action!=='save')setData(old=>old&&({...old,items:old.items.filter(i=>i.id!==item.id)}));
          reload(x=>x+1);refresh();toast(reviewNotice(body.action));
        })}/>:item.status==='failed'||item.status==='ready'?<button onClick={inbox}>بررسی اصل پیام</button>:<span role="status">در حال تحلیل و یافتن مقصد…</span>}
        </div>}
        </div>
      </article>)}
      {fullPage&&data&&(current>0||nextPage)&&<div className={s.row}>
        {current>0&&<button disabled={busy} onClick={()=>changeView(current-queuePageSize)}>قبلی</button>}
        <span>صفحهٔ {toPersianDigits(current/queuePageSize+1)}</span>
        {nextPage&&<button disabled={busy} onClick={()=>changeView(current+queuePageSize)}>بعدی</button>}
      </div>}
    </div>
    </div>;
  };
  if(showAll)return <section className={'glass '+s.reviewPreview}>{renderReviews()}</section>;
  return <FollowUp {...{db,ledger,data,initialView,revision:tick,pending,busy,person,report,cheques,canChange}}
    refresh={()=>{reload(x=>x+1);refresh()}} reviews={renderReviews}/>;
}

async function applyReview(db:SupabaseClient,ledger:string,body:{action:string}){
  const result=await db.rpc(body.action==='confirm'?'dossier':'edit_proposal',{p_ledger:ledger,p_request:body});
  if(result.error)throw Error('خطا در بررسی پیام. اطلاعات را کنترل کنید و اگر پیش‌نویس تغییر کرده، صفحه را تازه کنید.');
}
function reviewNotice(action:string){
  return action==='reject'?'پیش‌نویس از صف بررسی حذف شد.':action==='save'?'تغییرات پیش‌نویس ذخیره شد. ثبت نهایی انجام نشد.':'در مقصد انتخاب‌شده ثبت شد.';
}
const sections:Record<string,string>={payment:'حسابداری · پرداخت',receipt:'حسابداری · دریافت',transfer:'حسابداری · انتقال',work_log:'کارکرد و دستمزد',cheque:'چک‌ها',stage_progress:'پیشرفت پروژه',daily_note:'یادداشت‌های پروژه',document:'اسناد پروژه'};

function ManualDraft({busy,create,initial}:{busy:boolean;create:(kind:string)=>void;initial:string}){
  const [kind,setKind]=useState(initial);
  return <div className={s.row} data-choosing={kind||undefined}>
    <label>چه چیزی ثبت کنیم؟<FormDropdown disabled={busy} value={kind} onChange={setKind}>
      <option value="">انتخاب نوع ثبت</option>
      {Object.entries(manualTypes).map(([id,title])=><option key={id} value={id}>{title}</option>)}
    </FormDropdown></label>
    <button type="button" disabled={!kind||busy} onClick={()=>create(kind)}>ساخت پیش‌نویس دستی</button>
    {kind&&<small role="status">{hints[kind]}</small>}
  </div>;
}
function Review({item,data,submit,busy,db,ledger,startEditing=false}:{startEditing?:boolean;db:SupabaseClient;ledger:string;item:RecordItem;data:Dossier;busy:boolean;submit:(body:{action:string;id:string;revision:string;people?:FormDataEntryValue[];edits?:object;files?:object})=>void}){
  const ask=useConfirmation();
  const [editing,edit]=useState(startEditing);
  const [choice,choose]=useState('');
  const [invalid,setInvalid]=useState('');
  const first=item.cards[0];
  const missing=first&&item.cards.length===1&&!suggestedTarget(first)&&data.people.length>0;
  function assigned(id:string){
    const guess_reason={...first.guess_reason};
    delete guess_reason.person_id;delete guess_reason.crew_person_id;
    return {...item,cards:[{...first,guess_reason,fields:{...first.fields,[first.kind==='work_log'?'crew_person_id':'person_id']:id}}]};
  }
  const chooseOnly=missing&&approvable(assigned(choice||data.people[0].id),data);
  const proposal=chooseOnly&&choice?assigned(choice):item;
  const [targets,setTargets]=useState<Record<string,string>>({});
  const [categories,setCategories]=useState<Record<string,string>>({});
  const quick=!first?.fields.manual_entry&&approvable(proposal,data)&&!first?.fields.destination_number&&!first?.fields.line_items;
  const temporary=item.cards.some(c=>c.fields.temporary);
  const duplicate=item.files.some(f=>f.duplicate);
  const key={id:item.id,revision:item.revision};
  function save(element:HTMLFormElement,action:'save'|'confirm'){
    const form=new FormData(element);
    const people=form.getAll('person');
    const edits=Object.fromEntries(item.cards.map(c=>[c.id,Object.fromEntries((fields[c.kind]||[]).map(k=>{
      const raw=String(form.get(c.id+k)??'');
      const v=k.endsWith('_rial')?raw.replace(/[,٬]/g,'').trim():raw;
      return [k,['settles','paid'].includes(k)?v==='true':v?toLatinDigits(v):null]
    }))]));
    const files=Object.fromEntries(item.cards.map(c=>[c.id,form.getAll('file-'+c.id)]));
    try{
      item.cards.forEach((c,index)=>{
        if(people[index]==='skip')return;
        if(c.kind==='document'){
          if(action==='confirm'&&item.files.some(f=>['document','image'].includes(f.kind))&&!item.files.some(f=>['document','image'].includes(f.kind)&&files[c.id].includes(f.id)))
            throw Error('عکس یا فایل سند را انتخاب کنید.');
          if(edits[c.id].category_code==='purchase')Object.assign(edits[c.id],invoiceChanges(form,c.id,action==='confirm'));
          else if(c.fields.line_items)Object.assign(edits[c.id],{line_items:[],invoice_no:null,invoice_total_rial:null});
        }
        if(['payment','receipt','transfer'].includes(c.kind)){
          if(action==='confirm'&&!/^[1-9]\d{0,17}$/.test(String(edits[c.id].amount_rial??'')))throw Error('مبلغ را به ریال و با عدد مثبت بنویسید.');
          if(action==='confirm'&&c.kind==='transfer'&&edits[c.id].from_account_id===edits[c.id].to_account_id)throw Error('برای انتقال، دو حساب متفاوت انتخاب کنید.');
          if(c.kind!=='transfer'&&form.has(c.id+'bank')){
            const bank=String(form.get(c.id+'bank')||'').trim();
            const bank_number=toLatinDigits(String(form.get(c.id+'bank_number')||'')).replace(/[\s-]/g,'').toUpperCase();
            if(bank_number&&!/^(?:\d{1,30}|IR\d{24})$/.test(bank_number))throw Error('شماره حساب، کارت یا شبای معتبر وارد کنید.');
            Object.assign(edits[c.id],{bank:bank||null,bank_number:bank_number||null});
          }
        }
        if(c.kind==='payment'){
          if(action==='confirm'&&item.files.some(f=>f.kind==='image'||f.kind==='document')&&!files[c.id].length)
            throw Error('پیوست فیش را انتخاب کنید.');
          if(!edits[c.id].tracking_no&&!c.fields.tracking_no)delete edits[c.id].tracking_no;
          const field=c.id+'destination_account_id';
          const dest=form.get(field);
          if(action==='confirm'&&c.fields.destination_number&&!dest)
            throw Error('حساب مقصد گیرنده را انتخاب کنید.');
          if(dest||c.fields.destination_account_id&&form.has(field)||targets[c.id]!==undefined&&targets[c.id]!==c.fields.person_id)
            Object.assign(edits[c.id],{destination_account_id:dest||null});
        }
        if(c.kind==='cheque'&&people[index]!=='skip')
          edits[c.id]=chequeValues(form,c.id,action==='confirm');
      });
    }catch(e){return setInvalid((e as Error).message)}
    if(action==='save'&&people.includes('skip'))return setInvalid('کنار گذاشتن ردیف هنگام ثبت نهایی انجام می‌شود. برای ذخیره، پرونده را انتخاب کنید یا خالی بگذارید.');
    if(people.every(p=>p==='skip'))return setInvalid('دست‌کم یک ردیف را برای ثبت انتخاب کنید.');
    submit({...key,action,people,edits,files});
  }
  const remove=<button type="button" className={s.danger} disabled={busy} onClick={async()=>{
    if(await ask('remove'))submit({...key,action:'reject'});
  }}>{item.status==='failed'?'حذف از صف بررسی':'حذف پیش‌نویس'}</button>;
  if(!item.cards.length||item.status==='failed')return remove;
  if(!editing)return <>
    {temporary&&<b>ثبت موقت · نیاز به بررسی</b>}
    {duplicate&&<strong>این فایل قبلاً ارسال شده است.</strong>}
    {proposal.cards.map(c=>{
      const id=suggestedTarget(c);
      const name=id==='project'?data.project:data.people.find(p=>p.id===id)?.name;
      return <div key={c.id}>
        <b>{sections[c.kind]||labels[c.kind]} · {name||'نیاز به انتخاب شخص'}</b>
        {c.kind==='cheque'?<>
          <p>{chequeText(c,data)}</p>
          {chequeQuestions(c,data).map(q=><strong key={q}>{q}</strong>)}
          {Object.values(c.guess_reason).map((reason,n)=><small key={n}>{reason}</small>)}
          <small>پس از ثبت اولیه، مشخصات را در بخش «چک‌ها» تکمیل کنید.</small>
        </>:moneyText(proposal,data)?<p className={s.proposal}>
          <bdi>{/^[0-9]+$/.test(String(c.fields.amount_rial))?BigInt(String(c.fields.amount_rial)).toLocaleString('fa-IR')+' ریال':'مبلغ نامشخص'}</bdi>
          {' · '}{data.accounts.find(a=>a.id===c.fields.account_id)?.name||'حساب نامشخص'}
          <small>{c.fields.occurred_on&&<bdi dir="ltr">{toPersianDigits(String(c.fields.occurred_on))}</bdi>}
            {c.kind==='payment'&&(c.fields.settles?' · تسویه بدهی':' · هزینه جدید')}
            {c.fields.description&&' · '+c.fields.description}
          </small>
          {Object.values(c.guess_reason).map((reason,n)=><small key={n}>{reason}</small>)}
        </p>:c.kind==='daily_note'&&String(c.fields.body).length>180?<details><summary>{String(c.fields.body).slice(0,180)}… نمایش کامل</summary><p>{summary(c,data)}</p></details>:
          <p className={s.proposal}>{summary(c,data)}</p>}
        <Invoice card={c}/>
        {c.kind==='payment'&&c.fields.destination_number&&<p>مقصد فیش · <bdi>{String(c.fields.destination_number)}</bdi></p>}
        {moneyText(proposal,data)&&!!c.fields.stage_id&&<small>مرحله · {data.stages.find(x=>x.id===c.fields.stage_id)?.name}</small>}
      </div>
    })}
    {chooseOnly&&<label data-choosing={choice||undefined}>برای چه کسی ثبت شود؟
      <FormDropdown value={choice} onChange={next=>choose(next)}><option value="">انتخاب شخص</option>{options(data.people)}</FormDropdown>
    </label>}
    <div className={s.row}>
      {quick&&<button className={s.primary} disabled={busy} onClick={()=>submit(approval(proposal))}>تأیید و ثبت</button>}
      <button disabled={busy} onClick={()=>edit(true)}>{quick?'ویرایش':'بررسی جزئیات و ویرایش'}</button>
      {remove}
    </div>
  </>;
  return <form data-editing="true" data-review-dirty={choice||undefined} noValidate onSubmit={e=>{e.preventDefault();save(e.currentTarget,'save')}} onInput={e=>{e.currentTarget.dataset.reviewDirty='true';setInvalid('')}}>
    {item.cards.map(c=><fieldset key={c.id} style={{width:'100%'}}>
      <legend>{c.fields.manual_entry?'ثبت دستی':'مقصد پیشنهادی'} · {c.fields.category_code==='purchase'?'فاکتور خرید':sections[c.kind]||labels[c.kind]}</legend>
      {!c.fields.manual_entry&&!['daily_note','cheque'].includes(c.kind)&&<p>{summary(c,data)}</p>}
      {item.files.length>0&&<div className={s.row}>پیوست‌های این ردیف
        {item.files.map((f,n)=><label key={f.id}><input type="checkbox" name={'file-'+c.id} value={f.id}
          defaultChecked={Array.isArray(c.fields.attachments)?c.fields.attachments.includes(f.id):f.kind==='voice'||!Array.isArray(c.fields.media_ids)||c.fields.media_ids.includes(f.id)}/>{labels[f.kind]} {n+1}</label>)}</div>}
      {c.kind==='cheque'?<>
        {!data.people.length&&<small>برای تعیین طرف چک، ابتدا او را در بخش «اشخاص» اضافه کنید.</small>}
        <ChequeFields card={c} data={data} choice={choice}/>
      </>:<>
      <label>{c.kind==='receipt'?'وجه را از چه کسی دریافت کردید؟':c.kind==='payment'?'وجه را به چه کسی پرداخت کردید؟':c.fields.category_code==='purchase'?'فروشنده یا پروندهٔ مرتبط':'پروندهٔ این ردیف'}<FormDropdown name="person" required onChange={v=>setTargets(old=>({...old,[c.id]:v}))} defaultValue={choice||String(c.fields.draft_target??suggestedTarget(c))}>
        <option value="">انتخاب شخص</option>{projectAllowed(c)&&<option value="project">خود پروژه · {data.project}</option>}{options(data.people)}<option value="skip">کنار گذاشتن این ردیف</option></FormDropdown></label>
      {!data.people.length&&!projectAllowed(c)&&<small>برای انتخاب شخص ابتدا او را در بخش «اشخاص» اضافه کنید. پیش‌نویس این پیام محفوظ است.</small>}
      {c.kind==='transfer'&&data.accounts.length<2&&<small>تغییرات را ذخیره کنید. برای انتقال، در بخش «حساب‌ها» دو حساب مجزا تعریف کنید.</small>}
      {['receipt','payment'].includes(c.kind)&&!data.accounts.length&&<small>تغییرات را ذخیره کنید. سپس در بخش «حساب‌ها» حساب خود را اضافه کنید.</small>}
      <div className={s.fields}>{fields[c.kind]?.map(k=>{
        const props={name:c.id+k,defaultValue:String(c.fields[k]??''),required:targets[c.id]!=='skip'&&['payment','receipt','transfer'].includes(c.kind)&&(k==='amount_rial'||k.endsWith('account_id')||k==='occurred_on')};
        const list=k.endsWith('account_id')?data.accounts:k==='stage_id'?data.stages:null;
        return <label key={k}>{k==='account_id'&&c.kind==='payment'?'از کدام حساب پرداخت شد؟':k==='account_id'&&c.kind==='receipt'?'به کدام حساب واریز شد؟':names[k]||k}
          {k==='synopsis'||k==='body'?<textarea {...props} rows={5}/>:list?<FormDropdown {...props}><option value="">انتخاب کنید</option>{options(list)}</FormDropdown>:
          k==='category_code'?<FormDropdown {...props} onChange={v=>setCategories(old=>({...old,[c.id]:v}))}><option value="">انتخاب دسته</option>{Object.entries(DOC_CATEGORIES).map(([v,l])=><option key={v} value={v}>{l}</option>)}</FormDropdown>:
          k==='direction'?<FormDropdown {...props}><option value="">انتخاب</option><option value="issued">صادره</option><option value="received">دریافتی</option></FormDropdown>:
          ['paid','settles'].includes(k)?<FormDropdown {...props}><option value="false">خیر</option><option value="true">بله</option></FormDropdown>:
          k.endsWith('_on')||k.endsWith('_date')?<FormDate {...props}/>:<input {...props} inputMode={k.endsWith('_rial')?'numeric':undefined} dir={/_rial$|^sayad_no$|^tracking_no$/.test(k)?'ltr':'auto'}/>}</label>
      })}</div>
      {c.kind==='document'&&(categories[c.id]??c.fields.category_code)==='purchase'&&<Invoice catalog={{db,ledger}} card={{...c,fields:{...c.fields,category_code:'purchase'}}} edit/>}
      {['payment','receipt'].includes(c.kind)&&<Destination key={targets[c.id]??'initial'} db={db} ledger={ledger} card={c}
        person={targets[c.id]??(choice||String(c.fields.draft_target??suggestedTarget(c)))}/>}
      </>}
    </fieldset>)}
    {invalid&&<strong role="alert">{invalid}</strong>}
    <small>با ذخیرهٔ تغییرات، پیش‌نویس برای بررسی بعدی باقی می‌ماند.</small>
    <div className={s.row}>
      <button type="button" className={s.primary} disabled={busy} onClick={e=>{
        const form=e.currentTarget.form!;
        if(form.reportValidity())save(form,'confirm');
      }}>تأیید و ثبت</button>
      <button className={s.secondarySave} type="submit" disabled={busy}>ذخیرهٔ تغییرات</button>
      <button type="button" disabled={busy} onClick={async e=>{
        if(e.currentTarget.form?.dataset.reviewDirty&&!(await ask()))return;
        setInvalid('');setTargets({});setCategories({});edit(false);
      }}>بازگشت</button>
      {remove}
    </div>
  </form>
}
