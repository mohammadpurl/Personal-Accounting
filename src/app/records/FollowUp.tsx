'use client';

import {useEffect,useState,type ReactNode} from 'react';
import type {SupabaseClient} from '@supabase/supabase-js';
import type {Dossier,Work} from '@/lib/dossier';
import {formatJalali,todayTehran} from '@/lib/jalali';
import {formatToman,toPersianDigits as fa} from '@/lib/money';
import {includesFa} from '@/lib/text';
import {Icon} from '@/components/ui';
import s from './FollowUp.module.css';

const views={
  open:'کارهای باز',claims:'مطالبات',people:'همه پرونده‌ها',tasks:'کارها',cheques:'چک‌ها',
  deposits:'واریزی‌ها',payments:'پرداخت‌ها',advances:'پیش‌پرداخت‌ها',messages:'همه پیام‌ها',
  ready:'منتظر تأیید',failed:'ناموفق',processing:'در حال پردازش'
};
type View=keyof typeof views;
const groups:{title:string;tabs:View[]}[]=[
  {title:'اولویت پیگیری',tabs:['open','claims','people','tasks','cheques','deposits']},
  {title:'گردش حساب',tabs:['deposits','payments','claims','advances','cheques']},
  {title:'پیام‌های ارسالی',tabs:['messages','ready','failed','processing']},
];
type Props={
  db:SupabaseClient;ledger:string;initialView:'ready'|'tasks'|'open';revision:number;data?:Dossier;pending?:number|null;
  busy:boolean;canChange:(view?:string,term?:string)=>Promise<boolean>;refresh:()=>void;report:()=>void;
  person:(id:string)=>void;cheques:()=>void;
  reviews:(view:View,query:string)=>ReactNode;
};
type Movement={id:string;person_id:string|null;description:string;amount_rial:string;occurred_on?:string;due_date?:string;direction?:string;status?:string;cheque_number?:string};
type Row={id:string;person?:string;title:string;detail:string;status:string;amount?:string;date?:string;action?:()=>void};
const money=(value:string)=>formatToman(BigInt(value));
const chequeStatus:Record<string,string>={pending:'در جریان',cleared:'وصول‌شده',cancelled:'باطل‌شده',bounced:'برگشتی'};

export default function FollowUp({db,ledger,initialView,revision,data,pending,busy,canChange,refresh,report,person,cheques,reviews}:Props){
  const [group,setGroup]=useState(initialView==='ready'?2:0);
  const [view,setView]=useState<View>(initialView);
  const [query,setQuery]=useState('');
  const [limit,setLimit]=useState(5);
  const [work,setWork]=useState<Work>();
  const [workFailed,setWorkFailed]=useState(false);
  useEffect(()=>{
    let active=true;
    db.rpc('project_work',{p_ledger:ledger,p_request:{action:'report'}}).then(({data,error})=>{
      if(active){setWork(error?undefined:data);setWorkFailed(!!error)}
    });
    return ()=>{active=false};
  },[db,ledger,revision]);
  const [page,setPage]=useState(0);
  const [more,setMore]=useState(false);
  const [version,reload]=useState(0);
  const [entries,setEntries]=useState<Movement[]|null>();
  const financial=view==='cheques'||view==='deposits'||view==='payments';
  useEffect(()=>{
    if(!financial)return;
    let active=true;
    async function load(){
      const base=view==='cheques'
        ?db.from('cheques').select('id,person_id,description,amount_rial::text,direction,due_date,status,cheque_number').order('due_date')
        :db.from('transactions').select('id,person_id,description,amount_rial::text,occurred_on')
          .is('transfer_id',null).filter('amount_rial',view==='deposits'?'gt':'lt',0).order('occurred_on',{ascending:false});
      const result=query.trim()?await db.rpc("search_movements",{p_ledger:ledger,p_view:view,p_term:query,p_offset:page*20}).abortSignal(controller.signal):await base.eq('ledger_id',ledger).is('voided_at',null).order('id')
        .range(page*20,page*20+20).abortSignal(controller.signal);
      if(!active)return;
      if(result.error){setEntries(null);return}
      setEntries(result.data.slice(0,20));setMore(result.data.length>20);
    }
    const controller=new AbortController();
    const timer=setTimeout(load,query.trim()?320:0);
    return ()=>{clearTimeout(timer);active=false;controller.abort()};
  },[db,ledger,financial,view,version,page,query]);
  async function select(next:View,index=group){
    if(busy||!await canChange(next))return;
    if(view!==next)setEntries(undefined);
    setPage(0);setGroup(index);setView(next);setQuery('');setLimit(5);
  }
  async function update(){
    if(busy||!await canChange())return;
    setEntries(undefined);reload(n=>n+1);refresh();
  }
  const people=data?.people??[];
  const names=new Map(people.map(p=>[p.id,p.name]));
  const amounts=new Map(work?.balances.map(b=>[b.person,BigInt(b.amount)]));
  const tasks=work?.tasks.filter(t=>!t.done).sort((a,b)=>a.due.localeCompare(b.due))??[];
  const today=todayTehran();
  const urgent=tasks.filter(t=>t.due<=today).length;
  const messages=group===2||view==='open';
  let rows:Row[]=[];
  if(view==='tasks'||view==='open'){
    rows=tasks.map(t=>({id:t.id,person:t.person,title:t.title,detail:'کار پروژه',date:t.due,
      status:t.late?'عقب‌افتاده':t.due===today?'امروز':'در انتظار انجام',action:report}));
  }else if(financial){
    rows=(entries??[]).map(m=>({
      id:m.id,person:m.person_id||undefined,title:m.direction?(m.direction==='issued'?'چک صادره':'چک دریافتی'):views[view],
      detail:[m.cheque_number&&'شماره '+fa(m.cheque_number),m.description].filter(Boolean).join(' · '),
      amount:money(m.amount_rial),date:m.due_date||m.occurred_on,
      status:m.status?chequeStatus[m.status]:'ثبت‌شده',action:m.direction?cheques:undefined,
    }));
  }else if(!messages){
    rows=people.flatMap(p=>{
      const amount=amounts.get(p.id)??0n;
      if((view==='claims'&&amount<=0n)||(view==='advances'&&amount>=0n))return [];
      return [{id:p.id,person:p.id,title:p.role||'پرونده شخص',detail:'',
        status:amount>0n?'طلب از پروژه':amount<0n?'پیش‌پرداخت':'بدون مانده',
        amount:formatToman(amount<0n?-amount:amount)}];
    });
  }
  const visible=financial?rows:rows.filter(r=>includesFa([r.person&&names.get(r.person),r.title,r.detail,r.status,r.amount,r.date].join(' '),query));
  const loading=!data||(financial?entries===undefined:!work);
  return <div className={s.board}>
    <nav className={s.groups} aria-label="بخش‌های پیگیری">
      {groups.map((g,i)=><button key={g.title} aria-pressed={group===i} onClick={()=>select(g.tabs[0],i)}>
        {g.title}{i===2&&pending!=null&&<b>{fa(pending)}</b>}
      </button>)}
    </nav>
    <section className={'glass '+s.panel} aria-label="وضعیت پیگیری‌ها">
      <div className={s.heading}>
        <h2>خلاصهٔ پیگیری‌ها</h2>
        <button aria-label="تازه‌سازی پیگیری‌ها" disabled={busy} onClick={update}>↻</button>
        <span>{pending==null?'—':fa(pending)} منتظر تأیید</span>
        <span>{work?fa(urgent):'—'} کار سررسیدشده</span>
        <span>{work?fa(work.due.length):'—'} چک نزدیک سررسید</span>
      </div>
      {workFailed&&<p role="alert">دریافت گزارش پروژه ممکن نشد. <button onClick={update}>تلاش دوباره</button></p>}
      <div className={s.tools}>
        {groups[group].tabs.map(k=><button key={k} aria-pressed={view===k} onClick={()=>select(k)}>{views[k]}</button>)}
        <button onClick={report}>گزارش دفتر</button>
        <input type="search" value={query} aria-label="جست‌وجو در پیگیری‌ها"
          placeholder={messages?'جست‌وجوی پیام، شخص یا شرح':financial?'جست‌وجو در همین صفحه':'جست‌وجو در '+views[view]}
          onChange={async e=>{const text=e.target.value;if(await canChange(messages?view:undefined,text)){if(financial){setPage(0);setEntries(undefined)}setQuery(text);setLimit(5)}}}/>
      </div>
      {view==='claims'&&<p>مطالبات اشخاص از پروژه بر اساس ماندهٔ ثبت‌شده</p>}
      {messages&&reviews(view,query)}
      {group!==2&&<>
        {view==='open'&&!!visible.length&&<h3>کارهای در انتظار انجام</h3>}
        {financial&&entries===null?<p role="alert">دریافت گردش حساب ممکن نشد. <button onClick={update}>تلاش دوباره</button></p>:
          loading?<p>{workFailed&&!financial?null:'در حال دریافت…'}</p>:
          !visible.length&&view!=='open'?<p>موردی برای نمایش وجود ندارد.</p>:
          visible.slice(0,limit).map(r=>{
            const linked=r.person&&names.has(r.person)?r.person:undefined;
            const action=r.action||(linked?()=>person(linked):undefined);
            return <div key={r.id} className={s.row}>
              <b>{linked?names.get(linked):'پروژه'}</b>
              <span>{r.title}<small>{r.detail}</small></span>
              <span>{r.status}<small>{r.date&&formatJalali(r.date)}</small></span>
              <b>{r.amount}</b>
              {action&&<button onClick={action}>{r.action?'مشاهده':'پرونده'}<Icon name="left" size="sm"/></button>}
            </div>;
          })}
        {financial&&entries&&(more||page>0)&&<div>
          {page>0&&<button onClick={()=>{setEntries(undefined);setPage(page-1)}}>صفحهٔ قبل</button>}
          <span> صفحهٔ {fa(page+1)} </span>
          {more&&<button onClick={()=>{setEntries(undefined);setPage(page+1)}}>صفحهٔ بعد</button>}
        </div>}
        {visible.length>5&&<button onClick={()=>setLimit(limit===5?Infinity:5)}>{limit===5?'نمایش همه موارد':'نمایش کمتر موارد'}</button>}
      </>}
    </section>
  </div>;
}
