import { createHash } from 'node:crypto';
import { createClient } from '@supabase/supabase-js';
import { serverDb } from '@/server/db';
import { safeType } from '@/server/pipeline';
import { READABLE_IMAGE, STT_AUDIO } from '@/lib/media-types';
import { z } from 'zod';

export async function POST(req:Request) {
  const auth=req.headers.get('authorization');
  const url=process.env.NEXT_PUBLIC_SUPABASE_URL, key=process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  if(!key||!url||url.replace(/\/$/,'')!==process.env.SUPABASE_URL?.replace(/\/$/,'')||!(process.env.SUPABASE_SECRET_KEY||process.env.SUPABASE_SERVICE_ROLE_KEY)) return new Response(null,{status:503});
  if(!auth?.startsWith('Bearer ')) return new Response(null,{status:401});
  const client=createClient(url,key,{global:{headers:{Authorization:auth}},auth:{persistSession:false}});
  const {data:{user}}=await client.auth.getUser(auth.slice(7));
  if(!user) return new Response(null,{status:401});
  const size=Number(req.headers.get('content-length'));
  if(!size||size>32*1024*1024) return new Response(null,{status:413});
  const form=await req.formData();
  const ledger=String(form.get('ledger')), upload=String(form.get('upload')), text=String(form.get('text')||'');
  const list=form.getAll('files').filter(f=>typeof f!=='string'&&f.size>0);
  if(!z.uuid().safeParse(ledger).success||!z.uuid().safeParse(upload).success||text.length>8000||list.length>10||(!text.trim()&&!list.length)) return new Response(null,{status:400});
  const {error}=await client.rpc('dossier',{p_ledger:ledger,p_request:{action:'people'}});
  if(error) return new Response(null,{status:403});
  const files=[];
  for(const f of list) {
    if(typeof f==='string') return new Response(null,{status:400});
    const mime=f.type.split(';')[0];
    const kind=STT_AUDIO[mime]?'voice':READABLE_IMAGE.test(mime)?'image':'document';
    if(f.size>(kind==='image'?15:25)*1024*1024 || (mime.startsWith('audio/')&&kind!=='voice')) return new Response(null,{status:415});
    const t=safeType({mime,kind,filename:f.name});
    const bytes=new Uint8Array(await f.arrayBuffer());
    const hash=createHash('sha256').update(bytes).digest('hex');
    const path:string=ledger+'/inbox/'+user.id+'-'+upload+'-'+files.length+'-'+hash+'.'+t.ext;
    files.push({path,hash,kind:t.kind,mime:t.mime,size:f.size,bytes});
  }
  if(files.filter(f=>f.kind==='image').reduce((n,f)=>n+f.size,0)>30*1024*1024) return new Response(null,{status:413});
  for(const f of files) await serverDb.putFile(f.path,f.bytes,f.mime);
  const id=await serverDb.rpc('web_intake',{p_actor:user.id,p_ledger:ledger,p_upload:upload,p_text:text,
    p_files:files.map(({path,hash,kind,mime,size})=>({path,hash,kind,mime,size}))});
  return Response.json({id});
}
