import type {Card,Dossier,Named} from './dossier';
import {isoToJalali,jalaliToIso} from './jalali';
import {toLatinDigits,toPersianDigits} from './money';

export function chequeDay(iso:string){
  if(!iso)return '';
  const {jy,jm,jd}=isoToJalali(iso);
  return [jy,String(jm).padStart(2,'0'),String(jd).padStart(2,'0')].join('/');
}
export function parseChequeDay(input:string){
  const match=/^(1[34]\d{2})[/-](\d{1,2})[/-](\d{1,2})$/.exec(toLatinDigits(input.trim()));
  if(!match)return '';
  try{return jalaliToIso({jy:+match[1],jm:+match[2],jd:+match[3]})}catch{return ''}
}
export function chequeAmount(input:string){
  const s=toLatinDigits(input.trim());
  if(!/^(?:[1-9]\d*|[1-9]\d{0,2}(?:[٬,]\d{3})+)$/.test(s))return '';
  const amount=s.replace(/[٬,]/g,'');
  return amount.length<=18?amount:'';
}
export function chequePurpose(input:string){
  return !!input.trim()&&input.trim().length<=2000&&!/^(?:نامشخص|نامعلوم|چک|[-?؟]+)$/.test(input.trim());
}
export function chequeQuestions(c:Card,d:Dossier){
  const f=c.fields;
  const received=f.direction==='received';
  const person=d.people.find(p=>p.id===f.person_id);
  const account=d.accounts.find(a=>a.id===f.account_id);
  const missing=[];
  if(!['issued','received'].includes(String(f.direction)))missing.push('چک صادره است یا دریافتی؟');
  if(!person)missing.push(received?'چک را از چه کسی گرفتید؟':'چک در وجه چه کسی است؟');
  if(received&&!String(f.payee_name||'').trim())missing.push('در وجه چه کسی است؟');
  const due=String(f.due_date||'');
  if(!/^\d{4}-\d{2}-\d{2}$/.test(due)||!Number.isFinite(Date.parse(due))||
    new Date(due).toISOString().slice(0,10)!==due)missing.push('تاریخ سررسید چیست؟');
  if(!chequePurpose(String(f.description||'')))missing.push('بابت چه موضوعی است؟');
  if(!chequeAmount(String(f.amount_rial||'')))missing.push('مبلغ چند ریال است؟');
  if(!received&&!account)missing.push('از کدام حساب صادر شده؟');
  return missing;
}
export function chequeText(c:Card,d:Dossier){
  const f=c.fields,received=f.direction==='received';
  const person=d.people.find(p=>p.id===f.person_id)?.name||'';
  const account=d.accounts.find(a=>a.id===f.account_id)?.name||'';
  return [
    'نوع چک: '+(received?'دریافتی':f.direction==='issued'?'صادره':''),
    'در وجه: '+(received?f.payee_name||'':person),
    'از شخص: '+(received?person:''),
    'سررسید شمسی: '+toPersianDigits(chequeDay(String(f.due_date||''))),
    'بابت: '+String(f.description||'').replace(/[\r\n]+/g,' '),
    'مبلغ به ریال: '+toPersianDigits(String(f.amount_rial||'')),
    'حساب: '+account,
  ].join('\n');
}
export function parseChequeReply(input:string,d:Dossier){
  const lines=input.trim().split(/\r?\n/);
  const labels=['نوع چک','در وجه','از شخص','سررسید شمسی','بابت','مبلغ به ریال','حساب'];
  if(lines.length!==labels.length)throw Error('هر هفت سطر را با عنوان‌های نمونه بفرستید.');
  const [kind,payee,sender,day,purpose,amount,account]=labels.map((label,i)=>{
    if(!lines[i].startsWith(label+':'))throw Error('عنوان سطر «'+label+'» را تغییر ندهید.');
    return lines[i].slice(label.length+1).trim();
  });
  const received=kind==='دریافتی';
  if(!received&&kind!=='صادره')throw Error('نوع چک را «صادره» یا «دریافتی» بنویسید.');
  if(!payee||payee.length>200||payee==='نامشخص')throw Error('چک در وجه چه کسی است؟');
  if(!received&&sender)throw Error('برای چک صادره، سطر «از شخص» را خالی بگذارید.');
  const due_date=parseChequeDay(day),amount_rial=chequeAmount(amount);
  if(!due_date)throw Error('سررسید شمسی را مانند ۱۴۰۵/۱۲/۱۵ بنویسید.');
  if(!chequePurpose(purpose))throw Error('چک بابت چه موضوعی است؟');
  if(!amount_rial)throw Error('مبلغ را با عدد مثبت به ریال بنویسید.');
  const find=(list:Named[],name:string,hint:string)=>{
    const matches=list.filter(p=>p.name===name);
    if(matches.length!==1)throw Error(hint);
    return matches[0].id;
  };
  return {direction:received?'received':'issued',payee_name:received?payee:null,
    person_id:find(d.people,received?sender:payee,'نام دقیق شخص را از /people انتخاب کنید. برای نام‌های یکسان از پنل استفاده کنید.'),
    account_id:received&&!account?null:find(d.accounts,account,'نام کامل حساب را از /accounts وارد کنید.'),
    description:purpose,due_date,amount_rial};
}
