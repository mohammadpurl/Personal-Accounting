import type {SupabaseClient} from '@supabase/supabase-js';
import type {BotApi,TgUpdate} from '../lib/bots/tgapi';
import {summary,type Dossier} from '../lib/dossier';
import {destination,approvable,moneyText,parseCorrection,preview} from '../lib/review-text';
import type {PersonalBot} from './personal-bots';

type Review=Dossier & {message:string;spoken:boolean};
function review(db:SupabaseClient,b:PersonalBot){
  return async (action:string,args:object={})=>{
    const {data,error}=await db.rpc('private_review',{p_revision:b.revision,p_chat:b.chat_id,p_request:{...args,action}});
    if(error)throw Error('review unavailable');
    return data as Review;
  };
}
async function chunks(api:BotApi,chat:string,text:string,message:string){
  for(const part of text.match(/[\s\S]{1,1900}/gu)??[])await api.send(chat,part,undefined,message);
}
async function show(api:BotApi,chat:string,d:Review){
  const i=d.items[0], key=i.id+':'+i.revision;
  const text=preview(i,d);
  const edit=moneyText(i,d);
  const buttons=[];
  if(edit){
    if(edit.length<=256)buttons.push({text:'کپی متن',copy_text:{text:edit}});
    buttons.push({text:'اصلاح',callback_data:'edit:'+key});
  }
  const actions=[{text:'ثبت موقت',callback_data:'hold:'+key}];
  if(approvable(i,d))actions.push({text:'تأیید و ثبت',callback_data:'approve:'+key});
  const warnings=i.files.some(f=>f.duplicate)?'فایل تکراری است. در داشبورد بررسی کنید.\n':'';
  if(edit){
    const c=i.cards[0],fields={...c.fields};
    for(const k of ['person_id','amount_rial','description','account_id','occurred_on','settles'])delete fields[k];
    const effect=c.kind==='payment'?(c.fields.settles?'تسویهٔ بدهی':'هزینهٔ جدید'):'واریز به حساب';
    const details=summary({...c,fields},d).split(' · ').slice(1);
    await chunks(api,chat,[effect,...details].join('\n'),d.message);
  }
  if(warnings)await api.send(chat,warnings,undefined,d.message);
  if(!edit||edit.length>3500)await chunks(api,chat,text||'متن قابل تشخیص نبود.',d.message);
  const hint=actions.length===1?'برای تکمیل مشخصات یا بررسی چند ردیف، در داشبورد به پیام‌ها بروید.':destination(i.cards[0])==='project'?'مقصد ثبت، خود پروژه است.':'پس از بررسی تأیید کنید.';
  await api.send(chat,d.project+' · در انتظار تأیید\n'+hint+(edit&&edit.length<=3500?'\n\n'+edit:''),
    {inline_keyboard:buttons.length?[buttons,actions]:[actions]},d.message);
}
export async function deliverReview(db:SupabaseClient,b:PersonalBot,api:BotApi){
  if(!b.chat_id)return;
  const call=review(db,b), d=await call('next');
  if(!d)return;
  const i=d.items[0];
  if(!d.spoken){
    for(const f of i.files)if(f.transcript)await chunks(api,b.chat_id,'متن ویس\n'+f.transcript,d.message);
    if(i.files.some(f=>f.transcript))await call('spoken',{id:i.id});
  }
  if(i.status==='failed')await api.send(b.chat_id,'پردازش ناموفق بود. اصل پیام در داشبورد محفوظ است.',undefined,d.message);
  else if(i.status==='ready')await show(api,b.chat_id,d);
  else return;
  await call('sent',{id:i.id});
}
export async function reviewUpdate(db:SupabaseClient,b:PersonalBot,api:BotApi,u:TgUpdate){
  const cb=u.callback_query,m=cb?.message||u.message,chat=b.chat_id;
  if(!chat||!m||m.chat.type!=='private'||String(m.chat.id)!==chat||String((cb||m).from?.id)!==chat)return false;
  const reply=m.reply_to_message;
  if(!cb&&(String(reply?.from?.id)!==b.bot_id||!reply?.text?.startsWith('اصلاح پیش‌نویس')))return false;
  if(cb)await api.answer?.(cb.id).catch(()=>undefined);
  const token=cb?.data||reply?.text?.split('\n').at(-1)||'';
  const match=/^(edit|hold|approve|correct):([a-f0-9-]{36}):([a-f0-9]{12})$/.exec(token);
  if(!match||!!cb===(match[1]==='correct'))return true;
  const [,op,id,revision]=match,key={id,revision},call=review(db,b);
  try{
    if(op==='hold'){
      await call('hold',key);
      await api.send(chat,'ثبت موقت شد. این پیام در داشبورد منتظر تأیید است و ثبت مالی نشده است.');
      return true;
    }
    const d=await call('view',key),i=d.items[0];
    if(op==='approve'){
      if(!approvable(i,d))throw Error();
      await call('approve',{...key,people:i.cards.map(destination)});
      await api.send(chat,moneyText(i,d)?'در پروندهٔ شخص و حسابداری ثبت شد.':'در پرونده ثبت شد.',undefined,d.message);
    }else{
      const template=moneyText(i,d);
      if(!template)throw Error();
      const prompt=async()=>{
        await api.send(chat,template,template.length<=256?{inline_keyboard:[[{text:'کپی متن',copy_text:{text:template}}]]}:undefined,d.message);
        await api.send(chat,'اصلاح پیش‌نویس\nمتن پیام بالا را کپی کنید و در پاسخ به همین پیام جای‌گذاری کنید. مبلغ به ریال، نام دقیق شخص و حساب و تاریخ میلادی را در همین قالب بنویسید. نوع پرداخت «هزینه جدید» یا «تسویه بدهی» است. فهرست نام‌ها در /people و /accounts است.\ncorrect:'+id+':'+revision,
        {force_reply:true,input_field_placeholder:'متن را جای‌گذاری و اصلاح کنید'});
      };
      if(op==='edit')await prompt();
      else{
        let fields;
        try{fields=parseCorrection(m.text||'',i,d)}catch{
          await api.send(chat,'قالب، مبلغ، تاریخ یا نام‌ها معتبر و یکتا نیستند. هیچ تغییری ثبت نشد.');
          await prompt();return true;
        }
        await show(api,chat,await call('edit',{...key,fields}));
      }
    }
  }catch{
    await api.send(chat,'نتیجه قابل تأیید نیست. پیش از تکرار، وضعیت پیام را در داشبورد یا /queue بررسی کنید.');
  }
  return true;
}
