import {askReport} from './report-question';
export {answerWork} from './report-question';
export type Named = {id:string; name:string; role?:string; kind?:string};
export type Work = {
  today?:string;topic?:string;
  tasks:{id:string;title:string;due:string;late:boolean;done:boolean;person:string;stage?:string}[];
  progress:{id?:string;name:string;pct:number;spent:string;budget?:string|null}[];
  balances:{person:string;amount:string}[];
  due:{id?:string;person:string;date:string;amount:string;direction:string}[];
  stock:{material:string;measure:string|null;qty:string}[];
};
export function workLines(w:Work,people:Named[]){
  const name=(id:string)=>people.find(p=>p.id===id)?.name||id.slice(0,8);
  const money=(v:string)=>BigInt(v).toLocaleString('fa-IR')+' ریال';
  return [
    ...w.tasks.filter(t=>!t.done).map(t=>(t.late?'عقب‌افتاده • ':'کار • ')+t.title+' · '+name(t.person)+' · '+t.due),
    ...w.due.map(c=>(c.direction==='issued'?'چک صادره ':'چک دریافتی ')+name(c.person)+' · '+c.date+' · '+money(c.amount)),
    ...w.balances.map(b=>name(b.person)+' · '+(BigInt(b.amount)>0n?'بدهی ':'پیش‌پرداخت ')+money(b.amount.replace('-',''))),
    ...w.stock.map(x=>'جمع اسناد '+x.material+' · '+x.qty+' '+(x.measure||'')),
    ...w.progress.map(x=>x.name+' · '+x.pct+'٪ · هزینه '+money(x.spent)+(x.budget&&BigInt(x.spent)>BigInt(x.budget)?' • بیش از بودجه':'')),
  ];
}
export type Card = {id:string;kind:string;result?:{created?:{table:string;id:string}[]}|null;fields:Record<string,string|number|boolean|string[]>;guess_reason:Record<string,string>};
export type RecordItem = {id:string;revision:string;channel:string;date:string;status:string;text?:string;cards:Card[];
  files:{id:string;kind:string;transcript?:string;caption?:string;ocr?:string;duplicate:boolean}[]};
export type Dossier = {project:string;people:Named[];accounts:Named[];stages:Named[];items:RecordItem[];work?:Work;
  entries:{id:string;kind:string;day:string;description:string;amount:string}[]};
export const labels:Record<string,string> = {
  invoice_no:'شماره فاکتور',invoice_total_rial:'جمع فاکتور به ریال',source_number:'مبدأ',destination_number:'مقصد',bank_number:'شماره بانکی',
  synopsis:'خلاصهٔ سند',temporary:'ثبت موقت',payee_name:'در وجه',
  block:'بلوک',floor:'طبقه',unit:'واحد',material:'مصالح',measure:'واحد اندازه‌گیری',quantity:'مقدار',
  payment:'پرداخت',receipt:'دریافت',transfer:'انتقال',work_log:'کارکرد',daily_note:'یادداشت',document:'سند',cheque:'چک',stage_progress:'پیشرفت',
  amount_rial:'مبلغ به ریال',wage_rial:'دستمزد هر نفر به ریال',headcount:'تعداد',account_id:'حساب',person_id:'شخص',crew_person_id:'کارگر یا گروه',
  stage_id:'مرحله',description:'شرح',occurred_on:'تاریخ',paid:'پرداخت شده',settles:'تسویه بدهی',title:'عنوان',body:'متن',due_date:'سررسید',
  work_date:'روز کار',note_date:'تاریخ',category_code:'دسته',to_account_id:'مقصد',from_account_id:'مبدأ',direction:'جهت',progress_pct:'درصد',
  ready:'منتظر تأیید',failed:'پردازش ناموفق',processing:'در حال پردازش',queued:'در صف',confirmed:'ثبت‌شده',transaction:'تراکنش',obligation:'تعهد',
  voice:'ویس',image:'تصویر',video:'ویدیو',other:'فایل',bank:'بانک',tracking_no:'شماره پیگیری',sayad_no:'شماره صیاد',method:'روش',status:'وضعیت',
  worker:'کارگر',supplier:'فروشنده',contractor:'پیمانکار',crew:'گروه',supervisor:'ناظر',designer:'طراح',partner:'شریک',office:'اداره'
};
export function sourceText(i:RecordItem,includeVoice=true) {
  return [i.text,...i.files.flatMap(f=>[f.duplicate?'هشدار • این فایل قبلاً ارسال شده است':null,f.caption,
    f.kind==='voice'?(includeVoice?'متن ویس • '+(f.transcript||'هنوز آماده نیست'):null):labels[f.kind],f.ocr])].filter(Boolean).join('\n');
}
export function summary(c:Card,d:Dossier) {
  const refs=[...d.people,...d.accounts,...d.stages];
  return [labels[c.kind],...Object.entries(c.fields).filter(([k,v])=>!['manual_entry','media_ids','attachments','temporary','draft_target','line_items','destination_account_id','is_financial'].includes(k)&&v!=null).map(([k,v])=>
    (labels[k]||k)+' '+(refs.find(x=>x.id===v)?.name??(typeof v==='boolean'?(v?'بله':'خیر'):String(v)))),
    ...Object.values(c.guess_reason).map(x=>'نیاز به بررسی • '+x)].join(' · ');
}
export function entryLine(e:Dossier['entries'][number]) {
  return [e.day,labels[e.kind],BigInt(e.amount).toLocaleString('fa-IR')+' ریال',e.description].join(' · ');
}
export const commands = 'برای مالک پروژه در گفت‌وگوی خصوصی\n/people فهرست اشخاص\n/file کدشخص برای پرونده\n/queue برای بررسی و تأیید پیام‌ها\n/accounts حساب‌ها\n/report پیشرفت، کارها و سررسیدها\n/find عبارت برای جست‌وجو\n/ask هزینه اسکلت چقدر است؟';
export async function handleDossier(text:string,call:(body:object)=>Promise<Dossier>,send:(s:string)=>Promise<void>){
  const [cmd,...args]=text.split(/\s+/);
  const [id,revision,...people]=args;
  const code=/^[a-f0-9-]{8,36}$/;
  if(cmd==='/confirm'||cmd==='/reject'){
    if(!code.test(id)||!/^[a-f0-9]{12}$/.test(revision)|| (cmd==='/confirm'&&(!people.length||people.some(p=>p!=='skip'&&!/^[a-f0-9-]{8,36}(:[a-f0-9-]{8,36})?$/.test(p))))) return send(commands);
    await call({action:cmd.slice(1),id,revision,people});
    return send(cmd==='/confirm'?'موارد انتخاب‌شده در پرونده ثبت شدند.':'پیام رد شد. اصل آن در بایگانی باقی می‌ماند.');
  }
  if(cmd==='/file'&&!code.test(id)) return send(commands);
  if(cmd==='/ask'){
    const answer=await askReport(args.join(' '),call);
    const lines=[...answer.text.split('\n'),...(answer.rows||[]),...(answer.choices||[]).map(x=>x.label+' #'+x.code)];
    if(answer.choices)lines.push('کد همراه با # را به پایان پرسش اضافه کنید و /ask را دوباره بفرستید.');
    let message='';
    for(const line of lines){
      if(message.length+line.length>3400){
        message+='\nفهرست کامل در گزارش‌های وب در دسترس است.';
        break;
      }
      message+=(message?'\n':'')+line;
    }
    return send(message);
  }
  const page=cmd==='/find'?1:Number(args[cmd==='/file'?1:0]||1);
  if(!Number.isInteger(page)||page<1||page>10000) return send(commands);
  const d=await call({action:cmd==='/report'?'report':cmd==='/find'?'search':cmd==='/file'?'history':cmd==='/people'?'people':'queue',q:args.join(' '),person:id,offset:20*(page-1)});
  const lines=[d.project];
  let more=false;
  if(cmd==='/report'&&d.work){
    lines.push(...workLines(d.work,d.people));
  }else if(cmd==='/accounts'){
    lines.push(...d.accounts.map(a=>a.name+' '+a.id.slice(0,8)));
  }else if(cmd==='/people'){
    lines.push(...d.people.slice((page-1)*20,page*20).map(p=>p.name+' '+(p.role||labels[p.kind||'']||'')+' /file '+p.id.slice(0,8)));
    more=d.people.length>page*20;
  }else{
    if(cmd==='/file') {
      lines.push(d.people.find(p=>p.id.startsWith(id))?.name||'پرونده',...d.entries.map(entryLine));
    }
    for(const i of d.items){
      lines.push(new Date(i.date).toLocaleDateString('fa-IR',{timeZone:'Asia/Tehran'})+' · '+labels[i.status]+(cmd==='/queue'?' · '+i.id.slice(0,8):''),sourceText(i),
        ...i.files.map(f=>'/original '+f.id),...i.cards.map((c,n)=>(n+1)+') '+summary(c,d)));
      if(i.status==='ready'){
        const key=i.id.slice(0,8)+' '+i.revision;
        if(i.cards.length) lines.push('پس از بررسی، برای هر ردیف یک کد از /people بنویسید. برای تعیین حساب، کد شخص و حساب را مثل 12345678:abcdef12 وارد کنید. فهرست حساب‌ها /accounts و حذف ردیف با skip است.',
          '/confirm '+key+' '+i.cards.map(c=>String(c.fields.crew_person_id||c.fields.person_id||'کدشخص').slice(0,8)).join(' '));
        if(!i.cards.length)lines.push('برای ثبت دستی به «پیام‌ها» در پنل پروژه بروید.');
        lines.push('/reject '+key);
      }
    }
    more=d.items.length===20||d.entries.length===20;
  }
  if(lines.filter(Boolean).length<=(cmd==='/file'?2:1)) lines.push('موردی پیدا نشد.');
  if(more) lines.push(cmd==='/find'?'۲۰ نتیجهٔ اول • عبارت دقیق‌تری بنویسید':cmd+' '+(cmd==='/file'?id+' ':'')+(page+1));
  const body=lines.filter(Boolean).join('\n');
  for(let start=0;start<body.length;start+=3500) await send(body.slice(start,start+3500));
}
