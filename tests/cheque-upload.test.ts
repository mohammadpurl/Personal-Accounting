import {expect,it,vi,beforeEach} from 'vitest';
import {randomUUID} from 'node:crypto';
import sharp from 'sharp';
import {POST} from '../src/app/api/cheques/route';

const mocks=vi.hoisted(()=>({getUser:vi.fn(),member:vi.fn(),row:vi.fn(),upload:vi.fn(),remove:vi.fn(),rpc:vi.fn()}));
vi.mock('@/server/db',()=>({admin:()=>({
  auth:{getUser:mocks.getUser},
  from:(name:string)=>({
    select(){return this},eq(){return this},is(){return this},
    maybeSingle:name==='memberships'?mocks.member:mocks.row,
  }),
  storage:{from:()=>({upload:mocks.upload,remove:mocks.remove})},
  rpc:mocks.rpc,
})}));
const ledger=randomUUID(),id=randomUUID(),version=randomUUID(),actor=randomUUID();
function request(photo?:Blob,answer='no',auth=true){
  const form=new FormData();
  for(const [key,value] of Object.entries({id,ledger,version,purpose:'قطعات',number:'۰۰۱۲۳',registered:answer}))
    form.set(key,value);
  if(photo)form.set('photo',photo,'file.jpg');
  const headers=new Headers({'content-length':'2000'});
  if(auth)headers.set('authorization','Bearer fixture');
  return POST(new Request('https://app.invalid/api/cheques',{method:'POST',body:form,headers}));
}
beforeEach(()=>{
  vi.clearAllMocks();
  mocks.getUser.mockResolvedValue({data:{user:{id:actor}}});
  mocks.member.mockResolvedValue({data:{ledger_id:ledger}});
  mocks.row.mockResolvedValue({data:{direction:'issued',cheque_photo:null}});
  mocks.upload.mockResolvedValue({error:null});
  mocks.rpc.mockResolvedValue({error:null});
  mocks.remove.mockResolvedValue({});
});
it('checks session, membership, stale record, missing photo, unknown Sayad and invalid content before saving',async()=>{
  expect((await request(undefined,'no',false)).status).toBe(401);
  mocks.member.mockResolvedValueOnce({data:null});
  expect((await request()).status).toBe(403);
  mocks.row.mockResolvedValueOnce({data:null});
  expect((await request()).status).toBe(409);
  expect((await request()).status).toBe(400);
  expect((await request(undefined,'')).status).toBe(400);
  expect((await request(new Blob(['not an image'],{type:'image/jpeg'}))).status).toBe(415);
  expect(mocks.upload).not.toHaveBeenCalled();
  expect(mocks.rpc).not.toHaveBeenCalled();
});
it('stops on storage failure and keeps the photo when the database outcome is unknown',async()=>{
  const image=await sharp({create:{width:30,height:20,channels:3,background:'white'}}).png().toBuffer();
  const blob=new Blob([new Uint8Array(image)],{type:'image/png'});
  mocks.upload.mockResolvedValueOnce({error:{message:'storage unavailable'}});
  expect((await request(blob)).status).toBe(503);
  expect(mocks.rpc).not.toHaveBeenCalled();
  mocks.rpc.mockResolvedValueOnce({error:{code:'ETIMEDOUT'}});
  expect((await request(blob)).status).toBe(503);
  expect(mocks.rpc).toHaveBeenCalledOnce();
  expect(mocks.remove).not.toHaveBeenCalled();
});
it('uses a server-generated private path, preserves zeros and never infers registration',async()=>{
  const image=await sharp({create:{width:30,height:20,channels:3,background:'white'}}).png().toBuffer();
  const blob=new Blob([new Uint8Array(image)],{type:'image/png'});
  expect((await request(blob)).status).toBe(204);
  const [path,bytes]=mocks.upload.mock.calls[0];
  expect(path).toMatch(new RegExp('^'+ledger+'/cheques/'+id+'/[a-f0-9-]{36}[.]jpg$'));
  expect((await sharp(bytes).metadata()).format).toBe('jpeg');
  expect(mocks.rpc).toHaveBeenCalledWith('complete_cheque',expect.objectContaining({
    p_actor:actor,p_id:id,p_ledger:ledger,p_version:version,p_number:'00123',p_registered:false,p_photo:path,
  }));
  mocks.row.mockResolvedValueOnce({data:{direction:'issued',cheque_photo:path}});
  expect((await request(undefined,'yes')).status).toBe(204);
  expect(mocks.upload).toHaveBeenCalledOnce();
  expect(mocks.rpc).toHaveBeenLastCalledWith('complete_cheque',expect.objectContaining({p_photo:null,p_registered:true}));
  mocks.rpc.mockResolvedValueOnce({error:{code:'P0002'}});
  expect((await request(blob)).status).toBe(409);
  expect(mocks.remove).toHaveBeenCalledWith([mocks.upload.mock.calls[1][0]]);
});
