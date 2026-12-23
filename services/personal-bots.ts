// Optional local runner. Production schedules the same poll through Supabase Cron.
import { createClient } from '@supabase/supabase-js';
import { encryptionKey } from '../src/server/personal-bots';
import { pollTelegram } from '../src/server/poll-telegram';
import { sleep, stopping } from './run-bot';

const url=process.env.SUPABASE_URL;
const service=process.env.SUPABASE_SECRET_KEY||process.env.SUPABASE_SERVICE_ROLE_KEY;
const key=encryptionKey();
if(!url||!service||!key)throw Error('Missing Supabase configuration or TELEGRAM_CREDENTIAL_KEY');
if(process.env.NODE_TLS_REJECT_UNAUTHORIZED==='0')throw Error('Require TLS certificate validation');
const db=createClient(url,service,{auth:{persistSession:false,autoRefreshToken:false}});

async function run(secret:Buffer){
  while(!stopping()){
    try{await pollTelegram(db,secret,5)}
    catch{console.warn('Telegram temporarily unavailable. Retrying.')}
    await sleep(2500);
  }
}
void run(key);
