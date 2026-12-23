import {labels,type Card,summary,type Dossier,type Named,type RecordItem} from './dossier';
import {toLatinDigits} from './money';
import {chequeQuestions,chequeText} from './cheque';

function name(list:Named[],id:unknown){
  return list.find(x=>x.id===id)?.name || 'نامشخص';
}
function unique(list:Named[],value:string){
  const matches=list.filter(x=>x.name.trim()===value&&value!=='نامشخص');
  if(matches.length!==1)throw Error('ambiguous name');
  return matches[0].id;
}
export function moneyText(i:RecordItem,d:Dossier){
  const [c]=i.cards;
  if(i.cards.length!==1||!['receipt','payment'].includes(c.kind))return '';
  const f=c.fields;
  const amount=/^[0-9]+$/.test(String(f.amount_rial))?BigInt(String(f.amount_rial)).toLocaleString('fa-IR'):'نامشخص';
  return [labels[c.kind]+' مبلغ '+amount+' ریال '+(c.kind==='payment'?'به':'از')+' حساب '+name(d.people,f.person_id),
    'حساب پروژه: '+name(d.accounts,f.account_id),'تاریخ: '+(f.occurred_on||'نامشخص'),
    ...(c.kind==='payment'?['نوع: '+(f.settles?'تسویه بدهی':'هزینه جدید')]:[]),
    'شرح: '+String(f.description||'').replace(/[\r\n]+/g,' ')].join('\n');
}
export function parseCorrection(text:string,i:RecordItem,d:Dossier){
  const match=/^(پرداخت|دریافت) مبلغ ([۰-۹٠-٩0-9٬,]+) ریال (به|از) حساب ([^\n]+)\nحساب پروژه: ([^\n]+)\nتاریخ: ([^\n]+)\n(?:نوع: (تسویه بدهی|هزینه جدید)\n)?شرح:[ \t]*([^\n]*)$/.exec(text.trim());
  if(!match||!moneyText(i,d)||labels[i.cards[0].kind]!==match[1]||match[3]!== (match[1]==='پرداخت'?'به':'از'))throw Error('invalid template');
  const amount=toLatinDigits(match[2]);
  if(!/^(?:[1-9]\d*|[1-9]\d{0,2}(?:[,٬]\d{3})+)$/.test(amount))throw Error('invalid amount');
  const day=toLatinDigits(match[6].trim());
  if(!/^20\d\d-\d\d-\d\d$/.test(day)||new Date(day).toISOString().slice(0,10)!==day)throw Error('invalid date');
  if((match[1]==='پرداخت')!==Boolean(match[7]))throw Error('invalid kind');
  return {amount_rial:amount.replace(/[,٬]/g,''),person_id:unique(d.people,match[4].trim()),
    account_id:unique(d.accounts,match[5].trim()),occurred_on:day,description:match[8].trim(),
    ...(match[7]?{settles:match[7]==='تسویه بدهی'}:{})};
}
export function preview(i:RecordItem,d:Dossier){
  if(i.cards.length===1&&i.cards[0].kind==='cheque')return chequeText(i.cards[0],d);
  return moneyText(i,d)||i.cards.map(c=>summary(c,d)).join('\n');
}
export function projectAllowed(c:Card){
  return ['daily_note','stage_progress','document','transfer'].includes(c.kind);
}
export function destination(c:Card){
  return String(c.fields.crew_person_id||c.fields.person_id||(projectAllowed(c)&&!c.guess_reason.person_id?'project':''));
}
export function approval(i:RecordItem){
  return {action:'confirm',id:i.id,revision:i.revision,people:i.cards.map(destination)};
}
export function approvable(i:RecordItem,d:Dossier){
  if(i.status!=='ready'||i.cards.length!==1||i.files.some(f=>f.duplicate))return false;
  const c=i.cards[0],f=c.fields;
  if(f.temporary||Object.keys(c.guess_reason).length||f.quantity!=null)return false;
  if(f.stage_id&&!d.stages.some(s=>s.id===f.stage_id))return false;
  const target=destination(c);
  const person=d.people.find(p=>p.id===target);
  if(target!=='project'&&(!person||d.people.filter(p=>p.name===person.name).length!==1))return false;
  if(moneyText(i,d)){
    try {
      const checked=parseCorrection(moneyText(i,d),i,d),f=i.cards[0].fields;
      return checked.account_id===f.account_id&&checked.person_id===f.person_id;
    } catch {return false}
  }
  const account=(id:unknown)=>d.accounts.some(a=>a.id===id);
  const positive=(value:unknown)=>/^[1-9]\d*$/.test(String(value));
  switch(c.kind){
    case 'document': return !!String(f.title||'').trim();
    case 'daily_note': return !!String(f.body||'').trim();
    case 'stage_progress': return !!f.stage_id&&f.progress_pct!=null&&Number(f.progress_pct)>=0&&Number(f.progress_pct)<=100;
    case 'work_log': return positive(f.headcount)&&positive(f.wage_rial)&&!!f.work_date&&(!f.paid||account(f.account_id));
    case 'transfer': return positive(f.amount_rial)&&!!f.occurred_on&&account(f.from_account_id)&&account(f.to_account_id)&&f.from_account_id!==f.to_account_id;
    case 'cheque': return !chequeQuestions(c,d).length&&(!f.account_id||account(f.account_id));
    default:return false;
  }
}
