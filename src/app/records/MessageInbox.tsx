'use client';
import {useRef,useState,type ReactNode} from 'react';
import {FormDropdown} from '@/components/form-controls';
import {DatePicker,Icon} from '@/components/ui';
import {formatJalali,todayTehran} from '@/lib/jalali';
import {toPersianDigits} from '@/lib/money';
import {labels,type Card,type Dossier,type RecordItem} from '@/lib/dossier';
import s from './messages.module.css';

export const noFilters={day:'',end_day:'',status:'',kind:'',channel:'',term:''};
export type Filters=typeof noFilters;
const channels:Record<string,string>={web:'پنل',telegram:'تلگرام',bale:'بله',whatsapp:'واتس‌اپ'};
const kinds:Record<string,string>={payment:'فیش پرداختی',receipt:'رسید دریافت وجه',transfer:'انتقال بین حساب‌ها',cheque:'چک',work_log:'کارکرد',
  purchase:'فاکتور خرید',document:'سند',daily_note:'یادداشت',stage_progress:'پیشرفت پروژه',invoice:'فاکتور',inspection:'بازرسی',admin_step:'امور اداری',reminder:'یادآوری',unknown:'تعیین‌نشده'};
const states:Record<string,string>={open:'ثبت‌نشده',ready:'آمادهٔ بررسی',confirmed:'ثبت‌شده',processing:'در حال پردازش',failed:'پردازش ناموفق',rejected:'ردشده'};
const tables:Record<string,string>={transactions:'تراکنش‌ها',work_logs:'کارکرد',cheques:'چک‌ها',obligations:'تعهدات',documents:'اسناد',daily_notes:'یادداشت‌ها',stages:'مراحل پروژه'};
const time=new Intl.DateTimeFormat('fa-IR',{hour:'2-digit',minute:'2-digit',timeZone:'Asia/Tehran'});
const dayOf=(item:RecordItem)=>todayTehran(new Date(item.date));
const kindOf=(c:Card)=>c.kind==='document'&&c.fields.category_code==='purchase'?'purchase':c.kind;
function info(i:RecordItem,d:Dossier){
  const card=i.cards[0],f=card?.fields;
  const name=d.people.find(p=>p.id===(f?.person_id||f?.crew_person_id||f?.issued_by_person_id))?.name;
  const kind=card?kinds[kindOf(card)]||labels[card.kind]:labels[i.files[0]?.kind]||'پیام متنی';
  const title=[kind,name].filter(Boolean).join(' · ')+(i.cards.length>1?' و '+toPersianDigits(i.cards.length-1)+' مورد دیگر':'');
  const excerpt=String(i.text||i.files.find(x=>x.transcript)?.transcript||i.files[0]?.caption||f?.description||f?.title||f?.body||i.files[0]?.ocr||kind);
  const status=i.status==='ready'?(card?'منتظر تأیید':'نیاز به تعیین نوع'):states[i.status]||labels[i.status];
  return {title,excerpt,status,channel:channels[i.channel]||i.channel,clock:time.format(new Date(i.date))};
}

function Destinations({item,data}:{item:RecordItem;data:Dossier}){
  return <div className={s.destinations}><b>محل ثبت</b>
    {!item.cards.length&&<p>جزئیات مقصد در دسترس نیست.</p>}
    {item.cards.map(c=>{
      const f=c.fields;
      const person=f.person_id||f.crew_person_id||f.issued_by_person_id;
      const refs=[person,f.from_account_id,f.to_account_id,f.account_id,f.destination_account_id,f.stage_id].filter(Boolean);
      const names=refs.map(ref=>[...data.people,...data.accounts,...data.stages].find(x=>x.id===ref)?.name||'شناسهٔ '+String(ref).slice(0,8));
      const targets=c.result?.created??[];
      const locations=[...new Set(targets.map(t=>tables[t.table]||t.table))];
      if(c.kind==='stage_progress')locations.push(tables.stages);
      return <div key={c.id}>
        <b>{kinds[kindOf(c)]||labels[c.kind]} · {locations.join(' و ')||'پروندهٔ پروژه'}</b>
        <p>{[data.project,...names].join(' ← ')}</p>
        {!!targets.length&&<small>شناسهٔ ثبت {targets.map(t=><bdi key={t.id}> · {t.id.slice(0,8)}</bdi>)}</small>}
      </div>
    })}
  </div>
}
type Props={
  data?:Dossier;pinned?:RecordItem;error:boolean;busy:boolean;filters:Filters;offset:number;selected:string;
  change:(next:Filters,page?:number)=>void;choose:(id:string)=>Promise<boolean>;
  toolbar:ReactNode;
  refresh:()=>void;register:(item:RecordItem)=>void;editing:string;
  render:(item:RecordItem,data:Dossier)=>ReactNode;
};
export default function MessageInbox({toolbar,data,pinned,error,busy,filters,offset,selected,change,choose,refresh,register,editing,render}:Props){
  const [query,setQuery]=useState(filters.term);
  const rows=data?.items.slice(0,20)||[];
  const selectedItem=rows.find(i=>i.id===selected)||(pinned?.id===selected?pinned:undefined);
  const item=selectedItem||rows[0];
  const current=item&&data&&info(item,data);
  const list=useRef<HTMLDivElement>(null);
  const detail=useRef<HTMLElement>(null);
  function field(key:'channel'|'status'|'kind',placeholder:string,values:Record<string,string>){
    return <FormDropdown aria-label={placeholder} name={'filter-'+key} disabled={busy} value={filters[key]} onChange={v=>change({...filters,[key]:v})}>
      <option value="">{placeholder}</option>
      {Object.entries(values).map(([value,name])=><option key={value} value={value}>{name}</option>)}
    </FormDropdown>
  }
  const active=Object.values(filters).some(Boolean);
  const reset=()=>{setQuery('');change(noFilters)};
  async function select(id:string){
    if(!await choose(id))return;
    requestAnimationFrame(()=>{
      if(id){
        detail.current?.focus({preventScroll:true});detail.current?.scrollTo(0,0);
        if(!list.current?.offsetWidth)detail.current?.scrollIntoView({block:'start'});
      }
      else list.current?.querySelector<HTMLElement>('[aria-current=true]')?.focus();
    });
  }
  return <div className={s.inbox}>
    <div className={s.controls}>
    <div className={s.filters} role="group" aria-label="فیلتر پیام‌ها">
      <div className="form-control" data-field="day" data-range={!!filters.end_day}>
        <DatePicker title="تاریخ دریافت پیام · به وقت تهران" today={todayTehran()} placeholder="همهٔ روزها"
          value={filters.day||undefined} clearable disabled={busy}
          onChange={day=>change({...filters,day,end_day:''})}
          range={{end:filters.end_day,apply:(day,end_day)=>change({...filters,day,end_day})}}/>
      </div>
      {field('kind','همهٔ درخواست‌ها',kinds)}
      {field('status','همهٔ وضعیت‌ها',states)}
      {field('channel','همهٔ کانال‌ها',channels)}
      <button type="button" aria-pressed={!filters.end_day&&filters.day===todayTehran()} disabled={busy}
        onClick={()=>change({...filters,day:!filters.end_day&&filters.day===todayTehran()?'':todayTehran(),end_day:''})}>امروز</button>
      {active&&<button disabled={busy} onClick={reset}>پاک کردن فیلترها</button>}
    </div>
      {toolbar}
    </div>
    {error&&<div role="alert">دریافت پیام‌ها ممکن نشد. <button onClick={refresh}>تلاش دوباره</button></div>}
    <div className={s.split} data-selected={!!selectedItem}>
      <div className={s.rail} ref={list}>
        <form className={s.find} role="search" onSubmit={e=>{e.preventDefault();change({...filters,term:query.trim()})}}>
          <input type="search" placeholder="جست‌وجوی نام، متن یا ویس" aria-label="جست‌وجوی پیام‌ها" value={query} onChange={e=>setQuery(e.target.value)}/>
          <button disabled={busy} aria-label="جست‌وجو" title="جست‌وجو" type="submit"><Icon name="search"/></button>
        </form>
        <div className={s.rows} key={JSON.stringify(filters)+offset}>
          {!data&&!error&&<p role="status">در حال دریافت پیام‌ها…</p>}
          {data&&!rows.length&&<div className={s.empty}><Icon name="inbox"/><b>{active?'پیام مطابق فیلترها پیدا نشد':'پیامی در این صفحه نیست'}</b>
            {active?<button onClick={reset}>نمایش همهٔ پیام‌ها</button>:<p>با دستیار، متن، عکس یا ویس بفرستید.</p>}</div>}
          {data&&rows.map((i,n)=>{
            const row=info(i,data),day=dayOf(i);
            return <div key={i.id}>
              {(!n||dayOf(rows[n-1])!==day)&&<h3>{day===todayTehran()?'امروز · ':''}{formatJalali(day,{weekday:true})}</h3>}
              <button className={s.request} data-request={i.id} disabled={busy} aria-current={i.id===item.id} onClick={()=>select(i.id)}>
                <span className={s.badge}><Icon name={i.channel==='web'?'inbox':'msg'}/></span>
                <span className={s.copy}>
                  <span><b>{row.title}</b><time dateTime={i.date}>{row.clock}</time></span>
                  <span className={s.excerpt}>{row.excerpt}</span>
                  <span><small>{row.channel}</small><small data-state={i.status}>{row.status}</small></span>
                </span>
              </button>
            </div>
          })}
        </div>
        {(offset>0||!!data&&data.items.length>20)&&<div className={s.pager}>
          <button disabled={busy||!offset} onClick={()=>change(filters,offset-20)}>قبلی</button>
          صفحهٔ {toPersianDigits(offset/20+1)}
          <button disabled={busy||!data||data.items.length<=20} onClick={()=>change(filters,offset+20)}>بعدی</button>
        </div>}
      </div>
      {item&&data&&current?<article ref={detail} key={item.id} id={'inbox-'+item.id} tabIndex={-1} className={s.detail}>
        <header className={s.top}>
          <button className={s.back} aria-label="فهرست پیام‌ها" title="فهرست پیام‌ها" onClick={()=>select('')} disabled={busy}><Icon name="right"/></button>
          <div><h2>{current.title}</h2><small>{current.channel} · {formatJalali(dayOf(item))} · {current.clock}</small></div>
          <span data-state={item.status}>{current.status}</span>
        </header>
        <div className={s.body}>
          {pinned===item&&<small>این درخواست دیگر در صفحهٔ فعلی فهرست نیست.</small>}
          {item.status==='confirmed'?<Destinations item={item} data={data}/>:item.status==='rejected'?
            <div className={s.action}>این درخواست رد شده و ثبت نشده است.<button disabled={busy} onClick={()=>register(item)}>بازگرداندن به بررسی</button></div>:
            ['queued','processing'].includes(item.status)?<p role="status">در حال بررسی پیام… نتیجه اینجا نمایش داده می‌شود.</p>:
            editing!==item.id&&<div className={s.action}><span>{item.cards.length?'پیش‌نویس آماده است. هنوز ثبت نشده است.':'نوع درخواست و مقصد را مشخص کنید.'}</span>
              <button className="btn primary" disabled={busy} onClick={()=>register(item)}><Icon name="plus"/>ثبت درخواست</button></div>}
          {render(item,data)}
        </div>
      </article>:<div className={s.blank}><Icon name="msg"/>برای مشاهدهٔ جزئیات، یک پیام را انتخاب کنید.</div>}
    </div>
  </div>
}
