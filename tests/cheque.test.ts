import {it,expect,vi} from 'vitest';
import {randomUUID} from 'node:crypto';
import type {SupabaseClient} from '@supabase/supabase-js';
import {chequeText,parseChequeReply,parseChequeDay,chequeQuestions} from '../src/lib/cheque';
import {approvable} from '../src/lib/review-text';
import {reviewUpdate,deliverReview} from '../src/server/private-review';
import type {PersonalBot} from '../src/server/personal-bots';
import type {BotApi,TgMessage} from '../src/lib/bots/tgapi';

const bot={chat_id:'42',bot_id:'88',revision:randomUUID()} as PersonalBot;
const person=randomUUID(),account=randomUUID();
const fields={person_id:person,account_id:account,amount_rial:'4200000',direction:'issued',due_date:'2027-01-01',description:'خرید قطعات'};
const card={id:randomUUID(),kind:'cheque',fields,guess_reason:{}};
const item={id:randomUUID(),channel:'telegram',date:'',revision:'123456789abc',status:'ready',cards:[card],files:[]};
const d={items:[item],project:'تست',message:'11',people:[{name:'آرش',id:person}],accounts:[{name:'بانک',id:account}],entries:[],stages:[]};

it('round trips Jalali dates, preserves the two parties and blocks missing information',()=>{
  expect(parseChequeReply(chequeText(card,d),d)).toMatchObject(fields);
  expect(parseChequeDay('۱۴۰۵/۱۲/۳۱')).toBe('');
  expect(approvable(item,d)).toBe(true);
  for(const key of ['description','person_id','amount_rial','due_date','account_id']){
    expect(approvable({...item,cards:[{...card,fields:{...fields,[key]:' '}}]},d)).toBe(false);
  }
  const received={...card,fields:{...fields,direction:'received',account_id:'',payee_name:'شرکت الف'}};
  expect(parseChequeReply(chequeText(received,d),d)).toMatchObject({person_id:person,payee_name:'شرکت الف',account_id:null});
  expect(approvable({...item,cards:[received]},d)).toBe(true);
  expect(chequeQuestions({...received,fields:{...received.fields,payee_name:''}},d)).toContain('در وجه چه کسی است؟');
});

it('asks for missing fields in Telegram, rejects a bad answer, then updates the same draft without posting',async()=>{
  const partial={...d,items:[{...item,cards:[{...card,fields:{...fields,description:'',due_date:'',person_id:''}}]}]};
  const rpc=vi.fn(async(_fn:string,args:{p_request:{action:string}})=>({data:args.p_request.action==='cheque'?d:partial,error:null}));
  const db={rpc} as unknown as SupabaseClient;
  const send=vi.fn<BotApi['send']>().mockResolvedValue(undefined);
  const api={send,getUpdates:vi.fn(),download:vi.fn()};
  await deliverReview(db,bot,api);
  const first=send.mock.calls.map(x=>x[1]).join(' ');
  for(const question of ['در وجه چه کسی','تاریخ سررسید','بابت چه موضوعی'])expect(first).toContain(question);
  expect(JSON.stringify(send.mock.calls)).not.toContain('approve:');
  const prompt=send.mock.calls.at(-1)![1];
  const reply: TgMessage={message_id:25,from:{id:88},chat:{type:'private',id:42},text:prompt};
  const respond=(text:string)=>reviewUpdate(db,bot,api,{update_id:1,message:{...reply,from:{id:42},reply_to_message:reply,text}});
  await respond('بدون بابت');
  expect(rpc.mock.calls.some(x=>x[1].p_request.action==='cheque')).toBe(false);
  await respond(chequeText(card,d));
  expect(rpc).toHaveBeenLastCalledWith('private_review',{p_revision:bot.revision,p_chat:'42',p_request:{
    action:'cheque',id:item.id,revision:item.revision,fields:{...fields,payee_name:null},
  }});
  expect(JSON.stringify(send.mock.calls.at(-1))).toContain('approve:');
});
