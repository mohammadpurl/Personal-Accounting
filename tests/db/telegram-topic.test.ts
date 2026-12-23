import {it,expect} from 'vitest';
import {randomUUID} from 'node:crypto';
import {asUser,asService,freshDb,one} from './harness';

it('groups a topic across polls, edits one draft on the web and invalidates stale Telegram controls',async()=>{
  const db=await freshDb();
  try{
    const owner=randomUUID(),other=randomUUID(),rev=randomUUID();
    await db.query('insert into auth.users(id) values ($1),($2)',[owner,other]);
    const ledger=await asUser(db,owner,async()=>(await one<{id:string}>(db,"select create_project(create_workspace('test'),'A') id")).id);
    const topic=async(action:string,args:object={},chat='42')=>(await one<{v:{count:number;id:string;version:string;closed:boolean;stale:boolean}}>(db,
      'select telegram_topic($1,$2,$3) v',[rev,chat,JSON.stringify({action,...args})])).v;
    const part=(message:string,kind?:string)=>({message,text:kind?'':'same transfer',files:kind?[{
      kind,mime:kind==='voice'?'audio/ogg':'image/jpeg',size:100,hash:message[0].repeat(64),path:ledger+'/inbox/'+rev+'-'+message+'.bin',
    }]:[]});
    await asUser(db,owner,async()=>{await expect(topic('status')).rejects.toThrow(/permission/)});
    const id=await asService(db,async()=>{
      await db.query("insert into personal_bots(user_id,ledger_id,bot_id,username,revision,credential,pairing_hash) values ($1,$2,'12345','mybot',$3,'encrypted','hash')",[owner,ledger,rev]);
      await db.query("select personal_bot_action($1,'42',$2)",[rev,JSON.stringify({action:'pair',hash:'hash'})]);
      await expect(topic('append',part('10'),'88')).rejects.toThrow();
      const first=await topic('append',part('10'));
      expect((await topic('append',part('10'))).count).toBe(1);
      await topic('append',part('20','voice'));
      const third=await topic('append',part('30','image'));
      expect(third.count).toBe(3);
      expect((await topic('finish',first)).stale).toBe(true);
      expect((await topic('cancel',first)).stale).toBe(true);
      expect((await db.query('select id from jobs')).rows).toHaveLength(0);
      const final=await topic('finish',third);
      expect((await topic('finish',third)).stale).toBe(true);
      expect((await topic('append',part('20','voice'))).closed).toBe(true);
      expect(await one(db,'select kind from jobs')).toEqual({kind:'transcribe'});
      expect(await one(db,'select text from inbox_items')).toEqual({text:'same transfer'});
      expect((await db.query('select * from inbox_item_media')).rows).toHaveLength(2);
      await topic('append',part('40'));
      const fifth=await topic('append',part('50'));
      const undone=await topic('undo',fifth);
      expect(undone.count).toBe(1);
      await topic('cancel',undone);
      expect((await topic('status')).count).toBe(0);
      expect((await db.query('select id from jobs')).rows).toHaveLength(1);
      return final.id;
    });
    await db.query("update inbox_items set status='ready' where id=$1",[id]);
    const card=(await one<{id:string}>(db,"insert into drafts(inbox_item_id,ledger_id,ord,kind,fields) values($1,$2,0,'daily_note','{}') returning id",[id,ledger])).id;
    const queue=async()=>(await one<{v:{items:{revision:string;cards:{fields:{body:string}}[]}[]}}>(db,
      "select dossier($1,'{\"action\":\"queue\"}') v",[ledger])).v.items[0];
    const edit=(payload:object)=>db.query('select edit_proposal($1,$2)',[ledger,JSON.stringify(payload)]);
    const revision=(await asUser(db,owner,queue)).revision;
    const change={action:'save',id,revision,people:['project'],edits:{[card]:{body:'edited'}},files:{[card]:[]}};
    await asUser(db,other,async()=>{await expect(edit(change)).rejects.toThrow()});
    await asUser(db,owner,async()=>{
      await expect(edit({...change,files:{[card]:[randomUUID()]}})).rejects.toThrow();
      await expect(edit({...change,edits:{[card]:{attachments:[]}}})).rejects.toThrow();
      await edit(change);
      const pending=await queue();
      expect(pending.cards[0].fields.body).toBe('edited');
      expect(pending.revision).not.toBe(revision);
      await expect(edit({...change,action:'reject'})).rejects.toThrow();
      await edit({action:'reject',id,revision:pending.revision});
      expect(await queue()).toBeUndefined();
    });
    expect(await one(db,'select status from inbox_items')).toEqual({status:'rejected'});
    expect((await db.query('select * from media')).rows).toHaveLength(2);
    expect((await db.query('select * from transactions')).rows).toHaveLength(0);
    const failed=await asService(db,async()=>{
      const next=await topic('append',part('60'));
      return (await topic('finish',next)).id;
    });
    await db.query("update inbox_items set status='failed' where id=$1",[failed]);
    const pending=await asUser(db,owner,queue);
    await asService(db,async()=>{
      const request={id:failed,revision:pending.revision};
      await expect(topic('reject',request,'77')).rejects.toThrow();
      await topic('reject',request);
      await expect(topic('reject',request)).rejects.toThrow();
    });
    expect(await asUser(db,owner,queue)).toBeUndefined();
    const note=await asService(db,async()=>{
      const next=await topic('append',part('70'));
      return (await topic('finish',next)).id;
    });
    await db.query("update inbox_items set status='ready' where id=$1",[note]);
    const row=(await one<{id:string}>(db,"insert into drafts(inbox_item_id,ledger_id,kind,fields) values($1,$2,'daily_note','{}') returning id",[note,ledger])).id;
    await asUser(db,owner,async()=>{
      const initial=await queue();
      await edit({action:'save',id:note,revision:initial.revision,people:['project'],files:{[row]:[]},edits:{[row]:{body:'corrected note'}}});
      const current=await queue();
      const confirm=(revision:string)=>db.query('select dossier($1,$2)',[ledger,JSON.stringify({
        action:'confirm',id:note,revision,people:['project'],
      })]);
      await expect(confirm(initial.revision)).rejects.toThrow();
      await confirm(current.revision);
      await expect(confirm(current.revision)).rejects.toThrow();
      await expect(edit({action:'reject',id:note,revision:current.revision})).rejects.toThrow();
    });
    expect(await one(db,'select body from daily_notes')).toEqual({body:'corrected note'});
  }finally{await db.close()}
});
