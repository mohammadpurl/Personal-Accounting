import {it,expect,vi,afterEach} from 'vitest';
import {POST} from '../src/app/api/report-explanation/route';
const {session,answer,create}=vi.hoisted(()=>({session:vi.fn(),answer:vi.fn(),create:vi.fn()}));
const {mode,metric}=vi.hoisted(()=>({mode:vi.fn().mockResolvedValue({data:true}),metric:vi.fn()}));
vi.mock('@/server/db',()=>({serverDb:{rpc:(fn:string,args:unknown)=>fn==='project_model_profile'?{billing:'platform'}:metric(fn,args)}}));
vi.mock('@supabase/supabase-js',()=>({createClient:()=>({auth:{getUser:session},rpc:mode})}));
vi.mock('@/lib/report-question',()=>({askReport:answer}));
vi.mock('openai',()=>({default:class {responses={create}}}));
afterEach(()=>{vi.unstubAllEnvs();vi.unstubAllGlobals();vi.clearAllMocks()});
const request=()=>new Request('http://localhost/api/report-explanation',{method:'POST',
  headers:{Authorization:'Bearer fixture'},body:JSON.stringify({ledger:'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',query:'گزارش'})});
it('streams provider deltas and checks the report again before serving a cached explanation',async()=>{
  vi.stubEnv('REPORT_AI_MODEL','fixture');
  vi.stubEnv('OPENAI_API_KEY','fixture');
  vi.stubEnv('UPSTASH_REDIS_REST_URL','https://cache.invalid');
  vi.stubEnv('UPSTASH_REDIS_REST_TOKEN','fixture');
  const cache=vi.fn().mockResolvedValueOnce(Response.json({result:null})).mockResolvedValueOnce(Response.json({result:'OK'}))
    .mockResolvedValueOnce(Response.json({result:'یک دو'}));
  vi.stubGlobal('fetch',cache);
  session.mockResolvedValue({data:{user:{id:'fixture'}}});
  answer.mockResolvedValue({text:'report'});
  create.mockImplementation(async function*(){
    yield {type:'response.output_text.delta',delta:'یک '};
    yield {type:'response.output_text.delta',delta:'دو'};
    yield {type:'response.completed',response:{usage:{input_tokens:5,output_tokens:4}}};
  });
  const reader=(await POST(request())).body!.pipeThrough(new TextDecoderStream()).getReader();
  expect((await reader.read()).value).toBe('یک ');
  expect((await reader.read()).value).toBe('دو');
  expect((await reader.read()).done).toBe(true);
  expect(await (await POST(request())).text()).toBe('یک دو');
  expect(create).toHaveBeenCalledTimes(1);
  expect(answer).toHaveBeenCalledTimes(2);
  answer.mockResolvedValue({error:true,text:'denied'});
  expect((await POST(request())).status).toBe(422);
  expect(cache).toHaveBeenCalledTimes(3);
  expect(metric).toHaveBeenCalledTimes(1);
  expect(metric).toHaveBeenCalledWith('record_ai_attempt',expect.objectContaining({p_event:expect.objectContaining({input:5,output:4,ok:true})}));
  mode.mockResolvedValueOnce({data:false});
  expect((await POST(request())).status).toBe(403);
  expect(cache).toHaveBeenCalledTimes(3);
  expect(create).toHaveBeenCalledTimes(1);
});
