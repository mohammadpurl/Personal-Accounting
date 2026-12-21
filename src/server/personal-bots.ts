import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto';
import { request as httpsRequest } from 'node:https';
import {telegramProbe} from './telegram-fetch';

export interface PersonalBot {
  user_id: string;
  ledger_id: string;
  bot_id: string;
  username: string;
  revision: string;
  credential: string;
  chat_id: string | null;
  updated_at: string;
  next_update: number;
}
type Binding = Pick<PersonalBot, 'user_id'|'ledger_id'|'bot_id'|'revision'>;
const context = (b: Binding) => Buffer.from([b.user_id,b.ledger_id,b.bot_id,b.revision].join(':'));
export const digest = (input: string | Uint8Array) => createHash('sha256').update(input).digest('hex');
export function encryptionKey() {
  const key = process.env.TELEGRAM_CREDENTIAL_KEY;
  return key && /^[a-f0-9]{64}$/i.test(key) ? Buffer.from(key,'hex') : null;
}
export function seal(token: string, key: Buffer, binding: Binding) {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  cipher.setAAD(context(binding));
  const encrypted = Buffer.concat([cipher.update(token,'utf8'),cipher.final()]);
  return Buffer.concat([iv,cipher.getAuthTag(),encrypted]).toString('base64url');
}
export function openBot(b: Binding & {credential:string}, key: Buffer) {
  const bytes = Buffer.from(b.credential,'base64url');
  const decipher = createDecipheriv('aes-256-gcm', key, bytes.subarray(0,12));
  decipher.setAuthTag(bytes.subarray(12,28));
  decipher.setAAD(context(b));
  return Buffer.concat([decipher.update(bytes.subarray(28)),decipher.final()]).toString('utf8');
}
// Telegram embeds credentials in the URL. Avoid Next's fetch instrumentation, caches and redirect handling.
function telegramCheck(token:string,method:string) {
  if(/^socks5?:\/\//i.test(process.env.TELEGRAM_PROXY_URL||process.env.HTTPS_PROXY||'')){
    return telegramProbe(token,method);
  }
  return new Promise<Response>((resolve,reject)=>{
    const req=httpsRequest({
      hostname:'api.telegram.org',method:'POST',path:'/bot'+token+'/'+method,
      rejectUnauthorized:true,signal:AbortSignal.timeout(12000),
    },res=>{
      let body='';
      res.setEncoding('utf8');
      res.on('data',s=>{body+=s;if(body.length>65536)res.destroy(Error('Oversize response'))});
      res.on('error',reject);
      res.on('end',()=>{
        if(res.statusCode===200)resolve(new Response(body));
        else resolve(new Response(null,{status:res.statusCode||502}));
      });
    });
    req.on('error',reject);
    req.end();
  });
}
export async function verifyBot(token:string, request=telegramCheck) {
  const get = async (method:string) => {
    const r=await request(token,method);
    if(r.status===401 || r.status===404) return null;
    if(!r.ok) throw Error('Telegram unavailable');
    const body=await r.json();
    return body.ok ? body.result : null;
  };
  const me=await get('getMe');
  if(!me?.is_bot || !/^[a-zA-Z0-9_]{5,32}$/.test(me.username) || String(me.id)!==token.split(':')[0])return null;
  const info=await get('getWebhookInfo');
  if(typeof info?.url!=='string')throw Error('Telegram unavailable');
  return {username:String(me.username),bot_id:String(me.id),webhook:!!info.url};
}
