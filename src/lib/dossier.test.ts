import {createHmac} from 'node:crypto';
import {it,expect,vi} from 'vitest';
import {signedWebhook,receiveWhatsApp} from '@/server/whatsapp';
import {handleUpdate,sharedIntake,type Core} from './bots/conversation';
import type {BotApi,TgUpdate} from './bots/tgapi';
import {answerWork,type Dossier} from './dossier';

it('answers from confirmed stage totals and restricts overdue reports',()=>{
  const w={tasks:[{id:'a',due:'2026-01-01',title:'بازدید',person:'a',late:true,done:false},
    {id:'b',due:'2026-01-02',title:'تحویل',person:'b',late:false,done:false}],
    progress:[{name:'اسکلت',pct:20,spent:'1500000'},{name:'خاکبرداری',pct:100,spent:'2500000'}],
    balances:[],due:[],stock:[]};
  expect(answerWork(w,[],'هزینه اسکلت چقدر است؟')).toContain('۱٬۵۰۰٬۰۰۰');
  expect(answerWork(w,[],'هزینه اسکلت چقدر است؟')).not.toContain('خاکبرداری');
  expect(answerWork(w,[],'کارهای عقب افتاده')).not.toContain('تحویل');
});
import type {ServerDb} from '@/server/db';

it('checks signature and ignores unlinked WhatsApp messages before downloading files',async()=>{
  const message=Buffer.from('hello');
  const signature='sha256='+createHmac('sha256','secret').update(message).digest('hex');
  expect(signedWebhook(message,signature,'secret')).toBe(true);
  expect(signedWebhook(Buffer.from('no'),signature,'secret')).toBe(false);
  const rpc=vi.fn().mockResolvedValueOnce(false);
  const db={rpc,putFile:vi.fn(),getFile:vi.fn()} as ServerDb;
  const payload={entry:[{changes:[{value:{metadata:{phone_number_id:'123'},messages:[
    {id:'wamid.x',from:'989121232323',timestamp:'1700000000',type:'text',text:{body:'سلام'}}
  ]}}]}]};
  const conf={phone:'123',token:'t',version:'v1.0'};
  await receiveWhatsApp(db,payload,conf);
  expect(rpc).toHaveBeenCalledTimes(1);
  rpc.mockResolvedValueOnce(true).mockResolvedValueOnce(null).mockResolvedValueOnce('project').mockResolvedValueOnce('id');
  await receiveWhatsApp(db,payload,conf);
  expect(rpc).toHaveBeenLastCalledWith('ingest_message',expect.objectContaining({p_channel:'whatsapp',p_text:'سلام'}));
});

it('keeps commands private, filters shared sources and sends voice and file references to the owner',async()=>{
  const api:BotApi={send:vi.fn(),download:vi.fn(),getUpdates:vi.fn()};
  const data={project:'site',people:[],accounts:[],stages:[],entries:[],items:[
    {id:'12345678',revision:'abcdef123456',date:'2026-01-01',status:'ready',channel:'telegram',files:[{kind:'voice',id:'media',transcript:'متن ویس',duplicate:false}],
      cards:[{id:'d',kind:'daily_note',fields:{person_id:'12345678'},guess_reason:{}}]}
  ]} as Dossier;
  const core:Core={link:vi.fn(),linked:vi.fn(async()=>true),ingest:vi.fn(),dossier:vi.fn(async()=>data)};
  const msg:TgUpdate={update_id:1,message:{message_id:1,chat:{type:'group',id:-5},from:{id:10},text:'/queue'}};
  await handleUpdate(msg,api,core,new Map());
  expect(core.dossier).not.toHaveBeenCalled();
  await sharedIntake(msg,api,core,'-5:10');
  expect(core.ingest).not.toHaveBeenCalled();
  msg.message!.text='گزارش کار';
  await sharedIntake(msg,api,core,'-5:99');
  expect(core.ingest).not.toHaveBeenCalled();
  await sharedIntake(msg,api,core,'-5:10');
  expect(core.ingest).toHaveBeenCalledOnce();
  expect(api.send).not.toHaveBeenCalled();
  msg.message!.chat={type:'private',id:10};
  msg.message!.text='/queue';
  await handleUpdate(msg,api,core,new Map());
  expect(api.send).toHaveBeenCalledWith('10',expect.stringContaining('متن ویس'));
  expect(api.send).toHaveBeenCalledWith('10',expect.stringContaining('/original media'));
  msg.message!.text='/confirm 12345678 abcdef123456 12345678';
  await handleUpdate(msg,api,core,new Map());
  expect(core.dossier).toHaveBeenLastCalledWith('10',expect.objectContaining({action:'confirm',people:['12345678']}));
});
