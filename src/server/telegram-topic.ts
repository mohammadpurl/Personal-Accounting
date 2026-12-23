import type {SupabaseClient} from '@supabase/supabase-js';
import type {BotApi,TgUpdate} from '../lib/bots/tgapi';
import type {PersonalBot} from './personal-bots';

type Topic={version?:string;count:number;files:number;project:string;stale?:boolean;closed?:boolean;submitted?:boolean;cancelled?:boolean};

export async function topic(db:SupabaseClient,b:PersonalBot,api:BotApi,request:{action:string;version?:string;message?:string;files?:object[];text?:string;sentAt?:string}){
  const chat=b.chat_id;
  if(!chat)return;
  const {data,error}=await db.rpc('telegram_topic',{p_revision:b.revision,p_chat:chat,p_request:request});
  if(error){
    if(error.message?.includes('topic limit'))
      return api.send(chat,'این بخش اضافه نشد. هر موضوع تا ۲۰ پیام، ۱۰ فایل، ۸۰۰۰ نویسه و ۳۰ مگابایت تصویر و سند می‌پذیرد. برای ادامه /pending را بزنید.');
    throw Error('Cannot update topic');
  }
  const result=data as Topic;
  if(result.closed)return;
  if(result.stale)return api.send(chat,'این دکمه قدیمی است. با /pending موضوع باز و با /queue پیش‌نویس‌ها را ببینید.');
  if(result.cancelled)return api.send(chat,'پیش‌نویس از بررسی کنار گذاشته شد. چیزی ثبت نشد.');
  if(result.submitted)return api.send(chat,'همهٔ بخش‌ها با هم برای تحلیل ارسال شدند. نتیجه را همین‌جا و در «پیام‌ها» می‌بینید.');
  if(!result.version)return api.send(chat,'موضوع بازی ندارید. برای شروع متن، ویس، تصویر یا فایل بفرستید.');
  const button=(text:string,action:string)=>({text,callback_data:'topic:'+action+':'+result.version});
  const info=result.project+' · '+result.count.toLocaleString('fa-IR')+' پیام · '+result.files.toLocaleString('fa-IR')+' فایل';
  if(request.action==='discard')return api.send(chat,info+'\nکل این پیش‌نویس از بررسی حذف شود؟ فایل‌های بایگانی‌شده باقی می‌مانند.',
    {inline_keyboard:[[button('تأیید حذف','cancel'),button('انصراف','more')]]});
  const rows=[[button('بله، مورد دیگری دارم','more')],[button('نه، پایان و بررسی','finish')]];
  if(result.count>1)rows.push([button('کنار گذاشتن آخرین پیام','undo')]);
  rows.push([button('حذف پیش‌نویس','discard')]);
  await api.send(chat,info+'\n'+(request.action==='more'?'متن، ویس، عکس یا فایل مرتبط را بفرستید.':'مورد دیگری برای همین موضوع دارید؟')+
    '\nپیام بعدی به همین موضوع اضافه می‌شود. برای شروع موضوعی جدا، ابتدا «پایان و بررسی» را بزنید.',
    {inline_keyboard:rows},request.message);
}

export async function topicButton(db:SupabaseClient,b:PersonalBot,api:BotApi,u:TgUpdate){
  const cb=u.callback_query;
  if(!cb?.data?.startsWith('topic:'))return false;
  const m=cb.message;
  if(!b.chat_id||m?.chat.type!=='private'||String(m.chat.id)!==b.chat_id||String(cb.from.id)!==b.chat_id||String(m.from?.id)!==b.bot_id)return true;
  const match=/^topic:(more|finish|discard|undo|cancel):([a-f0-9-]{36})$/.exec(cb.data);
  if(!match)return true;
  await api.answer?.(cb.id).catch(()=>undefined);
  await topic(db,b,api,{action:match[1],version:match[2]});
  return true;
}
