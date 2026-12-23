import type { SupabaseClient } from '@supabase/supabase-js';
import { botApi, type BotApi } from '../lib/bots/tgapi';
import { openBot, type PersonalBot } from './personal-bots';
import { personalUpdate } from './personal-telegram';
import { deliverReview } from './private-review';
import { telegramFetch } from './telegram-fetch';

type LeasedBot=PersonalBot & {poll_lease:string;failed_update:number|null;poll_failures:number};

export async function pollTelegram(db:SupabaseClient,key:Buffer,timeout=0,
  connect=(b:PersonalBot):BotApi=>botApi('https://api.telegram.org',openBot(b,key),telegramFetch)){
  const {data,error}=await db.rpc('claim_telegram_poll').maybeSingle<LeasedBot>();
  if(error)throw Error('Telegram lease unavailable');
  if(!data)return 'idle';
  const b=data;
  const save=async (fields:Record<string,unknown>)=>{
    const r=await db.from('personal_bots').update(fields)
      .eq('revision',b.revision).eq('poll_lease',b.poll_lease).select('revision');
    if(r.error||!r.data?.length)throw Error('Telegram lease lost');
  };
  try{
    const api=connect(b);
    const updates=await api.getUpdates(b.next_update,timeout,5);
    const start=Date.now();
    for(const update of updates){
      if(Date.now()-start>25000)break;
      try{
        await personalUpdate(db,b,api,update);
      }catch{
        const attempts=b.failed_update===update.update_id?b.poll_failures+1:1;
        if(attempts<5){
          await save({failed_update:update.update_id,poll_failures:attempts});
          throw Error('Telegram update pending retry');
        }
        if(b.chat_id&&String(update.message?.chat.id)===b.chat_id)
          await api.send(b.chat_id,'پردازش پیام ممکن نشد. پیش از ارسال دوباره، /queue را بررسی کنید.').catch(()=>undefined);
      }
      await save({next_update:update.update_id+1,failed_update:null,poll_failures:0});
    }
    await deliverReview(db,b,api);
    return 'ok';
  }finally{
    await save({poll_lease:null,poll_until:null});
  }
}
