'use client';

import { Children, isValidElement, useEffect, useRef, useState, type ReactNode } from 'react';
import { Dropdown, DatePicker, type Option } from './ui';
import {z} from 'zod';
import { todayTehran } from '@/lib/jalali';

type Field = {
  name?:string; value?:string|number; defaultValue?:string; required?:boolean;
  disabled?:boolean; 'aria-label'?:string; onChange?:(value:string)=>void;
};

// The proxy participates in FormData, native required validation and form.reset().
function Control({field,initial,options}:{field:Field;initial:string;options?:Option[]}){
  const [local,setLocal]=useState(initial);
  const [invalid,mark]=useState(false);
  const value=String(field.value??local);
  const input=useRef<HTMLInputElement>(null);
  useEffect(()=>{
    const form=input.current?.form;
    const reset=()=>{setLocal(initial);mark(false)};
    form?.addEventListener('reset',reset);
    return ()=>form?.removeEventListener('reset',reset);
  },[initial]);
  function pick(next:string){
    setLocal(next);mark(false);field.onChange?.(next);
    input.current?.dispatchEvent(new Event('input',{bubbles:true}));
  }
  return <div className="form-control" data-field={field.name}>
    {options?<Dropdown options={options} value={value} onChange={pick} disabled={field.disabled} invalid={invalid} ariaLabel={field['aria-label']}/>:
      <DatePicker today={todayTehran()} value={value||undefined} onChange={pick} invalid={invalid} clearable={!field.required} placeholder={field['aria-label']}/>}
    <input ref={input} className="control-proxy" tabIndex={-1} aria-hidden="true" autoComplete="off"
      name={field.name} value={value} required={field.required} disabled={field.disabled} onChange={()=>{}}
      onInvalid={e=>{e.preventDefault();mark(true);e.currentTarget.parentElement?.querySelector<HTMLButtonElement>('.dd-btn')?.focus()}}/>
    {invalid&&<small role="alert">یک گزینه انتخاب کنید.</small>}
  </div>
}

export function FormDropdown({children,...field}:Field&{children:ReactNode}){
  const options:Option[]=[];
  Children.forEach(children,child=>{
    if(isValidElement<{value:string|number;children:ReactNode}>(child)){
      options.push({value:String(child.props.value),label:Children.toArray(child.props.children).join('')});
    }
  });
  const initial=options.find(o=>o.value===field.defaultValue)?.value??options[0]?.value??'';
  return <Control field={field} initial={initial} options={options}/>;
}

export function FormDate(field:Field){
  return <Control field={field} initial={z.iso.date().safeParse(field.defaultValue).data||''}/>;
}
