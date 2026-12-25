import {mkdir,writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import OpenAI from 'openai';
import {extractWithOpenAI,type ExtractInput} from '../src/lib/ai/providers';
import {PROMPT_VERSION} from '../src/lib/ai/extract';
import type {Attempt} from '../src/lib/ai/meter';
import {samples,context,type Sample} from './eval/cases';
import {simulated,score} from './eval/score';
import {render} from './eval/render';

const models=['gpt-5.4-mini','gpt-6-astra'];
type Row={id:string;model:string;metric?:Attempt;error?:string;kinds?:string[];warnings?:string[]}&ReturnType<typeof score>;
function inputFor(s:Sample,images:Map<string,Buffer>):ExtractInput{
  const bytes=images.get(s.id);
  if(s.image&&!bytes)throw Error('Missing image');
  const imageDataUrl=bytes?'data:image/png;base64,'+bytes.toString('base64'):undefined;
  return {context,text:s.text,imageDataUrl,additionalImages:s.duplicate&&imageDataUrl?[imageDataUrl]:[]};
}

async function main(){
  const args=process.argv.slice(2);
  const live=args.includes('--live');
  if(args.some(a=>!/^--(live|budget=[\d.]+|limit=\d+|cases=[a-z0-9,-]+)$/.test(a)))throw Error('Unexpected option');
  const option=(name:string)=>args.find(a=>a.startsWith('--'+name+'='))?.split('=')[1];
  const ids=option('cases')?.split(',');
  if(ids&&(option('limit')||new Set(ids).size!==ids.length||ids.some(id=>!samples.some(s=>s.id===id))))
    throw Error('Choose distinct sample IDs without --limit');
  const limit=Number(ids?.length??option('limit')??samples.length),budget=Number(option('budget'));
  if(!Number.isInteger(limit)||limit<1||limit>samples.length)throw Error('Invalid case limit');
  if(live&&(!Number.isFinite(budget)||budget<=0||budget>5))throw Error('Live runs require --budget=USD (maximum 5)');
  if(live&&(!process.env.OPENAI_API_KEY||process.env.NODE_TLS_REJECT_UNAUTHORIZED==='0'))
    throw Error('Live mode requires a key and TLS certificate verification.');
  const list=ids?ids.map(id=>samples.find(s=>s.id===id)!):samples.slice(0,limit);
  const images=await render(list);
  const output=join('out','ai-eval',live?'live-'+Date.now():'local');
  await mkdir(output,{recursive:true});
  for(const [id,bytes] of images)await writeFile(join(output,id+'.png'),bytes);
  const rows:Row[]=[];
  for(const s of list){
    inputFor(s,images);
    const result=score(s,simulated(s));
    if(!result.pass)throw Error('Reference failed '+s.id+' '+result.issues.join(','));
    if(!live)rows.push({id:s.id,model:'simulated',...result});
  }
  let stop='',spent=0;
  if(live){
    const client=new OpenAI({baseURL:'https://api.openai.com/v1',maxRetries:0,timeout:95000});
    // Stop before the next pair if the remaining estimate is too small. This is not a billing cap.
    for(const [index,s] of list.entries()){
      if(budget-spent<0.2){stop='budget';break}
      for(const model of index%2?[...models].reverse():models){
        if(spent>=budget){stop='budget';break}
        const events:Attempt[]=[];
        try{
          const {out}=await extractWithOpenAI(client,inputFor(s,images),model,async event=>{events.push(event)});
          rows.push({id:s.id,model,metric:events[0],kinds:out.cards.map(c=>c.kind),
            warnings:out.cards.flatMap(c=>c.guesses.map(g=>g.field)),...score(s,out)});
        }catch(e){
          const error=e instanceof OpenAI.APIError?'HTTP '+(e.status??'unavailable'):'invalid response';
          rows.push({id:s.id,model,error,metric:events[0],pass:false,issues:['request'],unflagged:[]});
          stop=error;
        }
        if(events[0]?.usd==null)stop ||= 'missing cost';
        else spent+=events[0].usd;
        await writeFile(join(output,'attempts.json'),JSON.stringify(rows,null,2));
        if(stop)break;
      }
      if(stop)break;
    }
  }
  const compared=list.filter(s=>!live||models.every(m=>rows.some(r=>r.id===s.id&&r.model===m&&!r.error)));
  const summary=(live?models:['simulated']).map(model=>{
    const done=rows.filter(r=>r.model===model&&compared.some(s=>s.id===r.id));
    const times=done.flatMap(r=>r.metric?[r.metric.ms]:[]).sort((a,b)=>a-b);
    const costs=done.map(r=>r.metric?.usd);
    return {model,paired:done.length,passed:done.filter(r=>r.pass).length,
      unflagged:done.filter(r=>r.unflagged.length).length,
      meanUsd:done.length&&costs.every(c=>c!=null)?done.reduce((n,r)=>n+r.metric!.usd!,0)/done.length:null,
      p50ms:times[Math.ceil(times.length/2)-1]??null,p95ms:times[Math.ceil(times.length*.95)-1]??null};
  });
  const breakdown=summary.map(({model})=>{
    const cases=rows.filter(r=>r.model===model&&compared.some(s=>s.id===r.id));
    const categories=[...new Set(cases.map(r=>r.id.split('-')[0]))];
    const byCategory=categories.map(category=>{
      const group=cases.filter(r=>r.id.startsWith(category+'-'));
      const cost=group.every(r=>r.metric?.usd!=null)?group.reduce((sum,r)=>sum+r.metric!.usd!,0):null;
      return {category,count:group.length,passed:group.filter(r=>r.pass).length,knownUsd:cost};
    });
    const errors:Record<string,number>={};
    for(const row of cases)for(const issue of row.issues)errors[issue]=(errors[issue]??0)+1;
    return {model,byCategory,errors};
  });
  const report={mode:live?'live':'offline reference check only',prompt:PROMPT_VERSION,requested:limit,
    imageFixtures:images.size,knownUsd:spent,stop,summary,breakdown,rows};
  await writeFile(join(output,'report.json'),JSON.stringify(report,null,2));
  console.table(summary);
  console.log(report.mode,output,'known USD',spent,stop);
  if(stop)process.exitCode=1;
}
main().catch(error=>{console.error(error.message);process.exitCode=1});
