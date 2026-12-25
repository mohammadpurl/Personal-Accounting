import type { SupabaseClient } from '@supabase/supabase-js';
import { BOT_FILE_MAX, filesOf, MSG } from '../lib/bots/conversation';
import type { BotApi, TgUpdate } from '../lib/bots/tgapi';
import { commands, handleDossier, type Dossier } from '../lib/dossier';
import { toLatinDigits } from '../lib/money';
import { digest, type PersonalBot } from './personal-bots';
import { safeType } from './pipeline';
import {reviewUpdate,deleteButton} from './private-review';
import {topic,topicButton} from './telegram-topic';
import {guideUpdate,resumeButton} from './telegram-assistant';

// The worker never trusts an identity from the message body. Every command is also
// checked in SQL against the current binding and active project membership.
export async function personalUpdate(db:SupabaseClient,b:PersonalBot,api:BotApi,update:TgUpdate) {
  if(await topicButton(db,b,api,update))return;
  if(await guideUpdate(db,b,api,update))return;
  if(!/^\/ask(?:@\w+)?(?:\s|$)/i.test(update.message?.text?.trim()||'')&&await reviewUpdate(db,b,api,update))return;
  const m=update.message;
  if(!m?.from || m.chat.type!=='private' || m.chat.id!==m.from.id || m.chat.id<1)return;
  const chat=String(m.chat.id);
  const action=async <T,>(request:object):Promise<T>=>{
    const {data,error}=await db.rpc('personal_bot_action',{p_revision:b.revision,p_chat:chat,p_request:request});
    if(error)throw Object.assign(Error('Personal action failed'),{code:error.code});
    return data as T;
  };
  const send=async (text:string)=>api.send(chat,text).catch(()=>undefined);
  const body=(m.text?.trim()||'').replace(/^\/ask(?:@\w+)?(?=\s|$)/i,'/ask');
  if(!b.chat_id){
    const match=/^\/start ([a-zA-Z0-9_-]{32})$/.exec(body);
    if(!match)return;
    try {
      await action({action:'pair',hash:digest(match[1])});
    } catch(e) {
      if((e as {code?:string}).code!=='23514')throw e;
      return send('پیوند اتصال معتبر نیست یا منقضی شده است.');
    }
    b.chat_id=chat;
    return send('ربات به پروژه وصل شد. ویس، عکس، فایل PDF یا متن بفرستید. ثبت مالی پس از تأیید شما انجام می‌شود.\n'+commands);
  }
  if(b.chat_id!==chat)return;
  if(body.startsWith('/')){
    if(body==='/pending')return topic(db,b,api,{action:'status'});
    if(/^\/start(?:\s|$)|^\/help$/.test(body))return send(commands+'\n/pending ادامه یا حذف موضوع باز');
    try {
      const original=/^\/original ([a-f0-9-]{36})$/.exec(body);
      if(original&&api.document){
        const path=await action<string>({action:'file',id:original[1]});
        if(!path?.startsWith(b.ledger_id+'/'))return send('فایل پیدا نشد.');
        const {data,error}=await db.storage.from('archive').download(path);
        if(error||!data)return send('دریافت فایل ممکن نشد.');
        const ext=path.match(/\.([a-z0-9]{1,6})$/i)?.[1]||'bin';
        await api.document(chat,new Uint8Array(await data.arrayBuffer()),'archive.'+ext);
        return;
      }
      if(!/^\/(people|queue|file|confirm|reject|accounts|report|find|ask)(?:\s|$)/.test(body))return send(commands);
      const buttons:ReturnType<typeof deleteButton>[][]=[];
      await handleDossier(toLatinDigits(body),async req=>{
        const d=await action<Dossier>(req);
        if(/^\/queue(?:\s|$)/.test(body)){
          for(const i of d.items)if(['ready','failed'].includes(i.status))
            buttons.push([...(i.cards.length?[]:[resumeButton(i.id)]),deleteButton(i,'حذف پیش‌نویس '+i.id.slice(0,8))]);
        }
        return d;
      },send);
      if(buttons.length)await api.send(chat,'کد پیش‌نویس را با فهرست بالا تطبیق دهید.',{inline_keyboard:buttons});
      return;
    } catch {
      return send('درخواست انجام نشد یا نتیجه مشخص نیست. پیش از تکرار، /queue را بررسی کنید.');
    }
  }
  const incoming=filesOf(m);
  if(!body&&!incoming.length)return send(MSG.empty);
  if(incoming.some(f=>(f.size??0)>BOT_FILE_MAX))return send(MSG.tooBig);
  const files=[];
  for(const [index,f] of incoming.entries()){
    const t=safeType(f);
    const tooLarge='حجم تصویر بیشتر از ۱۵ مگابایت است. تصویر کوچک‌تری بفرستید.';
    if(t.kind==='image'&&(f.size??0)>15*1024*1024)return send(tooLarge);
    const bytes=await api.download(f.fileId);
    if(bytes.byteLength>BOT_FILE_MAX)return send(MSG.tooBig);
    if(t.kind==='image'&&bytes.byteLength>15*1024*1024)return send(tooLarge);
    const hash=digest(bytes);
    const path:string=`${b.ledger_id}/inbox/${b.revision}-${m.message_id}-${index}-${hash}.${t.ext}`;
    const {error}=await db.storage.from('archive').upload(path,bytes,{contentType:t.mime,upsert:false});
    if(error&&!/exists|duplicate/i.test(error.message))throw Error('Archive upload failed');
    files.push({path,hash,size:bytes.byteLength,mime:t.mime,kind:t.kind,caption:f.caption,durationMs:f.durationMs});
  }
  await topic(db,b,api,{action:'append',message:String(m.message_id),text:body,
    sentAt:m.date?new Date(m.date*1000).toISOString():undefined,files});
}
