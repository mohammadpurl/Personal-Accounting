'use client';
import {useEffect,useRef,useState} from 'react';
import Image from 'next/image';
import type {SupabaseClient} from '@supabase/supabase-js';
import {FormDropdown} from '@/components/form-controls';
import {useConfirmation} from '@/components/confirm-dialog';
import {toPersianDigits as fa} from '@/lib/money';
import {includesFa} from '@/lib/text';
import {slugFor} from '@/lib/invoice';
import {Modal} from './Banking';
import {NameSearch} from './RecordTabs';
import s from './records.module.css';
import c from './invoices.module.css';

export type Product={id:string;name:string;slug:string;unit:string;description:string;image:string|null};
type Context={db:SupabaseClient;ledger:string};
const columns='id,name,unit,slug,description,image';

export function catalogReader({db,ledger}:Context){
  return async function read<T,>(table:string,fields:string){
    const all:T[]=[];
    while(true){
      const query=db.from(table).select(fields).eq('ledger_id',ledger);
      if(table==='documents')query.eq('category_code','purchase').is('hidden_at',null);
      const {data,error}=await query.order('id').range(all.length,all.length+99).returns<T[]>();
      if(error)throw error;
      all.push(...data);
      if(data.length<100)return all;
    }
  }
}
export async function loadProducts(ctx:Context){
  const products=await catalogReader(ctx)<Product>('products',columns);
  return products.sort((a,b)=>a.name.localeCompare(b.name,'fa'));
}

async function thumbnail(file:File){
  if(!['image/jpeg','image/png','image/webp'].includes(file.type)||file.size>5*1024*1024)throw Error();
  const bitmap=await createImageBitmap(file);
  try{
    const canvas=document.createElement('canvas');
    const scale=Math.min(1,288/Math.max(bitmap.width,bitmap.height));
    canvas.width=Math.max(1,Math.round(bitmap.width*scale));canvas.height=Math.max(1,Math.round(bitmap.height*scale));
    const ctx=canvas.getContext('2d')!;
    ctx.fillStyle='white';ctx.fillRect(0,0,canvas.width,canvas.height);
    ctx.drawImage(bitmap,0,0,canvas.width,canvas.height);
    const value=canvas.toDataURL('image/jpeg',0.8);
    if(value.length>100000)throw Error();
    return value;
  }finally{bitmap.close()}
}
function Photo({image}:{image?:string|null}){
  return image?<Image unoptimized className={c.photo} src={image} width={42} height={42} alt=""/>:
    <span className={c.placeholder} aria-hidden="true">◇</span>;
}

export function ProductForm({db,ledger,existing,close,done}:Context&{existing?:Product;close:()=>void;done:(p:Product)=>void}){
  const [name,rename]=useState(existing?.name||''),[slug,identify]=useState(existing?.slug);
  const [image,setImage]=useState(existing?.image||null);
  const [saving,save]=useState(false),[error,fail]=useState('');
  const dirty=useRef(false);
  const ask=useConfirmation();
  async function cancel(){if(!dirty.current||await ask())close()}
  return <Modal title={existing?'ویرایش کالا':'کالای جدید'} locked={saving} close={cancel}>
    <form className={c.productForm} onInput={e=>{dirty.current=true;e.currentTarget.dataset.reviewDirty="true"}} onSubmit={async event=>{
      event.preventDefault();event.stopPropagation();
      if(saving)return;
      const form=new FormData(event.currentTarget);
      const payload={name:name.trim(),slug:slugFor(slug??name),unit:String(form.get('unit')).trim(),description:String(form.get('description')).trim(),image};
      if(!payload.name||!payload.unit||!payload.slug||payload.slug.length>100)return fail('نام، واحد و شناسهٔ معتبر تا ۱۰۰ نویسه وارد کنید.');
      save(true);fail('');
      try{
        const table=db.from('products');
        const change=existing?table.update(payload).eq('ledger_id',ledger).eq('id',existing.id):table.insert({...payload,ledger_id:ledger});
        const result=await change.select(columns).single<Product>();
        if(result.error)return fail(result.error.code==='23505'?'این شناسه در پروژه تکراری است. شناسهٔ دیگری وارد کنید.':'ذخیرهٔ کالا ممکن نشد. اطلاعات و اتصال را بررسی کنید.');
        done(result.data);
      }catch{fail('ارتباط برقرار نشد. دوباره تلاش کنید.')}finally{save(false)}
    }}>
      <label>نام کالا<input value={name} onChange={e=>rename(e.target.value)} required maxLength={120} placeholder="مثلاً سیمان سفید" disabled={saving}/></label>
      <div className={c.pair}>
        <label>واحد<input name="unit" required maxLength={32} disabled={saving} defaultValue={existing?.unit} placeholder="کیلوگرم، عدد، متر"/></label>
        <label>شناسهٔ کالا (Slug)<input dir="auto" value={slug??slugFor(name)} onChange={e=>identify(e.target.value)} onBlur={e=>identify(slugFor(e.target.value))} required maxLength={100} disabled={saving}/></label>
      </div>
      <label>تصویر کالا (اختیاری)<input disabled={saving} type="file" accept="image/jpeg,image/png,image/webp" onChange={async e=>{
        const file=e.target.files?.[0];if(!file)return;
        e.target.value='';save(true);fail('');
        try{setImage(await thumbnail(file))}catch{fail('یک تصویر JPG، PNG یا WebP تا ۵ مگابایت انتخاب کنید.')}finally{save(false)}
      }}/></label>
      {image&&<div className={s.row}><Photo image={image}/><button type="button" disabled={saving} onClick={e=>{dirty.current=true;e.currentTarget.form!.dataset.reviewDirty="true";setImage(null)}}>حذف تصویر</button></div>}
      <label>توضیحات (اختیاری)<input name="description" maxLength={500} defaultValue={existing?.description} disabled={saving}/></label>
      {error&&<strong role="alert">{error}</strong>}
      <button type="submit" disabled={saving}>ذخیره کالا</button>
    </form>
  </Modal>
}

export function ProductPicker({products,product,index,select,create,disabled=false,required=false,prefix='product'}:{
  products:Product[];product?:Product;index:number;select:(id:string)=>void;create:()=>void;disabled?:boolean;required?:boolean;prefix?:string
}){
  return <div className={c.select}>
    <Photo image={product?.image}/>
    <label>کالای ردیف {fa(index+1)}
      <FormDropdown name={prefix+'-'+index} required={required} disabled={disabled} value={product?.id||''} onChange={select}>
        <option value="">انتخاب کالا</option>
        {products.map(p=><option key={p.id} value={p.id}>{p.name} · {p.unit} · {p.slug}</option>)}
      </FormDropdown>
    </label>
    <button type="button" disabled={disabled} onClick={create}>＋ کالای جدید</button>
  </div>
}

export default function Products({db,ledger,say}:Context&{say:(text:string)=>void}){
  const [data,show]=useState<Product[]>(),[error,fail]=useState(false),[tick,refresh]=useState(0);
  const [term,filter]=useState(''),[product,edit]=useState<Product|null>();
  useEffect(()=>{
    let active=true;
    loadProducts({db,ledger}).then(rows=>{if(active)show(rows)}).catch(()=>{if(active)fail(true)});
    return ()=>{active=false};
  },[db,ledger,tick]);
  if(error)return <section role="alert">دریافت کالاها ممکن نشد. <button onClick={()=>{fail(false);refresh(n=>n+1)}}>تلاش دوباره</button></section>;
  if(!data)return <p role="status">در حال دریافت کالاها…</p>;
  const products=data.filter(p=>includesFa([p.name,p.slug,p.unit].join(' '),term));
  return <section className={'glass panel '+c.list}>
    <div className={s.heading}>
      <NameSearch label="جست‌وجوی نام، واحد یا شناسه" value={term} change={filter}/>
      <button className="btn primary" onClick={()=>{say('');edit(null)}}>＋ کالای جدید</button>
    </div>
    {!products.length&&<p className={c.empty}>{term?'نتیجه‌ای پیدا نشد.':'اولین کالا را با نام و واحد آن تعریف کنید.'}</p>}
      {products.map(p=><div key={p.id} className={c.product}>
        <Photo image={p.image}/><div><b><bdi>{p.name}</bdi> · <bdi>{p.unit}</bdi></b><small><bdi>{p.slug}</bdi>{p.description&&' · '+p.description}</small></div>
        <button onClick={()=>edit(p)}>ویرایش</button>
      </div>)}
    {product!==undefined&&<ProductForm {...{db,ledger}} existing={product||undefined} close={()=>edit(undefined)} done={p=>{
      show([p,...data.filter(x=>x.id!==p.id)]);filter('');edit(undefined);say('کالا ذخیره شد.');
    }}/>}
  </section>
}
