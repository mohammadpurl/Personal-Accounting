import { randomBytes, randomUUID } from 'node:crypto';
import { createClient } from '@supabase/supabase-js';
import { z } from 'zod';
import { digest, encryptionKey, openBot, seal, verifyBot, type PersonalBot } from '@/server/personal-bots';

const schema=z.object({
  token:z.string().trim().regex(/^\d{5,20}:[A-Za-z0-9_-]{30,100}$/),
  ledger:z.uuid().transform(s=>s.toLowerCase()),
});
const send=(body:object,status=200)=>Response.json(body,{status,headers:{'Cache-Control':'private, no-store'}});
const fail=(error:string,status=400)=>send({error},status);
const describe=(row:PersonalBot|null)=>row && ({
  username:row.username,ledger:row.ledger_id,linked:!!row.chat_id,updatedAt:row.updated_at,
});
const unavailable=()=>fail('سرویس ربات در دسترس نیست. تنظیمات سرور و پایگاه داده را بررسی کنید.',503);

async function readCredentials(req:Request) {
  if(!req.headers.get('content-type')?.includes('application/json') || Number(req.headers.get('content-length'))>2048)return null;
  const reader=req.body?.getReader();
  if(!reader)return null;
  const bytes=new Uint8Array(2048);
  let used=0;
  try{
    while(true){
      const {done,value}=await reader.read();
      if(done)break;
      if(used+value.byteLength>bytes.length){await reader.cancel();return null}
      bytes.set(value,used);
      used+=value.byteLength;
    }
    return JSON.parse(new TextDecoder().decode(bytes.subarray(0,used)));
  }catch{return null}
  finally{reader.releaseLock()}
}

async function handle(req: Request) {
  const auth=req.headers.get('authorization');
  if(!auth?.startsWith('Bearer '))return fail('ابتدا وارد حساب شوید.',401);
  const url=process.env.SUPABASE_URL;
  const service=process.env.SUPABASE_SECRET_KEY || process.env.SUPABASE_SERVICE_ROLE_KEY;
  if(!url || !service)return unavailable();
  const db=createClient(url,service,{auth:{persistSession:false,autoRefreshToken:false}});
  const {data:{user},error}=await db.auth.getUser(auth.slice(7));
  if(error||!user)return fail('نشست شما منقضی شده است. دوباره وارد شوید.',401);
  const key=encryptionKey();
  if(req.method==='DELETE'){
    const {error}=await db.from('personal_bots').delete().eq('user_id',user.id);
    return error ? unavailable() : send({bot:null,configured:!!key});
  }
  const {data:row,error:readError}=await db.from('personal_bots').select('*').eq('user_id',user.id).maybeSingle<PersonalBot>();
  if(readError)return unavailable();
  if(req.method==='GET')return send({bot:describe(row),configured:!!key});
  if(!key)return fail('کلید رمزنگاری ربات روی سرور تنظیم نشده است.',503);
  const pairing=randomBytes(24).toString('base64url');
  const revision=randomUUID();
  const fields={revision,pairing_hash:digest(pairing)};
  const reply=(bot:PersonalBot)=>send({bot:describe(bot),configured:true,linkUrl:'https://t.me/'+bot.username+'?start='+pairing});
  const conflict=()=>fail('وضعیت ربات تغییر کرده است. دوباره بررسی کنید.',409);
  if(req.method==='PATCH'){
    if(!row||row.chat_id)return conflict();
    const credential=seal(openBot(row,key),key,{...row,revision});
    const {data,error}=await db.from('personal_bots').update({...fields,credential})
      .eq('user_id',user.id).eq('revision',row.revision).is('chat_id',null).select().maybeSingle<PersonalBot>();
    if(error)return unavailable();
    return data ? reply(data) : conflict();
  }
  if(row)return fail('برای تغییر ربات، ابتدا اتصال فعلی را قطع کنید.',409);
  const parsed=schema.safeParse(await readCredentials(req));
  if(!parsed.success)return fail('توکن کامل BotFather و پروژهٔ مقصد را بررسی کنید.');
  const {token,ledger}=parsed.data;
  if(process.env.TELEGRAM_BOT_TOKEN?.split(':')[0]===token.split(':')[0])
    return fail('ربات عمومی برنامه قابل استفاده به عنوان ربات شخصی نیست.',409);
  const {data:member,error:memberError}=await db.from('memberships').select('ledger_id')
    .eq('user_id',user.id).eq('ledger_id',ledger).eq('role','owner').maybeSingle();
  if(memberError)return unavailable();
  if(!member)return fail('فقط مالک پروژه می‌تواند ربات را متصل کند.',403);
  // Keep provider failures opaque. Telegram request URLs contain the token.
  let info;
  try{info=await verifyBot(token)}catch{return fail('ارتباط با تلگرام برقرار نشد. کمی بعد دوباره تلاش کنید.',502)}
  if(!info)return fail('تلگرام توکن را نپذیرفت. توکن BotFather را بررسی کنید.');
  if(info.webhook)return fail('این ربات وب‌هوک فعال دارد. یک ربات مستقل انتخاب کنید.',409);
  const binding={user_id:user.id,ledger_id:ledger,bot_id:info.bot_id,revision};
  const {data,error:saveError}=await db.from('personal_bots').insert({
    ...binding,...fields,username:info.username,credential:seal(token,key,binding),
  }).select().single<PersonalBot>();
  if(saveError?.code==='23505')return fail('این ربات یا حساب قبلاً متصل شده است.',409);
  return saveError||!data ? unavailable() : reply(data);
}
async function route(req:Request) {
  try{return await handle(req)}catch{return unavailable()}
}
export {route as GET,route as POST,route as PATCH,route as DELETE};
