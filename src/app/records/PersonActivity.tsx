import {useEffect,useState} from 'react';
import type {SupabaseClient} from '@supabase/supabase-js';
import type {Dossier} from '@/lib/dossier';
import {formatToman,toPersianDigits} from '@/lib/money';
import {formatJalali} from '@/lib/jalali';
import {ChequeFace,chequeColumns,type Row as Cheque} from './Cheques';
import s from './records.module.css';

type Work={id:string;work_date:string;description:string;stage_id:string|null;headcount:number;total_rial:string;paid:boolean};
type Payment={id:string;occurred_on:string;description:string;account_id:string;amount_rial:string;tracking_no:string|null};
type Entry=Work|Payment|Cheque;
const empty={work:'کارکردی',payments:'پرداختی به این شخص',receipts:'دریافتی از این شخص',cheques:'چکی'};
const size=20;

export default function PersonActivity({db,ledger,person,kind,data}:{
  db:SupabaseClient;ledger:string;person:string;kind:keyof typeof empty;data:Dossier
}){
  const [page,move]=useState(0);
  const [attempt,retry]=useState(0);
  const [rows,setRows]=useState<Entry[]|null>();
  useEffect(()=>{
    const controller=new AbortController();
    const query=kind==='work'
      ?db.from('work_logs').select('id,work_date,description,stage_id,headcount,total_rial::text,paid')
        .eq('crew_person_id',person).order('work_date',{ascending:false})
      :kind==='cheques'
      ?db.from('cheques').select(chequeColumns).eq('person_id',person).order('due_date',{ascending:false})
      :db.from('transactions').select('id,occurred_on,description,account_id,amount_rial::text,tracking_no')
        .eq('person_id',person).is('transfer_id',null).filter('amount_rial',kind==='payments'?'lt':'gt',0)
        .order('occurred_on',{ascending:false});
    query.eq('ledger_id',ledger).is('voided_at',null).order('id')
      .range(page*size,page*size+size).abortSignal(controller.signal).returns<Entry[]>()
      .then(({data,error})=>{if(!controller.signal.aborted)setRows(error?null:data)});
    return ()=>controller.abort();
  },[db,ledger,person,kind,page,attempt]);
  function show(n:number){setRows(undefined);move(n)}
  if(rows===undefined)return <p role="status">در حال دریافت سوابق…</p>;
  if(rows===null)return <section role="alert">دریافت سوابق ممکن نشد.<button onClick={()=>{setRows(undefined);retry(x=>x+1)}}>تلاش دوباره</button></section>;
  return <>
    {!rows.length&&<p role="status">{page?'رکورد دیگری وجود ندارد.':empty[kind]+' ثبت نشده است.'}</p>}
    <div className={kind==='cheques'?s.chequeGrid:s.bankStack}>
      {rows.slice(0,size).map(row=>{
        if('direction' in row)return <article key={row.id} className="glass panel"><ChequeFace row={row} data={data}/></article>;
        const work='work_date' in row;
        const amount=BigInt(work?row.total_rial:row.amount_rial);
        const source=work?data.stages.find(x=>x.id===row.stage_id):data.accounts.find(x=>x.id===row.account_id);
        return <article key={row.id} className="glass panel">
          <div className={s.heading}><b>{row.description||(work?'کارکرد':kind==='payments'?'پرداخت به شخص':'دریافت از شخص')}</b>
            <b>{formatToman(amount<0n?-amount:amount)}</b></div>
          <small>{formatJalali(work?row.work_date:row.occurred_on)}{source&&' · '+source.name}</small>
          {work?<p>{toPersianDigits(row.headcount)} نفر · {row.paid?'پرداخت در زمان ثبت':'ثبت تعهد'}</p>
            :row.tracking_no&&<p>شماره پیگیری <bdi>{toPersianDigits(row.tracking_no)}</bdi></p>}
        </article>
      })}
    </div>
    <div className={s.row}>
      {page>0&&<button onClick={()=>show(page-1)}>قبلی</button>}
      {rows.length>size&&<button onClick={()=>show(page+1)}>بعدی</button>}
    </div>
  </>
}
