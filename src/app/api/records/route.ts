import { createHash,randomUUID } from 'node:crypto';
import { createClient } from '@supabase/supabase-js';
import {clientFetch,mapBounded} from '@/lib/network';
import { admin,serverDb } from '@/server/db';
import { safeType } from '@/server/pipeline';
import { READABLE_IMAGE, STT_AUDIO } from '@/lib/media-types';
import { z } from 'zod';

const staged=z.array(z.object({
  name:z.string().max(512),type:z.string().max(160),size:z.number().int().positive().max(25*1024*1024),
})).min(1).max(10);

export async function POST(req:Request) {
  const auth=req.headers.get('authorization');
  const url=process.env.NEXT_PUBLIC_SUPABASE_URL, key=process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  if(!key||!url||url.replace(/\/$/,'')!==process.env.SUPABASE_URL?.replace(/\/$/,'')||!(process.env.SUPABASE_SECRET_KEY||process.env.SUPABASE_SERVICE_ROLE_KEY)) return new Response(null,{status:503});
  if(!auth?.startsWith('Bearer ')) return new Response(null,{status:401});
  const client=createClient(url,key,{global:{fetch:clientFetch(),headers:{Authorization:auth}},auth:{persistSession:false}});
  const {data:{user}}=await client.auth.getUser(auth.slice(7));
  if(!user) return new Response(null,{status:401});
  const size=Number(req.headers.get('content-length'));
  if(!size||size>32*1024*1024) return new Response(null,{status:413});
  const form=await req.formData();
  const ledger=String(form.get('ledger')), upload=String(form.get('upload')), text=String(form.get('text')||'');
  const list=form.getAll('files').filter(f=>typeof f!=='string'&&f.size>0);
  if(!z.uuid().safeParse(ledger).success||!z.uuid().safeParse(upload).success||text.length>8000||list.length>10||(!text.trim()&&!list.length&&!form.has('manifest'))) return new Response(null,{status:400});
  const {error}=await client.rpc('dossier',{p_ledger:ledger,p_request:{action:'people'}});
  if(error) return new Response(null,{status:403});
  if(!form.has('manifest'))return intake(list,ledger,user.id,upload,text,form.get("ai")==="false");
  // Large batches go directly to private staging storage. Never accept an object path from the client.
  let manifest;
  try{manifest=staged.parse(JSON.parse(String(form.get('manifest'))))}
  catch{return new Response(null,{status:400})}
  if(list.length||manifest.reduce((sum,f)=>sum+f.size,0)>=32*1024*1024)return new Response(null,{status:413});
  const store=admin().storage.from('archive');
  const batch=String(form.get('batch')??randomUUID());
  if(!z.uuid().safeParse(batch).success)return new Response(null,{status:400});
  const paths=manifest.map((_,i)=>ledger+'/staging/'+user.id+'/'+upload+'/'+batch+'-'+i);
  if(!form.has('batch')){
    const targets=await Promise.all(paths.map(path=>store.createSignedUploadUrl(path,{upsert:false})));
    if(targets.some(r=>r.error))return new Response(null,{status:503});
    return Response.json({batch,targets:targets.map(({data})=>({path:data!.path,token:data!.token}))},
      {headers:{'Cache-Control':'private, no-store'}});
  }
  try{
    const originals:File[]=[];
    for(const [i,path] of paths.entries()){
      const f=manifest[i];
      const {data}=await store.info(path);
      if(!data||Number(data.size??data.metadata?.size)!==f.size)return new Response(null,{status:400});
      const file=await store.download(path);
      if(!file.data||file.data.size!==f.size)return new Response(null,{status:400});
      originals.push(new File([file.data],f.name,{type:f.type}));
    }
    return await intake(originals,ledger,user.id,upload,text,form.get("ai")==="false");
  }finally{
    await store.remove(paths).catch(()=>undefined);
  }
}

async function intake(list:FormDataEntryValue[],ledger:string,userId:string,upload:string,text:string,manual:boolean){
  const files=[];
  for(const f of list) {
    if(typeof f==='string') return new Response(null,{status:400});
    const mime=f.type.split(';')[0];
    const kind=STT_AUDIO[mime]?'voice':READABLE_IMAGE.test(mime)?'image':'document';
    if(f.size>(kind==='image'?15:25)*1024*1024 || (mime.startsWith('audio/')&&kind!=='voice')) return new Response(null,{status:415});
    const t=safeType({mime,kind,filename:f.name});
    const bytes=new Uint8Array(await f.arrayBuffer());
    const hash=createHash('sha256').update(bytes).digest('hex');
    const path:string=ledger+'/inbox/'+userId+'-'+upload+'-'+files.length+'-'+hash+'.'+t.ext;
    files.push({path,hash,kind:t.kind,mime:t.mime,size:f.size,bytes});
  }
  if(files.filter(f=>f.kind!=='voice').reduce((n,f)=>n+f.size,0)>30*1024*1024) return new Response(null,{status:413});
  await mapBounded(files,3,f=>serverDb.putFile(f.path,f.bytes,f.mime));
  const id=await serverDb.rpc(manual?'manual_web_intake':'web_intake',{p_actor:userId,p_ledger:ledger,p_upload:upload,p_text:text,
    p_files:files.map(({path,hash,kind,mime,size})=>({path,hash,kind,mime,size}))});
  return Response.json({id});
}
