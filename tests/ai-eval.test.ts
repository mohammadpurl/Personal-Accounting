import {expect,it} from 'vitest';
import OpenAI from 'openai';
import {context} from '../scripts/eval/cases';
import {extractWithOpenAI} from '../src/lib/ai/providers';
import type {Attempt} from '../src/lib/ai/meter';
import {samples} from '../scripts/eval/cases';
import {score,simulated} from '../scripts/eval/score';

const find=(id:string)=>samples.find(s=>s.id===id)!;
it('checks fixtures and the application conversion, without a model',()=>{
  expect(new Set(samples.map(s=>s.id)).size).toBe(40);
  for(const s of samples){
    expect(s.text||s.image?.length).toBeTruthy();
    expect(score(s,simulated(s)).issues,s.id).toEqual([]);
  }
});
it('fails wrong units, missing invoice rows and extra payments even when totals look right',()=>{
  const slip=find('slip-1'),invoice=find('invoice-2');
  const a=simulated(slip),b=simulated(invoice);
  a.cards[0].amount!.unit='toman';
  expect(score(slip,a).unflagged).toContain('amount_rial');
  b.cards[0].line_items!.pop();
  b.cards.push(a.cards[0]);
  expect(score(invoice,b).issues).toEqual(['card_count','line_items.length']);
});
it('detects missing warnings, guesses, duplicate transactions and swapped cheque roles',()=>{
  const s=find('unclear-1'),reply=simulated(s);
  reply.cards[0].guesses=[];
  reply.cards[0].amount={value:1,unit:'rial'};
  expect(score(s,reply).issues).toEqual(['amount_rial','missing_warning','invented_amount']);
  const dup=find('duplicate-1'),twice=simulated(dup);
  twice.cards.push(twice.cards[0]);
  expect(score(dup,twice).issues).toEqual(['card_count']);
  const cheque=find('cheque-1'),reversed=simulated(cheque);
  Object.assign(reversed.cards[0],{person_id:'p2',title:'علی نمونه',account_id:'a1'});
  expect(score(cheque,reversed).issues).toEqual(['person_id','payee_name','account_id']);
});
it('rejects fabricated payments for a negated statement and preserves leading zeros',()=>{
  expect(score(find('negative-2'),simulated(find('slip-1'))).issues).toContain('kind');
  const s=find('slip-1'),out=simulated(s);
  out.cards[0].tracking_no=String(Number(out.cards[0].tracking_no));
  expect(score(s,out).issues).toContain('tracking_no');
});

it('uses the same request for both models and measures their SDK responses with no network',async()=>{
  const fixture=find('spoken-2');
  const calls:unknown[]=[],metrics:Attempt[]=[];
  const client=new OpenAI({apiKey:'test-only',maxRetries:0,fetch:async (_url,init)=>{
    const body=JSON.parse(String(init?.body));
    calls.push(body.input);
    expect(body.store).toBe(false);
    expect(body.input[1].content).toEqual([{type:'input_text',text:fixture.text}]);
    return Response.json({id:'resp_mock',object:'response',status:'completed',
      output:[{type:'message',role:'assistant',status:'completed',content:[
        {type:'output_text',annotations:[],text:JSON.stringify({...simulated(fixture),ocr:null})}]}],
      usage:{input_tokens:6000,output_tokens:1000,input_tokens_details:{cached_tokens:0}}});
  }});
  for(const model of ['gpt-5.4-mini','gpt-6-astra']){
    const {out}=await extractWithOpenAI(client,{context,text:fixture.text},model,async metric=>{metrics.push(metric)});
    expect(score(fixture,out).pass).toBe(true);
  }
  expect(calls[0]).toEqual(calls[1]);
  expect(metrics.map(m=>m.usd)).toEqual([0.009,0.11]);
});
