import s from './loading.module.css';

export function Skeleton({rows=3}:{rows?:number}){
  return <div className={s.rows} data-skeleton="" aria-busy="true" role="status">
    <span className="sr-only">در حال بارگذاری…</span>
    {Array.from({length:rows},(_,i)=><div key={i} aria-hidden="true"><i/><b/><em/></div>)}
  </div>
}
export default function Loading(){
  return <div className={s.page}>
    <aside aria-hidden="true"><Skeleton rows={7}/></aside>
    <div><p role="status">در حال بارگذاری دفتر…</p><Skeleton rows={1}/><div className={s.cards}>{[1,2,3].map(n=><Skeleton key={n} rows={1}/>)}</div><Skeleton rows={5}/></div>
  </div>
}
