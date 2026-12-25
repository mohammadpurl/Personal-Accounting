import {readFileSync} from 'node:fs';
import {expect,it} from 'vitest';
import {asService,asUser,freshDb,one,sha} from './harness';

it('separates manual filing from billable jobs and protects project settings and metrics',async()=>{
  const db=await freshDb();
  try{
    const owner=crypto.randomUUID(),other=crypto.randomUUID();
    await db.query("insert into auth.users(id,email) values ($1,'owner'),($2,'other')",[owner,other]);
    const ledger=await asUser(db,owner,async()=>{
      for(const stages of [null,['Start']]){
        const {id}=await one(db,"select open_manual_project('New',$1) id",[stages]);
        expect(await one(db,'select project_ai($1) enabled',[id])).toEqual({enabled:false});
      }
      const {ws}=await one(db,"select create_workspace('Sample') ws");
      return (await one<{id:string}>(db,"select create_project($1,'Sample','Test') id",[ws])).id;
    });
    const mode=(enabled:boolean)=>one(db,'select project_ai($1,$2) enabled',[ledger,enabled]);
    const intake=(manual:boolean)=>one<{id:string}>(db,
      'select '+(manual?'manual_web_intake':'web_intake')+'($1,$2,$3,null,$4) id',
      [owner,ledger,crypto.randomUUID(),JSON.stringify([{kind:'image',mime:'image/png',size:12,path:ledger+'/inbox/'+crypto.randomUUID()+'.png',hash:sha(3)}])]);
    await asUser(db,other,async()=>{await expect(mode(false)).rejects.toThrow()});
    const job=await asService(db,async()=>{
      await expect(intake(true)).rejects.toThrow('mode changed');
      await intake(false);
      const job=await one(db,"select * from claim_job(array['extract'])");
      const event=JSON.stringify({id:crypto.randomUUID(),ok:true,model:'fixture',images:1,ms:49});
      const log=(lease:unknown)=>db.query('select record_ai_attempt($1,$2,$3)',[event,job.id,lease]);
      await expect(log(crypto.randomUUID())).rejects.toThrow();
      await log(job.lease);await log(job.lease);
      expect(await one(db,'select actor_id,ledger_id,attempt,estimated_usd from ai_attempts')).toEqual({
        actor_id:owner,ledger_id:ledger,attempt:1,estimated_usd:null});
      return job;
    });
    await asUser(db,owner,async()=>{
      await expect(db.query('select * from ai_attempts')).rejects.toThrow();
      expect(await mode(false)).toEqual({enabled:false});
    });
    const {id}=await asService(db,async()=>{
      await expect(db.query("select leased_job($1,$2,'extract')",[job.id,job.lease])).rejects.toThrow();
      const item=await intake(true);
      await intake(false);
      expect(await one(db,"select count(*)::int n from jobs where status in ('pending','running')")).toEqual({n:0});
      expect(await one(db,"select count(*)::int n from inbox_items where status='ready'")).toEqual({n:3});
      return item;
    });
    const create=(kind:string)=>one(db,'select manual_draft($1,$2,$3) draft',[ledger,id,kind]);
    await asUser(db,other,async()=>{await expect(create('receipt')).rejects.toThrow()});
    await asUser(db,owner,async()=>{
      await expect(create('invoice')).rejects.toThrow();
      const {draft}=await create('receipt');
      await expect(create('daily_note')).rejects.toThrow();
      const {account}=await one(db,"insert into accounts(ledger_id,kind,name) values ($1,'bank','Test') returning id account",[ledger]);
      const {person}=await one(db,"insert into people(workspace_id,kind,full_name) select workspace_id,'supplier','Test' from ledgers where id=$1 returning id person",[ledger]);
      const queue=async()=> (await one<{items:{id:string;revision:string;files:{id:string}[]}[]}>(db,
        `select dossier($1,'{"action":"queue"}')->'items' items`,[ledger])).items.find(x=>x.id===id)!;
      const item=await queue();
      const body={id,people:[person],files:{[String(draft)]:[item.files[0].id]},
        edits:{[String(draft)]:{amount_rial:'123456',account_id:account,occurred_on:'2026-12-25'}}};
      await db.query('select edit_proposal($1,$2)',[ledger,JSON.stringify({...body,revision:item.revision,action:'save'})]);
      await db.query('select dossier($1,$2)',[ledger,JSON.stringify({...body,revision:(await queue()).revision,action:'confirm'})]);
      expect(await one(db,'select amount_rial::text amount from transactions where draft_id=$1',[draft])).toEqual({amount:'123456'});
      await mode(true);
    });
    expect(await one(db,'select review_saves from drafts where inbox_item_id=$1',[id])).toEqual({review_saves:1});
    const reports=await db.exec(readFileSync('scripts/usage-report.sql','utf8'));
    expect(reports[0].rows[0]).toMatchObject({unpriced_calls:1,actor_id:owner});
    expect(reports[1].rows).toContainEqual(expect.objectContaining({source:'manual',accepted:1}));
  }finally{await db.close()}
},30000);
