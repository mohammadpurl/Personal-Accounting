'use client';
import {includesFa} from '@/lib/text';
import {NameSearch} from './RecordTabs';
import {useToast} from '@/components/ui';
import {FormDropdown} from '@/components/form-controls';
import {useEffect,useRef,useState,type ReactNode} from 'react';
import type {SupabaseClient} from '@supabase/supabase-js';
import type {Named} from '@/lib/dossier';
import {toLatinDigits,toPersianDigits as fa} from '@/lib/money';
import {formatJalali} from '@/lib/jalali';
import s from './records.module.css';

type Project={db:SupabaseClient;ledger:string};
const ownershipLabels={own:'حساب خودمان',owner:'حساب مالک پروژه',person:'حساب اشخاص'};
type Ownership=keyof typeof ownershipLabels;
const accountColumns='id,ownership,card_number,iban,name,bank_name,account_number,holder_name,holder_person_id,notes,kind';
const bookColumns='id,account_id,first_no,last_no,holder,hue';
type Account={ownership:Ownership;card_number:string|null;iban:string|null;id:string;name:string;bank_name:string|null;account_number:string|null;holder_name:string|null;holder_person_id:string|null;notes:string|null;kind:string};
type Receipt={file_id:string;received:string;confirmed:boolean};
type Book={id:string;account_id:string;first_no:string;last_no:string;holder:string;hue:number};
type Leaf={issued_on:string|null;account_id:string|null;direction:string;cheque_number:string|null;amount_rial:string;due_date:string;payee_name:string|null;description:string;status:string;id:string};
const setupNotice='برای فعال شدن این بخش، ساختار بانک و دسته‌چک در پایگاه داده باید به‌روز شود.';
const missingSchema=(code?:string)=>['PGRST202','PGRST204','PGRST205','42P01','42703'].includes(code||'');
const field=(f:FormData,k:string)=>String(f.get(k)||'').trim();
const digits=(f:FormData,k:string)=>toLatinDigits(field(f,k)).replace(/[\s./-]/g,'');
const identifier=(a:Account)=>a.account_number||a.card_number||a.iban||'';
const suffix=(a:Account)=>identifier(a)?' · '+fa(identifier(a).slice(-4)):'';
function Numbers({account:a}:{account:Account}){
  return <>{a.account_number&&<p>شماره حساب <bdi dir="ltr">{fa(a.account_number)}</bdi></p>}
    {a.card_number&&<p>شماره کارت <bdi dir="ltr">{fa(a.card_number.match(/.{4}/g)!.join(' '))}</bdi></p>}
    {a.iban&&<p>شبا <bdi dir="ltr">{a.iban}</bdi></p>}</>
}

export function Modal({title,close,locked=false,children}:{title:string;close:()=>void;locked?:boolean;children:ReactNode}){
  const ref=useRef<HTMLDialogElement>(null);
  useEffect(()=>{
    const el=ref.current!;
    el.showModal();
    el.querySelector<HTMLElement>('input:not(.control-proxy),.dd-btn')?.focus();
    return ()=>el.close();
  },[]);
  return <dialog className={s.dialog} ref={ref} aria-label={title} onCancel={e=>{e.preventDefault();if(!locked)close()}}>
    <div className={s.heading}><h2>{title}</h2><button type="button" disabled={locked} aria-label="بستن" onClick={close}>×</button></div>
    {children}
  </dialog>
}

function AccountForm({db,ledger,people,close,done,bankOnly=false,existing,personId,partners}:Project&{partners?:boolean;personId?:string;existing?:Account;people:Named[];close:()=>void;done:(account:Account)=>void;bankOnly?:boolean}){
  const [bank,setBank]=useState(true);
  const [ownership,setOwnership]=useState<Ownership>(personId||partners?'person':existing?.ownership||'own');
  const [person,choose]=useState(personId||existing?.holder_person_id||'');
  const selected=ownership==='person'?people.find(p=>p.id===person):undefined;
  const [saving,save]=useState(false);
  const [error,fail]=useState('');
  return <Modal title={existing?'ویرایش حساب':'حساب جدید'} close={close} locked={saving}>
    <form onSubmit={async e=>{
      e.preventDefault();
      if(saving)return;
      const f=new FormData(e.currentTarget),number=digits(f,'number'),name=field(f,'name'),holder=selected?.name||field(f,'holder');
      const card=digits(f,'card'),sheba=digits(f,'iban').toUpperCase().replace(/^IR/,'');
      if(!name||bank&&(!holder||ownership==='person'&&!selected))return fail('بانک و صاحب حساب را مشخص کنید.');
      if(bank&&(!number&&!card&&!sheba||number&&!/^\d{1,30}$/.test(number)))return fail('حداقل یک شماره حساب، کارت یا شبا وارد کنید.');
      if(bank&&(card||ownership==='person')&&!/^\d{16}$/.test(card))return fail('شماره کارت باید ۱۶ رقم باشد.');
      if(bank&&sheba&&!/^\d{24}$/.test(sheba))return fail('شبا باید شامل IR و ۲۴ رقم باشد.');
      const payload={notes:field(f,'notes'),...(bank?
        {kind:'bank',bank_name:name,account_number:number||null,card_number:card||null,iban:sheba?'IR'+sheba:null,
         holder_name:holder,holder_person_id:selected?.id||null,name:name+' · '+holder+' · '+(number||card||sheba).slice(-4)}:
        {kind:'cash',name})};
      save(true);fail('');
      try{
        const table=db.from('accounts');
        const request=existing?table.update(payload).eq('id',existing.id).eq('ledger_id',ledger):
          table.insert({...payload,ledger_id:ledger,ownership:bank?ownership:'own'});
        const {data,error}=await request.select(accountColumns).single();
        if(error||!data)return fail(missingSchema(error?.code)?setupNotice:error?.code==='23505'?'این شماره حساب، کارت یا شبا قبلاً ثبت شده است.':'ذخیره انجام نشد. دسترسی و اتصال را بررسی کنید.');
        done(data);
      }catch{fail('ثبت حساب انجام نشد. دوباره تلاش کنید.')}finally{save(false)}
    }}>
      {!existing&&!bankOnly&&<label>نوع حساب<FormDropdown disabled={saving} onChange={next=>setBank(next==='bank')}><option value="bank">بانکی</option><option value="cash">نقدی</option></FormDropdown></label>}
      {bank&&!bankOnly&&<label>مالکیت حساب<FormDropdown disabled={saving||!!existing} value={ownership} onChange={next=>{setOwnership(next as Ownership);choose('')}}>
        {Object.entries(ownershipLabels).map(([value,label])=><option key={value} value={value}>{label}</option>)}
      </FormDropdown></label>}
      <label>{bank?'نام بانک':'نام حساب'}<input key={String(bank)} required disabled={saving} name="name" defaultValue={existing?.bank_name||existing?.name} maxLength={100}/></label>
      {bank&&<>
        {ownership==='person'?<label>انتخاب از اشخاص<FormDropdown required value={person} disabled={saving||!!personId} onChange={next=>choose(next)}>
          <option value="">انتخاب شخص</option>
          {people.map(p=><option key={p.id} value={p.id}>{p.name} · {p.role||p.id.slice(0,8)}</option>)}
        </FormDropdown>{!people.length&&<small>ابتدا در بخش اشخاص، شخص جدید ثبت کنید.</small>}</label>:
          <label>نام صاحب حساب<input name="holder" defaultValue={existing?.holder_name||''} required maxLength={150} disabled={saving}/></label>}
        <label>شماره حساب<input name="number" dir="ltr" inputMode="numeric" defaultValue={existing?.account_number||''} disabled={saving} maxLength={40}/></label>
        <label>شماره کارت{ownership==='person'?' (الزامی)':''}<input name="card" dir="ltr" inputMode="numeric" required={ownership==='person'} defaultValue={existing?.card_number||''} disabled={saving} maxLength={22}/></label>
        <label>شماره شبا<input name="iban" dir="ltr" placeholder="IR" defaultValue={existing?.iban||''} disabled={saving} maxLength={36}/></label>
        <small>{ownership==='own'?'حداقل یکی از شماره‌ها را وارد کنید.':'این حساب در موجودی پروژه محاسبه نمی‌شود.'}</small>
      </>}
      <label>توضیحات<textarea disabled={saving} name="notes" defaultValue={existing?.notes||''} maxLength={2000} rows={2}/></label>
      {error&&<strong role="alert">{error}</strong>}
      <div className={s.row}><button type="submit" disabled={saving}>{saving?'در حال ثبت…':'ثبت حساب'}</button><button type="button" disabled={saving} onClick={close}>انصراف</button></div>
    </form>
  </Modal>
}

function AccountDetails({db,ledger,account:a,close,download,edit,notice}:{ledger:string;notice:string;edit:(proposal?:Account)=>void;db:SupabaseClient;account:Account;close:()=>void;download:(id:string)=>Promise<void>}){
  const [movements,setMovements]=useState<{id:string;occurred_on:string;description:string;amount_rial:string;tracking_no:string|null}[]|null>();
  const [page,paginate]=useState(0);
  useEffect(()=>{
    const controller=new AbortController();
    db.from('transactions').select('id,occurred_on,description,amount_rial::text,tracking_no')
      .eq('ledger_id',ledger).eq(a.ownership==='person'?'destination_account_id':'account_id',a.id).is('voided_at',null)
      .order('occurred_on',{ascending:false}).order('id').range(page*10,page*10+10).abortSignal(controller.signal)
      .then(({data,error})=>{if(!controller.signal.aborted)setMovements(error?null:data)});
    return ()=>controller.abort();
  },[db,ledger,a,page]);
  const [suggestion,suggest]=useState<Account>();
  const [files,setFiles]=useState<Receipt[]|null>();
  const [missing,setMissing]=useState(false);
  const [retry,reload]=useState(0);
  const [error,fail]=useState('');
  useEffect(()=>{
    let active=true;
    if(a.kind==='bank')db.rpc('bank_suggestion',{p_account:a.id}).then(({data})=>{
      if(!active)return;
      const next=data?.[0];
      suggest(next?{...a,account_number:a.account_number||next.suggested_number,card_number:a.card_number||next.suggested_card,iban:a.iban||next.suggested_iban}:undefined);
    });
    db.rpc('bank_receipts',{p_account:a.id}).then(({data,error})=>{if(active){setMissing(missingSchema(error?.code));setFiles(error?null:data)}});
    return ()=>{active=false};
  },[db,a,retry]);
  return <Modal title={a.bank_name||a.name} close={close}>
    {notice&&<p role="status">{notice}</p>}
    <div className={s.bankStack}>
      {a.holder_name&&<b>{a.holder_name}</b>}
      {a.kind==='bank'&&<><small>{ownershipLabels[a.ownership]}</small><Numbers account={a}/><button onClick={()=>edit()}>ویرایش حساب</button></>}
      <h3>گردش حساب</h3>
      {movements===null?<small>گردش حساب دریافت نشد.</small>:!movements?<small>در حال دریافت…</small>:!movements.length?<small>گردشی ثبت نشده است.</small>:
        movements.slice(0,10).map(t=><p key={t.id}>{formatJalali(t.occurred_on)} · {t.description} ·
          {(a.ownership==='person'?-BigInt(t.amount_rial):BigInt(t.amount_rial)).toLocaleString('fa-IR')} ریال
          {t.tracking_no&&<> · پیگیری <bdi>{t.tracking_no}</bdi></>}</p>)}
      {page>0&&<button onClick={()=>{setMovements(undefined);paginate(page-1)}}>گردش قبلی</button>}
      {movements&&movements.length>10&&<button onClick={()=>{setMovements(undefined);paginate(page+1)}}>گردش بعدی</button>}
      {suggestion&&<div className={s.bankStack}>
        <b>اطلاعات پیشنهادی از پیام‌ها</b>
        <Numbers account={suggestion}/>
        <small>شماره‌ها را با صاحب حساب تطبیق دهید. تغییرات فقط پس از ثبت شما ذخیره می‌شود.</small>
        <button onClick={()=>edit(suggestion)}>بررسی و تکمیل حساب</button>
      </div>}
      {a.notes&&<p>{a.notes}</p>}
      <div className={s.heading}><h2>رسیدهای حساب</h2><button onClick={()=>reload(x=>x+1)}>تازه‌سازی</button></div>
      {files===null?<p role="alert">{missing?setupNotice:'دریافت رسیدها ناموفق بود. دوباره تازه‌سازی کنید.'}</p>:!files?<p>در حال دریافت…</p>:!files.length?<p>رسیدی برای این حساب پیدا نشد.</p>:
        files.map(f=><button key={f.file_id} onClick={async()=>{
          fail('');try{await download(f.file_id)}catch{fail('دریافت فایل ممکن نشد. دوباره تلاش کنید.')}
        }}>دریافت رسید · {formatJalali(f.received.slice(0,10))} · {f.confirmed?'تأیید شده':'نیازمند بررسی'}</button>)}
      {error&&<strong role="alert">{error}</strong>}
    </div>
  </Modal>
}

function useAccounts(db:SupabaseClient,ledger:string,personId?:string,partners=false){
  const [accounts,set]=useState<Account[]|null>();
  const [tick,retry]=useState(0);
  useEffect(()=>{
    let active=true;
    async function load(){
      const all:Account[]=[];
      while(active){
        const query=db.from('accounts').select(accountColumns).eq('ledger_id',ledger).is('archived_at',null);
        const scoped=personId
          ?query.eq('ownership','person').eq('holder_person_id',personId).eq('kind','bank')
          :partners?query.eq('ownership','person'):query.neq('ownership','person');
        const {error,data}=await scoped.order('name').order('id').range(all.length,all.length+499);
        if(!active)return;
        if(error)return set(null);
        all.push(...data);
        if(data.length<500)return set(all);
      }
    }
    void load();
    return ()=>{active=false};
  },[db,ledger,tick,personId,partners]);
  return {accounts,reload:()=>retry(x=>x+1)};
}

export function Accounts({db,ledger,people,download,refresh,personId,partners,openPerson}:Project&{partners?:boolean;openPerson?:(id:string)=>void;personId?:string;people:Named[];download:(id:string)=>Promise<void>;refresh:()=>void}){
  const {accounts,reload}=useAccounts(db,ledger,personId,partners);
  const [term,filter]=useState('');
  const holders=new Map(people.map(p=>[p.id,p]));
  const visible=accounts?.filter(a=>includesFa([a.name,a.bank_name,a.holder_name,holders.get(a.holder_person_id||'')?.name].join(' '),term.trim()));
  const [notice,notify]=useState("");
  const [creating,create]=useState(false);
  const [selected,select]=useState<Account>();
  const [proposal,propose]=useState<Account>();
  return <section className="glass panel">
    <div className={s.heading}><h2>{personId?"حساب‌های بانکی شخص":partners?"حساب‌های اشخاص":"حساب‌های پروژه"}</h2><button className="btn primary" onClick={()=>create(true)}>＋ حساب جدید</button></div>
    {!personId&&<NameSearch label="جست‌وجوی نام صاحب حساب یا بانک" value={term} change={filter}/>}
    <div className={s.bankStack}>
      {accounts===null?<button onClick={reload}>دریافت حساب‌ها ناموفق بود · تلاش دوباره</button>:!accounts?<p>در حال دریافت…</p>:!accounts.length?<p>هنوز حسابی ثبت نشده است.</p>:
        !visible?.length?<p role="status">حسابی با این نام پیدا نشد.</p>:visible.map(a=>{
          const holder=holders.get(a.holder_person_id||'');
          return <div className={s.linkedAccount} key={a.id}><button className={s.bankRow} onClick={()=>select(a)}>
          <b>{a.bank_name||a.name}</b><span>{a.holder_name}<small>{a.kind==='bank'&&ownershipLabels[a.ownership]}</small></span><bdi dir="ltr">{identifier(a)?'•••• '+fa(identifier(a).slice(-4)):a.kind==='cash'?'نقدی':''}</bdi><small>جزئیات و رسیدها ‹</small>
        </button>
        {personId&&<Numbers account={a}/>}
        {partners&&holder&&openPerson&&<button className={s.ghost} onClick={()=>openPerson(holder.id)}>پروندهٔ {holder.name} · {holder.role||holder.id.slice(0,8)} ‹</button>}
        </div>})}
    </div>
    {creating&&<AccountForm partners={partners} personId={personId} bankOnly={!!personId||partners} existing={proposal||selected} {...{db,ledger,people}} close={()=>{create(false);propose(undefined)}} done={a=>{notify(selected?"تغییرات حساب ذخیره شد":a.ownership==="person"?"حساب در پروندهٔ شخص ثبت شد":"حساب ثبت شد");create(false);propose(undefined);reload();refresh();select(a)}}/>}
    {selected&&!creating&&<AccountDetails ledger={ledger} notice={notice} edit={value=>{notify("");propose(value);create(true)}} account={selected} db={db} close={()=>{notify("");select(undefined)}} download={download}/>}
  </section>
}

// Only a coarse hue leaves this function. No source pixels, metadata or filenames are persisted.
async function photoHue(file:File){
  if(file.size>8*1024*1024||!['image/jpeg','image/png','image/webp'].includes(file.type))throw Error();
  const image=await createImageBitmap(file,{resizeWidth:16,resizeHeight:16});
  try{
    const canvas=document.createElement('canvas');
    canvas.width=canvas.height=16;
    const ctx=canvas.getContext('2d')!;
    ctx.drawImage(image,0,0);
    const pixels=ctx.getImageData(0,0,16,16).data;
    let x=0,y=0;
    for(let i=0;i<pixels.length;i+=4){
      x+=2*pixels[i]-pixels[i+1]-pixels[i+2];
      y+=Math.sqrt(3)*(pixels[i+1]-pixels[i+2]);
    }
    return Math.hypot(x,y)<1000?165:(Math.round(Math.atan2(y,x)*12/Math.PI)*15+360)%360;
  }finally{image.close()}
}

function BookForm({db,ledger,banks,close,done}:Project&{banks:Account[];close:()=>void;done:(b:Book)=>void}){
  const [saving,save]=useState(false);
  const [error,fail]=useState('');
  const [firstNo,setFirst]=useState('');
  const [lastNo,setLast]=useState('');
  const [size,setSize]=useState('');
  function range(start:string,count:string){
    setFirst(start);setSize(count);
    setLast(/^\d{1,30}$/.test(start)&&Number(count)>0&&Number(count)<=1000?
      String(BigInt(start)+BigInt(count)-1n).padStart(start.length,'0'):'');
  }
  const [holder,setHolder]=useState(banks[0]?.holder_name||'');
  return <Modal title="دسته‌چک جدید" close={close} locked={saving}>
    <form onSubmit={async e=>{
      e.preventDefault();
      if(saving)return;
      const f=new FormData(e.currentTarget),first=digits(f,'first'),last=digits(f,'last');
      if(!holder.trim()||![first,last].every(n=>/^\d{1,30}$/.test(n))||BigInt(first)>BigInt(last)||BigInt(last)-BigInt(first)>=1000n||Number(BigInt(last)-BigInt(first)+1n)!==Number(size))
        return fail('نام صاحب دسته‌چک و بازهٔ شماره‌ها را بررسی کنید. هر دسته حداکثر ۱۰۰۰ برگ دارد.');
      save(true);fail('');
      try{
        const file=f.get('photo');
        const hue=file instanceof File&&file.size?await photoHue(file):165;
        const {error,data}=await db.from('cheque_books').insert({ledger_id:ledger,account_id:field(f,'account'),holder:holder.trim(),first_no:first,last_no:last,hue}).select(bookColumns).single();
        if(error||!data)return fail(missingSchema(error?.code)?setupNotice:error?.code==='23505'?'این بازه با دسته‌چک دیگری از همین حساب هم‌پوشانی دارد.':'دسته‌چک ثبت نشد. اتصال و دسترسی را بررسی کنید.');
        done(data);
      }catch{fail('خواندن تصویر یا ثبت دسته‌چک ممکن نشد. تصویر را بررسی و دوباره تلاش کنید.')}finally{save(false)}
    }}>
      <label>حساب بانکی خودمان<FormDropdown name="account" required disabled={saving} onChange={next=>setHolder(banks.find(a=>a.id===next)?.holder_name||'')}>
        {banks.map(a=><option key={a.id} value={a.id}>{a.name}</option>)}
      </FormDropdown></label>
      <label>نام صاحب دسته‌چک<input required maxLength={150} disabled={saving} value={holder} onChange={e=>setHolder(e.target.value)}/></label>
      <label>تعداد برگ<input required inputMode="numeric" name="size" value={size} disabled={saving} maxLength={4} onChange={e=>range(firstNo,toLatinDigits(e.target.value).replace(/\D/g,''))}/></label>
      <div className={s.fields}>
        <label>شماره اولین برگ<input dir="ltr" inputMode="numeric" required name="first" value={firstNo} onChange={e=>range(toLatinDigits(e.target.value).replace(/\D/g,''),size)} maxLength={30} pattern="[0-9۰-۹٠-٩]+" disabled={saving}/></label>
        <label>شماره آخرین برگ<input dir="ltr" inputMode="numeric" required name="last" value={lastNo} onChange={e=>{
          const last=toLatinDigits(e.target.value).replace(/\D/g,'');
          setLast(last);setSize(firstNo&&last&&BigInt(last)>=BigInt(firstNo)?String(BigInt(last)-BigInt(firstNo)+1n):'');
        }} maxLength={30} pattern="[0-9۰-۹٠-٩]+" disabled={saving}/></label>
      </div>
      <label>عکس دسته‌چک برای انتخاب رنگ (اختیاری)<input type="file" name="photo" disabled={saving} accept="image/jpeg,image/png,image/webp"/></label>
      <small>حداکثر ۸ مگابایت. فقط رنگ در همین مرورگر استخراج می‌شود. عکس ارسال یا ذخیره نمی‌شود.</small>
      {error&&<strong role="alert">{error}</strong>}
      <div className={s.row}><button type="submit" disabled={saving}>ثبت دسته‌چک</button><button type="button" disabled={saving} onClick={close}>انصراف</button></div>
    </form>
  </Modal>
}

const states:Record<string,string>={pending:'در جریان',cleared:'وصول شده',cancelled:'باطل شده',bounced:'برگشتی'};
function BookView({book:b,rows,bank,issue}:{book:Book;rows:Leaf[];bank?:Account;issue:(account:string,num:string)=>void}){
  const [pos,move]=useState(0);
  const first=BigInt(b.first_no),count=Number(BigInt(b.last_no)-first)+1;
  const leaves=new Map(rows.filter(r=>r.direction==='issued'&&r.account_id===b.account_id&&r.cheque_number)
    .map(r=>[BigInt(r.cheque_number!),r]));
  const number=(n:number)=>String(first+BigInt(n)).padStart(b.first_no.length,'0');
  const row=leaves.get(first+BigInt(pos));
  const page=Math.floor(pos/10)*10;
  const colour='hsl('+b.hue+' 45% 48%)';
  return <div className={s.bankStack}>
    <div className={s.leaf} style={{borderInlineStartColor:colour,backgroundColor:'color-mix(in srgb, '+colour+' 10%, var(--sheet-solid))'}}>
      <div className={s.heading}><b>{bank?.bank_name||bank?.name} {bank&&suffix(bank)}</b><span>برگ <bdi dir="ltr">{fa(number(pos))}</bdi> · {fa(pos+1)} از {fa(count)}</span></div>
      <small>صاحب دسته‌چک · {b.holder}</small>
      <div className={s.heading}><h2>{row?'در وجه '+(row.payee_name||'نامشخص'):'برگ ثبت‌نشده'}</h2><b>{row?states[row.status]:'آزاد'}</b></div>
      <div className={s.heading}>
        <span>تاریخ صدور <bdi>{row?.issued_on?formatJalali(row.issued_on):'—'}</bdi></span>
        <span>سررسید <bdi>{row?formatJalali(row.due_date):'—'}</bdi></span>
      </div>
      <b>مبلغ · {row?BigInt(row.amount_rial).toLocaleString('fa-IR')+' ریال':'—'}</b>
      <p>بابت · {row?.description||'—'}</p>
      {!row&&<button onClick={()=>issue(b.account_id,number(pos))}>ثبت چک روی این برگ</button>}
      <small>نمای اطلاعاتی · فاقد اعتبار بانکی</small>
    </div>
    <div className={s.heading}>
      <button disabled={pos===0} onClick={()=>move(pos-1)}>برگ قبلی</button>
      <label>رفتن به برگ<FormDropdown value={pos} onChange={next=>move(Number(next))}>
        {Array.from({length:count},(_,n)=><option key={n} value={n}>{fa(number(n))} · {leaves.has(first+BigInt(n))?'ثبت شده':'آزاد'}</option>)}
      </FormDropdown></label>
      <button disabled={pos===count-1} onClick={()=>move(pos+1)}>برگ بعدی</button>
    </div>
    <div className={s.row}>{Array.from({length:Math.min(count-page,10)},(_,i)=>page+i).map(n=>
      <button key={n} aria-pressed={pos===n} onClick={()=>move(n)}>{fa(number(n))}{leaves.has(first+BigInt(n))?' ✓':''}</button>)}</div>
  </div>
}

export function Books({db,ledger,people,rows,issue,refresh}:Project&{people:Named[];rows?:Leaf[];issue:(account:string,num:string)=>void;refresh:()=>void}){
  const {accounts,reload}=useAccounts(db,ledger);
  const banks=accounts?.filter(a=>a.kind==='bank'&&a.ownership==='own')||[];
  const [missing,setMissing]=useState(false);
  const [books,setBooks]=useState<Book[]|null>();
  const [chosen,select]=useState('');
  const toast=useToast();
  const [added,setAdded]=useState<Account>();
  const [form,show]=useState('');
  const [tick,retry]=useState(0);
  useEffect(()=>{
    let active=true;
    db.from('cheque_books').select(bookColumns).eq('ledger_id',ledger).order('first_no').then(({data,error})=>{if(active){setMissing(missingSchema(error?.code));setBooks(error?null:data)}});
    return ()=>{active=false};
  },[db,ledger,tick]);
  const book=books?.find(b=>b.id===chosen)||books?.[0];
  return <section className="glass panel">
    <div className={s.heading}><h2>دسته‌چک‌ها</h2>
      <button className="btn primary" disabled={!accounts} onClick={()=>show(banks.length?'book':'account')}>＋ دسته‌چک جدید</button>
    </div>
    {missing&&<p role="alert">{setupNotice}</p>}
    {accounts===null||books===null?<button onClick={()=>{reload();retry(n=>n+1)}}>دریافت اطلاعات ناموفق بود · تلاش دوباره</button>:
      !books||!accounts?<p>در حال دریافت…</p>:!book?<p>{banks.length?'هنوز دسته‌چکی ثبت نشده است.':'برای تعریف دسته‌چک ابتدا یک حساب با مالکیت «خودمان» ثبت کنید.'}</p>:
      <><label>انتخاب دسته‌چک<FormDropdown value={book.id} onChange={next=>select(next)}>{books.map(b=>
        <option key={b.id} value={b.id}>{banks.find(a=>a.id===b.account_id)?.name||b.holder} · {fa(b.first_no)} تا {fa(b.last_no)}</option>)}</FormDropdown></label>
        {rows&&<BookView key={book.id} book={book} bank={banks.find(a=>a.id===book.account_id)} rows={rows} issue={issue}/>}</>}
    {form==='account'&&<AccountForm {...{db,ledger,people}} bankOnly close={()=>show('')} done={account=>{setAdded(account);show('book');reload();refresh()}}/>}
    {form==='book'&&<BookForm {...{db,ledger}} banks={added?[added,...banks.filter(b=>b.id!==added.id)]:banks} close={()=>show('')} done={b=>{show('');setAdded(undefined);select(b.id);retry(n=>n+1);toast('دسته‌چک ثبت شد')}}/>}
  </section>
}
