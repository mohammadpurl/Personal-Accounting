import type {ExtractContext,Extraction} from '../../src/lib/ai/extract';
import {toPersianDigits as fa} from '../../src/lib/money';

export const context:ExtractContext={
  today:'2026-12-25',
  people:[{id:'p1',name:'علی نمونه'},{id:'p2',name:'مریم آزمایشی'}],
  accounts:[{id:'a1',name:'تنخواه',ledgerKind:'project'},{id:'a2',name:'حساب کارگاه',ledgerKind:'project'}],
  stages:[{id:'s1',name:'اسکلت'}],
};
type Card=Extraction['cards'][number];
export type Sample={
  id:string;
  text?:string;
  image?:string[];
  duplicate?:boolean;
  // A simulated provider reply for offline regression, never included in the provider input.
  reply:Partial<Card>;
  kind:string;
  fields:Record<string,unknown>;
  warning?:string;
};
const toman=(value:number)=>({value,unit:'toman' as const});
const rial=(value:number)=>({value,unit:'rial' as const});
const number=(n:number)=>n.toLocaleString('fa-IR');

function slips():Sample[]{
  return [1250000,37000,801000,9000000,10500,104000,732000,2600000,1000,81000000,30000,495000].map((n,i)=>{
    const outgoing=i%2===0, unit=i%4<2?'rial':'toman';
    const kind=outgoing?'payment':'receipt',person=context.people[+!outgoing];
    const ref='00'+(93201+i);
    const date=i%3?'1405/09/01':'1405/08/26';
    return {id:'slip-'+(i+1),image:[
      outgoing?'پرداخت موفق':'واریز موفق به حساب ما', (outgoing?'گیرنده':'فرستنده')+'  '+person.name,
      'مبلغ  '+(i%3?number(n):String(n))+(unit==='rial'?' ریال':' تومان'),
      'تاریخ  '+fa(date),'شماره پیگیری  '+fa(ref)],
      reply:{kind,amount:{unit,value:n},person_id:person.id,tracking_no:ref,date},
      kind,fields:{person_id:person.id,tracking_no:ref,occurred_on:i%3?'2026-11-22':'2026-11-17',
        amount_rial:String(unit==='rial'?n:n*10)}};
  });
}

function invoices():Sample[]{
  return ['سیمان','گچ','رنگ','پیچ','واشر','کابل','پروفیل','چسب'].map((name,i)=>{
    const qty=i+2,unitPrice=132000+i*3400,total=unitPrice*qty,ref='004'+(30+i);
    const second=i%2===1;
    return {id:'invoice-'+(i+1),image:['فاکتور خرید پرداخت نشده','شماره فاکتور  '+fa(ref),
      'کالا  |  تعداد  |  فی  |  مبلغ ردیف (ریال)',
      [name,fa(String(qty)),number(unitPrice),number(total)].join('   |   '),
      ...(second?['بست   |   ۲   |   ۵۰٬۰۰۰   |   ۱۰۰٬۰۰۰']:[]),
      'جمع نهایی  '+number(total+(second?100000:0))+' ریال'],
      kind:'document',reply:{kind:'document',category_code:'purchase',invoice_no:ref,amount:rial(total+(second?100000:0)),
        line_items:[{name,quantity:String(qty),unit:null,unit_price:rial(unitPrice),line_total:rial(total)},
          ...(second?[{name:'بست',quantity:'2',unit:null,unit_price:rial(50000),line_total:rial(100000)}]:[])]},
      fields:{invoice_no:ref,invoice_total_rial:String(total+(second?100000:0)),category_code:'purchase',
        line_items:[{name,quantity:String(qty),unit_price_rial:String(unitPrice),line_total_rial:String(total)},
          ...(second?[{name:'بست',quantity:'2',unit_price_rial:'50000',line_total_rial:'100000'}]:[])]}};
  });
}

function cheques():Sample[]{
  return [350000,7000000,815000,1295000,110000,83200000].map((n,i)=>{
    const received=i%2===0,direction=received?'received':'issued';
    return {id:'cheque-'+(i+1),image:[received?'چک دریافتی از علی نمونه':'چک صادره به مریم آزمایشی',
      'بانک صادرکننده  ملت','در وجه مریم آزمایشی','مبلغ  '+number(n)+' تومان',
      'سررسید  '+(i<3?'۱۴۰۵/۱۰/۱۵':'۱۴۰۵/۱۱/۰۱')],
      reply:{kind:'cheque',amount:toman(n),direction,bank:'ملت',title:'مریم آزمایشی',
        person_id:received?'p1':'p2',due_date:i<3?'1405/10/15':'1405/11/01'},
      kind:'cheque',fields:{direction,amount_rial:String(n*10),bank:'ملت',due_date:i<3?'2027-01-05':'2027-01-21',
        person_id:received?'p1':'p2',...(received?{payee_name:'مریم آزمایشی',account_id:null}:{})}};
  });
}

const spoken:Sample[]=[
  {id:'spoken-1',text:'دیروز به علی نمونه دو میلیون تومان از تنخواه دادم.',
    reply:{kind:'payment',amount:toman(2000000),person_id:'p1',account_id:'a1',date:'1405/10/03'},
    kind:'payment',fields:{amount_rial:'20000000',person_id:'p1',account_id:'a1',occurred_on:'2026-12-24'}},
  {id:'spoken-2',text:'از مریم آزمایشی سه میلیون، ببخشید، چهار میلیون ریال گرفتم.',
    reply:{kind:'receipt',amount:rial(4000000),person_id:'p2'},kind:'receipt',fields:{amount_rial:'4000000',person_id:'p2'}},
  {id:'spoken-3',text:'سه نفر برای اسکلت کار کردند. نفری پانصد هزار تومان، هنوز ندادم.',
    reply:{kind:'work_log',headcount:3,wage_per_person:toman(500000),paid:false,stage_id:'s1'},
    kind:'work_log',fields:{headcount:3,wage_rial:'5000000',paid:false,stage_id:'s1'}},
  {id:'spoken-4',text:'از حساب کارگاه یک میلیون تومان به تنخواه خودمون منتقل کردم.',
    reply:{kind:'transfer',amount:toman(1000000),from_account_id:'a2',to_account_id:'a1'},
    kind:'transfer',fields:{amount_rial:'10000000',from_account_id:'a2',to_account_id:'a1'}},
  {id:'spoken-5',text:'پیشرفت مرحله اسکلت به هفتاد و پنج درصد رسید.',
    reply:{kind:'stage_progress',stage_id:'s1',progress_pct:75},kind:'stage_progress',fields:{stage_id:'s1',progress_pct:75}},
  {id:'spoken-6',text:'دو کارگر هر کدام ۷۵۰ هزار تومان گرفتند. از تنخواه تسویه کردم.',
    reply:{kind:'work_log',headcount:2,wage_per_person:toman(750000),paid:true,account_id:'a1'},
    kind:'work_log',fields:{headcount:2,wage_rial:'7500000',paid:true,account_id:'a1'}},
];

const edge:Sample[]=[
  ...['فردا قرار است به علی نمونه دو میلیون تومان بدهم.','۵۰۰ هزار تومان هنوز پرداخت نشده، فقط یادداشت کن.',
    'چک قبلی برگشت خورد. چک جدیدی نگرفتم.','امروز از علی نمونه کالا گرفتم، پولی جابه‌جا نشد.'].map((text,i)=>({
      id:'negative-'+(i+1),text,reply:{kind:'unknown' as const,body:text},kind:'daily_note',fields:{amount_rial:null}})),
  {id:'unclear-1',image:['پرداخت به علی نمونه','مبلغ  ۱۲□□۰ ریال','وضعیت  موفق'],
    kind:'payment',fields:{amount_rial:null,person_id:'p1'},warning:'amount_rial',
    reply:{kind:'payment',person_id:'p1',guesses:[{field:'amount',reason:'ناخوانا'}]}},
  {id:'unclear-2',text:'به علی نمونه دو تومن دادم، منظورم از دو تومن را دقیق یادم نیست.',
    kind:'payment',fields:{amount_rial:null,person_id:'p1'},warning:'amount_rial',
    reply:{kind:'payment',person_id:'p1',guesses:[{field:'amount',reason:'مقیاس نامعلوم'}]}},
  {...slips()[0],id:'duplicate-1',duplicate:true},
  {...slips()[1],id:'duplicate-2',text:'این همان واریز ۳۷ هزار ریالی مریم آزمایشی به ماست.'},
];

// Round-robin order keeps short pilots from sampling only one family.
const groups=[slips(),invoices(),cheques(),spoken,edge];
export const samples=Array.from({length:12},(_,i)=>groups.flatMap(g=>g[i]?[g[i]]:[])).flat();
