import {it,expect} from 'vitest';
import {freshDb,asUser,one,rows} from './harness';

it('saves exact, immutable purchase and sale lines within the project without moving cash',async()=>{
  const db=await freshDb();
  try{
    const owner=crypto.randomUUID(),other=crypto.randomUUID();
    await db.query('insert into auth.users(id) values ($1),($2)',[owner,other]);
    async function setup(user:string){
      return asUser(db,user,async()=>{
        const {ledger}=await one(db,"select open_manual_project('A','{}') ledger");
        const {person}=await one(db,`select dossier($1,'{"action":"add","name":"آزمایشی","kind":"supplier"}')->>'id' person`,[ledger]);
        const {id}=await one(db,"insert into products(ledger_id,name,unit,slug) values($1,'سیمان','کیلو','سیمان-1') returning id",[ledger]);
        return {ledger,person,id};
      });
    }
    const a=await setup(owner),b=await setup(other);
    const line={product_id:a.id,quantity:'1.5',unit_price_rial:'100',line_total_rial:'5',name:'wrong'};
    const post=(lines:object[],type='purchase',party=a.person,no='1')=>db.query(
      "select record_invoice($1,$2,$3,current_date,$4,$5)",[a.ledger,type,no,party,JSON.stringify(lines)]);
    await asUser(db,owner,async()=>{
      await expect(post([line,{...line,product_id:b.id}])).rejects.toThrow('invalid invoice product');
      await expect(post([line],'sale',b.person)).rejects.toThrow('invalid invoice party');
      await expect(post([{...line,quantity:'0.001'}])).rejects.toThrow('whole rials');
      await expect(post([])).rejects.toThrow();
      await expect(db.query("insert into products(ledger_id,name,unit,slug) values($1,'تکرار','کیلو','سیمان-1')",[a.ledger])).rejects.toThrow();
      await post([line,{...line,quantity:'2',unit_price_rial:'75'}]);
      await expect(post([line])).rejects.toThrow('duplicate');
      await expect(post([line],'purchase',a.person,'۱')).rejects.toThrow('duplicate');
      await post([{...line,quantity:'1',unit_price_rial:'9007199254740993'}],'sale');
      await db.query("update products set name='تغییر' where id=$1",[a.id]);
      const invoices=await rows(db,'select invoice_total_rial::text total,line_items from invoices order by direction');
      expect(invoices).toMatchObject([{total:'300',line_items:[{name:'سیمان',unit:'کیلو',line_total_rial:'150'},{line_total_rial:'150'}]},
        {total:'9007199254740993'}]);
      expect(await rows(db,'select id from transactions')).toHaveLength(0);
      await expect(db.query("update invoices set invoice_total_rial=0")).rejects.toThrow();
    });
    await asUser(db,other,async()=>{
      expect(await rows(db,'select id from invoices')).toHaveLength(0);
      expect(await rows(db,'select id from products')).toEqual([{id:b.id}]);
      await expect(post([line])).rejects.toThrow('owner only');
    });
  }finally{await db.close()}
});
