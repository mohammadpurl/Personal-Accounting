type Tokens={input_tokens:number;output_tokens:number;input_tokens_details?:{cached_tokens?:number}};
export type Usage={input?:number;cached?:number;output?:number;seconds?:number;images?:number;documents?:number};
export type Attempt=Usage&{id:string;model:string;ms:number;ok:boolean;usd:number|null};
export type Recorder=(event:Attempt)=>Promise<unknown>;

export function tokens(usage?:Tokens|null):Usage{
  return usage?{input:usage.input_tokens,output:usage.output_tokens,cached:usage.input_tokens_details?.cached_tokens}:{};
}

// Standard USD per million tokens (input, cached input, output). Unknown rates stay unknown.
const rates=new Map([['gpt-6-astra',[10,1,50]],['gpt-5.4-mini',[0.75,0.075,4.5]]]);
export function estimate(model:string,u:Usage){
  if(model==='gpt-transcribe')return u.seconds==null?null:u.seconds*0.0045/60;
  const rate=rates.get(model);
  if(!rate||u.input==null||u.output==null)return null;
  const cached=u.cached??0;
  return ((u.input-cached)*rate[0]+cached*rate[1]+u.output*rate[2])/1e6;
}

export async function measured<T>(model:string,record:Recorder|undefined,run:(usage:Usage)=>Promise<T>){
  const start=performance.now(),usage:Usage={};
  let ok=false;
  try{
    const result=await run(usage);
    ok=true;
    return result;
  }finally{
    // A metrics outage must never turn a successful billable operation into a retry.
    if(record)try{
      await record({...usage,model,ok,id:crypto.randomUUID(),ms:Math.round(performance.now()-start),usd:estimate(model,usage)});
    }catch{console.warn('AI usage unavailable')}
  }
}
