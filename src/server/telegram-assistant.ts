import type {SupabaseClient} from '@supabase/supabase-js';
import type {BotApi,TgUpdate} from '../lib/bots/tgapi';
import type {Named,RecordItem} from '../lib/dossier';
import {labels} from '../lib/dossier';
import {chequeAmount,chequeDay,chequePurpose,parseChequeDay} from '../lib/cheque';
import {toLatinDigits,toPersianDigits} from '../lib/money';
import {digest,type PersonalBot} from './personal-bots';

type Answers={kind?:string;person?:string;fields?:Record<string,unknown>};
type Guide={
  token:string;answers:Answers;message:string;day:string;project:string;item:RecordItem;
  people:Named[];accounts:Named[];
  banks:{id:string;bank:string;number:string;owner:string|null;ownership:string}[];
};
type Choice={code:string;title:string;value:unknown};
type Question={field:string;prompt:string;choices?:Choice[];parse?:(value:string)=>unknown};
const option=(code:string,title:string,value:unknown=code):Choice=>({code,title,value});
const skip=option('skip','رد شدن از این مرحله',null);
const mask=(s:string)=>'•••• '+toPersianDigits(s.slice(-4));
const money=(value:unknown)=>BigInt(String(value)).toLocaleString('fa-IR')+' ریال';
const shortText=(s:string)=>s.length<=120&&!/[\r\n]/.test(s)&&s?s:undefined;
const accountChoice=(p:Named)=>option('id'+p.id.slice(0,16),p.name.slice(0,42)+' · '+p.id.slice(0,6),p.id);
const amount=(s:string)=>chequeAmount(s)||undefined;
const faDate=(date:string)=>toPersianDigits(chequeDay(date));
const day=(s:string)=>{
  if(/^\d{4}-\d{2}-\d{2}$/.test(toLatinDigits(s))){
    const iso=toLatinDigits(s),d=new Date(iso+'T00:00:00Z');
    if(iso>='1900-01-01'&&iso<='2199-12-31'&&Number.isFinite(+d)&&d.toISOString().slice(0,10)===iso)return iso;
  }
  return parseChequeDay(s)||undefined;
};
type Line={name:string;quantity:string;unit_price_rial:string;line_total_rial:string};
function lines(s:string){
  const rows:Line[]=[];
  for(const line of s.split('\n')){
    const parts=line.split('|').map(v=>v.trim());
    if(parts.length!==4||!shortText(parts[0]))return;
    const quantity=toLatinDigits(parts[1]).replace('٫','.');
    const price=amount(parts[2]),total=amount(parts[3]);
    if(!/^\d{1,12}(\.\d{1,6})?$/.test(quantity)||+quantity<=0||!price||!total)return;
    rows.push({name:parts[0],quantity,unit_price_rial:price,line_total_rial:total});
  }
  return rows.length<=20&&s.length<=1500?rows:undefined;
}

function question(g:Guide):Question|null{
  const {kind,person,fields:f={}}=g.answers;
  if(!kind)return {field:'kind',prompt:'این پیام یا فایل مربوط به چیست؟',choices:[
    option('payment','رسید پرداخت یا انتقال به شخص'),option('receipt','رسید دریافت از شخص'),
    option('transfer','انتقال بین حساب‌های خودم'),option('cheque','چک'),option('document','فاکتور خرید')]};
  const cheque=kind==='cheque',received=f.direction==='received',invoice=kind==='document';
  if(cheque&&!f.direction)return {field:'direction',prompt:'نوع چک چیست؟',choices:[
    option('received','دریافتی'),option('issued','صادره')]};
  if(kind!=='transfer'&&!person)return {field:'person',
    prompt:cheque?(received?'چک را از چه کسی گرفتید؟':'چک در وجه چه کسی صادر شده؟'):
      invoice?'فاکتور مربوط به کدام فروشنده است؟':kind==='receipt'?'چه کسی واریز کرده؟':'گیرندهٔ وجه کیست؟',
    choices:g.people.map(accountChoice)};
  if(received&&!f.payee_name)return {field:'payee_name',prompt:'نام کامل ذی‌نفع چک (در وجه) را بنویسید.',
    parse:s=>shortText(s)&&!['نامشخص','نامعلوم'].includes(s)?s:undefined};
  if(invoice&&!f.invoice_no)return {field:'invoice_no',prompt:'شمارهٔ فاکتور چیست؟',parse:s=>shortText(toLatinDigits(s))};
  const value=invoice?'invoice_total_rial':'amount_rial';
  if(!f[value])return {field:value,prompt:invoice?'جمع نهایی فاکتور را به ریال بنویسید.':'مبلغ را به ریال بنویسید. مثلاً ۱٬۲۵۰٬۰۰۰',parse:amount};
  if(invoice){
    if(!f.line_items)return {field:'line_items',prompt:'هر کالا را در یک سطر وارد کنید. حداکثر ۲۰ سطر.\nنام | تعداد | فی به ریال | جمع ردیف به ریال\nمثال\nسیمان | ۲ | ۱۰۰۰۰ | ۲۰۰۰۰',parse:lines};
    return null;
  }
  if(kind==='transfer'){
    if(!f.from_account_id)return {field:'from_account_id',prompt:'از کدام حساب؟',choices:g.accounts.map(accountChoice)};
    if(!f.to_account_id)return {field:'to_account_id',prompt:'به کدام حساب خودتان؟',
      choices:g.accounts.filter(a=>a.id!==f.from_account_id).map(accountChoice)};
  }else if(!('account_id' in f)){
    const list=g.accounts.filter(a=>!cheque||g.banks.some(b=>b.id===a.id)).map(accountChoice);
    return {field:'account_id',prompt:received?'حساب اختیاری برای واریز چک کدام است؟':
      kind==='receipt'?'مبلغ به کدام حساب واریز شد؟':cheque?'چک از کدام حساب صادر شده؟':'از کدام حساب پرداخت کردید؟',
      choices:received?[...list,option('none','فعلاً انتخاب نمی‌کنم',null)]:list};
  }
  if(!('bank' in f)){
    const names=[...new Set([...g.banks.filter(b=>b.owner===person||b.id===f.account_id||b.id===f.from_account_id).map(b=>b.bank),
      'ملت','ملی','صادرات','تجارت','سپه','پاسارگاد'].filter(Boolean))].slice(0,12);
    return {field:'bank',prompt:cheque?'نام بانک صادرکننده را انتخاب کنید یا بنویسید.':'نام بانک را انتخاب کنید یا بنویسید.',
      choices:[...names.map(name=>option('bank'+digest(name).slice(0,16),name.slice(0,48),name)),...(cheque?[]:[skip])],parse:shortText};
  }
  if(cheque){
    if(!f.due_date)return {field:'due_date',prompt:'سررسید چک را شمسی یا میلادی بنویسید. مثلاً ۱۴۰۵/۱۰/۱۵ یا 2027-01-05',parse:day};
    if(!f.description)return {field:'description',prompt:'چک بابت چیست؟',parse:s=>shortText(s)&&chequePurpose(s)?s:undefined};
    if(!('sayad_no' in f))return {field:'sayad_no',prompt:'شناسهٔ ۱۶ رقمی صیاد را وارد کنید یا از این مرحله بگذرید.',
      choices:[skip],parse:s=>/^\d{16}$/.test(toLatinDigits(s))?toLatinDigits(s):undefined};
    return null;
  }
  if(!('bank_number' in f))return {field:'bank_number',prompt:'شمارهٔ حساب، کارت یا شبا را بنویسید یا انتخاب کنید.',
    choices:[...g.banks.filter(b=>b.number&&(!f.bank||b.bank===f.bank)&&(b.owner===person||b.id===f.account_id||b.id===f.from_account_id))
      .map(b=>option('id'+b.id.slice(0,16),b.bank.slice(0,40)+' '+mask(b.number),b.number)),skip],
    parse:s=>/^(?:\d{1,30}|IR\d{24})$/.test(toLatinDigits(s).toUpperCase())?toLatinDigits(s).toUpperCase():undefined};
  if(!('tracking_no' in f))return {field:'tracking_no',prompt:'شمارهٔ پیگیری را وارد کنید یا از این مرحله بگذرید.',
    choices:[skip],parse:s=>/^[A-Za-z0-9-]{1,60}$/.test(toLatinDigits(s))?toLatinDigits(s):undefined};
  if(!f.occurred_on)return {field:'occurred_on',prompt:'تاریخ عملیات را شمسی یا میلادی وارد کنید. مثلاً ۱۴۰۵/۱۰/۱۵ یا 2027-01-05',
    choices:[option('same','روز پیام · '+faDate(g.day),g.day)],parse:day};
  if(kind==='payment'&&!('settles' in f))return {field:'settles',prompt:'پرداخت برای چه بود؟',
    choices:[option('expense','هزینهٔ جدید',false),option('settle','تسویهٔ بدهی',true)]};
  return null;
}

function preview(g:Guide){
  const {kind,person,fields:f={}}=g.answers;
  const info=[kind==='document'?'فاکتور خرید · بدون ثبت پرداخت':kind==='cheque'?
    (f.direction==='received'?'چک دریافتی':'چک صادره'):labels[kind!]];
  if(person)info.push((f.direction==='received'?'تحویل‌دهنده':kind==='cheque'?'در وجه':'طرف حساب')+' · '+
    (g.people.find(p=>p.id===person)?.name||'شخص در دسترس نیست'));
  for(const [field,v] of Object.entries(f)){
    if(v==null||['category_code','title','direction','destination_account_id'].includes(field))continue;
    if(field==='line_items'){
      for(const line of v as Line[])info.push(line.name+' × '+line.quantity+' · فی '+money(line.unit_price_rial)+' · جمع '+money(line.line_total_rial));
      continue;
    }
    const label=field==='bank_number'?'شمارهٔ بانکی':field==='bank'&&kind==='cheque'?'بانک صادرکننده':labels[field];
    const display=field.endsWith('account_id')?g.accounts.find(a=>a.id===v)?.name||'حساب در دسترس نیست':
      field.endsWith('_rial')?money(v):field==='settles'?(v?'بله':'خیر'):
      ['occurred_on','due_date'].includes(field)?faDate(String(v)):field==='bank_number'?mask(String(v)):String(v);
    info.push(label+' · '+display);
  }
  info.push('تعداد پیوست‌ها · '+g.item.files.length.toLocaleString('fa-IR'));
  return info.join('\n');
}

function rpc(db:SupabaseClient,b:PersonalBot){
  return async(action:string,args:object)=>{
    const {data,error}=await db.rpc('telegram_assistant',{p_revision:b.revision,p_chat:b.chat_id,p_request:{...args,action}});
    if(error||!data)throw Error('Manual session unavailable');
    return data as Guide;
  };
}

export function resumeButton(id:string){
  return {text:'ثبت دستی '+id.slice(0,8),callback_data:'resume:'+id};
}

async function ask(g:Guide,api:BotApi,chat:string,page=0){
  const q=question(g);
  const button=(text:string,code:string)=>({text,callback_data:'g:'+g.token+':'+code});
  const rows:ReturnType<typeof button>[][]=[];
  const duplicate=g.item.files.some(f=>f.duplicate);
  const header=g.project+' · '+g.item.id.slice(0,8)+'\n'+(duplicate?'این فایل قبلاً ارسال شده است. پیش از ثبت در پنل بررسی کنید.\n':'');
  let text=header;
  if(q){
    text+=q.prompt;
    if(q.choices){
      if(!q.choices.length)text+='\nگزینه‌ای موجود نیست. شخص یا حساب را در پنل بسازید و از /queue ادامه دهید.';
      const start=page*6;
      for(const choice of q.choices.slice(start,start+6))rows.push([button(choice.title,choice.code)]);
      const nav=[];
      if(page>0)nav.push(button('قبلی','page'+(page-1)));
      if(start+6<q.choices.length)nav.push(button('بعدی','page'+(page+1)));
      if(nav.length)rows.push(nav);
    }
  }else{
    text+=preview(g)+'\nاطلاعات را بررسی کنید. هنوز ثبت نهایی نشده است.';
    if(!duplicate)rows.push([button('تأیید و ثبت','confirm')]);
    rows.push([button('ذخیره برای بررسی در پنل','save')]);
  }
  if(g.answers.kind)rows.push([button('شروع دوباره','reset')]);
  rows.push([{text:'حذف پیش‌نویس',callback_data:'remove:'+g.item.id+':'+g.item.revision}]);
  await api.send(chat,text,{inline_keyboard:rows},g.message);
  if(q?.parse)await api.send(chat,'پاسخ ثبت دستی\n'+q.prompt+'\ng:'+g.token+':reply',
    {force_reply:true,input_field_placeholder:'پاسخ را اینجا بنویسید'});
}

export async function resumeGuide(db:SupabaseClient,b:PersonalBot,api:BotApi,id:string){
  if(b.chat_id)await ask(await rpc(db,b)('resume',{id}),api,b.chat_id);
}

export async function guideUpdate(db:SupabaseClient,b:PersonalBot,api:BotApi,u:TgUpdate){
  const cb=u.callback_query,m=cb?.message??u.message,chat=b.chat_id;
  const prompt=m?.reply_to_message;
  const raw=cb?.data??(prompt?.text?.startsWith('پاسخ ثبت دستی\n')?prompt.text.split('\n').at(-1):'');
  if(!raw||!(/^(g|resume):/.test(raw)))return false;
  if(!m||!chat||m.chat.type!=='private'||String(m.chat.id)!==chat||String((cb??m).from?.id)!==chat||
    String((cb?m:prompt)?.from?.id)!==b.bot_id)return true;
  if(cb)await api.answer?.(cb.id).catch(()=>undefined);
  const call=rpc(db,b);
  try{
    if(cb&&/^resume:[a-f0-9-]{36}$/.test(raw)){
      await resumeGuide(db,b,api,raw.slice(7));
      return true;
    }
    const match=/^g:([a-f0-9-]{36}):([a-zA-Z0-9-]{1,24})$/.exec(raw);
    if(!match||!!cb===(match[2]==='reply'))return true;
    const [,token,code]=match;
    const g=await call('read',{token}),q=question(g);
    if(code==='reset'){
      await ask(await call('answer',{token,answers:{}}),api,chat);
    }else if(!q){
      if(!['save','confirm'].includes(code)||code==='confirm'&&g.item.files.some(f=>f.duplicate))throw Error();
      await call(code,{token});
      await api.send(chat,code==='save'?'پیش‌نویس در «پیام‌ها» ذخیره شد. ثبت مالی انجام نشد.':
        g.answers.kind==='cheque'?'چک ثبت اولیه شد. شماره و وضعیت صیاد را در پنل تکمیل کنید.':
        g.answers.kind==='document'?'فاکتور در اسناد ثبت شد. پرداختی ایجاد نشد.':'ثبت انجام شد.',undefined,g.message);
    }else if(/^page\d+$/.test(code)&&Number(code.slice(4))*6<(q.choices?.length||0)){
      await ask(g,api,chat,Number(code.slice(4)));
    }else{
      const choices=q.choices?.filter(c=>c.code===code)??[];
      const value=cb?(choices.length===1?choices[0].value:undefined):q.parse?.(m.text?.trim()||'');
      if(value===undefined){
        await api.send(chat,'پاسخ معتبر نیست. دوباره همان مرحله را تکمیل کنید.');
        await ask(g,api,chat);
        return true;
      }
      const answers=g.answers;
      if(q.field==='kind'||q.field==='person')answers[q.field]=String(value);
      else{
        const fields=answers.fields??={};
        fields[q.field]=value;
        if(q.field==='invoice_no')Object.assign(fields,{title:'فاکتور خرید '+value,category_code:'purchase'});
        if(q.field==='bank_number'&&answers.kind==='payment'&&cb&&value){
          const dest=g.banks.find(a=>a.owner===answers.person&&a.ownership==='person'&&a.number===value&&code==='id'+a.id.slice(0,16));
          if(dest)fields.destination_account_id=dest.id;
        }
      }
      await ask(await call('answer',{token,answers}),api,chat);
    }
  }catch{
    await api.send(chat,'این مرحله در دسترس نیست یا وضعیت تغییر کرده است. پیش از تکرار، /queue را بررسی کنید.');
  }
  return true;
}
