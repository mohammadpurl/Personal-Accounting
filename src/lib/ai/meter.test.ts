import {expect,it,vi} from 'vitest';
import {estimate,measured,tokens,type Attempt} from './meter';

it('prices cached and uncached usage separately and never invents a missing duration',()=>{
  expect(estimate('gpt-6-astra',{input:6000,output:1000})).toBeCloseTo(0.11,6);
  expect(estimate('gpt-5.4-mini',tokens({input_tokens:6000,output_tokens:1000,input_tokens_details:{cached_tokens:1000}}))).toBeCloseTo(0.008325,7);
  expect(estimate('gpt-transcribe',{seconds:200})).toBeCloseTo(0.015,6);
  expect(estimate('gpt-transcribe',{})).toBeNull();
  expect(estimate('custom',{input:10,output:20})).toBeNull();
});
it('records one sanitized attempt per provider call, including failures, and isolates metric outages',async()=>{
  const rows:Attempt[]=[];
  const record=async (e:Attempt)=>{rows.push(e)};
  await expect(measured('test',record,async()=>{throw Error('private message')})).rejects.toThrow('private message');
  await measured('test',record,async()=> 'private output');
  expect(rows.map(x=>x.ok)).toEqual([false,true]);
  expect(rows[0].id).not.toBe(rows[1].id);
  expect(JSON.stringify(rows)).not.toContain('private');
  const warn=vi.spyOn(console,'warn').mockImplementation(()=>{});
  try{
    await expect(measured('test',async()=>{throw Error('db')},async()=>42)).resolves.toBe(42);
  }finally{warn.mockRestore()}
});
