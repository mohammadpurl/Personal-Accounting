'use client';
import {useEffect,useState,type RefObject} from 'react';
import type {SupabaseClient} from '@supabase/supabase-js';
import {FormDate,FormDropdown} from '@/components/form-controls';
import {useConfirmation} from '@/components/confirm-dialog';
import {formatJalali,todayTehran} from '@/lib/jalali';
import {toLatinDigits,toPersianDigits as fa} from '@/lib/money';
import {includesFa} from '@/lib/text';
import {lineRials,maximumRials,numeric} from '@/lib/invoice';
import type {Named} from '@/lib/dossier';
import {catalogReader,loadProducts,ProductForm,ProductPicker,type Product} from './Products';
import {NameSearch,RecordTabs} from './RecordTabs';
import s from './records.module.css';
import c from './invoices.module.css';

type Direction='purchase'|'sale';
type Row={product_id:string;quantity:string;unit_price_rial:string};
type Entry={id:string;direction:Direction;invoice_no:string;issued_on:string;party_name:string;person_id:string;invoice_total_rial:string|null;
  line_items:(Row & {name:string;unit:string;slug?:string;line_total_rial:string})[];legacy?:boolean};
type Context={db:SupabaseClient;ledger:string};
type Props=Context&{draftRef:RefObject<boolean>;say:(text:string)=>void};
type Data={products:Product[];people:Named[];entries:Entry[]};
const tabs=[['purchase','فاکتور خرید'],['sale','فاکتور فروش']] as const;
type Tab=typeof tabs[number][0];
const amount=(n:bigint|string|null)=>n!=null&&/^\d+$/.test(String(n))?BigInt(n).toLocaleString('fa-IR')+' ریال':'—';

async function loadData({db,ledger}:Context):Promise<Data>{
  const read=catalogReader({db,ledger});
  const [directory,products,current,older]=await Promise.all([
    db.rpc('dossier',{p_ledger:ledger,p_request:{action:'people'}}),
    loadProducts({db,ledger}),
    read<Entry>('invoices','id,direction,invoice_no,issued_on,party_name,person_id,invoice_total_rial::text,line_items'),
    read<Entry&{title:string;created_at:string;issued_by_person_id:string}>('documents','id,title,invoice_no,issued_on,created_at,issued_by_person_id,invoice_total_rial::text,line_items')
  ]);
  if(directory.error)throw directory.error;
  const people:Named[]=directory.data.people;
  const legacy=older.map(doc=>({...doc,legacy:true,direction:'purchase' as const,issued_on:doc.issued_on||doc.created_at.slice(0,10),
    invoice_no:doc.invoice_no||'بدون شماره',party_name:people.find(p=>p.id===doc.issued_by_person_id)?.name||doc.title,
    line_items:doc.line_items||[]}));
  return {people,products,entries:[...current,...legacy].sort((a,b)=>b.issued_on.localeCompare(a.issued_on))};
}

const emptyLine=()=>({product_id:'',quantity:'1',unit_price_rial:''});
function InvoiceForm({db,ledger,data,direction,close,addProduct,done,draftRef}:Context&{
  direction:Direction;data:Data;close:()=>void;addProduct:(p:Product)=>void;done:()=>void;draftRef:RefObject<boolean>
}){
  const [lines,setLines]=useState<Row[]>([emptyLine()]);
  const [target,choose]=useState<number>();
  const [error,fail]=useState(''),[saving,save]=useState(false);
  const [party,setParty]=useState(''),[newName,setName]=useState('');
  const [added,add]=useState<Named>();
  const [adding,start]=useState(!data.people.length);
  const ask=useConfirmation();
  const role=direction==='purchase'?'فروشنده':'خریدار';
  const people=added?[added,...data.people]:data.people;
  const costs=lines.map(r=>lineRials(r.quantity,r.unit_price_rial));
  const total=costs.reduce<bigint>((sum,n)=>sum+(n||0n),0n);
  const valid=costs.every(n=>n!==null)&&total<=maximumRials;
  function change(i:number,patch:Partial<Row>){
    setLines(old=>old.map((r,n)=>n===i?{...r,...patch}:r));
    draftRef.current=true;fail('');
  }
  return <>
    <form className={'glass panel '+c.form} onInput={()=>{draftRef.current=true}} onSubmit={async event=>{
      event.preventDefault();
      if(saving)return;
      const form=new FormData(event.currentTarget);
      const number=toLatinDigits(String(form.get('invoice_no')).trim());
      if(!number||!party||!form.get('date'))return fail('شماره، تاریخ و طرف حساب را انتخاب کنید.');
      if(!valid||lines.some(row=>!row.product_id))return fail('کالا و مقادیر مثبت را کامل کنید. مبلغ هر ردیف باید به ریال صحیح باشد و جمع حداکثر ۱۸ رقم باشد.');
      save(true);fail('');
      try{
        const {error}=await db.rpc('record_invoice',{p_ledger:ledger,p_direction:direction,p_no:number,p_person:party,p_date:form.get('date'),p_lines:lines});
        if(error)return fail(error.code==='23505'?'شماره فاکتور تکراری است. فهرست فاکتورها را بررسی کنید.':'فاکتور ذخیره نشد. اطلاعات و اتصال را بررسی کنید و دوباره تلاش کنید.');
        draftRef.current=false;done();
      }catch{fail('وضعیت ذخیره مشخص نیست. پیش از ارسال دوباره همان شماره را بررسی کنید.')}finally{save(false)}
    }}>
      <div className={s.heading}><h2>ثبت فاکتور {direction==='purchase'?'خرید':'فروش'}</h2>
        <button type="button" disabled={saving} onClick={async()=>{if(!draftRef.current||await ask()){draftRef.current=false;close()}}}>انصراف</button></div>
      <div className={c.header}>
        <label>شماره فاکتور<input name="invoice_no" required maxLength={60} dir="auto" disabled={saving}/></label>
        <label>تاریخ فاکتور<FormDate name="date" aria-label="تاریخ فاکتور" defaultValue={todayTehran()} required disabled={saving}/></label>
        <label>{role}<FormDropdown name="party" aria-label={role} value={party} onChange={setParty} required disabled={saving||adding}>
          <option value="">انتخاب {role}</option>
          {people.map(p=><option key={p.id} value={p.id}>{p.name} · {p.role||p.id.slice(0,8)}</option>)}
        </FormDropdown></label>
        {!adding&&!added&&<button type="button" disabled={saving} onClick={()=>start(true)}>＋ شخص جدید</button>}
      </div>
      {adding&&<div className={s.row}>
        <label>نام {role} جدید<input maxLength={120} value={newName} onChange={e=>setName(e.target.value)} disabled={saving}/></label>
        <button type="button" disabled={saving||!newName.trim()} onClick={async()=>{
          save(true);fail('');
          try{
            const name=newName.trim();
            const result=await db.rpc('dossier',{p_ledger:ledger,p_request:{action:'add',name,kind:direction==='purchase'?'supplier':'other',role}});
            if(result.error||!result.data?.id)throw Error();
            add({id:result.data.id,name,role});setParty(result.data.id);start(false);
          }catch{fail('ثبت شخص انجام نشد. دوباره تلاش کنید.')}finally{save(false)}
        }}>ثبت شخص در فهرست</button>
        {!!people.length&&<button type="button" disabled={saving} onClick={()=>start(false)}>بازگشت به فهرست</button>}
      </div>}
      {lines.map((r,i)=>{
        const product=data.products.find(p=>p.id===r.product_id);
        return <div key={i} className={c.line}>
          <ProductPicker products={data.products} product={product} index={i} required disabled={saving}
            select={id=>change(i,{product_id:id})} create={()=>choose(i)}/>
          <div className={c.pair}>
            <label>مقدار {product&&'('+product.unit+')'}<input inputMode="decimal" dir="ltr" required maxLength={19} disabled={saving} value={r.quantity} onChange={e=>change(i,{quantity:numeric(e.target.value,'quantity')})}/></label>
            <label>بهای واحد (ریال)<input inputMode="numeric" dir="ltr" required disabled={saving} maxLength={24} value={r.unit_price_rial} onChange={e=>change(i,{unit_price_rial:numeric(e.target.value)})}/></label>
          </div>
          <div className={s.heading}><b>{amount(costs[i])}</b>
            {lines.length>1&&<button type="button" disabled={saving} onClick={()=>{setLines(lines.filter((_,j)=>i!==j));draftRef.current=true}}>حذف ردیف</button>}</div>
        </div>
      })}
      <div className={s.heading}>
        <button type="button" disabled={saving||lines.length>=100} onClick={()=>{setLines([...lines,emptyLine()]);draftRef.current=true}}>＋ افزودن ردیف</button>
        <b>جمع فاکتور · {amount(valid?total:null)}</b>
      </div>
      <small>ثبت فاکتور، موجودی حساب بانکی را تغییر نمی‌دهد. پرداخت یا دریافت را جدا ثبت کنید.</small>
      {error&&<strong role="alert">{error}</strong>}
      <button type="submit" disabled={saving||adding}>{saving?'در حال ذخیره…':'ثبت فاکتور'}</button>
    </form>
    {target!==undefined&&<ProductForm {...{db,ledger}} close={()=>choose(undefined)} done={p=>{
      addProduct(p);change(target,{product_id:p.id});choose(undefined);
    }}/>}
  </>
}

export default function Invoices({db,ledger,say,draftRef}:Props){
  const [data,show]=useState<Data>(),[error,fail]=useState(''),[tick,refresh]=useState(0);
  const [tab,select]=useState<Tab>('purchase'),[term,filter]=useState('');
  const [creating,create]=useState(false);
  const reload=()=>{show(undefined);fail('');refresh(n=>n+1)};
  useEffect(()=>{
    let active=true;
    loadData({db,ledger}).then(result=>{if(active)show(result)}).catch(e=>{
      if(active)fail(['42P01','PGRST205'].includes(e?.code)?'جدول‌های فاکتور هنوز روی این پایگاه داده نصب نشده‌اند.':'دریافت اطلاعات ممکن نشد. اتصال و دسترسی پروژه را بررسی کنید.');
    });
    return ()=>{active=false};
  },[db,ledger,tick]);
  if(error)return <section role="alert">{error}<button onClick={reload}>تلاش دوباره</button></section>;
  if(!data)return <p role="status">در حال دریافت کالاها و فاکتورها…</p>;
  function addProduct(p:Product){
    show(old=>old&&{...old,products:[p,...old.products.filter(x=>x.id!==p.id)]});
  }
  if(creating)return <InvoiceForm direction={tab} {...{db,ledger,data,draftRef,addProduct}} close={()=>{create(false);reload()}} done={()=>{
    say('فاکتور ثبت شد.');create(false);filter('');reload();
  }}/>;
  const bills=data.entries.filter(e=>e.direction===tab&&includesFa([e.invoice_no,e.party_name,...e.line_items.map(l=>l.name)].join(' '),term));
  return <RecordTabs<Tab> label="فاکتورها" tabs={tabs} active={tab} change={next=>{say('');filter('');select(next)}}>
    <section className={'glass panel '+c.list}>
      <div className={s.heading}>
        <NameSearch label="جست‌وجوی شماره، شخص یا کالا" value={term} change={filter}/>
        <button className="btn primary" onClick={()=>{say('');create(true)}}>＋ {tab==='purchase'?'فاکتور خرید جدید':'فاکتور فروش جدید'}</button>
      </div>
      {!bills.length&&<p className={c.empty}>{term?'نتیجه‌ای پیدا نشد.':'هنوز فاکتوری ثبت نشده است. می‌توانید کالا و طرف حساب را در فرم فاکتور تعریف کنید.'}</p>}
      {bills.map(b=><details key={b.id} className={c.bill}>
        <summary><span>{b.party_name} · <bdi>{fa(b.invoice_no)}</bdi></span>
          <small>{formatJalali(b.issued_on)} · {fa(b.line_items.length)} ردیف{b.legacy&&' · سند خرید'}</small>
          <b>{amount(b.invoice_total_rial)}</b></summary>
        {!b.line_items.length&&<small>برای این سند ردیفی ذخیره نشده است.</small>}
        {b.line_items.map((r,n)=><div className={c.detail} key={n}>
          <span>{fa(n+1)}. {r.name} {r.slug&&<bdi>({r.slug})</bdi>}</span>
          <small>{fa(r.quantity||'—')} {r.unit} × {amount(r.unit_price_rial)}</small>
          <b>{amount(r.line_total_rial)}</b>
        </div>)}
      </details>)}
    </section>
  </RecordTabs>
}
