import {createHmac,timingSafeEqual} from 'node:crypto';
import {admin} from '@/server/db';
import {encryptionKey} from '@/server/personal-bots';
import {pollTelegram} from '@/server/poll-telegram';
import {modelKey} from '@/server/project-ai';
import {processNext} from '@/server/cloud-worker';

export async function POST(req:Request){
  const secret=process.env.RELAY_SECRET;
  const key=encryptionKey();
  if(!secret||secret.length<32)return new Response(null,{status:503});
  const time=req.headers.get('x-worker-time')||'';
  const signature=req.headers.get('x-worker-signature')||'';
  const cronKey=createHmac('sha256',secret).update('supabase-cron-v1').digest('hex');
  const expected=createHmac('sha256',cronKey).update(time).digest();
  if(!/^\d{10}$/.test(time)||Math.abs(Date.now()/1000-Number(time))>60||
    !/^[a-f0-9]{64}$/.test(signature)||!timingSafeEqual(expected,Buffer.from(signature,'hex')))
    return new Response(null,{status:401});
  const [telegram,ai]=await Promise.all([
    key?pollTelegram(admin(),key).catch(()=>'error'):'disabled',
    process.env.OPENAI_API_KEY||modelKey()?processNext().catch(()=>'error'):'disabled',
  ]);
  return Response.json({telegram,ai},{status:[telegram,ai].includes('error')?503:200});
}
