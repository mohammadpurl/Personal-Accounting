import {randomUUID} from 'node:crypto';
import {afterEach,beforeEach,expect,it,vi} from 'vitest';
import {POST} from '../src/app/api/records/route';

const mocks=vi.hoisted(()=>({
  sign:vi.fn(),download:vi.fn(),info:vi.fn(),remove:vi.fn(),putFile:vi.fn(),rpc:vi.fn(),membership:vi.fn(),
}));
vi.mock('@/server/db',()=>({
  admin:()=>({storage:{from:()=>({createSignedUploadUrl:mocks.sign,download:mocks.download,info:mocks.info,remove:mocks.remove})}}),
  serverDb:mocks,
}));
vi.mock('@supabase/supabase-js',()=>({createClient:()=>({
  auth:{getUser:async()=>({data:{user:{id:'owner'}}})},rpc:mocks.membership,
})}));
const ledger=randomUUID(),upload=randomUUID();
const request=(batch?:string)=>{
  const form=new FormData();
  form.set('ledger',ledger);
  form.set('upload',upload);
  form.set('manifest',JSON.stringify([{name:'../sample.pdf',size:4,type:'application/pdf'}]));
  if(batch)form.set('batch',batch);
  return POST(new Request('https://test.invalid/api/records',{method:'POST',body:form,
    headers:{Authorization:'Bearer fixture','content-length':'1000'}}));
};
beforeEach(()=>{
  for(const key of ['SUPABASE_URL','NEXT_PUBLIC_SUPABASE_URL','SUPABASE_SECRET_KEY','NEXT_PUBLIC_SUPABASE_ANON_KEY'])
    vi.stubEnv(key,'fixture');
  mocks.membership.mockResolvedValue({error:null});
  mocks.sign.mockImplementation(async path=>({data:{path,token:'ticket'}}));
  mocks.info.mockResolvedValue({data:{size:4}});
  mocks.download.mockResolvedValue({data:new Blob(['test'])});
  mocks.remove.mockResolvedValue({});
  mocks.rpc.mockResolvedValue('id');
});
afterEach(()=>{vi.clearAllMocks();vi.unstubAllEnvs()});
it('authorizes staging, computes the final private path and queues only the verified original',async()=>{
  const prepared=await (await request()).json();
  const path=ledger+'/staging/owner/'+upload+'/'+prepared.batch+'-0';
  expect(prepared.targets).toEqual([{path,token:'ticket'}]);
  expect(mocks.rpc).not.toHaveBeenCalled();
  expect((await request(prepared.batch)).status).toBe(200);
  expect(mocks.download).toHaveBeenCalledWith(path);
  expect(mocks.remove).toHaveBeenCalledWith([path]);
  expect(mocks.rpc).toHaveBeenCalledWith('web_intake',expect.objectContaining({
    p_actor:'owner',p_ledger:ledger,p_upload:upload,
    p_files:[expect.objectContaining({kind:'document',mime:'application/pdf',size:4,
      path:expect.stringMatching(new RegExp('^'+ledger+'/inbox/owner-'+upload+'-0-[a-f0-9]{64}[.]pdf$'))})],
  }));
});
it('rejects unrelated ledgers, path traversal and mismatched staging objects',async()=>{
  mocks.membership.mockResolvedValueOnce({error:true});
  expect((await request()).status).toBe(403);
  expect(mocks.sign).not.toHaveBeenCalled();
  expect((await request('../other')).status).toBe(400);
  mocks.info.mockResolvedValueOnce({data:{size:5}});
  expect((await request(randomUUID())).status).toBe(400);
  expect(mocks.download).not.toHaveBeenCalled();
  expect(mocks.rpc).not.toHaveBeenCalled();
});
