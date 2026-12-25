'use client';
import {useEffect,useState} from 'react';
import {createPortal} from 'react-dom';
import {loadProducts,ProductForm,ProductPicker,type Product} from './Products';
import type {SupabaseClient} from '@supabase/supabase-js';
import {FormDropdown} from '@/components/form-controls';
import {toLatinDigits,toPersianDigits as fa} from '@/lib/money';
import type {Card} from '@/lib/dossier';
import s from './records.module.css';

const columns={name:'شرح کالا',quantity:'تعداد یا مقدار',unit:'واحد',unit_price_rial:'بهای واحد (ریال)',line_total_rial:'مبلغ ردیف (ریال)'};
type Line=Record<keyof typeof columns,string>;
const keys=Object.keys(columns) as (keyof Line)[];
const blank=():Line=>({name:'',quantity:'',unit:'',unit_price_rial:'',line_total_rial:''});
function lines(raw:unknown):Line[]{
  if(!Array.isArray(raw))return [];
  return raw.map(row=>Object.fromEntries(keys.map(k=>[k,String(row?.[k]??'')])) as Line);
}
export function invoiceChanges(form:FormData,id:string,confirm:boolean){
  const raw=form.get(id+'rows');
  if(raw==null)return {};
  const rows=lines(JSON.parse(String(raw)));
  const total=toLatinDigits(String(form.get(id+'total')||'')).replace(/[,٬]/g,'');
  if(total&&!/^\d{1,18}$/.test(total))throw Error('جمع فاکتور را به ریال وارد کنید.');
  if(confirm&&(!rows.length||rows.some(r=>!r.name.trim()||!/^\d{1,12}(\.\d{1,6})?$/.test(r.quantity)||Number(r.quantity)<=0||
    !/^\d{1,18}$/.test(r.unit_price_rial)||!/^\d{1,18}$/.test(r.line_total_rial))))throw Error('شرح، مقدار، بهای واحد و مبلغ هر ردیف فاکتور را کامل کنید.');
  return {line_items:rows,invoice_no:String(form.get(id+'invoice')||'').trim(),invoice_total_rial:total||null};
}

export function Invoice({card,edit=false,catalog}:{card:Card;edit?:boolean;catalog?:{db:SupabaseClient;ledger:string}}){
  const [products,show]=useState<Product[]>();
  const [target,choose]=useState<number>();
  const [failed,fail]=useState(false);
  const db=catalog?.db,ledger=catalog?.ledger;
  useEffect(()=>{
    if(!edit||!db||!ledger)return;
    let active=true;
    loadProducts({db,ledger}).then(list=>{if(active)show(list)}).catch(()=>{if(active)fail(true)});
    return ()=>{active=false};
  },[db,ledger,edit]);
  const [rows,set]=useState<(Line&{productId?:string})[]>(()=>lines(card.fields.line_items));
  function selectProduct(i:number,p?:Product){
    set(old=>old.map((row,n)=>n===i?{...row,productId:p?.id,name:p?.name||'',unit:p?.unit||''}:row));
  }
  const [total,change]=useState(String(card.fields.invoice_total_rial??''));
  if(card.kind!=='document'||(card.fields.category_code!=='purchase'&&!rows.length))return null;
  const sum=rows.reduce((n,r)=>n+(/^\d{1,18}$/.test(r.line_total_rial)?BigInt(r.line_total_rial):0n),0n);
  return <div className={s.bankStack}>
    <b>اقلام فاکتور خرید · {fa(rows.length)} ردیف</b>
    {edit&&<>
      <input type="hidden" name={card.id+'rows'} value={JSON.stringify(rows)}/>
      <label>شماره فاکتور<input name={card.id+'invoice'} defaultValue={String(card.fields.invoice_no??'')}/></label>
      <label>جمع نهایی فاکتور (ریال)<input name={card.id+'total'} inputMode="numeric" value={total} onChange={e=>change(toLatinDigits(e.target.value).replace(/[,٬]/g,''))}/></label>
    </>}
    {failed&&<small role="alert">فهرست کالاها دریافت نشد. مشخصات را دستی وارد کنید.</small>}
    {catalog&&target!==undefined&&createPortal(<ProductForm {...catalog} close={()=>choose(undefined)} done={p=>{
      show(old=>[p,...(old||[])]);selectProduct(target,p);choose(undefined);
    }}/>,document.body)}
    {rows.map((r,i)=>edit?<fieldset key={i}><legend>ردیف {fa(i+1)}</legend>
      {products&&<ProductPicker products={products} index={i} prefix={card.id+'-product'} product={products.find(p=>p.id===r.productId)}
        select={id=>selectProduct(i,products.find(p=>p.id===id))} create={()=>choose(i)}/>}
      <div className={s.fields}>{keys.map(k=><label key={k}>{columns[k]}
        <input value={r[k]} onChange={e=>{
          const v=e.target.value;
          set(rows.map((row,n)=>i!==n?row:{...row,productId:k==='unit'||k==='name'?undefined:row.productId,[k]:k==='unit'||k==='name'?v:toLatinDigits(v).replace(/[,٬]/g,'').replace('٫','.')}));
        }}/></label>)}</div>
      <button type="button" onClick={()=>set(rows.filter((_,n)=>n!==i))}>حذف ردیف</button>
    </fieldset>:<p key={i}>{fa(i+1)}. {r.name||'نامشخص'} · {fa(r.quantity||'؟')} {r.unit} × {fa(r.unit_price_rial||'؟')} ریال · {fa(r.line_total_rial||'؟')} ریال</p>)}
    {edit&&<button type="button" onClick={()=>set([...rows,blank()])}>افزودن ردیف</button>}
    <b>جمع ردیف‌ها · {sum.toLocaleString('fa-IR')} ریال</b>
    {/^\d+$/.test(total)&&BigInt(total)!==sum&&<strong role="status">مغایرت مبلغ با جمع نهایی فاکتور؛ مالیات، تخفیف و ردیف‌ها را بررسی کنید.</strong>}
    <small>ثبت فاکتور به‌تنهایی برداشت از حساب ایجاد نمی‌کند.</small>
  </div>
}

type Bank={id:string;bank_name:string;card_number:string|null;account_number:string|null;iban:string|null};
const numberOf=(bank:Bank)=>bank.account_number||bank.card_number||bank.iban||'';
export function Destination({db,ledger,person,card}:{db:SupabaseClient;ledger:string;person:string;card:Card}){
  const [banks,set]=useState<Bank[]|null>();
  const payment=card.kind==='payment';
  const original=person===String(card.fields.draft_target??card.fields.person_id??'');
  const [selected,pick]=useState(original&&payment?String(card.fields.destination_account_id??''):'');
  useEffect(()=>{
    if(!person||person==='skip'||person==='project')return;
    const controller=new AbortController();
    db.from('accounts').select('id,bank_name,card_number,account_number,iban').eq('ledger_id',ledger).eq('ownership','person')
      .eq('holder_person_id',person).is('archived_at',null).abortSignal(controller.signal)
      .then(({data,error})=>{if(!controller.signal.aborted)set(error?null:data)});
    return ()=>controller.abort();
  },[db,ledger,person]);
  if(!person||person==='skip'||person==='project')return null;
  const matched=banks?.find(b=>b.id===selected);
  return <fieldset>
    <legend>{payment?'بانک گیرنده':'بانک فرستنده'}</legend>
    {banks?.length?<label>{payment?'حساب مقصد گیرنده':'حساب مبدأ فرستنده'}
      <FormDropdown name={payment?card.id+'destination_account_id':undefined} value={matched?.id||''} onChange={pick}>
        <option value="">ورود دستی مشخصات بانک</option>
        {banks.map(b=><option key={b.id} value={b.id}>{b.bank_name} · {fa(numberOf(b).slice(-4))}</option>)}
      </FormDropdown>
    </label>:banks===null?<small role="alert">فهرست حساب‌ها دریافت نشد. مشخصات را دستی بنویسید.</small>:
      !banks?<small role="status">در حال دریافت حساب‌ها…</small>:<small>حسابی برای این شخص تعریف نشده است. مشخصات اختیاری را از روی رسید بنویسید.</small>}
    <div className={s.fields} key={matched?.id||'manual'}>
      <label>نام بانک<input name={card.id+'bank'} maxLength={100} readOnly={!!matched}
        defaultValue={matched?.bank_name??(original?String(card.fields.bank??''):'')}/></label>
      <label>شماره حساب، کارت یا شبا<input name={card.id+'bank_number'} dir="ltr" maxLength={48} readOnly={!!matched}
        defaultValue={matched?numberOf(matched):original?String(card.fields.bank_number??''):''}/></label>
    </div>
    {payment&&!!card.fields.destination_number&&<small>برای تطبیق شمارهٔ مقصد فیش، حساب گیرنده را از پروندهٔ او انتخاب کنید.</small>}
  </fieldset>
}
