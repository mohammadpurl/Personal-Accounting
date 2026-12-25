import {afterEach,expect,it,vi} from 'vitest';
import {GET,PUT,DELETE} from '@/app/api/project-ai/route';
import {projectClient,sealProjectKey} from '@/server/project-ai';
import type {BillingProfile} from '@/lib/ai/models';

const {dbRpc,mode,verify,user}=vi.hoisted(()=>({
  dbRpc:vi.fn(),mode:vi.fn(),verify:vi.fn(),user:vi.fn()
}));
vi.mock('@/server/db',()=>({serverDb:{rpc:dbRpc}}));
vi.mock('@supabase/supabase-js',()=>({createClient:()=>({auth:{getUser:user},rpc:mode})}));
vi.mock('openai',()=>({default:class {
  models={retrieve:verify};
  apiKey:string;
  constructor(opts:{apiKey?:string}){this.apiKey=opts.apiKey??'platform'}
}}));
const ledger=crypto.randomUUID(),owner=crypto.randomUUID(),model='custom-model',token='sk-'+'x'.repeat(40);
const secret='c'.repeat(64);
const request=(method:string,body?:unknown)=>{
  const json=JSON.stringify(body);
  return new Request('https://test.invalid/api/project-ai?ledger='+ledger,{method,body:json,headers:{
    Authorization:'Bearer fixture','Content-Type':'application/json','Content-Length':String(json?.length??0),
  }});
};
function setup(){
  vi.stubEnv('PROJECT_AI_CREDENTIAL_KEY',secret);
  vi.stubEnv('OPENAI_API_KEY','platform');
  vi.stubEnv('SUPABASE_URL','https://db.invalid');
  vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL','https://db.invalid');
  user.mockResolvedValue({data:{user:{id:owner}}});
  mode.mockResolvedValue({data:false});
  verify.mockResolvedValue({id:model});
}
afterEach(()=>{vi.unstubAllEnvs();vi.resetAllMocks()});

it('validates model access only for owners, seals the key and never echoes it',async()=>{
  setup();
  mode.mockResolvedValueOnce({error:{}});
  expect((await PUT(request('PUT',{model,token}))).status).toBe(403);
  expect((await PUT(request('PUT',{model:token,token}))).status).toBe(400);
  expect(verify).not.toHaveBeenCalled();
  verify.mockRejectedValueOnce(Error(token));
  const invalid=await PUT(request('PUT',{model,token}));
  expect(invalid.status).toBe(422);
  expect(await invalid.text()).not.toContain(token);
  expect(dbRpc).not.toHaveBeenCalled();
  const result=await PUT(request('PUT',{model,token}));
  expect(result.status).toBe(200);
  expect(await result.text()).not.toContain(token);
  const [fn,args]=dbRpc.mock.calls[0];
  expect(fn).toBe('configure_project_model');
  expect(args).toMatchObject({p_ledger:ledger,p_actor:owner,p_model:model});
  expect(args.p_credential).not.toContain(token);
  dbRpc.mockResolvedValueOnce({billing:'personal',model,owner,credential:args.p_credential});
  const body=await (await GET(request('GET'))).json();
  expect(body).toEqual({configured:true,model,billing:'personal',invalid:false});
  await DELETE(request('DELETE'));
  expect(dbRpc).toHaveBeenLastCalledWith(fn,{p_actor:owner,p_ledger:ledger,p_model:null,p_credential:null});
});

it('never pays with the platform key on a missing, mismatched or damaged project credential',()=>{
  setup();
  const credential=sealProjectKey(Buffer.from(secret,'hex'),ledger,owner,model,token);
  const profile:BillingProfile={billing:'personal',credential,owner,model};
  expect(projectClient(ledger,profile,1000).ai.apiKey).toBe(token);
  expect(projectClient(ledger,profile,1000).model).toBe(model);
  expect(projectClient(ledger,{billing:'platform'},1000).model).toBe('gpt-5.4-mini');
  expect(()=>projectClient(crypto.randomUUID(),profile,1000)).toThrow();
  expect(()=>projectClient(ledger,{...profile,credential:null},1000)).toThrow();
  expect(()=>projectClient(ledger,{...profile,model:'other'},1000)).toThrow();
  expect(()=>projectClient(ledger,{...profile,owner:'other'},1000)).toThrow();
  vi.stubEnv('PROJECT_AI_CREDENTIAL_KEY','');
  expect(()=>projectClient(ledger,profile,1000)).toThrow();
});
