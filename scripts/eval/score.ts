import {ExtractionSchema,toDrafts,type Extraction} from '../../src/lib/ai/extract';
import {normFa} from '../../src/lib/text';
import {context,type Sample} from './cases';

export function simulated(sample:Sample):Extraction{
  const empty=Object.fromEntries(Object.keys(ExtractionSchema.shape.cards.element.shape).map(k=>[k,null]));
  return ExtractionSchema.parse({chips:[],highlights:[],cards:[{
    ...empty,guesses:[],attachment_numbers:sample.image?[1]:[],...sample.reply,
  }]});
}

function differences(key:string,want:unknown,actual:unknown):string[]{
  if(Array.isArray(want)){
    if(!Array.isArray(actual)||actual.length!==want.length)return [key+'.length'];
    return want.flatMap((v,i)=>differences(key+'['+i+']',v,actual[i]));
  }
  if(want&&typeof want==='object'){
    return Object.entries(want).flatMap(([k,v])=>differences(key?key+'.'+k:k,v,(actual as Record<string,unknown>)?.[k]));
  }
  if(typeof want==='string'&&typeof actual==='string'){
    const clean=(s:string)=>{
      const value=normFa(s).replace(/\s+/g,' ');
      return key==='bank'?value.replace(/^بانک /,''):value;
    };
    return clean(want)===clean(actual)?[]:[key];
  }
  return want===(actual??null)?[]:[key];
}

export function score(sample:Sample,out:Extraction){
  const {cards}=toDrafts(out,context);
  const issues:string[]=[];
  if(cards.length!==1)issues.push('card_count');
  const card=cards[0];
  if(card?.kind!==sample.kind)issues.push('kind');
  issues.push(...differences('',sample.fields,card?.fields));
  if(sample.warning&&!card?.guess[sample.warning]?.trim())issues.push('missing_warning');
  // An invalid value removed by validation is still an unsafe model guess.
  if(sample.warning==='amount_rial'&&out.cards[0]?.amount)issues.push('invented_amount');
  const unsafe=issues.filter(key=>key==='card_count'||key==='kind'||key==='missing_warning'||key==='invented_amount'||
    !card?.guess[key]?.trim());
  return {pass:issues.length===0,issues,unflagged:unsafe};
}
