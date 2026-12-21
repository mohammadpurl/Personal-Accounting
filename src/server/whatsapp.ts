import {createHmac,timingSafeEqual,createHash} from 'node:crypto';
import {ingest,type IncomingFile} from './pipeline';
import type {ServerDb} from './db';
import {STT_AUDIO} from '../lib/media-types';

export function signedWebhook(body:Uint8Array,signature:string,secret:string) {
  if(!secret||!/^sha256=[0-9a-f]{64}$/.test(signature))return false;
  return timingSafeEqual(createHmac('sha256',secret).update(body).digest(),Buffer.from(signature.slice(7),'hex'));
}
type Media={id:string;caption?:string;filename?:string};
type Message={id:string;from:string;timestamp:string;type:string;text?:{body:string};audio?:Media;image?:Media;document?:Media;video?:Media};
type Payload={entry?:{changes?:{value?:{metadata?:{phone_number_id:string};messages?:Message[]}}[]}[]};
export async function receiveWhatsApp(db:ServerDb,payload:Payload,config:{phone:string;token:string;version:string},get=fetch){
  const read=async (url:string)=>{
    const r=await get(url,{headers:{Authorization:'Bearer '+config.token},redirect:'error',signal:AbortSignal.timeout(30000)});
    if(!r.ok)throw Error('media unavailable');
    return r;
  };
  for(const entry of payload.entry??[]) for(const {value} of entry.changes??[]){
    if(!config.phone||value?.metadata?.phone_number_id!==config.phone)continue;
    for(const m of value.messages??[]){
      if(!m.id||!/^\d{8,16}$/.test(m.from))continue;
      if(!await db.rpc('is_linked',{p_channel:'whatsapp',p_external_user:m.from}))continue;
      const message=BigInt('0x'+createHash('sha256').update(m.id).digest('hex').slice(0,16)).toString();
      const files:IncomingFile[]=[];
      const media=m.audio||m.image||m.document||m.video;
      if(media&&/^\d+$/.test(media.id)){
        if(!/^v\d+\.\d+$/.test(config.version)||!config.token)throw Error('media configuration');
        const meta=await (await read('https://graph.facebook.com/'+config.version+'/'+media.id+'?phone_number_id='+config.phone)).json();
        const target=new URL(meta.url);
        if(target.protocol!=='https:'||target.hostname!=='lookaside.fbsbx.com'||target.port||meta.file_size>25*1024*1024)throw Error('unexpected media');
        const bytes=new Uint8Array(await (await read(target.href)).arrayBuffer());
        if(bytes.length>25*1024*1024)throw Error('oversize media');
        const mime=String(meta.mime_type).split(';')[0];
        files.push({bytes,mime,kind:STT_AUDIO[mime]?'voice':m.image?'image':m.video?'video':'document',caption:media.caption,filename:media.filename});
      }
      if(files.length||m.text?.body)await ingest(db,'whatsapp',{externalUser:m.from,chat:m.from,message,
        text:m.text?.body,files,sentAt:new Date(Number(m.timestamp)*1000).toISOString()});
    }
  }
}
