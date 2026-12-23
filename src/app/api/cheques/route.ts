import {randomUUID} from 'node:crypto';
import sharp from 'sharp';
import {z} from 'zod';
import {admin} from '@/server/db';
import {chequePurpose} from '@/lib/cheque';
import {toLatinDigits} from '@/lib/money';

const reply=(status:number)=>new Response(null,{status});
export async function POST(req:Request){
  const auth=req.headers.get('authorization');
  if(!auth?.startsWith('Bearer '))return reply(401);
  const length=Number(req.headers.get('content-length'));
  if(!length||length>4200000)return reply(413);
  const db=admin();
  const {data:{user}}=await db.auth.getUser(auth.slice(7));
  if(!user)return reply(401);
  const form=await req.formData().catch(()=>null);
  if(!form)return reply(400);
  const ledger=String(form.get('ledger')),id=String(form.get('id')),version=String(form.get('version'));
  const number=toLatinDigits(String(form.get('number')||'').trim());
  const registered=form.get('registered'),purpose=String(form.get('purpose')||'').trim();
  const payee=String(form.get('payee')||'').trim();
  if(![ledger,id,version].every(x=>z.uuid().safeParse(x).success)||!/^\d{1,30}$/.test(number)
    ||!chequePurpose(purpose)||!['yes','no'].includes(String(registered)))return reply(400);
  const {data:member,error}=await db.from('memberships').select('ledger_id')
    .eq('ledger_id',ledger).eq('user_id',user.id).eq('role','owner').maybeSingle();
  if(error||!member)return reply(403);
  const {data:row}=await db.from('cheques').select('direction,cheque_photo')
    .eq('id',id).eq('ledger_id',ledger).eq('details_version',version).is('voided_at',null).maybeSingle();
  if(!row)return reply(409);
  if(row.direction==='received'&&(!payee||payee.length>200||payee==='نامشخص'))return reply(400);
  const issued=form.get('issued_on');
  if(issued!==null&&(row.direction!=='issued'||!z.iso.date().safeParse(issued).success))return reply(400);
  const photo=form.get('photo');
  let path:string|null=null;
  const storage=db.storage.from('archive');
  if(photo instanceof File&&photo.size){
    let bytes:Buffer;
    try{
      const input=sharp(Buffer.from(await photo.arrayBuffer()),{limitInputPixels:40000000,failOn:'error'});
      const meta=await input.metadata();
      if(!['jpeg','png','webp'].includes(meta.format)||(meta.pages||1)>1)return reply(415);
      bytes=await input.rotate().resize({width:3000,height:3000,fit:'inside',withoutEnlargement:true}).jpeg({quality:92}).toBuffer();
    }catch{return reply(415)}
    path=ledger+'/cheques/'+id+'/'+randomUUID()+'.jpg';
    const result=await storage.upload(path,bytes,{contentType:'image/jpeg',upsert:false});
    if(result.error)return reply(503);
  }else if(!row.cheque_photo)return reply(400);
  const saved=await db.rpc(issued?'complete_issued_cheque':'complete_cheque',{...(issued?{p_issued_on:issued}:{}),p_actor:user.id,p_ledger:ledger,p_id:id,p_version:version,
    p_number:number,p_registered:registered==='yes',p_photo:path,p_purpose:purpose,p_payee:payee});
  if(saved.error){
    // Only clean up an upload after a definitive database rejection, never after an ambiguous timeout.
    if(path&&['P0002','23514','23505'].includes(saved.error.code))await storage.remove([path]);
    return reply(saved.error.code==='P0002'?409:503);
  }
  return reply(204);
}
