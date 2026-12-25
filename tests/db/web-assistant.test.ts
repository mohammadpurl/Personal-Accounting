import {expect,it} from 'vitest';
import {asService,asUser,freshDb,one,sha} from './harness';

it('preserves manual receipt metadata, invoice rows and cheque photo without premature posting',async()=>{
  const db=await freshDb();
  try{
    const owner=crypto.randomUUID(),stranger=crypto.randomUUID();
    await db.query('insert into auth.users(id) values($1),($2)',[owner,stranger]);
    const {ledger}=await asUser(db,owner,()=>one(db,"select open_manual_project('Test','{}') ledger"));
    const {person}=await one(db,"insert into people(workspace_id,kind,full_name) select workspace_id,'supplier','Test' from ledgers where id=$1 returning id person",[ledger]);
    const {account}=await one(db,"insert into accounts(ledger_id,kind,name) values ($1,'bank','Bank') returning id account",[ledger]);
    const {id:second}=await one(db,"insert into accounts(ledger_id,kind,name) values ($1,'bank','Other') returning id",[ledger]);
    const submit=async(kind:string,fields:object)=>{
      const path=ledger+'/inbox/'+crypto.randomUUID()+'.png';
      const {id}=await asService(db,()=>one(db,'select manual_web_intake($1,$2,$3,null,$4) id',
        [owner,ledger,crypto.randomUUID(),JSON.stringify([{kind:'image',mime:'image/png',size:32,path,hash:sha(20)}])]));
      if(kind==='purchase')await asUser(db,stranger,async()=>{
        await expect(db.query('select manual_purchase($1,$2)',[ledger,id])).rejects.toThrow();
      });
      await asUser(db,owner,async()=>{
        const {draft}=kind==='purchase'?await one<{draft:string}>(db,'select manual_purchase($1,$2) draft',[ledger,id])
          :await one<{draft:string}>(db,'select manual_draft($1,$2,$3) draft',[ledger,id,kind]);
        type Result={item:{revision:string;files:{id:string}[];cards:{fields:Record<string,unknown>}[]}};
        const load=async()=>(await one<Result>(db,"select dossier($1,'{\"action\":\"queue\"}')->'items'->0 item",[ledger])).item;
        const item=await load();
        const messages=async(status:string)=>one<Result>(db,"select dossier($1,$2)->'items'->0 item",
          [ledger,JSON.stringify({action:'messages',kind,status,channel:'web'})]);
        expect((await messages('open')).item.revision).toBe(item.revision);
        if(kind==='purchase')expect(item.cards[0].fields).toMatchObject({category_code:'purchase',line_items:[]});
        const payload={id,files:{[draft]:[item.files[0].id]},people:[kind==='transfer'?'project':person],edits:{[draft]:fields}};
        await db.query('select edit_proposal($1,$2)',[ledger,JSON.stringify({...payload,action:'save',revision:item.revision})]);
        const saved=await load();
        expect(saved.cards[0].fields).toMatchObject(fields);
        await db.query('select dossier($1,$2)',[ledger,JSON.stringify({...payload,action:'confirm',revision:saved.revision})]);
        const table=kind==='purchase'?'documents':kind==='cheque'?'cheques':'transactions';
        expect((await messages('confirmed')).item).toMatchObject({id,status:'confirmed',cards:[
          {status:'accepted',result:{created:Array(kind==='transfer'?2:1).fill({table})}}
        ]});
        await expect(db.query('select dossier($1,$2)',[ledger,JSON.stringify({action:'restore_rejected',id})])).rejects.toThrow();
      });
      return path;
    };
    await submit('purchase',{title:'Goods',category_code:'purchase',invoice_no:'0002',invoice_total_rial:'20',
      line_items:[{name:'A',quantity:'2',unit_price_rial:'10',line_total_rial:'20'}]});
    expect(await one(db,'select invoice_no,issued_by_person_id from documents')).toMatchObject({invoice_no:'0002',issued_by_person_id:person});
    const photo=await submit('cheque',{direction:'received',amount_rial:'3000',bank:'Test Bank',payee_name:'Payee',due_date:'2027-01-02',description:'goods'});
    expect(await one(db,'select cheque_photo,payee_name,person_id,account_id from cheques')).toEqual({cheque_photo:photo,payee_name:'Payee',person_id:person,account_id:null});
    expect((await db.query('select * from transactions')).rows).toHaveLength(0);
    await submit('receipt',{account_id:account,amount_rial:'122',bank:'Sender',bank_number:'00123',tracking_no:'001',occurred_on:'2026-12-25'});
    expect(await one(db,'select tracking_no,person_id from transactions')).toEqual({tracking_no:'001',person_id:person});
    await submit('transfer',{from_account_id:account,to_account_id:second,amount_rial:'20',tracking_no:'002',description:'test'});
    expect((await db.query("select * from transactions where tracking_no='002'")).rows).toHaveLength(2);
  }finally{await db.close()}
});
