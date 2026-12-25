export default function preview({backend,dates}){
  const [yesterday,today,due1,due2]=dates;
  const uid=()=>crypto.randomUUID();
  const project='نسترن · آزمایشی و موقت',ledger=uid();
  const user={id:uid(),email:'demo@example.test',aud:'authenticated',role:'authenticated',app_metadata:{},user_metadata:{}};
  const exp=Math.floor(Date.now()/1000)+86400;
  const encode=x=>btoa(JSON.stringify(x)).replaceAll('=','').replaceAll('/','_').replaceAll('+','-');
  const session={user,access_token:[encode({alg:'HS256',typ:'JWT'}),encode({sub:user.id,exp,role:user.role}),'demo'].join('.'),
    refresh_token:'demo',token_type:'bearer',expires_in:86400,expires_at:exp};
  localStorage.setItem('sb-'+new URL(backend).hostname.split('.')[0]+'-auth-token',JSON.stringify(session));

  const people=[['رضا محمدی','contractor','اجرای سقف'],['مریم احمدی','partner','سرمایه‌گذار'],
    ['گروه آرمان','crew','تأسیسات'],['سارا کریمی','designer','طراح داخلی'],['رضا محمدی','supplier','فروش مصالح']]
    .map(([name,kind,role])=>({id:uid(),name,kind,role}));
  const [reza,maryam]=people;
  const accounts=[null,reza,maryam,people[4]].map((p,i)=>({
    id:uid(),ledger_id:ledger,name:['حساب پروژه','حساب اجرا','حساب شریک','حساب مصالح'][i],
    kind:'bank',bank_name:['بانک نمونه','بانک آزمایشی','بانک بهار','بانک نمونه'][i],
    holder_name:p?.name||'پروژه نسترن',holder_person_id:p?.id||null,ownership:p?'person':'own',
    account_number:'00000'+(i+1),card_number:'000000000000000'+(i+1),iban:null,notes:'اطلاعات ساختگی برای تست نمایش'
  }));
  const bank=accounts[0].id;
  const stages=[{id:uid(),name:'اسکلت'}];
  const transactions=[{person_id:reza.id,description:'دستمزد اجرا',amount_rial:'-45000000',occurred_on:today,tracking_no:'001234',destination_account_id:accounts[1].id},
    {person_id:maryam.id,description:'واریز سرمایه',amount_rial:'180000000',occurred_on:yesterday,tracking_no:'005678'}]
    .map(t=>({...t,id:uid(),ledger_id:ledger,account_id:bank}));
  const cheques=['issued','received'].map((direction,i)=>({
    id:uid(),ledger_id:ledger,account_id:bank,person_id:people[i].id,direction,issued_on:i?null:today,
    bank:i?'بانک آزمایشی':'بانک نمونه',amount_rial:i?'250000000':'80000000',description:i?'قسط دوم قرارداد':'اجرای سقف',
    due_date:i?due2:due1,payee_name:i?'پروژه نسترن':reza.name,cheque_number:'0011',cheque_photo:direction+'.png',
    sayad_registered:false,status:'pending',details_version:uid(),sayad_no:null
  }));
  const logs=[{id:uid(),ledger_id:ledger,crew_person_id:reza.id,work_date:today,stage_id:stages[0].id,
    description:'اجرای سقف',paid:true,headcount:3,wage_rial:'15000000',total_rial:'45000000'}];
  const work={today,balances:[],tasks:[],progress:[],stock:[],due:cheques.map(c=>({id:c.id,person:c.person_id,date:c.due_date,amount:c.amount_rial,direction:c.direction}))};
  const files=new Map(),items=[];
  function message(kind,text,filename,fields,table,id,person,day,channel='web'){
    const file={id:uid(),kind:'image',duplicate:false};
    files.set(file.id,filename);
    items.push({id:uid(),revision:uid(),status:'confirmed',channel,text,person,date:day+'T08:0'+items.length+':00Z',
      files:[file],cards:[{id:uid(),kind,fields,guess_reason:{},result:{created:[{table,id}]}}]});
  }
  transactions.forEach((t,i)=>message(i?'receipt':'payment',t.description+' · '+people[i].name,i?'receipt.png':'payment.png',
    {person_id:t.person_id,account_id:bank,destination_account_id:t.destination_account_id,tracking_no:t.tracking_no,
      occurred_on:t.occurred_on,amount_rial:t.amount_rial.replace('-','')},'transactions',t.id,t.person_id,t.occurred_on,i?'telegram':'web'));
  cheques.forEach((c,i)=>message('cheque',(i?'چک دریافتی از ':'چک صادره برای ')+people[i].name,c.cheque_photo,
    {direction:c.direction,person_id:c.person_id,amount_rial:c.amount_rial,due_date:c.due_date,description:c.description},'cheques',c.id,c.person_id,today,i?'telegram':'web'));
  items.sort((a,b)=>b.date.localeCompare(a.date));
  const products=[['سیمان سفید','کیسه','white-cement'],['میلگرد ۱۴','کیلوگرم','rebar-14'],['کاشی سفید','متر مربع','tile']].map(([name,unit,slug])=>({name,unit,slug,id:uid(),ledger_id:ledger,description:'',image:null}));
  const invoices=[];
  function recordInvoice(direction,number,date,person,lines){
    const line_items=lines.map(line=>{
      const {slug,name,unit}=products.find(p=>p.id===line.product_id);
      const [whole,fraction='']=line.quantity.split('.');
      const value=BigInt(whole+fraction)*BigInt(line.unit_price_rial)/(10n**BigInt(fraction.length));
      return {...line,slug,name,unit,line_total_rial:String(value)};
    });
    const entry={id:uid(),ledger_id:ledger,invoice_no:number,issued_on:date,direction,person_id:person.id,party_name:person.name,line_items,
      invoice_total_rial:String(line_items.reduce((a,r)=>a+BigInt(r.line_total_rial),0n))};
    invoices.unshift(entry);
    return entry.id;
  }
  recordInvoice('purchase','1001',today,people[4],[
    {product_id:products[0].id,quantity:'5',unit_price_rial:'2000000'},
    {product_id:products[1].id,quantity:'12.5',unit_price_rial:'400000'}]);
  recordInvoice('sale','2001',yesterday,maryam,[{product_id:products[2].id,quantity:'8',unit_price_rial:'3500000'}]);
  const tables={ledgers:[{id:ledger,name:project}],accounts,transactions,work_logs:logs,cheques,products,invoices,documents:[],
    account_balances:[{balance_rial:'135000000'}],inbox_items:items,
    cheque_books:[{id:uid(),ledger_id:ledger,account_id:bank,first_no:'0011',last_no:'0020',holder:'پروژه نسترن',hue:168}]};
  const fetchLocal=window.fetch.bind(window);
  const blocked=()=>Response.json({message:'این بخش فقط برای نمایش است'},{status:403});
  const api=(data,count)=>Response.json(data,{headers:count===undefined?{}:{'content-range':'*/'+count}});
  window.fetch=async(input,init={})=>{
    const url=new URL(input instanceof Request?input.url:input,location.href);
    const path=url.pathname.split('/').pop();
    if(url.origin===location.origin){
      if(!url.pathname.startsWith('/api/'))return fetchLocal(input,init);
      if(path==='project-ai')return api({configured:false});
      if(path!=='records'||!(init.body instanceof FormData))return blocked();
      if(init.body.has('manifest'))return new Response(null,{status:413});
      const attachments=init.body.getAll('files').filter(f=>f instanceof File&&f.size).map(f=>{
        const id=uid();files.set(id,f);
        return {id,kind:f.type.startsWith('audio/')?'voice':f.type.startsWith('image/')?'image':'document',duplicate:false};
      });
      const item={id:uid(),revision:uid(),status:'ready',channel:'web',date:new Date().toISOString(),
        text:String(init.body.get('text')||''),files:attachments,cards:[]};
      items.unshift(item);
      return api({id:item.id});
    }
    if(url.origin!==backend)return blocked();
    if(url.pathname.startsWith('/storage/v1/')&&init.method!=='POST'){
      const file=files.get(path);
      return file instanceof File?new Response(file):fetchLocal('/samples/'+encodeURIComponent(path));
    }
    if(path==='user')return api(user);
    if(!url.pathname.startsWith('/rest/v1/'))return blocked();
    const body=typeof init.body==='string'?JSON.parse(init.body):{};
    const q=body.p_request||{};
    const duplicate=()=>Response.json({code:'23505',message:'duplicate'},{status:409});
    if(path==='products'&&['POST','PATCH'].includes(init.method)){
      const id=url.searchParams.get('id')?.slice(3);
      if(products.some(p=>p.slug===body.slug&&p.id!==id))return duplicate();
      if(init.method==='PATCH'){
        const current=products.find(p=>p.id===id);
        return current?api(Object.assign(current,body)):blocked();
      }
      const created={...body,id:uid()};products.unshift(created);return api(created);
    }
    if(path==='record_invoice'){
      if(invoices.some(i=>i.direction===body.p_direction&&i.invoice_no===body.p_no&&(i.direction==='sale'||i.person_id===body.p_person)))return duplicate();
      return api(recordInvoice(body.p_direction,body.p_no,body.p_date,people.find(p=>p.id===body.p_person),body.p_lines));
    }
    if(path==='project_ai'&&!('p_enabled' in body))return api(false);
    if(path==='project_work'&&q.action==='report')return api(work);
    if(path==='bank_suggestion')return api([]);
    if(path==='bank_receipts')return api(items.filter(m=>m.cards.some(c=>['payment','receipt'].includes(c.kind)&&
      [c.fields.account_id,c.fields.destination_account_id].includes(body.p_account)))
      .map(m=>({file_id:m.files[0].id,received:m.date,confirmed:true})));
    if(path==='dossier'){
      if(q.action==='add'){
        const person={id:uid(),name:q.name,kind:q.kind,role:q.role};
        people.push(person);return api(person);
      }
      if(q.action==='file'){
        const file=files.get(q.id);
        return file?api(typeof file==='string'?file:q.id):blocked();
      }
      if(!['people','history','messages','report','queue','search'].includes(q.action))return blocked();
      const filtered=items.filter(m=>{
        const d=new Intl.DateTimeFormat('sv-SE',{timeZone:'Asia/Tehran'}).format(new Date(m.date));
        return (!q.item_id||m.id===q.item_id)&&(!q.person||m.person===q.person)&&
          (q.action!=='queue'||m.status==='ready')&&(!q.channel||m.channel===q.channel)&&(!q.status||m.status===q.status)&&
          (!q.kind||m.cards.some(c=>c.kind===q.kind))&&(!q.term||m.text.includes(q.term))&&(!q.day||d>=q.day&&d<=(q.end_day||q.day));
      });
      const offset=q.offset||0;
      const entries=[...transactions,...cheques].filter(t=>t.person_id===q.person).map(t=>({
        id:t.id,kind:t.direction?'cheque':'transaction',day:t.due_date||t.occurred_on,description:t.description,amount:t.amount_rial}));
      return api({project,people,accounts:[accounts[0]],stages,work,entries,items:filtered.slice(offset,offset+20)});
    }
    if(!Object.hasOwn(tables,path)||!['GET','HEAD'].includes(init.method||'GET'))return blocked();
    let rows=tables[path];
    for(const [field,value] of url.searchParams){
      if(value.startsWith('eq.')&&!field.includes('.')&&field!=='kind')rows=rows.filter(r=>r[field]===value.slice(3));
      if(value.startsWith('neq.'))rows=rows.filter(r=>r[field]!==value.slice(4));
      if(field==='amount_rial')rows=rows.filter(r=>value==='lt.0'?Number(r.amount_rial)<0:Number(r.amount_rial)>0);
      if(field==='or'&&path==='cheques')rows=[];
    }
    const start=Number(url.searchParams.get('offset')||0);
    return api(rows.slice(start,start+Number(url.searchParams.get('limit')||1000)),rows.length);
  };
}
