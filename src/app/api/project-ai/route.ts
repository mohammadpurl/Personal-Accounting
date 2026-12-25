import {createClient} from '@supabase/supabase-js';
import {z} from 'zod';
import {serverDb} from '@/server/db';
import {modelKey,personalClient,sealProjectKey} from '@/server/project-ai';
import {DEFAULT_MODEL,modelName,type BillingProfile} from '@/lib/ai/models';

const credentials=z.object({
  model:z.string().trim().regex(modelName),
  token:z.string().trim().regex(/^sk-[A-Za-z0-9_-]{16,500}$/),
}).strict();
const send=(body:object,status=200)=>Response.json(body,{status,headers:{'Cache-Control':'private, no-store'}});
const fail=(error:string,status=400)=>send({error},status);

async function handle(req:Request){
  const auth=req.headers.get('authorization');
  if(!auth?.startsWith('Bearer '))return fail('دوباره وارد حساب شوید.',401);
  const ledger=new URL(req.url).searchParams.get('ledger')?.toLowerCase();
  if(!z.uuid().safeParse(ledger).success||!ledger)return fail('پروژه معتبر نیست.');
  try{
    const url=process.env.NEXT_PUBLIC_SUPABASE_URL;
    if(!url||url.replace(/\/$/,'')!==process.env.SUPABASE_URL?.replace(/\/$/,''))throw Error();
    const db=createClient(url,process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,{
      global:{headers:{Authorization:auth}},auth:{persistSession:false,autoRefreshToken:false}});
    const {data:{user}}=await db.auth.getUser(auth.slice(7));
    if(!user)return fail('نشست شما منقضی شده است.',401);
    const access=await db.rpc('project_ai',{p_ledger:ledger});
    if(access.error||typeof access.data!=='boolean')return fail('فقط مالک پروژه دسترسی دارد.',403);
    const key=modelKey();
    if(req.method==='GET'){
      const profile=await serverDb.rpc<BillingProfile>('project_model_profile',{p_ledger:ledger});
      return send({configured:!!key,billing:profile.billing,
        model:profile.billing==='personal'?profile.model:DEFAULT_MODEL,
        invalid:profile.billing==='personal'&&(!profile.credential||!key)});
    }
    let credential:string|null=null,model:string|null=null;
    if(req.method==='PUT'){
      if(!key)return fail('کلید رمزگذاری پروژه روی سرور تنظیم نشده است.',503);
      const length=Number(req.headers.get('content-length'));
      if(!req.headers.get('content-type')?.includes('application/json')||!length||length>2048)
        return fail('درخواست معتبر نیست.');
      const parsed=credentials.safeParse(await req.json().catch(()=>null));
      if(!parsed.success)return fail('شناسهٔ مدل و کلید OpenAI را بررسی کنید.');
      const {token}=parsed.data;
      model=parsed.data.model;
      try{
        const info=await personalClient(token,12000).models.retrieve(model);
        if(info.id!==model)return fail('شناسهٔ مدل تأیید نشد.');
      }catch{
        return fail('دسترسی به مدل تأیید نشد. اتصال، کلید و دسترسی حساب به مدل را بررسی کنید.',422);
      }
      credential=sealProjectKey(key,ledger,user.id,model,token);
    }
    await serverDb.rpc('configure_project_model',{p_actor:user.id,p_ledger:ledger,p_model:model,p_credential:credential});
    return send({configured:!!key,billing:model?'personal':'platform',model:model??DEFAULT_MODEL,invalid:false});
  }catch(e){
    if(e instanceof Error&&e.message==='queue busy')return fail('پیام در حال پردازش است. پس از پایان صف یا خاموش کردن هوش مصنوعی دوباره تلاش کنید.',409);
    return fail('تنظیمات مدل در دسترس نیست. دوباره تلاش کنید.',503);
  }
}
export {handle as GET,handle as PUT,handle as DELETE};
