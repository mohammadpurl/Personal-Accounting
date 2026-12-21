import {serverDb} from '@/server/db';
import {signedWebhook,receiveWhatsApp} from '@/server/whatsapp';

export function GET(req:Request){
  const q=new URL(req.url).searchParams;
  if(!process.env.WHATSAPP_VERIFY_TOKEN||q.get('hub.mode')!=='subscribe'||q.get('hub.verify_token')!==process.env.WHATSAPP_VERIFY_TOKEN)return new Response(null,{status:403});
  return new Response(q.get('hub.challenge'),{headers:{'content-type':'text/plain'}});
}

export async function POST(req:Request){
  if(!process.env.WHATSAPP_PHONE_ID)return new Response(null,{status:503});
  const body=new Uint8Array(await req.arrayBuffer());
  if(body.byteLength>1024*1024)return new Response(null,{status:413});
  if(!signedWebhook(body,req.headers.get('x-hub-signature-256')||'',process.env.WHATSAPP_APP_SECRET||''))return new Response(null,{status:401});
  try{
    await receiveWhatsApp(serverDb,JSON.parse(new TextDecoder().decode(body)),{phone:process.env.WHATSAPP_PHONE_ID,
      token:process.env.WHATSAPP_ACCESS_TOKEN||'',version:process.env.WHATSAPP_GRAPH_VERSION||''});
    return new Response(null,{status:200});
  }catch{return new Response(null,{status:503})}
}
