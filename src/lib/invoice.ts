import {normFa} from './text';
import {toLatinDigits} from './money';

export function slugFor(value:string){
  return normFa(value).replace(/[^a-z0-9ء-غف-يپچژگکیآ]+/g,'-').replace(/^-|-$/g,'');
}
export function numeric(value:string,kind:'price'|'quantity'='price'){
  const digits=toLatinDigits(value).trim().replace('٫','.');
  return kind==='quantity'?digits.replace(',','.'):digits.replace(/[٬,]/g,'');
}
export const maximumRials=999999999999999999n;
export function lineRials(quantity:string,price:string){
  if(!/^\d{1,12}(\.\d{1,6})?$/.test(quantity)||!/^\d{1,18}$/.test(price))return null;
  const [whole,fraction='']=quantity.split('.');
  const scale=10n**BigInt(fraction.length);
  const amount=BigInt(whole+fraction)*BigInt(price);
  if(amount<=0n||amount%scale!==0n||amount/scale>maximumRials)return null;
  return amount/scale;
}
