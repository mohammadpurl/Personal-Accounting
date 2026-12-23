import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, it } from 'vitest';

it('keeps dropdowns and dates on shared controls across the app',()=>{
  const native=/<select\b|\btype\s*=\s*\{?\s*['"](?:date|datetime-local|month|week)['"]|createElement\(\s*['"]select['"]/;
  const violations=readdirSync('src',{recursive:true,encoding:'utf8'})
    .filter(path=>/\.[jt]sx?$/.test(path)&&native.test(readFileSync(join('src',path),'utf8')));
  expect(violations).toEqual([]);
});
