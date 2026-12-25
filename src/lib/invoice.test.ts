import {it,expect} from 'vitest';
import {slugFor,numeric,lineRials} from './invoice';
it('normalizes Persian identifiers and uses exact whole rials',()=>{
  expect(slugFor('  كاشی آبی / A۱۲ ')).toBe('کاشی-آبی-a12');
  expect(lineRials(numeric('۱٫۲۵'),numeric('۲٬۰۰۰'))).toBe(2500n);
  expect(numeric('۱,۵','quantity')).toBe('1.5');
  expect(lineRials('1','9007199254740993')).toBe(9007199254740993n);
  for(const [q,p] of [['1','0'],['.','1'],['0.1','1'],['-1','3'],['2','999999999999999999']])expect(lineRials(q,p)).toBeNull();
});
