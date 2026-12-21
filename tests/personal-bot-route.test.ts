import {afterEach,expect,it,vi} from 'vitest';
import {randomBytes,randomUUID} from 'node:crypto';
import {GET,POST,DELETE,PATCH} from '../src/app/api/telegram-bot/route';

const auth=vi.hoisted(()=>vi.fn());
const from=vi.hoisted(()=>vi.fn());
const verify=vi.hoisted(()=>vi.fn());
vi.mock('@supabase/supabase-js',()=>({createClient:()=>({auth:{getUser:auth},from})}));
vi.mock('../src/server/personal-bots',async importOriginal=>({
  ...await importOriginal<typeof import('../src/server/personal-bots')>(),verifyBot:verify,
}));
afterEach(()=>{vi.unstubAllEnvs();vi.clearAllMocks()});

const owner=randomUUID(),ledger=randomUUID();
const token='543210:'+randomBytes(24).toString('base64url');
const request=(method='POST')=>new Request('https://app.invalid/api/telegram-bot',{
  method,headers:{Authorization:'Bearer session','Content-Type':'application/json'},
  body:method==='POST'?JSON.stringify({ledger,token}):undefined,
});
function setup(){
  vi.stubEnv('SUPABASE_URL','https://example.invalid');
  vi.stubEnv('SUPABASE_SECRET_KEY','secret');
  vi.stubEnv('TELEGRAM_CREDENTIAL_KEY',randomBytes(32).toString('hex'));
  auth.mockResolvedValue({data:{user:{id:owner}},error:null});
  const table={
    select:vi.fn().mockReturnThis(),eq:vi.fn().mockReturnThis(),maybeSingle:vi.fn(),single:vi.fn(),insert:vi.fn().mockReturnThis(),
  };
  from.mockReturnValue(table);
  return table;
}

it('requires an authenticated account on every endpoint',async()=>{
  for(const handle of [GET,POST,PATCH,DELETE]){
    const response=await handle(new Request('https://app.invalid/api/telegram-bot'));
    expect(response.status).toBe(401);
  }
  expect(from).not.toHaveBeenCalled();
});

it('checks ownership before Telegram and never replaces existing credentials',async()=>{
  const table=setup();
  table.maybeSingle.mockResolvedValueOnce({data:null}).mockResolvedValueOnce({data:null});
  expect((await POST(request())).status).toBe(403);
  table.maybeSingle.mockResolvedValueOnce({data:{user_id:owner}});
  expect((await POST(request())).status).toBe(409);
  expect(table.insert).not.toHaveBeenCalled();
  expect(verify).not.toHaveBeenCalled();
});

it('sends only the pairing link and safe metadata, never the token, chat or ciphertext',async()=>{
  const table=setup();
  table.maybeSingle.mockResolvedValueOnce({data:null}).mockResolvedValueOnce({data:{ledger_id:ledger}});
  verify.mockResolvedValue({username:'testbot',bot_id:'543210',webhook:false});
  table.single.mockImplementation(()=>({data:{...table.insert.mock.calls[0][0],chat_id:null,updated_at:'now'}}));
  const response=await POST(request());
  expect(response.status).toBe(200);
  const data=await response.json();
  expect(data.linkUrl).toMatch(/^https:\/\/t\.me\/testbot\?start=[\w-]{32}$/);
  const write=table.insert.mock.calls[0][0];
  expect(write.user_id).toBe(owner);
  expect(JSON.stringify(write)).not.toContain(token);
  table.maybeSingle.mockResolvedValueOnce({data:{...write,chat_id:'3333',updated_at:'now'}});
  const status=await GET(request('GET'));
  expect(await status.json()).toEqual({configured:true,bot:{username:'testbot',ledger,linked:true,updatedAt:'now'}});
  expect(table.eq).toHaveBeenCalledWith('user_id',owner);
  expect(JSON.stringify(data)).not.toContain(write.credential);
});
