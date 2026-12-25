// Local, disposable preview. Only public Next pages and static assets reach the app.
import {createServer} from 'node:http';
import {readFile} from 'node:fs/promises';
import {render} from '../eval/render';
import {todayTehran,formatJalali} from '../../src/lib/jalali';

const host='127.0.0.1',port=3012;
const app='http://127.0.0.1:3001';
const backend=new URL(process.env.NEXT_PUBLIC_SUPABASE_URL!).origin;
const pages=new Set(['/','/people','/transactions','/inbox','/cheques','/follow-ups','/reports','/bots','/invoices','/products']);
async function start(){
  const today=todayTehran();
  const day=(n:number)=>new Date(Date.parse(today)+86400000*n).toISOString().slice(0,10);
  const dates=[day(-1),today,day(7),day(14)];
  const [yesterday,now,due1,due2]=dates.map(d=>formatJalali(d));
  const samples=[
    ['payment.png','رسید انتقال وجه · بانک نمونه','پرداخت به رضا محمدی · دستمزد اجرا','مبلغ  ۴۵٬۰۰۰٬۰۰۰ ریال','شماره پیگیری  ۰۰۱۲۳۴','تاریخ  '+now],
    ['receipt.png','رسید واریز · بانک نمونه','واریز از مریم احمدی به حساب پروژه','مبلغ  ۱۸۰٬۰۰۰٬۰۰۰ ریال','شماره پیگیری  ۰۰۵۶۷۸','تاریخ  '+yesterday],
    ['issued.png','چک صادره · نمونهٔ آموزشی','شماره برگ  ۰۰۱۱ · بانک نمونه','در وجه رضا محمدی بابت اجرای سقف','مبلغ  ۸۰٬۰۰۰٬۰۰۰ ریال','سررسید  '+due1],
    ['received.png','چک دریافتی · نمونهٔ آموزشی','شماره چک  ۰۰۱۱ · بانک آزمایشی','تحویل‌دهنده مریم احمدی · در وجه پروژه نسترن','مبلغ  ۲۵۰٬۰۰۰٬۰۰۰ ریال','سررسید  '+due2],
  ];
  const images=await render(samples.map(([id,...image])=>({id,image,kind:'document',reply:{},fields:{}})));
  const script=(await readFile('scripts/demo/fixtures.js','utf8')).replace(/^export default /,'');
  createServer(async(req,res)=>{
    const fail=(code:number)=>{res.writeHead(code);res.end()};
    if(req.headers.host!==host+':'+port||req.method!=='GET')return fail(403);
    const url=new URL(req.url!,'http://'+host);
    const path=url.pathname;
    res.setHeader('cache-control','no-store');
    res.setHeader('content-security-policy',"default-src 'self'; connect-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; media-src 'self' blob:; form-action 'none'; frame-ancestors 'none'");
    try{
      if(path==='/demo.js'){
        res.setHeader('content-type','application/javascript; charset=utf-8');
        return res.end('('+script.trim()+')('+JSON.stringify({backend,dates})+')');
      }
      const image=path.startsWith('/samples/')&&images.get(path.slice(9));
      if(image){res.setHeader('content-type','image/png');return res.end(image)}
      if(!pages.has(path)&&!path.startsWith('/_next/static/')&&!/^\/[\w.-]+\.(ico|png|svg|woff2|webp)$/.test(path))return fail(404);
      const headers=new Headers();
      for(const key of ['rsc','next-router-state-tree','next-router-prefetch','next-router-segment-prefetch','next-url']){
        const value=req.headers[key];if(typeof value==='string')headers.set(key,value);
      }
      const response=await fetch(app+path+url.search,{headers,redirect:'error'});
      if(!response.ok)return fail(response.status);
      const type=response.headers.get('content-type')||'application/octet-stream';
      res.setHeader('content-type',type);
      if(type.includes('text/html'))return res.end((await response.text()).replace('<head>','<head><script src="/demo.js"></script>'));
      res.end(Buffer.from(await response.arrayBuffer()));
    }catch{fail(502)}
  }).listen(port,host,()=>console.log('http://'+host+':'+port+'/inbox'));
}
void start();
