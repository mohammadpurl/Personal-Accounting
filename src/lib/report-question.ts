import type {Dossier,Named,Work} from './dossier';
import {addDays,daysBetween,formatJalali,jalaliToIso,todayTehran} from './jalali';
import {toPersianDigits as fa} from './money';
import {normFa} from './text';

type Topic='tasks'|'due'|'progress'|'balances'|'stock';
type Intent={topic:Topic; term:string; code?:string; delay?:number; days?:number; until?:string; direction?:string; period?:'late'|'exact'}
  |{topic:'notice';message:string};
export type Source={topic:'progress'|'balances'|'stock';key:string;label:string};
export type Answer={text:string;rows?:string[];sources?:Source[];choices?:{label:string;code:string;query:string}[];error?:boolean};
const clean=(s:string)=>normFa(s).replace(/[\u064b-\u065f\u0640]/g,'').replace(/ۀ/g,'ه').replace(/\.+$/,'').replace(/[؟?!،]/g,' ').replace(/\s+/g,' ').trim();
const display=(s:string)=>s.replace(/[\u0000-\u001f\u202a-\u202e\u2066-\u2069]/g,' ');
export const rial=(n:bigint)=>n.toLocaleString('fa-IR')+' ریال';
const notice=(message:string):Intent=>({topic:'notice',message});
const help='دربارهٔ هزینه یا پیشرفت مرحله، کارهای عقب‌افتاده، موجودی، مانده حساب یا چک‌های هفت روز آینده بپرسید.';
const horizon='گزارش فقط چک‌های باز معوق تا پایان روز هفتم آینده را پوشش می‌دهد.';
const numbers=['صفر','یک','دو','سه','چهار','پنج','شش','هفت','هشت','نه','ده'];
const dayCount=/(\d+|صفر|یک|دو|سه|چهار|پنج|شش|هفت|هشت|نه|ده)\s*روز/;
const count=(s:string)=>/^\d+$/.test(s)?Number(s):numbers.indexOf(s);

export function parseQuestion(raw:string):Intent {
  if(!raw.trim()||raw.length>400)return notice(help);
  let q=clean(raw);
  const code=q.match(/ #([a-f0-9-]{8,36})$/)?.[1];
  if(code)q=q.slice(0,-code.length-2);
  q=q.replace(/ (نشان بده|نشون بده|نمایش بده|را بگو|رو بگو)$/,'');
  if(/کنید|کن$|کن |بپرداز|بزن|بده$|واریز|ثبتش|بفرست|بساز|حذف|تسویه کن/.test(q))
    return notice('این بخش فقط گزارش می‌دهد. هیچ پرداختی ثبت نشده و هیچ تغییری انجام نشد.');
  if(/نقدینگی|کم میار|کم می آور|کسری.*(?:دار|چک)|چک.*کسری/.test(q))
    return notice('برای پیش‌بینی کسری، ماندهٔ معتبر حساب و همهٔ تعهدات دوره لازم است. این اطلاعات کامل نیست. '+horizon);
  q=q.replace(/^(لطفا |بگو |به من )+/,'');
  let topic:Topic;
  let delay:number|undefined,days:number|undefined,until:string|undefined,direction:string|undefined;
  let period:'late'|'exact'|undefined;
  if(/هزینه|خرج|پیشرفت|مرحله|مراحل|بودجه/.test(q)){
    topic='progress';
    q=q.replace(/(?<!\S)(?:هزینه ?های|هزینه|خرج|پیشرفت|مرحله|مراحل|بودجه|مانده|مونده|باقی|شده|شد)(?!\S)/g,' ');
  }else if(/چک|سررسید/.test(q)){
    if((q.match(/امروز|فردا|معوق/g)?.length??0)>1)return notice('یک بازه انتخاب کنید. مثلاً «چک‌های تا فردا» شامل معوق‌ها، امروز و فرداست.');
    topic='due';
    if(/ماه|سال|هفته بعد|هفته آینده/.test(q))return notice(horizon);
    if(/\d[.٫]\d+\s*روز/.test(q))return notice('تعداد روز را به صورت عدد صحیح بنویسید.');
    const date=q.match(/(?:^| )تا (1[34]\d\d)[/-](\d{1,2})[/-](\d{1,2})(?= |$)/);
    if(date){
      try{until=jalaliToIso({jy:+date[1],jm:+date[2],jd:+date[3]})}
      catch{return notice('تاریخ شمسی معتبر نیست.')}
      q=q.replace(date[0],' ');
    }
    const span=q.match(dayCount);
    if(span){
      days=count(span[1]);
      if(days>7||until)return notice(horizon);
      q=q.replace(span[0],' ');
    }
    if(/امروز|فردا/.test(q)){
      if(days!=null||until)return notice(horizon);
      if(!/(^| )تا /.test(q))period='exact';
      days=q.includes('فردا')?1:0;
    }
    if(q.includes('معوق')&&days==null&&!until)period='late';
    const issued=/صادره|پرداختی/.test(q),received=q.includes('دریافتی');
    if(issued!==received)direction=issued?'issued':'received';
    q=q.replace(/(?<!\S)(?:معوق(?: ها)?|چک(?: ?هایی| ?های| ?ها|ی)?|سررسید|صادره|پرداختی|دریافتی|امروز|فردا|دیگه|دیگر|آینده|بعد|پیش رو|داریم|دارم)(?!\S)/g,' ');
  }else if(/تأخیر|تاخیر|عقب|کار ?ها|وظیفه|وظایف/.test(q)){
    topic='tasks';
    if(/\d[.٫]\d+\s*روز/.test(q))return notice('تعداد روز را به صورت عدد صحیح بنویسید.');
    const span=q.match(dayCount);
    if(span){
      if(!/(بیشتر از|بیش از|بالای)/.test(q))return notice('حد تأخیر را مثل «بیشتر از سه روز» بنویسید.');
      delay=count(span[1]);
      if(delay>36500)return notice(help);
      q=q.replace(span[0],' ');
    }else if(/تأخیر|تاخیر|عقب|معوق/.test(q))delay=0;
    q=q.replace(/(?<!\S)(?:کار ?های|کار ?ها|وظایف|وظیفه|بیشتر از|بیش از|بالای|عقب ?افتاده(?: اند| ان)?|تاخیر|تأخیر|دارند|دارن|معوق|مسئول|باز)(?!\S)/g,' ');
  }else if(/بدهی|طلب|مانده حساب|مانده ی حساب|مونده حساب|پیش پرداخت/.test(q)){
    topic='balances';
    q=q.replace(/(?<!\S)(?:بدهی|طلب|مانده (?:ی )?حساب|مونده حساب|پیش پرداخت)(?!\S)/g,' ');
  }else if(/موجودی|مصالح|انبار/.test(q)){
    topic='stock';
    q=q.replace(/(?<!\S)(?:موجودی|مصالح|انبار)(?!\S)/g,' ');
  }else return notice(help);
  const term=q.split(/\s+/).filter(w=>!['تا','چه','کدام','کدوم','چقدر','چقدره','چقد','چند','چیه','چطور','چطوره','است','هست','هستند','هستن','از','برای','به','را','رو','ی','همه','لیست','فهرست'].includes(w)).join(' ').trim().replace(/^(?:و |و$)| و$/g,'');
  return {topic,term,code,days,delay,until,direction,period};
}

function resolve(items:Named[],intent:Exclude<Intent,{topic:'notice'}>,raw:string,label:string):Named|Answer|undefined {
  const {term,code}=intent;
  if(!term&&!code)return;
  const candidates=items.filter(x=>{
    const name=clean(x.name);
    return (!code||x.id.startsWith(code))&&(name===term||(' '+name+' ').includes(' '+term+' '));
  });
  if(!candidates.length)return {text:label+' با این نام در گزارش پروژه پیدا نشد.'};
  if(candidates.length===1)return candidates[0];
  const choices=candidates.slice(0,10).map(x=>{
    const key=candidates.some(y=>y!==x&&y.id.startsWith(x.id.slice(0,8)))?x.id:x.id.slice(0,8);
    return {label:display(x.name)+' '+display(x.role||''),code:key,query:raw.replace(/\s*#[a-f0-9-]+$/i,'').trim()+' #'+key};
  });
  return {text:'کدام '+label+' را می‌خواهید؟'+(candidates.length>10?' برای گزینه‌های بیشتر نام دقیق‌تری بنویسید.':''),choices};
}

function calculate(w:Work,people:Named[],intent:Intent,raw:string):Answer{
  if(intent.topic==='notice')return {text:intent.message};
  const today=w.today??todayTehran();
  const asOf='همهٔ سوابق ثبت‌شده · تاریخ گزارش '+formatJalali(today)+' به وقت تهران';
  const empty='ردیفی با این شرایط پیدا نشد.';
  const {topic,term}=intent;
  if(topic==='progress'){
    const stages=w.progress.map(s=>({id:s.id??'',name:s.name}));
    const stage=resolve(stages,intent,raw,'مرحله');
    if(stage&&'text' in stage)return stage;
    const list=w.progress.filter(s=>!stage||(s.id??'')===stage.id&&s.name===stage.name);
    const lines=list.map(s=>{
      const cost=BigInt(s.spent);
      const base=display(s.name)+' · پیشرفت '+fa(s.pct)+'٪ · هزینه '+rial(cost);
      if(s.budget==null)return base+' · بودجه تعیین نشده است.';
      const left=BigInt(s.budget)-cost;
      return base+' · بودجه '+rial(BigInt(s.budget))+' · '+(left<0n?'اضافه‌هزینه '+rial(-left):'مانده '+rial(left));
    });
    return {text:[asOf,'مبنای هزینه، تراکنش‌های هزینه‌ای و تعهدات ابطال‌نشده',...lines.length?lines:[empty]].join('\n'),
      sources:list.flatMap(s=>s.id?[{topic,key:s.id,label:display(s.name)}]:[])};
  }
  if(topic==='stock'){
    const list=w.stock.filter(s=>!term||clean(s.material)===term);
    const lines=list.map(s=>display(s.material)+' · '+'\u2066'+fa(s.qty)+'\u2069'+' '+display(s.measure||'واحد نامشخص'));
    return {text:[asOf,'جمع مقادیر اسناد و یادداشت‌های تأییدشده است و موجودی قطعی انبار نیست.',...lines.length?lines:[empty]].join('\n'),
      sources:[...new Set(list.map(s=>s.material))].map(key=>({topic,key,label:display(key)}))};
  }
  const person=resolve(people,intent,raw,'شخص');
  if(person&&'text' in person)return person;
  const match=(r:{person:string})=>!person||person.id===r.person;
  const names=new Map(people.map(p=>[p.id,display(p.name)]));
  const name=(id:string)=>names.get(id)||'پرونده '+id.slice(0,8);
  if(topic==='balances'){
    const list=w.balances.filter(match);
    const lines=list.map(b=>{
      const amount=BigInt(b.amount);
      return name(b.person)+' · '+(amount>0n?'بدهی پروژه به شخص ':amount<0n?'پیش‌پرداخت پروژه به شخص ':'تسویه ')+rial(amount<0n?-amount:amount);
    });
    return {text:[asOf,'تعهدات و تراکنش‌های غیرهزینه‌ای، بدون انتقال و ابطال',...lines.length?lines:['سابقه‌ای برای محاسبهٔ مانده پیدا نشد.']].join('\n'),
      sources:list.map(b=>({topic,key:b.person,label:name(b.person)}))};
  }
  if(topic==='tasks'){
    const rows=w.tasks.filter(t=>match(t)&&!t.done&&(intent.delay==null||t.late&&daysBetween(t.due,today)>intent.delay))
      .map(t=>display(t.title)+' · '+name(t.person)+' · موعد '+formatJalali(t.due)+(t.late?' · '+fa(daysBetween(t.due,today))+' روز تأخیر':''));
    const filter=intent.delay==null?'':intent.delay?' با بیش از '+fa(intent.delay)+' روز تأخیر':' عقب‌افتاده';
    return {text:[asOf,'کارهای باز'+filter+' · '+fa(rows.length)+' مورد',...rows.length?rows:[empty]].join('\n')};
  }
  const end=intent.until??addDays(today,intent.days??7);
  if(end<today||end>addDays(today,7))return {text:horizon};
  const due=w.due.filter(c=>match(c)&&(intent.period==='late'?c.date<today:intent.period==='exact'?c.date===end:c.date<=end)&&(!intent.direction||intent.direction===c.direction));
  const direction=(d:string)=>d==='issued'?'صادره':'دریافتی';
  const range=intent.period==='late'?'فقط معوق‌ها':(intent.period==='exact'?'فقط ':'از معوق‌ها تا پایان ')+formatJalali(end);
  const lines=['چک‌های باز'+(person?' · '+name(person.id):'')+' · '+range+' · امروز '+formatJalali(today)+' تهران'];
  for(const [group,label] of [[-1,'معوق'],[0,'امروز'],[1,'آینده']] as const){
    if(intent.period==='late'&&group!==-1||intent.period==='exact'&&group!==Math.sign(daysBetween(today,end)))continue;
    const totals=(intent.direction?[intent.direction]:['issued','received']).map(d=>{
      const groupRows=due.filter(c=>c.direction===d&&Math.sign(daysBetween(today,c.date))===group);
      return direction(d)+' '+fa(groupRows.length)+' فقره، '+rial(groupRows.reduce((s,c)=>s+BigInt(c.amount),0n));
    });
    lines.push(label+' · '+totals.join(' | '));
  }
  if(!due.length)lines.push(empty);
  return {text:lines.join('\n'),rows:due.map(c=>formatJalali(c.date)+' · '+direction(c.direction)+' · '+name(c.person)+' · '+rial(BigInt(c.amount)))};
}

export function answerWork(w:Work,people:Named[],query:string){
  return calculate(w,people,parseQuestion(query),query).text;
}
export function reportFailure(e:unknown):Answer{
  const {code,status}=(e??{}) as {code?:string;status?:number};
  return {error:true,text:['42501','23514','P0002','PGRST301'].includes(code||'')||[400,401,403].includes(status??0)
    ?'دسترسی مالک به پروژه تأیید نشد. ورود یا اتصال خود را بررسی کنید.'
    :'دریافت گزارش ممکن نشد. دوباره تلاش کنید.'};
}
export async function askReport(raw:string,call:(request:object)=>Promise<Dossier>):Promise<Answer>{
  const intent=parseQuestion(raw);
  try{
    const {project,people,work}=await call({action:'report',topic:intent.topic});
    if(!work?.today||work.topic!==intent.topic||!Array.isArray(people))throw Error('report unavailable');
    const answer=calculate(work,people,intent,raw);
    return {...answer,text:display(project)+'\n'+answer.text};
  }catch(e){return reportFailure(e)}
}
