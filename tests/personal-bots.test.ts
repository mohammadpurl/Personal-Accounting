import { it,expect,vi } from 'vitest';
import { randomBytes, randomUUID } from 'node:crypto';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { BotApi, TgUpdate } from '../src/lib/bots/tgapi';
import { seal, openBot, digest, verifyBot, type PersonalBot } from '../src/server/personal-bots';
import { personalUpdate } from '../src/server/personal-telegram';

const fake='12345678:'+randomBytes(23).toString('base64url');
const key=randomBytes(32);
const context={user_id:randomUUID(),ledger_id:randomUUID(),bot_id:'12345678',revision:randomUUID()};

it('offers continuation after every part and only finishes from the paired private chat',async()=>{
  const bot:PersonalBot={...context,credential:'',chat_id:'3',username:'testbot',updated_at:'',next_update:0};
  const version=randomUUID();
  const rpc=vi.fn(async()=>({data:{version,count:2,files:1,project:'A'},error:null}));
  const db={rpc} as unknown as SupabaseClient;
  const send=vi.fn<BotApi['send']>().mockResolvedValue(undefined);
  const api:BotApi={getUpdates:vi.fn(),send,download:vi.fn()};
  const chat={id:3,type:'private'};
  await personalUpdate(db,bot,api,{update_id:1,message:{message_id:2,chat,from:{id:3},text:'same subject'}});
  expect(send.mock.calls[0][1]).toContain('مورد دیگری');
  const buttons=(send.mock.calls[0][2] as {inline_keyboard:{callback_data:string}[][]}).inline_keyboard.flat();
  expect(buttons.map(b=>b.callback_data)).toEqual(['more','finish','undo','discard'].map(a=>'topic:'+a+':'+version));
  expect(buttons.every(b=>b.callback_data.length<=64)).toBe(true);
  const click=(id:number)=>personalUpdate(db,bot,api,{update_id:2,callback_query:{
    id:'cb',from:{id},data:'topic:finish:'+version,message:{chat,message_id:3,from:{id:Number(bot.bot_id)}},
  }});
  await click(4);
  expect(rpc).toHaveBeenCalledOnce();
  await click(3);
  expect(rpc).toHaveBeenLastCalledWith('telegram_topic',{p_revision:context.revision,p_chat:'3',p_request:{action:'finish',version}});
});

it('binds encrypted credentials to the account, bot, ledger and revision',()=>{
  const credential=seal(fake,key,context);
  expect(credential).not.toContain(fake);
  expect(seal(fake,key,context)).not.toBe(credential);
  expect(openBot({...context,credential},key)).toBe(fake);
  for(const k of Object.keys(context)){
    expect(()=>openBot({...context,credential,[k]:randomUUID()},key)).toThrow();
  }
  expect(()=>openBot({...context,credential},randomBytes(32))).toThrow();
});

it('checks identity and detects an active webhook without changing it',async()=>{
  const request=vi.fn(async (_token:string,method:string)=>Response.json({ok:true,result:
    method==='getMe'?{is_bot:true,id:12345678,username:'testbot'}:{url:'https://example.invalid'}}));
  expect(await verifyBot(fake,request)).toEqual({bot_id:'12345678',username:'testbot',webhook:true});
  expect(request.mock.calls.map(x=>x[1])).toEqual(['getMe','getWebhookInfo']);
  expect(await verifyBot(fake,async()=>new Response(null,{status:401}))).toBeNull();
});

it('ignores unrelated messages, pairs a private chat and uses the account revision for intake',async()=>{
  const bot:PersonalBot={...context,credential:'',chat_id:null,username:'testbot',updated_at:'',next_update:0};
  const rpc=vi.fn(async()=>({data:{},error:null}));
  const db={rpc} as unknown as SupabaseClient;
  const api:BotApi={getUpdates:vi.fn(),send:vi.fn(async()=>undefined),download:vi.fn()};
  const challenge='a'.repeat(32);
  const deliver=(id:number,text:string,type='private')=>{
    const update:TgUpdate={update_id:1,message:{text,message_id:2,chat:{type,id},from:{id}}};
    return personalUpdate(db,bot,api,update);
  };
  await deliver(3,'hello');
  await deliver(3,'/start '+challenge,'group');
  expect(rpc).not.toHaveBeenCalled();
  await deliver(3,'/start '+challenge);
  expect(rpc).toHaveBeenCalledWith('personal_bot_action',{p_revision:context.revision,p_chat:'3',p_request:{action:'pair',hash:digest(challenge)}});
  await deliver(4,'/report');
  await deliver(4,'hello');
  expect(rpc).toHaveBeenCalledOnce();
  await deliver(3,'hello');
  expect(rpc).toHaveBeenLastCalledWith('telegram_topic',{p_revision:context.revision,p_chat:'3',p_request:expect.objectContaining({action:'append',text:'hello'})});
});

it('routes a private /ask reply only to the paired read path', async()=>{
  const bot:PersonalBot={...context,credential:'',chat_id:'3',username:'testbot',updated_at:'',next_update:0};
  const rpc=vi.fn(async()=>({data:{project:'A',people:[],work:{today:'2026-03-21',topic:'notice'}},error:null}));
  const api:BotApi={getUpdates:vi.fn(),send:vi.fn(async()=>undefined),download:vi.fn()};
  for(const id of [4,3]){
    await personalUpdate({rpc} as unknown as SupabaseClient,bot,api,{update_id:5,message:{
      message_id:6,chat:{type:'private',id},from:{id},text:'/ASK بدهی علی را پرداخت کن',
      reply_to_message:{message_id:4,chat:{type:'private',id},from:{id:Number(context.bot_id)},text:'اصلاح پیش‌نویس'}
    }});
  }
  expect(rpc).toHaveBeenCalledOnce();
  expect(rpc).toHaveBeenCalledWith('personal_bot_action',{p_revision:bot.revision,p_chat:'3',p_request:{action:'report',topic:'notice'}});
  expect(api.send).toHaveBeenCalledWith('3',expect.stringContaining('پرداختی ثبت نشده'));
});
