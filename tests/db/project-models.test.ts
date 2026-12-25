import {expect,it} from 'vitest';
import {asService,asUser,freshDb,one} from './harness';

it('keeps project billing private and stable across job leases, mode changes and removal',async()=>{
  const db=await freshDb();
  try{
    const owner=crypto.randomUUID(),other=crypto.randomUUID();
    await db.query("insert into auth.users(id,email) values ($1,'first'),($2,'second')",[owner,other]);
    const open=()=>asUser(db,owner,async()=>{
      const {id}=await one<{id:string}>(db,"select open_manual_project('Test',array[]::text[]) id");
      await db.query('select project_ai($1,true)',[id]);
      return id;
    });
    const ledger=await open(),second=await open();
    const configure=(actor:string,remove=false)=>db.query('select configure_project_model($1,$2,$3,$4)',
      [actor,ledger,remove?null:'custom-model',remove?null:'X'.repeat(100)]);
    const claim=async(platform:boolean,personal:boolean)=>(await one<{job:{
      inbox:{ledger_id:string};profile:{billing:string;model?:string;credential?:string};job:{status:string;lease:string}
    }}>(db,"select claim_project_ai(array['extract','transcribe'],$1,$2) job",[platform,personal])).job;
    await asUser(db,owner,async()=>{
      await expect(configure(owner)).rejects.toThrow();
      await expect(db.query('select * from project_model_keys')).rejects.toThrow();
      await expect(db.query('select project_model_profile($1)',[ledger])).rejects.toThrow();
      await expect(claim(true,true)).rejects.toThrow();
    });
    await asService(db,async()=>{
      await expect(configure(other)).rejects.toThrow('owner only');
      await configure(owner);
      for(const id of [ledger,second])await db.query("select web_intake($1,$2,$3,'fixture','[]')",[owner,id,crypto.randomUUID()]);
      await expect(configure(owner,true)).rejects.toThrow('queue busy');
      const standard=await claim(true,false);
      expect(standard.inbox.ledger_id).toBe(second);
      expect(standard.profile).toEqual({billing:'platform'});
      expect(await claim(true,false)).toBeNull();
      const personal=await claim(false,true);
      expect(personal.inbox.ledger_id).toBe(ledger);
      expect(personal.profile).toMatchObject({billing:'personal',model:'custom-model',credential:'X'.repeat(100)});
      expect(personal.job.status).toBe('running');
      expect(personal.job.lease).toBeTruthy();
      await expect(configure(owner,true)).rejects.toThrow('queue busy');
    });
    await asUser(db,owner,()=>db.query('select project_ai($1,false)',[ledger]));
    await asService(db,async()=>{
      await configure(owner,true);
      expect(await one(db,'select project_model_profile($1) profile',[ledger])).toEqual({profile:{billing:'platform'}});
    });
  }finally{await db.close()}
});
