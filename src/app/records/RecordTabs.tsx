import {useId,type ReactNode} from 'react';
import s from './records.module.css';

export function RecordTabs<T extends string>({label,tabs,active,change,children}:{
  label:string;tabs:readonly (readonly [T,string])[];active:T;change:(value:T)=>void;children:ReactNode
}){
  const id=useId();
  return <>
    <div className={s.recordTabs} role="tablist" aria-label={label} dir="rtl">
      {tabs.map(([value,title],index)=><button type="button" key={value} role="tab" id={id+value}
        aria-selected={value===active} aria-controls={id} tabIndex={value===active?0:-1}
        onClick={()=>{if(value!==active)change(value)}}
        onKeyDown={event=>{
          const next=({ArrowRight:index-1,ArrowLeft:index+1,Home:0,End:tabs.length-1} as Record<string,number>)[event.key];
          if(next===undefined)return;
          event.preventDefault();
          const value=tabs[(next+tabs.length)%tabs.length][0];
          document.getElementById(id+value)?.focus();
          if(value!==active)change(value);
        }}>{title}</button>)}
    </div>
    <div className={s.recordPanel} role="tabpanel" tabIndex={0} id={id} aria-labelledby={id+active}>{children}</div>
  </>
}

export function NameSearch({label,value,change,disabled=false}:{label:string;value:string;change:(v:string)=>void;disabled?:boolean}){
  return <div className={s.row}>
    <input type="search" aria-label={label} placeholder={label} value={value} disabled={disabled} onChange={e=>change(e.target.value)}/>
    {value&&<button type="button" disabled={disabled} onClick={()=>change('')}>پاک کردن جست‌وجو</button>}
  </div>
}
