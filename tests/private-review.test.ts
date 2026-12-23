import {it,expect,vi} from 'vitest';
import type {SupabaseClient} from '@supabase/supabase-js';
import {deliverReview,reviewUpdate} from '../src/server/private-review';
import type {PersonalBot} from '../src/server/personal-bots';
import type {BotApi,TgMessage} from '../src/lib/bots/tgapi';
import {approval,approvable,moneyText,parseCorrection} from '../src/lib/review-text';
import {processJob,type Job,type WorkerDeps} from '../src/lib/ai/worker';

const bot={chat_id:'42',bot_id:'7',revision:'rev'} as PersonalBot;
const i={id:'a'.repeat(36),revision:'b'.repeat(12),date:'',channel:'telegram',status:'ready',
  files:[{id:'f',kind:'voice',transcript:'سلام',duplicate:false}],
  cards:[{id:'card',kind:'payment',fields:{amount_rial:'450000',person_id:'p',account_id:'a',occurred_on:'2026-12-18',description:'خرید'},guess_reason:{}}]};
const d={items:[i],message:'88',project:'A',people:[{id:'p',name:'علی'}],accounts:[{id:'a',name:'بانک'}],entries:[],stages:[]};
const mock=()=>{
  const rpc=vi.fn(async()=>({data:d,error:null}));
  const db={rpc} as unknown as SupabaseClient;
  const send=vi.fn<BotApi['send']>().mockResolvedValue(undefined);
  const api={send,answer:vi.fn(async()=>{}),getUpdates:vi.fn(),download:vi.fn()};
  return {db,api,send,rpc};
};
it('requires a second click by the bound owner before removing a draft',async()=>{
  const {db,api,send,rpc}=mock();
  await deliverReview(db,bot,api);
  expect(JSON.stringify(send.mock.calls.at(-1)?.[2])).toContain('حذف پیش‌نویس');
  rpc.mockClear();
  const message:TgMessage={message_id:3,chat:{id:42,type:'private'},from:{id:7}};
  const click=(action:string,actor=42)=>reviewUpdate(db,bot,api,{update_id:3,callback_query:{
    message,from:{id:actor},id:'q',data:action+':'+i.id+':'+i.revision,
  }});
  await click('remove');
  expect(JSON.stringify(send.mock.calls.at(-1)?.[2])).toContain('تأیید حذف');
  await click('keep');
  await click('erase',55);
  expect(rpc).not.toHaveBeenCalled();
  await click('remove');
  await click('erase');
  expect(rpc).toHaveBeenCalledOnce();
  expect(rpc).toHaveBeenCalledWith('telegram_topic',{p_revision:'rev',p_chat:'42',p_request:{action:'reject',id:i.id,revision:i.revision}});
});
it('keeps exact currency and disallows ambiguous people, malformed grouping, duplicates and reversed direction',()=>{
  const text=moneyText(i,d);
  expect(approvable(i,d)).toBe(true);
  expect(parseCorrection(text.replace('هزینه جدید','تسویه بدهی'),i,d)).toMatchObject({amount_rial:'450000',settles:true});
  expect(()=>parseCorrection(text.replace('به حساب','از حساب'),i,d)).toThrow();
  expect(()=>parseCorrection(text.replace('۴۵۰٬۰۰۰','۴۵٬۰۰'),i,d)).toThrow();
  expect(approvable(i,{...d,people:[...d.people,...d.people]})).toBe(false);
  expect(approvable({...i,files:[{...i.files[0],duplicate:true}]},d)).toBe(false);
});
it('offers one explicit approval for clear proposals only, including a project-only voice',()=>{
  const note={...i,cards:[{id:'n',kind:'daily_note',fields:{body:'جلسه فردا برگزار می‌شود'},guess_reason:{}}]};
  expect(approvable(note,d)).toBe(true);
  expect(approval(note)).toEqual({action:'confirm',revision:i.revision,id:i.id,people:['project']});
  expect(approval(i).people).toEqual(['p']);
  expect(approvable({...i,cards:[...i.cards,...i.cards]},d)).toBe(false);
  expect(approvable({...i,cards:[{...i.cards[0],guess_reason:{amount_rial:'نامشخص'}}]},d)).toBe(false);
  expect(approvable({...i,cards:[{...i.cards[0],fields:{...i.cards[0].fields,temporary:true}}]},d)).toBe(false);
  expect(approvable({...i,cards:[{...i.cards[0],fields:{...i.cards[0].fields,person_id:''}}]},d)).toBe(false);
});
it('replies to the original voice and offers an exact copyable preview',async()=>{
  const {db,api,send}=mock();
  await deliverReview(db,bot,api);
  expect(send.mock.calls[0]).toEqual(['42','متن ویس\nسلام',undefined,'88']);
  expect(JSON.stringify(send.mock.calls.at(-1)?.[2])).toContain(JSON.stringify(moneyText(i,d)));
});
it('edits only the bound draft in a reply to this bot, with no confirmation',async()=>{
  const {db,api,rpc,send}=mock();
  const message:TgMessage={message_id:3,chat:{id:42,type:'private'},from:{id:7}};
  const cb={message,from:{id:42},id:'q',data:'edit:'+i.id+':'+i.revision};
  expect(await reviewUpdate(db,bot,api,{update_id:2,callback_query:{...cb,from:{id:43}}})).toBe(false);
  expect(rpc).not.toHaveBeenCalled();
  await reviewUpdate(db,bot,api,{update_id:3,callback_query:cb});
  expect(send.mock.calls[0][1]).toBe(moneyText(i,d));
  await reviewUpdate(db,bot,api,{update_id:4,message:{...message,from:{id:42},text:moneyText(i,d).replace('۴۵۰٬۰۰۰','۵۰۰۰۰۰'),
    reply_to_message:{...message,text:send.mock.calls[1][1]}}});
  expect(rpc).toHaveBeenLastCalledWith('private_review',expect.objectContaining({p_request:expect.objectContaining({action:'edit',fields:expect.objectContaining({amount_rial:'500000'})})}));
});
it('passes Word files to the model and defers billing failures',async()=>{
  const post=vi.fn(async()=>{});
  const extract=vi.fn(async()=>{throw Object.assign(Error('limit'),{status:429,code:'credit_balance_exhausted'})});
  const job={job:{kind:'extract',id:1,lease:'lease'},inbox:{text:''},media:[{kind:'document',mime:'application/vnd.openxmlformats-officedocument.wordprocessingml.document',storage_path:'x.docx'}]} as Job;
  await processJob(job,{file:async()=>({bytes:new Uint8Array([1]),mime:''}),post,extract} as unknown as WorkerDeps);
  expect(extract).toHaveBeenCalledWith(expect.objectContaining({documents:[expect.objectContaining({filename:'file-0.docx'})]}));
  expect(post).toHaveBeenCalledWith('fail',expect.objectContaining({error:'provider_quota',permanent:false}));
});
it('asks who the payee is with buttons: similar people and «new person», each one RPC and never approving by itself',async()=>{
  const unknown={...i,cards:[{...i.cards[0],fields:{amount_rial:'900000',account_id:'a',occurred_on:'2026-12-18',description:'رسید',new_person_name:'علی کریمی'},guess_reason:{person_id:'نیست'}}]};
  const dd={...d,items:[unknown],people:[{id:'a1234567-0000',name:'علی رضایی'},{id:'b1234567-0000',name:'حسن'}]};
  const rpc=vi.fn(async()=>({data:dd,error:null}));
  const db={rpc} as unknown as SupabaseClient;
  const send=vi.fn<BotApi['send']>().mockResolvedValue(undefined);
  const api={send,answer:vi.fn(async()=>{}),getUpdates:vi.fn(),download:vi.fn()};
  await deliverReview(db,bot,api);
  const rows=(send.mock.calls.at(-1)?.[2] as {inline_keyboard:{text:string;callback_data?:string}[][]}).inline_keyboard;
  expect(rows[0]).toEqual([{text:'علی رضایی',callback_data:'pick:'+unknown.id+':'+unknown.revision+':a1234567'}]);
  expect(rows[1][0].text).toBe('شخص جدید: علی کریمی');
  expect(rows.flat().every(b=>!b.callback_data||b.callback_data.length<=64)).toBe(true);
  expect(rows.flat().some(b=>b.callback_data?.startsWith('approve'))).toBe(false);
  const message:TgMessage={message_id:3,chat:{id:42,type:'private'},from:{id:7}};
  rpc.mockClear();
  await reviewUpdate(db,bot,api,{update_id:5,callback_query:{message,from:{id:42},id:'q',data:'new:'+unknown.id+':'+unknown.revision}});
  expect(rpc).toHaveBeenCalledWith('private_review',expect.objectContaining({p_request:expect.objectContaining({action:'person',create:true})}));
  await reviewUpdate(db,bot,api,{update_id:6,callback_query:{message,from:{id:42},id:'q',data:'pick:'+unknown.id+':'+unknown.revision+':a1234567'}});
  expect(rpc).toHaveBeenCalledWith('private_review',expect.objectContaining({p_request:expect.objectContaining({action:'person',person_id:'a1234567-0000'})}));
});
