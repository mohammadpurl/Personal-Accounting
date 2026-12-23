// Only coalesce identical concurrent reads within one client. Do not cache a
// completed response, combine credentials, or collapse mutations and uploads.
export function clientFetch(transport:typeof fetch=fetch):typeof fetch{
  const pending=new Map<string,Promise<Response>>();
  return async(input,init={})=>{
    const url=String(input);
    const method=init.method||'GET';
    const rest=url.includes('/rest/v1/');
    const timeout=rest?20000:url.includes('/storage/v1/')?120000:30000;
    const deadline=AbortSignal.timeout(timeout);
    const signal=init.signal?AbortSignal.any([init.signal,deadline]):deadline;
    const send=()=>transport(input,{...init,signal});
    if(!rest||init.signal||input instanceof Request)return send();
    if(method==='POST'){
      if(!/\/rpc\/(dossier|project_work)(\?|$)/.test(url)||typeof init.body!=='string')return send();
      try{
        const {p_request}=JSON.parse(init.body);
        if(!['report','queue','history','people','search'].includes(p_request?.action))return send();
      }catch{return send()}
    }else if(!['GET','HEAD'].includes(method))return send();
    const key=JSON.stringify([url,method,Array.from(new Headers(init.headers)),init.body]);
    const active=pending.get(key);
    if(active)return (await active).clone();
    const request=send();
    pending.set(key,request);
    try{return await request}finally{pending.delete(key)}
  };
}

export async function mapBounded<T,U>(items:T[],limit:number,work:(item:T,index:number)=>Promise<U>){
  const results=new Array<U>(items.length);
  let next=0;
  await Promise.all(Array.from({length:Math.min(limit,items.length)},async()=>{
    while(next<items.length){
      const i=next++;
      try{results[i]=await work(items[i],i)}catch(error){next=items.length;throw error}
    }
  }));
  return results;
}
