import {expect,it} from 'vitest';
import {asUser,freshDb,one} from './harness';
import type {RecordItem} from '../../src/lib/dossier';

it('filters web and Telegram messages before pagination and only restores rejected items in the owner project',async()=>{
  const db=await freshDb();
  try{
    const owner=crypto.randomUUID(),other=crypto.randomUUID();
    await db.query('insert into auth.users(id) values ($1),($2)',[owner,other]);
    const {ledger}=await asUser(db,owner,()=>one(db,"select open_manual_project('A','{}') ledger"));
    const call=async (req:object)=>one<{items:RecordItem[]}>(db,"select dossier($1,$2)->'items' items",[ledger,JSON.stringify(req)]);
    const list=async (filter:object={})=>(await call({action:'messages',...filter})).items;
    await db.query("insert into inbox_items(ledger_id,channel,status,received_at) select $1,'web','ready','2026-12-26' from generate_series(1,21)",[ledger]);
    const {id}=await one(db,"insert into inbox_items(ledger_id,channel,status,text,received_at) values ($1,'telegram','rejected','رسید','2026-12-24 20:30:00+00') returning id",[ledger]);
    await asUser(db,other,async()=>{await expect(list()).rejects.toThrow()});
    await asUser(db,owner,async()=>{
      expect(await list()).toHaveLength(21);
      expect(await list({offset:20})).toHaveLength(2);
      expect(await list({item_id:id})).toMatchObject([{id}]);
      expect(await list({item_id:crypto.randomUUID()})).toHaveLength(0);
      expect(await list({day:'2026-12-24'})).toHaveLength(0);
      expect(await list({day:'2026-12-25',end_day:'2026-12-25'})).toMatchObject([{id}]);
      expect(await list({day:'2026-12-25',end_day:'2026-12-26',offset:20})).toHaveLength(2);
      expect(await list({day:'2026-12-25',end_day:'2026-12-26',channel:'telegram'})).toMatchObject([{id}]);
      await expect(list({day:'2026-12-26',end_day:'2026-12-25'})).rejects.toThrow('invalid message date range');
      await expect(list({end_day:'2026-12-25'})).rejects.toThrow('invalid message date range');
      expect(await list({status:'rejected',kind:'unknown',channel:'telegram',day:'2026-12-25',term:'رسید'})).toMatchObject([{id}]);
      await call({action:'restore_rejected',id});
      await db.query("select manual_draft($1,$2,'work_log')",[ledger,id]);
      expect(await list({kind:'work_log',status:'open'})).toMatchObject([{id,status:'ready'}]);
      expect(await list({channel:'telegram',kind:'unknown'})).toHaveLength(0);
      expect(await list({kind:'cheque'})).toHaveLength(0);
      await expect(call({action:'restore_rejected',id})).rejects.toThrow();
    });
    await db.query(`insert into inbox_items(ledger_id,channel,status,received_at) values
      ($1,'web','ready','2027-01-01 20:29:59.999999+00'),
      ($1,'web','ready','2027-01-01 20:30:00+00')`,[ledger]);
    await asUser(db,owner,async()=>{
      expect(await list({day:'2026-12-31',end_day:'2027-01-01'})).toHaveLength(1);
      expect(await list({day:'2027-01-02',end_day:''})).toHaveLength(1);
    });
  }finally{await db.close()}
});
