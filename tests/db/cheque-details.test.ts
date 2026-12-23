import {it,expect} from 'vitest';
import {randomUUID} from 'node:crypto';
import {asUser,asService,freshDb,one} from './harness';

it('validates the purpose, protects the payee and completes the same cheque without clearing it',async()=>{
  const db=await freshDb();
  try{
    const owner=randomUUID(),other=randomUUID(),binding=randomUUID();
    await db.query('insert into auth.users(id) values($1),($2)',[owner,other]);
    const ledger=await asUser(db,owner,async()=>(await one<{id:string}>(db,"select create_project(create_workspace('team'),'project') id")).id);
    const person=(await one<{id:string}>(db,"insert into people(workspace_id,kind,full_name) select workspace_id,'other','Vendor' from ledgers where id=$1 returning id",[ledger])).id;
    const account=(await one<{id:string}>(db,"insert into accounts(ledger_id,kind,name) values($1,'bank','Bank') returning id",[ledger])).id;
    const fields={direction:'issued',amount_rial:'1000',person_id:person,account_id:account,due_date:'2027-01-25'};
    const {id}=await one<{id:string}>(db,"insert into inbox_items(ledger_id,sender_user_id,channel,status) values($1,$2,'web','ready') returning id",[ledger,owner]);
    const card=(await one<{id:string}>(db,"insert into drafts(inbox_item_id,ledger_id,kind,fields) values($1,$2,'cheque',$3) returning id",[id,ledger,JSON.stringify(fields)])).id;
    await asUser(db,owner,async()=>{
      await expect(db.query('select confirm_inbox($1,$2)',[id,[card]])).rejects.toThrow(/purpose/);
      await expect(db.query("insert into cheques(ledger_id,person_id,direction,due_date,amount_rial,description) values($1,$2,'received',current_date,1,'sale')",[ledger,person])).rejects.toThrow(/payee/);
      const queue=async()=>(await one<{rev:string}>(db,"select dossier($1,'{\"action\":\"queue\"}')->'items'->0->>'revision' rev",[ledger])).rev;
      await db.query('select edit_proposal($1,$2)',[ledger,JSON.stringify({action:'save',id,revision:await queue(),
        people:[person],files:{[card]:[]},edits:{[card]:{description:'steel'}}})]);
      await db.query('select dossier($1,$2)',[ledger,JSON.stringify({action:'confirm',id,revision:await queue(),people:[person]})]);
    });
    const cheque=await one<{id:string;details_version:string}>(db,'select * from cheques');
    expect(cheque).toMatchObject({description:'steel',payee_name:'Vendor',sayad_registered:null,cheque_photo:null});
    const path=ledger+'/cheques/'+cheque.id+'/'+randomUUID()+'.jpg';
    const finish=(actor:string,photo:string|null,registered:boolean|null=false,version=cheque.details_version)=>db.query(
      "select complete_cheque($1,$2,$3,$4,'000123',$5,$6,'steel',null)",[actor,ledger,cheque.id,version,registered,photo]);
    await asUser(db,owner,async()=>{await expect(finish(owner,path)).rejects.toThrow(/permission/)});
    await asService(db,async()=>{
      await expect(finish(owner,path)).rejects.toThrow(/missing/);
      await db.query("insert into storage.objects(bucket_id,name) values('archive',$1)",[path]);
      await expect(finish(other,path)).rejects.toThrow();
      await expect(finish(owner,path,null)).rejects.toThrow(/missing/);
      await finish(owner,path);
      await expect(finish(owner,path,true)).rejects.toThrow();
      const row=await one<{details_version:string}>(db,'select * from cheques');
      expect(row).toMatchObject({cheque_number:'000123',sayad_registered:false,cheque_photo:path,status:'pending'});
      const dated=(day:string)=>db.query("select complete_issued_cheque($1,$2,$3,$4,'000123',true,null,'steel',null,$5)",[owner,ledger,cheque.id,row.details_version,day]);
      await expect(dated('2027-02-02')).rejects.toThrow();
      await dated('2027-01-02');
      expect(await one(db,'select issued_on::text as issue_date from cheques')).toEqual({issue_date:'2027-01-02'});
    });
    expect(await one(db,'select sayad_registered,status from cheques')).toEqual({sayad_registered:true,status:'pending'});
    expect((await db.query('select * from transactions')).rows).toHaveLength(0);
    await asUser(db,owner,async()=>expect((await db.query('select name from storage.objects')).rows).toHaveLength(1));
    await asUser(db,other,async()=>expect((await db.query('select name from storage.objects')).rows).toHaveLength(0));
    await asService(db,async()=>{
      await db.query("insert into personal_bots(user_id,ledger_id,bot_id,username,revision,credential,pairing_hash) values($1,$2,'12345','test',$3,'opaque','test')",[owner,ledger,binding]);
      const call=(fn:string,body:object)=>one<{v:{id:string;items:{revision:string}[]}}>(db,"select "+fn+"($1,'42',$2) v",[binding,JSON.stringify(body)]);
      await call('personal_bot_action',{action:'pair',hash:'test'});
      const item=(await call('personal_bot_action',{action:'intake',message:'11',text:'cheque',files:[]})).v.id;
      await db.query("insert into drafts(inbox_item_id,ledger_id,kind,fields) values($1,$2,'cheque','{}')",[item,ledger]);
      await db.query("update inbox_items set status='ready' where id=$1",[item]);
      const revision=(await call('private_review',{action:'next'})).v.items[0].revision;
      const request={action:'cheque',id:item,revision,fields:{...fields,direction:'received',account_id:null,payee_name:'Studio',description:'design'}};
      await expect(call('private_review',{...request,fields:{...request.fields,description:' '}})).rejects.toThrow();
      const edited=await call('private_review',request);
      await expect(call('private_review',request)).rejects.toThrow();
      await call('private_review',{action:'approve',id:item,revision:edited.v.items[0].revision,people:[person]});
      expect(await one(db,"select payee_name,description,person_id from cheques where direction='received'")).toEqual({payee_name:'Studio',description:'design',person_id:person});
    });
  }finally{await db.close()}
});
