import {expect,it} from 'vitest';
import {asService,asUser,freshDb,one} from './harness';
import {randomUUID} from 'node:crypto';

it('isolates the Telegram owner, consumes a pairing link once, and routes private messages exactly once',async()=>{
  const db=await freshDb();
  try{
    const owner=randomUUID(), other=randomUUID(), rev=randomUUID();
    await db.query('insert into auth.users(id) values ($1),($2)',[owner,other]);
    const ledger=await asUser(db,owner,async()=>{
      const general=await one<{id:string}>(db,"select open_general_project('Design',array['Brief','Delivery']) id");
      expect((await db.query("select name from stages where ledger_id=$1 order by ord",[general.id])).rows)
        .toEqual([{name:'Brief'},{name:'Delivery'}]);
      await expect(db.query('select credential from personal_bots')).rejects.toThrow(/permission/);
      await expect(db.query("select personal_bot_action($1,'42','{}')",[rev])).rejects.toThrow(/permission/);
      return (await one<{id:string}>(db,"select create_project(create_workspace('test'),'A') id")).id;
    });
    await asService(db,async()=>{
      const add=(user:string)=>db.query("insert into personal_bots(user_id,ledger_id,bot_id,username,revision,credential,pairing_hash) values ($1,$2,'12345','mybot',$3,'encrypted','hash')",[user,ledger,rev]);
      const call=(chat:string,action:string,data={})=>one<{v:{duplicate?:boolean;project?:string}}>(db,'select personal_bot_action($1,$2,$3) v',[rev,chat,JSON.stringify({action,...data})]);
      await expect(add(other)).rejects.toThrow(/owner/);
      await add(owner);
      await expect(call('42','pair',{hash:'wrong'})).rejects.toThrow(/pairing/);
      await call('42','pair',{hash:'hash'});
      await expect(call('77','pair',{hash:'hash'})).rejects.toThrow(/pairing/);
      await expect(call('77','queue')).rejects.toThrow(/not paired/);
      expect((await call('42','queue')).v.project).toBe('A');
      const data={message:'12',files:[{kind:'voice',mime:'audio/ogg',hash:'a'.repeat(64),path:ledger+'/inbox/'+rev+'-12.ogg',size:10}]};
      await call('42','intake',data);
      expect((await call('42','intake',data)).v.duplicate).toBe(true);
      expect(await one(db,'select ledger_id,channel,chat_id from inbox_items')).toEqual({ledger_id:ledger,channel:'telegram',chat_id:null});
      expect(await one(db,'select kind from jobs')).toEqual({kind:'transcribe'});
      const job=await one<{id:number;lease:string}>(db,"select id,lease from claim_job(array['transcribe'])");
      await db.query("select defer_ai_job($1,$2)",[job.id,job.lease]);
      expect(await one(db,'select status,attempts from jobs')).toEqual({status:'pending',attempts:0});
      const review=(action:string,args={},chat='42')=>one<{v:{items:{id:string;revision:string}[];message:string}}>(db,
        'select private_review($1,$2,$3) v',[rev,chat,JSON.stringify({action,...args})]);
      await expect(review('next',{},'99')).rejects.toThrow();
      expect((await review('next')).v).toBeNull();
      await db.query("update media set transcript='hello'");
      const first=(await review('next')).v;
      expect(first.message).toBe('12');
      const id=first.items[0].id;
      await review('spoken',{id});
      expect((await review('next')).v).toBeNull();
      const account_id=(await one<{id:string}>(db,"insert into accounts(ledger_id,kind,name) values($1,'bank','A') returning id",[ledger])).id;
      const person_id=(await one<{id:string}>(db,"insert into people(workspace_id,kind,full_name) select workspace_id,'contractor','Ali' from ledgers where id=$1 returning id",[ledger])).id;
      await db.query("insert into drafts(inbox_item_id,ledger_id,ord,kind,fields) values($1,$2,0,'payment','{}')",[id,ledger]);
      await db.query("update inbox_items set status='ready' where id=$1",[id]);
      const original=(await review('next')).v.items[0];
      await review('sent',{id});
      const fields={account_id,person_id,amount_rial:'450000',description:'test',occurred_on:'2026-12-01'};
      const changed=(await review('edit',{...original,fields})).v.items[0];
      await expect(review('approve',{...original,people:[person_id]})).rejects.toThrow();
      const held=(await review('hold',changed)).v.items[0];
      expect((await one(db,'select count(*)::int n from transactions')).n).toBe(0);
      await review('approve',{...held,people:[person_id]});
      await expect(review('approve',{...held,people:[person_id]})).rejects.toThrow();
      expect(await one(db,'select person_id,account_id,amount_rial::text from transactions')).toEqual({person_id,account_id,amount_rial:'-450000'});
      await db.query('delete from personal_bots where revision=$1',[rev]);
      await expect(call('42','queue')).rejects.toThrow();
    });
  }finally{await db.close()}
});
