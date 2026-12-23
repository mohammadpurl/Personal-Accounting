import OpenAI from 'openai';
import { extractWithOpenAI, openAiStt } from '../lib/ai/providers';
import { processJob } from '../lib/ai/worker';
import { serverDb } from './db';
import { claim, failJob, heartbeat, saveExtraction, saveTranscript } from './pipeline';

// Read the leased original directly from private storage, including large Telegram PDFs.
let client:OpenAI|undefined;
export async function processNext(){
  const job=await claim(serverDb,['transcribe','extract']);
  if(!job)return 'idle';
  const ai=client??=new OpenAI({timeout:95000,maxRetries:0});
  // Only trusted in-process jobs use the snapshot returned by claim.
  // Relay callers still require a fresh lease check on every remote file request.
  const paths=new Map(job.media.map(file=>[file.id,file.storage_path]));
  return processJob(job,{
    file:async(id,lease,media)=>{
      const path=paths.get(media);
      if(!path||job.job.status!=='running'||job.job.id!==id||job.job.lease!==lease)throw Error('Invalid job file');
      return serverDb.getFile(path);
    },
    heartbeat:(id,lease)=>heartbeat(serverDb,id,lease),
    stt:openAiStt(ai),
    extract:input=>extractWithOpenAI(ai,input),
    post:(_,body)=>{
      if('items' in body)return saveTranscript(serverDb,body.job,body.lease,body.items,body.model);
      if('cards' in body)return saveExtraction(serverDb,body.job,body.lease,body);
      return failJob(serverDb,body.job,body.lease,body.error==='provider_quota'?body.error:'AI processing failed',body.permanent);
    },
  });
}
