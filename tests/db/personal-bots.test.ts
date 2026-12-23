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
      await expect(db.query('select * from claim_telegram_poll()')).rejects.toThrow(/permission/);
      await expect(db.query("select personal_bot_action($1,'42','{}')",[rev])).rejects.toThrow(/permission/);
      return (await one<{id:string}>(db,"select create_project(create_workspace('test'),'A') id")).id;
    });
    await asService(db,async()=>{
      const add=(user:string)=>db.query("insert into personal_bots(user_id,ledger_id,bot_id,username,revision,credential,pairing_hash) values ($1,$2,'12345','mybot',$3,'encrypted','hash')",[user,ledger,rev]);
      const call=(chat:string,action:string,data={})=>one<{v:{duplicate?:boolean;project?:string}}>(db,'select personal_bot_action($1,$2,$3) v',[rev,chat,JSON.stringify({action,...data})]);
      await expect(add(other)).rejects.toThrow(/owner/);
      await add(owner);
      const lease=await one(db,'select poll_lease from claim_telegram_poll()');
      expect(lease.poll_lease).toBeTruthy();
      expect((await db.query('select * from claim_telegram_poll()')).rows).toHaveLength(0);
      await db.query("update personal_bots set poll_until=now()-interval '1 second'");
      expect((await one(db,'select poll_lease from claim_telegram_poll()')).poll_lease).not.toBe(lease.poll_lease);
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
      const review=(action:string,args={},chat='42')=>one<{v:{items:{id:string;revision:string;cards:{fields:Record<string,unknown>;guess_reason:Record<string,string>}[]}[];message:string}}>(db,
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
      const data2={message:'13',files:[{kind:'voice',mime:'audio/ogg',hash:'b'.repeat(64),path:ledger+'/inbox/'+rev+'-13.ogg',size:10}]};
      await call('42','intake',data2);
      const id2=(await one<{id:string}>(db,"select id from inbox_items where source_key like '%:13'")).id;
      await db.query("insert into drafts(inbox_item_id,ledger_id,ord,kind,fields,guess_reason) values($1,$2,0,'payment',$3,$4)",
        [id2,ledger,JSON.stringify({account_id,amount_rial:'900000',description:'slip',occurred_on:'2026-12-02',new_person_name:'Karimi'}),JSON.stringify({person_id:'not in list'})]);
      await db.query("update inbox_items set status='ready' where id=$1",[id2]);
      const unknown=(await review('next')).v.items[0];
      await expect(review('person',{...unknown,person_id:randomUUID()})).rejects.toThrow();
      await expect(review('person',{...unknown,revision:'0'.repeat(12),create:true})).rejects.toThrow();
      const named=(await review('person',{...unknown,create:true})).v.items[0];
      expect(named.cards[0].fields.new_person_name).toBeUndefined();
      expect(named.cards[0].guess_reason.person_id).toBeUndefined();
      expect((await db.query("select kind::text from people where full_name='Karimi'")).rows).toEqual([{kind:'other'}]);
      await review('approve',{...named,people:[String(named.cards[0].fields.person_id)]});
      expect((await one(db,"select count(*)::int n from people where full_name='Karimi'")).n).toBe(1);
      expect((await one(db,"select count(*)::int n from transactions where amount_rial=-900000")).n).toBe(1);
      await db.query('delete from personal_bots where revision=$1',[rev]);
      await expect(call('42','queue')).rejects.toThrow();
    });
  }finally{await db.close()}
});
