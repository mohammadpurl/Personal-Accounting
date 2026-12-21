// One trusted server process per deployment. Never log Telegram URLs, tokens or message bodies.
import { createClient } from '@supabase/supabase-js';
import { botApi } from '../src/lib/bots/tgapi';
import {telegramFetch} from '../src/server/telegram-fetch';
import { encryptionKey, openBot, type PersonalBot } from '../src/server/personal-bots';
import { personalUpdate } from '../src/server/personal-telegram';
import { deliverReview } from '../src/server/private-review';
import { sleep, stopping } from './run-bot';

const url=process.env.SUPABASE_URL;
const service=process.env.SUPABASE_SECRET_KEY||process.env.SUPABASE_SERVICE_ROLE_KEY;
const key=encryptionKey();
if(!url||!service||!key)throw Error('Missing Supabase configuration or TELEGRAM_CREDENTIAL_KEY');
if(process.env.NODE_TLS_REJECT_UNAUTHORIZED==='0')throw Error('Require TLS certificate validation for personal bot tokens');
const db=createClient(url,service,{auth:{persistSession:false,autoRefreshToken:false}});
const active=new Set<string>();
const retry=new Map<string,number>();

async function poll(b:PersonalBot,secret:Buffer){
  const api=botApi('https://api.telegram.org',openBot(b,secret),telegramFetch);
  const updates=await api.getUpdates(b.next_update,5);
  for(const update of updates){
    if(stopping())return;
    const attempt=b.revision+':'+update.update_id;
    try{
      await personalUpdate(db,b,api,update);
    }catch{
      const count=1+(retry.get(attempt)??0);
      if(count<5){
        retry.set(attempt,count);
        throw Error('Update will be retried');
      }
      if(b.chat_id&&String(update.message?.chat.id)===b.chat_id){
        await api.send(b.chat_id,'پردازش پیام ممکن نشد. پیش از ارسال دوباره، /queue را بررسی کنید.').catch(()=>undefined);
      }
    }
    retry.delete(attempt);
    const {data,error}=await db.from('personal_bots').update({next_update:update.update_id+1})
      .eq('revision',b.revision).lte('next_update',update.update_id).select('revision');
    if(error||!data.length)return;
  }
  await deliverReview(db,b,api);
}

async function run(secret:Buffer){
  while(!stopping()){
    try{
      const since=new Date(Date.now()-600000).toISOString();
      for(let offset=0;!stopping();offset+=100){
        const {data,error}=await db.from('personal_bots').select('*').or('chat_id.not.is.null,updated_at.gt.'+since)
          .order('user_id').range(offset,offset+99).returns<PersonalBot[]>();
        if(error)throw Error('Cannot list personal bots');
        for(const b of data){
          if(active.has(b.bot_id)||b.bot_id===process.env.TELEGRAM_BOT_TOKEN?.split(':')[0])continue;
          active.add(b.bot_id);
          void poll(b,secret).catch(async()=>{
            console.warn('Personal bot temporarily unavailable. Retrying.');
            await sleep(6000);
          }).finally(()=>active.delete(b.bot_id));
        }
        if(data.length<100)break;
      }
    }catch{
      console.warn('Cannot list personal bots. Check database migration and configuration.');
    }
    await sleep(2500);
  }
}
void run(key);
