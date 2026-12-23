'use client';

import {createContext,useCallback,useContext,useEffect,useId,useRef,useState,type ReactNode} from 'react';
import {Icon} from './ui';
import styles from './confirm-dialog.module.css';

const messages={
  leave:{title:'خروج بدون ذخیره؟',body:'تغییرات این فرم هنوز ذخیره نشده‌اند. اگر خارج شوید، تغییرات از دست می‌روند.',cancel:'ادامهٔ ویرایش',accept:'خروج بدون ذخیره'},
  remove:{title:'حذف پیش‌نویس؟',body:'همهٔ ردیف‌های این پیش‌نویس از صف بررسی حذف می‌شوند. اصل فایل‌ها در بایگانی می‌مانند.',cancel:'انصراف',accept:'حذف پیش‌نویس'}
};
type Choice=keyof typeof messages;
const Confirmation=createContext<(choice?:Choice)=>Promise<boolean>>(async()=>false);
export const useConfirmation=()=>useContext(Confirmation);

export function ConfirmationProvider({children}:{children:ReactNode}){
  const [choice,setChoice]=useState<Choice>();
  const pending=useRef<((answer:boolean)=>void)|null>(null);
  const dialog=useRef<HTMLDialogElement>(null);
  const safe=useRef<HTMLButtonElement>(null);
  const id=useId();
  const lastField=useRef<HTMLElement|null>(null);
  useEffect(()=>{
    const remember=(event:FocusEvent)=>{
      const el=event.target;
      if(el instanceof HTMLElement&&el.matches('input,textarea,.dd-btn')&&el.closest('form'))lastField.current=el;
    };
    document.addEventListener('focusin',remember);
    return ()=>document.removeEventListener('focusin',remember);
  },[]);
  const ask=useCallback((next:Choice='leave')=>{
    if(pending.current)return Promise.resolve(false);
    return new Promise<boolean>(resolve=>{
      pending.current=resolve;
      setChoice(next);
    });
  },[]);
  function settle(answer:boolean){
    const resolve=pending.current;
    pending.current=null;
    dialog.current?.close();
    setChoice(undefined);
    const field=lastField.current;
    if(!answer&&choice==='leave'&&field?.isConnected&&field.getClientRects().length)field.focus();
    resolve?.(answer);
  }
  useEffect(()=>()=>{pending.current?.(false);pending.current=null},[]);
  useEffect(()=>{
    if(!choice)return;
    dialog.current?.showModal();
    safe.current?.focus();
  },[choice]);
  const text=choice&&messages[choice];
  return <Confirmation.Provider value={ask}>
    {children}
    {text&&<dialog ref={dialog} dir="rtl" role="alertdialog" aria-modal="true" className={styles.prompt}
      aria-labelledby={id} aria-describedby={id+'-body'} data-action={choice}
      onCancel={e=>{e.preventDefault();settle(false)}}>
      <div className={styles.heading}>
        <span><Icon name={choice==='remove'?'alert':'out'}/></span>
        <h2 id={id}>{text.title}</h2>
        <button type="button" aria-label="بستن" onClick={()=>settle(false)}><Icon name="x" size="sm"/></button>
      </div>
      <p id={id+'-body'}>{text.body}</p>
      <div className={styles.actions}>
        <button type="button" ref={safe} onClick={()=>settle(false)}>{text.cancel}</button>
        <button type="button" onClick={()=>settle(true)}>{text.accept}</button>
      </div>
    </dialog>}
  </Confirmation.Provider>
}
