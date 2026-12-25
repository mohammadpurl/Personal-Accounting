'use client';
import {useConfirmation} from '@/components/confirm-dialog';
import {FormDropdown,FormDate} from '@/components/form-controls';
import {useEffect,useRef,useState} from 'react';
import type {SupabaseClient} from '@supabase/supabase-js';
import type {Card,Dossier,Named} from '@/lib/dossier';
import {chequeAmount,chequePurpose} from '@/lib/cheque';
import {formatJalali,todayTehran} from '@/lib/jalali';
import {toLatinDigits,toPersianDigits} from '@/lib/money';
import {z} from 'zod';
import {RecordTabs,NameSearch} from './RecordTabs';
import {includesFa} from '@/lib/text';
import {Books} from './Banking';
import s from './records.module.css';

export const chequeColumns='id,bank,account_id,issued_on,direction,amount_rial::text,person_id,description,due_date,payee_name,cheque_number,cheque_photo,sayad_registered,status,details_version,sayad_no';
export type Row={
  id:string;bank:string|null;account_id:string|null;issued_on:string|null;direction:'issued'|'received';amount_rial:string;person_id:string;description:string;due_date:string;
  payee_name:string|null;cheque_number:string|null;cheque_photo:string|null;sayad_registered:boolean|null;
  status:'pending'|'cleared'|'cancelled'|'bounced';details_version:string;sayad_no:string|null;
};
type Props={openPerson:(id:string)=>void;reloadProject:()=>void;db:SupabaseClient;ledger:string;data:Dossier;busy:boolean;refreshKey:number;run:(fn:()=>Promise<void>)=>void;
  say:(text:string)=>void;markDraft:(value:boolean)=>void};
function isoDay(value:string){return z.iso.date().safeParse(value).success?value:''}
const states={pending:'در جریان',cleared:'وصول‌شده',cancelled:'باطل‌شده',bounced:'برگشتی'};
const options=(rows:Named[])=>rows.map(x=><option key={x.id} value={x.id}>{x.name} · {x.id.slice(0,8)}</option>);
const complete=(c:Row)=>!!((c.direction==='received'||c.issued_on)&&c.cheque_number&&c.cheque_photo&&c.payee_name&&c.description?.trim()&&c.sayad_registered!==null);

export function ChequeFields({data,card,choice,leaf,initialDirection}:{initialDirection?:Row['direction'];leaf?:{account:string;num:string};data:Dossier;card?:Card;choice?:string}){
  const f=card?.fields||{},prefix=card?.id||'';
  const [direction,setDirection]=useState(leaf?'issued':String(f.direction||initialDirection||''));
  const [skip,setSkip]=useState(false);
  const received=direction==='received';
  const same=!f.direction||direction===f.direction;
  return <>
    <div className={s.fields}>
      <label>نوع چک<FormDropdown required={!skip} name={prefix+'direction'} value={direction} onChange={next=>{setSkip(false);setDirection(next)}}>
        <option value="">انتخاب کنید</option><option value="issued">صادره</option>{!leaf&&<option value="received">دریافتی</option>}
      </FormDropdown></label>
      <label>{received?'تحویل‌دهندهٔ چک':'در وجه چه کسی؟'}
        <FormDropdown key={direction} required name="person" defaultValue={same?choice||String(f.draft_target??f.person_id??''):''} onChange={next=>setSkip(next==='skip')}>
          <option value="">انتخاب شخص</option>{options(data.people)}{card&&<option value="skip">کنار گذاشتن این ردیف</option>}
        </FormDropdown>
      </label>
      {received&&<label>نام ذی‌نفع روی چک<input name={prefix+'payee_name'} required={!skip} maxLength={200} defaultValue={String(f.payee_name||'')}/></label>}
      {!card&&!received&&<label>تاریخ صدور<FormDate required name="issued_on" defaultValue={todayTehran()}/></label>}
      <label>سررسید<FormDate required={!skip} name={prefix+'due_date'} defaultValue={String(f.due_date||'')}/></label>
      <label>مبلغ به ریال<input required={!skip} inputMode="numeric" dir="ltr" name={prefix+'amount_rial'} defaultValue={String(f.amount_rial||'')}/></label>
      <label>{received?'حساب ما برای وصول (اختیاری)':'از کدام حساب؟'}<FormDropdown key={direction} name={prefix+'account_id'} required={!received&&!skip} defaultValue={same?String(leaf?.account||f.account_id||''):''}>
        <option value="">انتخاب حساب</option>{options(data.accounts)}
      </FormDropdown></label>
    </div>
    {received&&<p>این چک از طرف مقابل دریافت شده و برگی از دسته‌چک‌های شما مصرف نمی‌کند.</p>}
    {received&&<label>بانک صادرکننده<input name={prefix+'bank'} defaultValue={String(f.bank||'')}/></label>}
    {!card&&<label key={direction}>{received?'شماره چک دریافتی':'شماره برگ چک'}<input name="leaf" dir="ltr" inputMode="numeric" maxLength={30} pattern="[0-9۰-۹٠-٩]+" defaultValue={leaf?.num} readOnly={!!leaf}/></label>}
    <label>بابت چه موضوعی؟<textarea rows={2} required={!skip} maxLength={2000} name={prefix+'description'}
      placeholder="مثلاً خرید آهن برای سقف دوم" defaultValue={String(f.description||'')}/></label>
    <details><summary>اطلاعات تکمیلی بانک و تسویه</summary>
      <div className={s.fields}>
        {!received&&<label>بانک<input name={prefix+'bank'} defaultValue={String(f.bank||'')}/></label>}
        <label>شناسهٔ صیادی (۱۶ رقم)<input dir="ltr" inputMode="numeric" name={prefix+'sayad_no'} defaultValue={String(f.sayad_no||'')}/></label>
        {!received&&<label>تسویهٔ بدهی قبلی<FormDropdown name={prefix+'settles'} defaultValue={String(f.settles||false)}>
          <option value="false">خیر</option><option value="true">بله</option>
        </FormDropdown></label>}
      </div>
    </details>
    <small>پس از ثبت اولیه، اطلاعات باقی‌مانده را در بخش «چک‌ها» تکمیل کنید.</small>
  </>;
}

export function chequeValues(form:FormData,prefix:string,final:boolean){
  const get=(key:string)=>String(form.get(prefix+key)||'').trim();
  const due_date=isoDay(get('due_date')),amount_rial=chequeAmount(get('amount_rial'));
  const direction=get('direction'),description=get('description'),payee_name=get('payee_name');
  const sayad_no=toLatinDigits(get('sayad_no')),account_id=get('account_id');
  if((final||get('due_date'))&&!due_date)throw Error('سررسید معتبر انتخاب کنید.');
  if((final||get('amount_rial'))&&!amount_rial)throw Error('مبلغ چک را با عدد مثبت به ریال بنویسید.');
  if(final&&!chequePurpose(description))throw Error('بابت چک را مشخص کنید.');
  if(final&&direction==='received'&&(!payee_name||payee_name==='نامشخص'))throw Error('نام گیرندهٔ چک را بنویسید.');
  if(final&&direction==='issued'&&!account_id)throw Error('حساب صادرکننده را انتخاب کنید.');
  if(sayad_no&&!/^\d{16}$/.test(sayad_no))throw Error('شناسهٔ صیادی باید ۱۶ رقم باشد.');
  return {direction:direction||null,description:description||null,payee_name:direction==='received'?payee_name||null:null,
    due_date:due_date||null,amount_rial:amount_rial||null,account_id:account_id||null,bank:get('bank')||null,
    sayad_no:sayad_no||null,settles:direction==='issued'&&get('settles')==='true'};
}

function Photo({file}:{file:Blob}){
  const image=useRef<HTMLImageElement>(null);
  useEffect(()=>{
    const reader=URL.createObjectURL(file);
    if(image.current)image.current.src=reader;
    return ()=>URL.revokeObjectURL(reader);
  },[file]);
  // Private local blob; the Next image optimizer has no access to it.
  // eslint-disable-next-line @next/next/no-img-element
  return <img loading="lazy" decoding="async" ref={image} className={s.chequePhoto} alt="پیش‌نمایش تصویر چک"/>;
}

function Completion({row,db,ledger,busy,run,done,markDraft}:{row:Row;done:()=>void}&Pick<Props,'db'|'ledger'|'busy'|'run'|'markDraft'>){
  const [photo,setPhoto]=useState<File>();
  const [stored,setStored]=useState<Blob>();
  const [error,fail]=useState('');
  const [loading,load]=useState(false);
  async function view(){
    if(!row.cheque_photo)return;
    fail('');load(true);
    try{
      const result=await db.storage.from('archive').download(row.cheque_photo);
      if(!result.data)throw Error();
      setStored(result.data);
    }catch{fail('دریافت تصویر ممکن نشد. دوباره تلاش کنید.')}
    finally{load(false)}
  }
  return <form onInput={()=>{markDraft(true);fail('')}} onSubmit={e=>{
    e.preventDefault();
    const form=new FormData(e.currentTarget);
    if(!/^\d{1,30}$/.test(toLatinDigits(String(form.get('number')).trim())))return fail('شمارهٔ چک را فقط با رقم بنویسید.');
    if(!chequePurpose(String(form.get('purpose'))))return fail('بابت چک را مشخص کنید.');
    if(photo&&photo.size>4000000)return fail('تصویر باید کمتر از ۴ مگابایت باشد.');
    if(row.direction==='issued'){
      const day=isoDay(String(form.get('issued_on')));
      if(!day||day>row.due_date)return fail('تاریخ صدور را بررسی کنید.');
      form.set('issued_on',day);
    }
    form.set('ledger',ledger);form.set('id',row.id);form.set('version',row.details_version);
    run(async()=>{
      const token=(await db.auth.getSession()).data.session?.access_token;
      const res=await fetch('/api/cheques',{signal:AbortSignal.timeout(90000),method:'POST',headers:{Authorization:'Bearer '+token},body:form}).catch(()=>null);
      if(!res?.ok)return fail(res?.status===409?'این چک تغییر کرده است. فهرست را تازه کنید.':res?.status===415?
        'تصویر قابل خواندن نیست. عکس دیگری انتخاب کنید.':'ذخیره انجام نشد. اطلاعات و اتصال را بررسی کنید.');
      done();
    });
  }}>
    {row.direction==='received'&&<label>در وجه چه کسی؟<input required name="payee" maxLength={200} defaultValue={row.payee_name||''}/></label>}
    <label>بابت چه موضوعی؟<input required name="purpose" maxLength={2000} defaultValue={row.description}/></label>
    {row.direction==='issued'&&<label>تاریخ صدور<FormDate required name="issued_on" defaultValue={row.issued_on||''}/></label>}
    <label>شمارهٔ چک<input required name="number" inputMode="numeric" maxLength={30} dir="ltr" defaultValue={row.cheque_number||''}/></label>
    <small>شمارهٔ چاپ‌شده روی چک را وارد کنید. شناسهٔ صیادی جداست.</small>
    {row.cheque_photo&&!stored&&<button type="button" disabled={loading} onClick={view}>نمایش تصویر ذخیره‌شده</button>}
    <label>{row.cheque_photo?'جایگزینی تصویر چک (اختیاری)':'تصویر چک'}
      <input type="file" required={!row.cheque_photo} name="photo" accept="image/jpeg,image/png,image/webp" onChange={e=>setPhoto(e.target.files?.[0])}/>
    </label>
    <small>تصویر JPG، PNG یا WebP تا ۴ مگابایت</small>
    {photo?<Photo file={photo}/>:stored&&<Photo file={stored}/>}
    <fieldset><legend>در سامانهٔ صیاد ثبت شده است؟</legend>
      <div className={s.row}>{[true,false].map(yes=><label className={s.radioChoice} key={String(yes)}>
        <input type="radio" required name="registered" value={yes?'yes':'no'} defaultChecked={row.sayad_registered===yes}/>
        {yes?'بله، ثبت شده':'خیر، ثبت نشده'}
      </label>)}</div>
      <small>این پاسخ فقط در دفتر ذخیره می‌شود. ثبت یا استعلام در سامانهٔ صیاد انجام نمی‌شود.</small>
    </fieldset>
    {error&&<strong role="alert">{error}</strong>}
    <button type="submit" disabled={busy}>{busy?'در حال ذخیره…':'ذخیرهٔ مشخصات چک'}</button>
  </form>;
}

type Face=Partial<Pick<Row,'direction'|'bank'|'account_id'|'person_id'|'payee_name'|'amount_rial'|'issued_on'|'due_date'|'cheque_number'|'description'|'status'>>;

export function ChequeFace({row,data}:{row:Face;data:Dossier}){
  const incoming=row.direction==='received';
  const person=data.people.find(p=>p.id===row.person_id)?.name;
  const account=data.accounts.find(a=>a.id===row.account_id)?.name;
  const amount=chequeAmount(row.amount_rial||'');
  const date=(value?:string|null)=>value&&isoDay(value)?formatJalali(value):'—';
  const number=toLatinDigits(row.cheque_number||'');
  return <div className={s.chequeFace} data-direction={row.direction} aria-label={row.status?'مشخصات چک':'پیش‌نمایش چک'} role="group">
    <div className={s.faceHead}>
      <b><span aria-hidden="true">{incoming?'↙':row.direction?'↗':'◇'}</span> {incoming?'چک دریافتی':row.direction?'چک صادره':'چک جدید'}</b>
      <span data-status={row.status}>{row.status?states[row.status]:'پیش‌نمایش'}</span>
    </div>
    <div className={s.faceAmount}><small>مبلغ به ریال</small><bdi>{amount?BigInt(amount).toLocaleString('fa-IR'):'—'}</bdi></div>
    <dl className={s.faceInfo}>
      <div><dt>در وجه</dt><dd>{(incoming?row.payee_name:person||row.payee_name)||'—'}</dd></div>
      {incoming?<div><dt>تحویل‌دهنده</dt><dd>{person||'—'}</dd></div>:
        <div><dt>تاریخ صدور</dt><dd>{date(row.issued_on)}</dd></div>}
      <div><dt>شماره چک</dt><dd><bdi dir="ltr">{/^\d{1,30}$/.test(number)?toPersianDigits(number):'—'}</bdi></dd></div>
      <div><dt>سررسید</dt><dd>{date(row.due_date)}</dd></div>
      {(incoming||row.bank)&&<div><dt>بانک صادرکننده</dt><dd>{row.bank||'—'}</dd></div>}
      <div><dt>{incoming?'حساب وصول':'حساب صادرکننده'}</dt><dd>{account||'—'}</dd></div>
    </dl>
    <p>بابت · {row.description||'—'}</p>
    <small>نمای اطلاعاتی · فاقد اعتبار بانکی</small>
  </div>
}

function DraftFace({data}:{data:Dossier}){
  const host=useRef<HTMLDivElement>(null);
  const [draft,setDraft]=useState<Face>({});
  useEffect(()=>{
    const form=host.current?.closest('form');
    if(!form)return;
    let frame=0;
    function update(){
      cancelAnimationFrame(frame);
      // Custom controls commit their form values after the input event.
      frame=requestAnimationFrame(()=>{
        const values=new FormData(form!);
        const get=(key:string)=>String(values.get(key)||'').trim();
        const direction=get('direction');
        setDraft({direction:direction==='received'||direction==='issued'?direction:undefined,
          person_id:get('person'),account_id:get('account_id'),cheque_number:get('leaf'),
          amount_rial:get('amount_rial'),issued_on:get('issued_on'),due_date:get('due_date'),
          bank:get('bank'),payee_name:get('payee_name'),description:get('description')});
      });
    }
    update();
    form.addEventListener('input',update);form.addEventListener('reset',update);
    return ()=>{cancelAnimationFrame(frame);form.removeEventListener('input',update);form.removeEventListener('reset',update)};
  },[]);
  return <div className={s.facePreview} ref={host}><ChequeFace row={draft} data={data}/></div>
}

export default function Cheques({openPerson,reloadProject,data,db,ledger,busy,run,say,markDraft,refreshKey}:Props){
  const ask=useConfirmation();
  const [leaf,setLeaf]=useState<{account:string;num:string}>();
  const [rows,setRows]=useState<Row[]>();
  const [direction,setDirection]=useState<Row['direction']>('issued');
  const [term,filter]=useState('');
  const people=new Map(data.people.map(p=>[p.id,p]));
  const group=rows?.filter(r=>r.direction===direction);
  const visible=group?.filter(r=>includesFa([people.get(r.person_id)?.name,r.payee_name].join(' '),term.trim()));
  const [error,fail]=useState('');
  const [open,setOpen]=useState('');
  const [tick,refresh]=useState(0);
  const [dirty,change]=useState(false);
  const mark=(value:boolean)=>{change(value);markDraft(value)};
  async function toggle(id:string){
    if(busy||dirty&&!(await ask()))return;
    mark(false);setLeaf(undefined);setOpen(open===id?'':id);fail('');say('');
  }
  useEffect(()=>{
    let active=true;
    async function load(){
      const all:Row[]=[];
      while(active){
        const {data,error}=await db.from('cheques').select(chequeColumns)
          .eq('ledger_id',ledger).is('voided_at',null).order('due_date').order('id')
          .range(all.length,all.length+499).returns<Row[]>();
        if(!active)return;
        if(error)return fail('دریافت فهرست چک‌ها ممکن نشد.');
        all.push(...data);
        if(data.length<500)return setRows(all);
      }
    }
    void load();
    return ()=>{active=false};
  },[db,ledger,tick,refreshKey]);
  function done(message:string){
    mark(false);setLeaf(undefined);setOpen('');fail('');say(message);refresh(x=>x+1);
  }
  return <RecordTabs<Row['direction']> label="نوع چک" tabs={[[ 'issued','چک‌های صادره'],['received','چک‌های دریافتی']]} active={direction} change={async next=>{
    if(busy||dirty&&!await ask())return;
    mark(false);setOpen('');setLeaf(undefined);setDirection(next);if(rows)fail('');
  }}>
    <NameSearch label="جست‌وجوی نام طرف چک یا ذی‌نفع" value={term} change={filter} disabled={!!open}/>
    <div hidden={direction!=='issued'}><Books {...{db,ledger,rows}} refresh={reloadProject} people={data.people} issue={async(account,num)=>{
      if(busy||dirty&&!(await ask()))return;
      mark(false);setLeaf({account,num});setOpen('new');fail('');
      requestAnimationFrame(()=>document.getElementById('new-cheque')?.scrollIntoView({block:'start'}));
    }}/></div>
    <section className="glass panel">
      <div className={s.heading}><h2>چک‌های پروژه</h2>
        <button disabled={busy} onClick={()=>toggle('new')}>{open==='new'?'انصراف':'ثبت چک جدید'}</button>
      </div>
      {open==='new'&&<form id="new-cheque" key={leaf?leaf.account+':'+leaf.num:'manual'} onInput={()=>{mark(true);fail('')}} onSubmit={e=>{
        e.preventDefault();
        const form=new FormData(e.currentTarget);
        let values;
        try{values=chequeValues(form,'',true)}catch(e){return fail((e as Error).message)}
        if(leaf&&(values.account_id!==leaf.account||values.direction!=='issued'))return fail('حساب و نوع چک باید با برگ انتخاب‌شده یکسان باشند.');
        const issued=values.direction==='issued'?isoDay(String(form.get('issued_on'))):null;
        if(values.direction==='issued'&&(!issued||issued>values.due_date!))return fail('تاریخ صدور باید معتبر و حداکثر برابر سررسید باشد.');
        const payload={...values,issued_on:issued,...(form.get('leaf')?{cheque_number:toLatinDigits(String(form.get('leaf')))}:{}),ledger_id:ledger,person_id:form.get('person')};
        run(async()=>{
          const {error}=await db.from('cheques').insert(payload);
          if(error)return fail(error.code==='23505'?'این شماره برگ یا شناسهٔ صیادی قبلاً ثبت شده است.':'ثبت چک انجام نشد. اطلاعات و اتصال را بررسی کنید.');
          setDirection(values.direction==='received'?'received':'issued');filter('');
          done('چک ثبت اولیه شد. مشخصات باقی‌مانده را تکمیل کنید.');
        });
      }}>
        {!data.people.length&&<p>ابتدا در بخش «اشخاص» پروندهٔ طرف چک را بسازید.</p>}
        {!data.accounts.length&&<p>برای چک صادره، ابتدا در «حساب‌ها» حساب اضافه کنید.</p>}
        <div className={s.chequeComposer}>
          <div className={s.chequeInputs}><ChequeFields data={data} leaf={leaf} initialDirection={direction}/></div>
          <DraftFace data={data}/>
        </div>
        <button type="submit" disabled={busy}>ثبت اولیهٔ چک</button>
      </form>}
      {error&&<strong role="alert">{error}</strong>}
      {error&&!open&&<button onClick={()=>{fail('');refresh(x=>x+1)}}>تلاش دوباره</button>}
      {!rows&&!error&&<p role="status">در حال دریافت چک‌ها…</p>}
      {visible&&<p role="status">{visible.length?toPersianDigits(visible.length)+' چک · '+toPersianDigits(visible.filter(r=>!complete(r)).length)+' مورد نیازمند تکمیل':group?.length?'چکی با این نام پیدا نشد.':'هنوز چکی در این بخش ثبت نشده است.'}</p>}
    </section>

    <div className={s.chequeGrid}>
    {visible?.slice().sort((a,b)=>Number(complete(a))-Number(complete(b))).map(row=>{
      return <article className={'glass panel '+s.chequeEntry} key={row.id} data-expanded={open===row.id}>
        <ChequeFace row={row} data={data}/>
        {people.has(row.person_id)&&<button className={s.ghost} onClick={()=>openPerson(row.person_id)}>پروندهٔ {people.get(row.person_id)?.name} ‹</button>}
        <div className={s.heading}>
          <span className={s.tag}>{complete(row)?'مشخصات کامل':'نیازمند تکمیل'}</span>
          {row.sayad_no&&<small>شناسهٔ صیاد <bdi dir="ltr">{toPersianDigits(row.sayad_no)}</bdi></small>}
        </div>
        <p>ثبت در صیاد طبق اعلام کاربر · {row.sayad_registered===null?'پاسخ داده نشده':row.sayad_registered?'ثبت شده':'ثبت نشده'}</p>
        <button disabled={busy} onClick={()=>toggle(row.id)}>{open===row.id?'بستن':complete(row)?'مشاهده و ویرایش':'تکمیل چک'}</button>
        {open===row.id&&<Completion key={row.details_version} {...{row,db,ledger,run,busy}} markDraft={mark} done={()=>done('مشخصات چک ذخیره شد.')}/>}
      </article>;
    })}
    </div>
  </RecordTabs>;
}
