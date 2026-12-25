import type {SupabaseClient} from '@supabase/supabase-js';
import type {BotApi,TgUpdate} from '../lib/bots/tgapi';
import {summary,type Dossier} from '../lib/dossier';
import {destination,approvable,moneyText,parseCorrection,preview} from '../lib/review-text';
import type {PersonalBot} from './personal-bots';
import {chequeQuestions,chequeText,parseChequeReply} from '../lib/cheque';
import {resumeGuide} from './telegram-assistant';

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
/** Payee not in «اشخاص»: one button per similar existing person (name shares a word), then «شخص جدید» with the name read
 *  from the slip — the same choice the site's review sheet offers. The id prefix keeps callback_data under 64 bytes. */
function personButtons(i:Review['items'][number],d:Review,key:string){
  const heard=String(i.cards[0].fields.new_person_name||'').trim();
  const words=heard.split(/\s+/).filter(w=>w.length>1);
  const similar=d.people.filter(p=>words.some(w=>p.name.includes(w))).slice(0,4);
  const rows=similar.map(p=>[{text:p.name,callback_data:'pick:'+key+':'+p.id.slice(0,8)}]);
  rows.push([{text:'شخص جدید: '+heard.slice(0,40),callback_data:'new:'+key}]);
  return rows;
}
export function deleteButton(i:{id:string;revision:string},text='حذف پیش‌نویس'){
  return {text,callback_data:'remove:'+i.id+':'+i.revision};
}
async function askCheque(api:BotApi,chat:string,d:Review){
  const i=d.items[0],template=chequeText(i.cards[0],d);
  await api.send(chat,template,template.length<=256?{inline_keyboard:[[{text:'کپی فرم چک',copy_text:{text:template}}]]}:undefined,d.message);
  await api.send(chat,'اصلاح پیش‌نویس چک\nفرم بالا را کپی و در پاسخ به همین پیام کامل کنید. نوع را صادره یا دریافتی بنویسید. «از شخص» فقط برای چک دریافتی است. سررسید شمسی مانند ۱۴۰۵/۱۲/۱۵ است. نام‌ها در /people و /accounts هستند.\nchequeReply:'+i.id+':'+i.revision,
    {force_reply:true,input_field_placeholder:'فرم چک را اینجا کامل کنید'});
}
async function show(api:BotApi,chat:string,d:Review){
  const i=d.items[0], key=i.id+':'+i.revision;
  const text=preview(i,d);
  const edit=moneyText(i,d);
  const buttons=[];
  const cheque=i.cards.length===1&&i.cards[0].kind==='cheque';
  const missing=cheque?chequeQuestions(i.cards[0],d):[];
  if(cheque)buttons.push({text:'تکمیل یا اصلاح چک',callback_data:'cheque:'+key});
  if(edit){
    if(edit.length<=256)buttons.push({text:'کپی متن',copy_text:{text:edit}});
    buttons.push({text:'اصلاح',callback_data:'edit:'+key});
  }
  const actions=[{text:'ثبت موقت',callback_data:'hold:'+key}];
  if(approvable(i,d))actions.push({text:'تأیید و ثبت',callback_data:'approve:'+key});
  const askWho=i.cards.length===1&&['payment','receipt','cheque'].includes(i.cards[0].kind)&&!i.cards[0].fields.person_id&&!!i.cards[0].fields.new_person_name;
  const who=askWho?personButtons(i,d,key):[];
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
  const hint=missing.length?missing.join('\n'):actions.length===1?'برای تکمیل مشخصات یا بررسی چند ردیف، در داشبورد به پیام‌ها بروید.':cheque?'در وجه، سررسید و بابت را کنترل کنید. شماره، تصویر و وضعیت ثبت صیاد را بعداً در پنل تکمیل کنید.':destination(i.cards[0])==='project'?'مقصد ثبت، خود پروژه است.':'پس از بررسی تأیید کنید.';
  await api.send(chat,d.project+' · در انتظار تأیید\n'+hint+(edit&&edit.length<=3500?'\n\n'+edit:''),
    {inline_keyboard:[...who,...(buttons.length?[buttons,actions]:[actions]),[deleteButton(i)]]},d.message);
  if(missing.length&&!askWho)await askCheque(api,chat,d);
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
  if(['ready','failed'].includes(i.status)&&!i.cards.length)await resumeGuide(db,b,api,i.id);
  else if(i.status==='failed')await api.send(b.chat_id,'پردازش ناموفق بود. اصل پیام در داشبورد محفوظ است.',{inline_keyboard:[[deleteButton(i,'حذف از صف بررسی')]]},d.message);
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
  const remove=/^(remove|erase|keep):([a-f0-9-]{36}):([a-f0-9]{12})$/.exec(token);
  if(cb&&remove){
    if(String(m.from?.id)!==b.bot_id)return true;
    const [,op,id,revision]=remove;
    if(op==='remove'){
      await api.send(chat,'پیش‌نویس '+id.slice(0,8)+' با همهٔ ردیف‌ها از بررسی حذف شود؟ فایل‌های بایگانی‌شده باقی می‌مانند.',
        {inline_keyboard:[[{text:'تأیید حذف',callback_data:'erase:'+id+':'+revision},{text:'انصراف',callback_data:'keep:'+id+':'+revision}]]});
    }else if(op==='keep')await api.send(chat,'تغییری انجام نشد.');
    else{
      const {error}=await db.rpc('telegram_topic',{p_revision:b.revision,p_chat:chat,p_request:{action:'reject',id,revision}});
      await api.send(chat,error?'وضعیت پیش‌نویس تغییر کرده است. /queue را بررسی کنید.':'پیش‌نویس از صف بررسی حذف شد. ثبت مالی انجام نشد.');
    }
    return true;
  }
  const match=/^(edit|hold|approve|correct|pick|new|cheque|chequeReply):([a-f0-9-]{36}):([a-f0-9]{12})(?::([a-f0-9]{8}))?$/.exec(token);
  if(!match||!!cb===['correct','chequeReply'].includes(match[1])||(match[1]==='pick')!==!!match[4])return true;
  const [,op,id,revision,prefix]=match,key={id,revision},call=review(db,b);
  try{
    if(op==='pick'||op==='new'){
      const d0=await call('view',key);
      const found=op==='pick'?d0.people.filter(p=>p.id.startsWith(prefix)):[];
      if(op==='pick'&&found.length!==1)throw Error();
      const d=await call('person',{...key,...(op==='new'?{create:true}:{person_id:found[0].id})});
      await show(api,chat,d);
      return true;
    }
    if(op==='hold'){
      const held=await call('hold',key);
      await api.send(chat,'ثبت موقت شد. این پیام در داشبورد منتظر تأیید است و ثبت مالی نشده است.',
        {inline_keyboard:[[deleteButton(held.items[0])]]});
      return true;
    }
    const d=await call('view',key),i=d.items[0];
    if(op==='cheque'||op==='chequeReply'){
      if(i.cards.length!==1||i.cards[0].kind!=='cheque')throw Error();
      if(op==='cheque'){await askCheque(api,chat,d);return true}
      let fields;
      try{fields=parseChequeReply(m.text||'',d)}catch(e){
        await api.send(chat,e instanceof Error?e.message:'فرم چک را بررسی کنید.');
        await askCheque(api,chat,d);return true;
      }
      await show(api,chat,await call('cheque',{...key,fields}));
      return true;
    }
    if(op==='approve'){
      if(!approvable(i,d))throw Error();
      await call('approve',{...key,people:i.cards.map(destination)});
      await api.send(chat,i.cards[0].kind==='cheque'?'چک ثبت اولیه شد. در پنل «چک‌ها» شماره، تصویر و وضعیت ثبت در صیاد را تکمیل کنید.':moneyText(i,d)?'در پروندهٔ شخص و حسابداری ثبت شد.':'در پرونده ثبت شد.',undefined,d.message);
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
