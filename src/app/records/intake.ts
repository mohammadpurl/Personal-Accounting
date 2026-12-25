import type {SupabaseClient} from '@supabase/supabase-js';
import {mapBounded} from '@/lib/network';

export const manualTypes:Record<string,string>={payment:'پرداخت یا انتقال به شخص',receipt:'رسید دریافت وجه',transfer:'انتقال بین حساب‌های خودم',cheque:'چک',purchase:'فاکتور خرید',document:'سند',work_log:'کارکرد',stage_progress:'پیشرفت',daily_note:'یادداشت'};
export const hints:Record<string,string>={
  payment:'وجه را به چه کسی پرداخت کردید؟ در فرم بعدی گیرنده، مبلغ و مشخصات فیش را وارد کنید.',
  receipt:'وجه را از چه کسی گرفتید؟ در فرم بعدی فرستنده، مبلغ و حساب واریز را مشخص کنید.',
  transfer:'برای انتقال به شخص دیگر «پرداخت یا انتقال به شخص» را انتخاب کنید. این گزینه برای جابه‌جایی بین دو حساب خودتان است.',
  cheque:'چک را گرفتید یا صادر کردید؟ در فرم بعدی نوع چک، شخص، بانک و سررسید را مشخص کنید.',
  purchase:'عکس یا فایل فاکتور را پیوست کنید. فروشنده و ردیف‌ها را در فرم بعدی وارد کنید.',
  document:'اصل سند را پیوست کنید و در فرم بعدی عنوان و دستهٔ آن را مشخص کنید.',
  daily_note:'بعد از ذخیره، متن یادداشت و پروندهٔ مرتبط را بررسی کنید.',
  work_log:'در فرم بعدی شخص، تعداد افراد و دستمزد را وارد کنید.',
  stage_progress:'در فرم بعدی مرحله و درصد پیشرفت را مشخص کنید.'
};

export function invalidMessage(body:FormData,files:File[]){
  if(!files.length&&!String(body.get('text')??'').trim())return ('متنی بنویسید، فایل انتخاب کنید یا ویس ضبط کنید.');
  if(files.some(f=>f.type.startsWith('image/')&&f.size>15*1024*1024))return ('حجم هر تصویر باید حداکثر ۱۵ مگابایت باشد.');
  if(files.length>10)return ('حداکثر ۱۰ فایل با احتساب ویس ضبط‌شده بفرستید.');
  if(files.some(f=>f.size>25*1024*1024))return ('حجم هر فایل باید حداکثر ۲۵ مگابایت باشد.');
  if(files.reduce((sum,f)=>sum+f.size,0)>=32*1024*1024)return ('حجم پیام باید کمتر از ۳۲ مگابایت باشد. پیوست‌ها را جداگانه بفرستید.');
  if(files.filter(f=>!f.type.startsWith('audio/')).reduce((n,f)=>n+f.size,0)>30*1024*1024)
    return 'مجموع تصاویر و اسناد نباید بیشتر از ۳۰ مگابایت باشد.';
  return '';
}

// Callers keep the same upload id until their message is edited or accepted.
export async function sendMessage(db:SupabaseClient,ledger:string,ai:boolean,upload:string,body:FormData,files:File[]){
  body.set('ai',String(ai));
  body.set('upload',upload);
  body.set('ledger',ledger);
  const token=(await db.auth.getSession()).data.session?.access_token;
  const submit=()=>fetch('/api/records',{method:'POST',signal:AbortSignal.timeout(90000),headers:{Authorization:'Bearer '+token},body});
  if(files.reduce((n,f)=>n+f.size,0)>3*1024*1024){
    body.delete('files');
    body.set('manifest',JSON.stringify(files.map(({name,type,size})=>({name,type,size}))));
    const prepared=await submit();
    if(!prepared.ok)throw Error('خطا در آماده‌سازی بارگذاری. حجم فایل و اتصال را بررسی کنید.');
    const {batch,targets}=await prepared.json();
    await mapBounded(files,3,async(file,i)=>{
      const {path,token:ticket}=targets[i];
      const {error}=await db.storage.from('archive').uploadToSignedUrl(path,ticket,file,{contentType:'application/octet-stream'});
      if(error)throw Error('خطا در بارگذاری فایل. دوباره تلاش کنید.');
    });
    body.set('batch',batch);
  }
  const result=await submit();
  if(result.status===413)throw Error('خطا در ارسال. حجم پیام از حد مجاز بیشتر است. پیوست‌ها را جداگانه بفرستید.');
  if(result.status===415)throw Error('خطا در نوع فایل. برای صدا از ویس ضبط‌شده یا فایل صوتی پشتیبانی‌شده استفاده کنید.');
  if(result.status>=500)throw Error('خطا در دریافت پیام. کمی بعد دوباره تلاش کنید.');
  if(!result.ok)throw Error('خطا در دریافت پیام. نوع و حجم فایل را بررسی کنید.');
  return (await result.json()).id as string;
}

export async function startDraft(db:SupabaseClient,ledger:string,id:string,kind:string){
  const base={p_ledger:ledger,p_id:id};
  const {error}=await (kind==='purchase'?db.rpc('manual_purchase',base):db.rpc('manual_draft',{...base,p_kind:kind}));
  if(error)throw error;
}
