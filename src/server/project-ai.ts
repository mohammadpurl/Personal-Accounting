// Shared only by the server and trusted relay. Never import this module in browser code.
import {createCipheriv,createDecipheriv,randomBytes} from 'node:crypto';
import {Agent} from 'undici';
import OpenAI from 'openai';
import {DEFAULT_MODEL,modelName,type BillingProfile} from '../lib/ai/models';

export function modelKey(){
  const value=process.env.PROJECT_AI_CREDENTIAL_KEY;
  return value&&/^[a-f0-9]{64}$/i.test(value)?Buffer.from(value,'hex'):null;
}
const binding=(ledger:string,owner:string,model:string)=>Buffer.from(JSON.stringify(['project-ai-v1',ledger,owner,model]));

export function sealProjectKey(key:Buffer,ledger:string,owner:string,model:string,token:string){
  const iv=randomBytes(12);
  const cipher=createCipheriv('aes-256-gcm',key,iv);
  cipher.setAAD(binding(ledger,owner,model));
  const data=Buffer.concat([cipher.update(token,'utf8'),cipher.final()]);
  return Buffer.concat([iv,cipher.getAuthTag(),data]).toString('base64url');
}

function personalKey(ledger:string,profile:Extract<BillingProfile,{billing:'personal'}>){
  const key=modelKey();
  if(!key||!profile.credential||!modelName.test(profile.model))throw Error('Project key unavailable');
  const data=Buffer.from(profile.credential,'base64url');
  const decipher=createDecipheriv('aes-256-gcm',key,data.subarray(0,12));
  decipher.setAAD(binding(ledger,profile.owner,profile.model));
  decipher.setAuthTag(data.subarray(12,28));
  return Buffer.concat([decipher.update(data.subarray(28)),decipher.final()]).toString('utf8');
}

const secureTransport=new Agent({connect:{rejectUnauthorized:true}});
export function personalClient(apiKey:string,timeout:number){
  if(!apiKey)throw Error('Missing project key');
  return new OpenAI({apiKey,baseURL:'https://api.openai.com/v1',organization:null,project:null,
    timeout,maxRetries:0,logLevel:'off',
    fetchOptions:{dispatcher:secureTransport,redirect:'error',cache:'no-store'}});
}

export function projectClient(ledger:string,profile:BillingProfile,timeout:number){
  if(profile?.billing==='personal'){
    return {ai:personalClient(personalKey(ledger,profile),timeout),model:profile.model};
  }
  if(profile?.billing!=='platform'||!process.env.OPENAI_API_KEY)throw Error('Missing billing configuration');
  return {ai:new OpenAI({timeout,maxRetries:0}),model:DEFAULT_MODEL};
}
