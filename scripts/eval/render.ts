import {readFile} from 'node:fs/promises';
import {chromium} from 'playwright-core';
import type {Sample} from './cases';

export async function render(list:Sample[]){
  const images=new Map<string,Buffer>();
  if(!list.some(s=>s.image))return images;
  const font=await readFile('public/vazirmatn-arabic.woff2');
  const browser=await chromium.launch({channel:'chrome',headless:true});
  try{
    const page=await browser.newPage({viewport:{width:900,height:720},offline:true});
    await page.setContent(`<html lang="fa" dir="rtl"><meta charset="utf-8"><style>
      @font-face{font-family:v;src:url(data:font/woff2;base64,${font.toString('base64')})}
      body{font:30px/1.6 v,Arial;margin:36px;color:#182734}
      h1{font-size:34px;padding:20px;background:#e9f0f3}
      p{padding:12px 16px;border-bottom:1px solid #c6ccd3;margin:0;white-space:pre-wrap}
      footer{font-size:22px;color:#6b7785;margin-top:28px}
    </style><main></main><footer>نمونهٔ آزمایشی • فاقد اعتبار مالی</footer></html>`);
    for(const s of list){
      if(!s.image)continue;
      await page.evaluate(async lines=>{
        const box=document.querySelector('main')!;
        box.replaceChildren(...lines.map((line,i)=>{
          const row=document.createElement(i?'p':'h1');
          row.textContent=line;
          return row;
        }));
        await document.fonts.ready;
        if(document.body.scrollHeight>innerHeight||document.body.scrollWidth>innerWidth)throw Error('fixture overflow');
      },s.image);
      images.set(s.id,await page.screenshot({type:'png'}));
    }
  }finally{await browser.close()}
  return images;
}
