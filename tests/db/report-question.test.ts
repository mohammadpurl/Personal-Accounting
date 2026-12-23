import {readFileSync} from 'node:fs';
import {randomUUID} from 'node:crypto';
import {it,expect,vi} from 'vitest';
import {asService,asUser,freshDb,one,rows} from './harness';
import {askReport} from '../../src/lib/report-question';
import {handleDossier,type Dossier} from '../../src/lib/dossier';

it('isolates live report reads and evidence by ledger, owner, identity and current permissions',async()=>{
  const db=await freshDb();
  try{
    const owners=[randomUUID(),randomUUID()];
    const projects=[];
    for(const [index,user] of owners.entries()){
      await db.query('insert into auth.users(id) values ($1)',[user]);
      const {id}=await asUser(db,user,()=>one<{id:string}>(db,"select open_general_project($1,array['اسکلت','طراحی']) id",['Site '+index]));
      const {stage}=await one<{stage:string}>(db,"select id stage from stages where ledger_id=$1 and name='اسکلت'",[id]);
      const {person}=await one<{person:string}>(db,"insert into people(workspace_id,kind,full_name) select workspace_id,'supplier','احمد' from ledgers where id=$1 returning id person",[id]);
      await db.query("insert into user_identities(user_id,channel,external_user_id,phone,default_ledger_id) values ($1,'telegram',$2,$3,$4)",[user,String(71+index),'+98912000000'+index,id]);
      await db.query("insert into obligations(ledger_id,person_id,stage_id,occurred_on,amount_rial,kind) values ($1,$2,$3,today_tehran(),$4,'work')",[id,person,stage,index?999:115000000]);
      await db.query("insert into stage_budgets(ledger_id,stage_id,budget_rial) values ($1,$2,100000000)",[id,stage]);
      projects.push({id,person,stage});
    }
    const [a,b]=projects;
    await db.query("insert into stage_budgets(ledger_id,stage_id,budget_rial) select $1,id,123 from stages where ledger_id=$2 and name='طراحی'",[b.id,a.id]);
    await db.query(`insert into cheques(ledger_id,person_id,direction,amount_rial,due_date,status,voided_at,description,payee_name)
      values ($1,$2,'received',7,today_tehran()+7,'pending',null,'sale','Example'),($1,$2,'received',8,today_tehran()+8,'pending',null,'sale','Example'),
      ($1,$2,'received',9,today_tehran(),'cancelled',null,'sale','Example'),($1,$2,'received',10,today_tehran(),'pending',now(),'sale','Example')`,[a.id,a.person]);
    const {ib}=await one<{ib:string}>(db,"insert into inbox_items(ledger_id,channel,sender_user_id,status) values($1,'bale',$2,'ready') returning id ib",[a.id,owners[0]]);
    for(const [i,material] of ['سیمان','سيمان','سیمان'].entries()){
      await db.query("insert into drafts(ledger_id,inbox_item_id,ord,kind,status,fields) values($1,$2,$3,'daily_note',$4,$5)",
        [a.id,ib,i,i===2?'pending':'accepted',JSON.stringify({material,measure:'کیلو',quantity:i===2?'999':'2.5'})]);
    }
    const state=()=>one(db,`select (select count(*) from transactions) tx,(select count(*) from project_tasks) tasks,
      (select count(*) from drafts where status='accepted') accepted,(select count(*) from jobs) jobs,
      (select count(*) from inbox_items where status='confirmed') confirmed`);
    const before=await state();
    const web=(user:string,id:string)=>(req:object)=>asUser(db,user,async()=>
      (await one<{v:Dossier}>(db,'select dossier($1,$2) v',[id,JSON.stringify(req)])).v);
    const bot=(chat:string)=>(req:object)=>asService(db,async()=>
      (await one<{v:Dossier}>(db,"select bot_dossier('telegram',$1,$2) v",[chat,JSON.stringify(req)])).v);
    const source=(user:string,id:string,topic:string,key:string)=>asUser(db,user,()=>
      rows(db,'select * from report_sources($1,$2,$3)',[id,topic,key]));
    const ask=web(owners[0],a.id);
    const q='هزینه اسکلت';
    const answer=await askReport(q,ask);
    expect(answer.text).toContain('۱۵٬۰۰۰٬۰۰۰ ریال');
    expect((await askReport('هزینه طراحی',ask)).text).toContain('بودجه تعیین نشده');
    expect((await askReport(q,web(owners[1],b.id))).text).toContain('۹۹۹ ریال');
    expect((await askReport(q,web(owners[1],a.id))).error).toBe(true);
    expect((await askReport(q,bot('72'))).text).not.toContain('۱۱۵٬۰۰۰٬۰۰۰');
    expect((await askReport(q,bot('73'))).error).toBe(true);
    expect((await askReport('چک',ask)).rows).toHaveLength(1);
    expect((await askReport('موجودی سیمان',ask)).text).toContain('۵.۰\u2069 کیلو');
    expect(await source(owners[0],a.id,'stock','سیمان')).toHaveLength(2);
    expect(await source(owners[0],a.id,'progress',a.stage)).toMatchObject([{amount:'115000000'}]);
    expect(await source(owners[0],a.id,'balances',a.person)).toMatchObject([{amount:'115000000'}]);
    expect(await source(owners[0],a.id,'progress',b.stage)).toEqual([]);
    await expect(source(owners[1],a.id,'progress',a.stage)).rejects.toThrow(/owner/);
    await expect(ask({action:'report',topic:'toggle'})).rejects.toThrow(/invalid topic/);
    for(const question of [q,'چک','موجودی سیمان','مانده حساب احمد','بدهی علی را پرداخت کن']){
      const send=vi.fn();
      await handleDossier('/ask '+question,bot('71'),send);
      expect(send.mock.calls[0][0]).toContain((await askReport(question,ask)).text);
    }
    expect(await state()).toEqual(before);
    await db.query("insert into obligations(ledger_id,person_id,stage_id,occurred_on,amount_rial,kind) select $1,$2,$3,today_tehran(),1,'work' from generate_series(1,21)",[a.id,a.person,a.stage]);
    const page=(offset:number)=>asUser(db,owners[0],()=>rows<{id:string}>(db,"select id from report_sources($1,'progress',$2,$3)",[a.id,a.stage,offset]));
    const first=await page(0),next=await page(20);
    expect(first).toHaveLength(21);
    expect(next).toHaveLength(2);
    expect(first[20]).toEqual(next[0]);
    await db.query("insert into memberships(ledger_id,user_id,role) values ($1,$2,'accountant')",[a.id,owners[1]]);
    expect((await askReport(q,web(owners[1],a.id))).error).toBe(true);
    await expect(source(owners[1],a.id,'balances',a.person)).rejects.toThrow(/owner/);
    await asUser(db,owners[0],()=>db.query("select open_general_project('Other',array['اسکلت'])"));
    await db.query("update ledgers set archived_at=now() where id=$1",[a.id]);
    expect((await askReport(q,bot('71'))).error).toBe(true);
    expect((await askReport(q,ask)).error).toBe(true);
    await expect(source(owners[0],a.id,'stock','سیمان')).rejects.toThrow(/owner/);
    // Exercise the documented rollback against the original definitions and grants.
    function previous(file:string,name:string){
      const sql=readFileSync('supabase/migrations/'+file+'.sql','utf8');
      const start=sql.indexOf('create function public.'+name+'(');
      const end=sql.indexOf('end $$;',start);
      if(start<0||end<0)throw Error('missing original function');
      return sql.slice(start,end+7).replace('create function','create or replace function');
    }
    await db.exec('begin;'+previous('20261110091300_operations','project_work')+
      previous('20261110090900_dossiers','bot_dossier')+
      'drop function report_sources(uuid,text,text,integer); drop function project_report(uuid,text); drop view report_materials; commit;');
    expect((await web(owners[1],b.id)({action:'report'})).work?.progress).toHaveLength(2);
    expect((await bot('72')({action:'report'})).project).toBe('Site 1');
  }finally{await db.close()}
},60000);
