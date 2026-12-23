import {it,expect,vi} from 'vitest';
import {clientFetch,mapBounded} from '../src/lib/network';

it('shares overlapping reads only with the same credentials, preserving independent bodies',async()=>{
  const send=vi.fn(async()=>new Response('ok'));
  const api=clientFetch(send);
  const url='https://example.test/rest/v1/people';
  const results=await Promise.all([api(url),api(url),api(url,{headers:{authorization:'Bearer b'}})]);
  expect(send).toHaveBeenCalledTimes(2);
  expect(await Promise.all(results.map(r=>r.text()))).toEqual(['ok','ok','ok']);
  await api(url);
  expect(send).toHaveBeenCalledTimes(3);
});

it('does not deduplicate mutations or separately cancelled requests',async()=>{
  const send=vi.fn(async()=>new Response());
  const api=clientFetch(send);
  const url='https://example.test/rest/v1/rpc/dossier';
  await Promise.all([1,2].flatMap(()=>[api(url,{method:'POST',body:'{"p_request":{"action":"add"}}'}),api(url,{signal:new AbortController().signal})]));
  expect(send).toHaveBeenCalledTimes(4);
});

it('bounds concurrent work and preserves order',async()=>{
  let live=0,peak=0;
  const result=await mapBounded([5,2,1],2,async ms=>{
    peak=Math.max(peak,++live);
    await new Promise(resolve=>setTimeout(resolve,ms));
    live--;
    return ms;
  });
  expect(peak).toBe(2);
  expect(result).toEqual([5,2,1]);
});
