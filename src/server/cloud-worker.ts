import type {Recorder} from '../lib/ai/meter';
import {projectClient,modelKey} from './project-ai';
import { extractWithOpenAI, openAiStt } from '../lib/ai/providers';
import { processJob } from '../lib/ai/worker';
import { serverDb } from './db';
import { claim, failJob, heartbeat, saveExtraction, saveTranscript } from './pipeline';

// Read the leased original directly from private storage, including large Telegram PDFs.
export async function processNext(){
  const job=await claim(serverDb,['transcribe','extract'],!!process.env.OPENAI_API_KEY,!!modelKey());
  if(!job)return 'idle';
  let client;
  try{client=projectClient(job.inbox.ledger_id,job.profile,95000)}
  catch{
    await failJob(serverDb,job.job.id,job.job.lease,'Project model unavailable',true);
    return 'failed';
  }
  const {ai,model}=client;
  // Only trusted in-process jobs use the snapshot returned by claim.
  // Relay callers still require a fresh lease check on every remote file request.
  const paths=new Map(job.media.map(file=>[file.id,file.storage_path]));
  const record:Recorder=p_event=>serverDb.rpc('record_ai_attempt',{p_job:job.job.id,p_lease:job.job.lease,p_event});
  return processJob(job,{
    file:async(id,lease,media)=>{
      const path=paths.get(media);
      if(!path||job.job.status!=='running'||job.job.id!==id||job.job.lease!==lease)throw Error('Invalid job file');
      return serverDb.getFile(path);
    },
    heartbeat:(id,lease)=>heartbeat(serverDb,id,lease),
    personalBilling:job.profile.billing==='personal',
    stt:openAiStt(ai,undefined,record),
    extract:input=>extractWithOpenAI(ai,input,model,record),
    post:(_,body)=>{
      if('items' in body)return saveTranscript(serverDb,body.job,body.lease,body.items,body.model);
      if('cards' in body)return saveExtraction(serverDb,body.job,body.lease,body);
      return failJob(serverDb,body.job,body.lease,body.error==='provider_quota'?body.error:'AI processing failed',body.permanent);
    },
  });
}
