import {expect,it} from 'vitest';
import type {SupabaseClient} from '@supabase/supabase-js';
import {asUser,asService,freshDb,one} from './harness';
import {personalUpdate} from '../../src/server/personal-telegram';
import {deliverReview} from '../../src/server/private-review';
import type {PersonalBot} from '../../src/server/personal-bots';
import type {BotApi} from '../../src/lib/bots/tgapi';

it('walks manual Telegram replies through the database and files once, with original evidence',async()=>{
  const db=await freshDb();
  try{
    const owner=crypto.randomUUID(),revision=crypto.randomUUID();
    await db.query('insert into auth.users(id) values ($1)',[owner]);
    const ledger=await asUser(db,owner,async()=>{
      const {id}=await one<{id:string}>(db,"select open_manual_project('Test',null) id");
      await db.query("insert into people(workspace_id,kind,full_name) select workspace_id,'supplier','آرمان' from ledgers where id=$1",[id]);
      await db.query("insert into accounts(ledger_id,kind,name) values ($1,'bank','کارگاه')",[id]);
      return id;
    });
    const b={user_id:owner,ledger_id:ledger,bot_id:'71',chat_id:'42',revision} as PersonalBot;
    const chat={type:'private',id:42},from={id:42},bot={id:71};
    const app={rpc:async(name:string,args:{p_request:object;p_revision:string;p_chat:string})=>{
      if(!['telegram_assistant','private_review','telegram_topic'].includes(name))throw Error(name);
      const {data}=await one(db,'select '+name+'($1,$2,$3) data',[args.p_revision,args.p_chat,JSON.stringify(args.p_request)]);
      return {data};
    }} as unknown as SupabaseClient;
    let buttons:{text:string;callback_data?:string}[]=[],prompt='',last='';
    const api={send:async(_chat,text,keys)=>{
      last=text;
      if(typeof keys!=='object')return;
      if('force_reply' in keys)prompt=text;
      else buttons=keys.inline_keyboard.flat();
    }} as BotApi;
    const clickToken=(data:string,actor=42)=>personalUpdate(app,b,api,{update_id:1,callback_query:{
      id:'cb',from:{id:actor},message:{chat,from:bot,message_id:2},data}});
    const click=async(title:string)=>{
      const key=buttons.find(o=>o.text.includes(title))?.callback_data;
      expect(key,last).toBeTruthy();
      expect(Buffer.byteLength(key!)).toBeLessThanOrEqual(64);
      await clickToken(key!);
      return key!;
    };
    const reply=(text:string)=>personalUpdate(app,b,api,{update_id:4,message:{
      message_id:5,chat,from,text,reply_to_message:{chat,from:bot,message_id:3,text:prompt}}});
    const start=async(message:string)=>{
      await db.query("select personal_bot_action($1,'42',$2)",[revision,JSON.stringify({
        action:'intake',message,text:'',files:[{kind:'image',size:100,hash:message[0].repeat(64),mime:'image/jpeg',
          path:ledger+'/inbox/'+revision+'-'+message+'.jpg'}]})]);
      await deliverReview(app,b,api);
      expect(last).toContain('مربوط به چیست');
    };
    await asUser(db,owner,async()=>{await expect(db.query("select telegram_assistant($1,'42','{}')",[revision])).rejects.toThrow()});
    await asService(db,async()=>{
      await db.query("insert into personal_bots(user_id,ledger_id,bot_id,username,revision,credential,pairing_hash) values ($1,$2,'71','mybot',$3,'encrypted','hash')",[owner,ledger,revision]);
      await db.query("select personal_bot_action($1,'42',$2)",[revision,JSON.stringify({action:'pair',hash:'hash'})]);
      await start('11');
      const prev=await click('چک');
      await clickToken(prev);
      expect(last).toContain('/queue');
      await click('دریافتی');
      await click('آرمان');
      await reply('سمیرا');
      await reply('۱۲۳٫۴');
      expect(last).toContain('ریال');
      await reply('۳۵۰٬۰۰۰');
      await click('فعلاً');
      await click('ملت');
      await reply('۱۴۰۵/۱۰/۱۵');
      await reply('خرید لوازم');
      await click('رد شدن');
      expect(last).toContain('سمیرا');
      const approve=buttons.find(o=>o.text.includes('تأیید'))!.callback_data!;
      await clickToken(approve,99);
      expect((await db.query('select id from cheques')).rows).toHaveLength(0);
      await clickToken(approve);
      expect(last).toContain('ثبت اولیه');
      await clickToken(approve);
      expect(last).toContain('/queue');
      expect(await one(db,'select direction,bank,account_id,payee_name,amount_rial::text,due_date::text from cheques')).toEqual({
        direction:'received',bank:'ملت',account_id:null,payee_name:'سمیرا',amount_rial:'350000',due_date:'2027-01-05'});
      expect((await db.query("select * from media_links where target_table='cheques'")).rows).toHaveLength(1);
      await start('22');
      await click('فاکتور خرید');
      await click('آرمان');
      await reply('۰۰۳');
      await reply('۴۰۰۰');
      await reply('گچ | ۲ | ۲۰۰۰ | ۴۰۰۰');
      await click('تأیید و ثبت');
      expect(last).toContain('فاکتور در اسناد');
      expect(await one(db,'select invoice_no,invoice_total_rial::text from documents')).toEqual({invoice_no:'003',invoice_total_rial:'4000'});
      expect((await db.query('select * from transactions')).rows).toHaveLength(0);
      await start('33');
      await click('رسید پرداخت');
      await click('آرمان');
      await reply('۱۲۰۰۰');
      await click('کارگاه');
      await click('ملت');
      await reply('۰۰۲۱');
      await reply('۰۰۳۳');
      await click('روز پیام');
      await click('هزینهٔ جدید');
      await click('تأیید و ثبت');
      expect(last).toBe('ثبت انجام شد.');
      expect(await one(db,'select amount_rial::text,tracking_no from transactions')).toEqual({amount_rial:'-12000',tracking_no:'0033'});
      await start('44');
      await click('رسید دریافت');
      await click('آرمان');
      await reply('۵۰۰۰');
      await click('کارگاه');
      await click('ملت');
      await click('رد شدن');
      await click('رد شدن');
      await click('روز پیام');
      await click('ذخیره برای بررسی');
      expect(last).toContain('ثبت مالی انجام نشد');
      expect(await one(db,"select fields->>'amount_rial' as amount from drafts where kind='receipt' and status='pending'")).toEqual({amount:'5000'});
      expect((await db.query('select * from transactions')).rows).toHaveLength(1);
      await start('55');
      await click('حذف پیش‌نویس');
      await click('تأیید حذف');
      expect(last).toContain('حذف شد');
      expect((await db.query("select id from inbox_items where status='rejected'")).rows).toHaveLength(1);
      expect((await db.query('select id from jobs')).rows).toHaveLength(0);
    });
  }finally{await db.close()}
});
