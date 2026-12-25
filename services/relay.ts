// AI worker for both web and Telegram. Only personal-bots polls Telegram.
// It holds the OpenAI key and the relay's signing secret: treat this server as sensitive (see docs/deploy.md).
//   CORE_URL            the site in Iran, e.g. https://daftar.example.ir
//   RELAY_SECRET        signing secret shared with the site (≥ 32 characters)
//   OPENAI_API_KEY      for speech-to-text and reading
//   PROJECT_AI_CREDENTIAL_KEY enables personal billing. STT_MODEL selects the speech model.
// Run: npm run relay
import {modelKey,projectClient} from '../src/server/project-ai';
import type {JobContext} from '../src/server/pipeline';
import { coreClient } from '../src/lib/bots/core-client';
import { extractWithOpenAI, openAiStt } from '../src/lib/ai/providers';
import { processJob } from '../src/lib/ai/worker';
import { sleep, stopping } from './run-bot';

const need = (k: string) => { const v = process.env[k]; if (!v) throw new Error(`${k} is not set`); return v; };
const core = coreClient(need('CORE_URL'), need('RELAY_SECRET'));
const capabilities={protocol:2,platform:!!process.env.OPENAI_API_KEY,personal:!!modelKey()};
if(!capabilities.platform&&!capabilities.personal)throw Error('No AI billing credentials configured');
type Recorder=import('../src/lib/ai/meter').Recorder;
const log = (...a: unknown[]) => console.log(new Date().toISOString(), 'relay', ...a);

const WORKERS = Math.max(1, Math.min(8, Number(process.env.RELAY_WORKERS) || 2));
for (let w = 0; w < WORKERS; w++) {
  (async () => {
    while (!stopping()) {
      try {
        const { context } = await core.post<{ context: JobContext | null }>('claim', { ...capabilities,kinds: ['transcribe', 'extract'] });
        if (!context) { await sleep(2000); continue; }
        let client;
        try{client=projectClient(context.inbox.ledger_id,context.profile,240000)}
        catch{
          await core.post('fail',{job:context.job.id,lease:context.job.lease,error:'Project model unavailable',permanent:true});
          continue;
        }
        const {ai:openai,model}=client;
        const record:Recorder=event=>core.post('usage',{job:context.job.id,lease:context.job.lease,event});
        const r = await processJob(context, {
          file: (job, lease, media) => core.file(job, lease, media),
          heartbeat: (job, lease) => core.post('heartbeat', { job, lease }),
          personalBilling:context.profile.billing==='personal',
          stt:openAiStt(openai,undefined,record),
          extract: (input) => extractWithOpenAI(openai,input,model,record),
          post: (action, body) => core.post(action, body),
        });
        log(`job ${context.job.id} ${context.job.kind}: ${r}`);
      } catch (e) {
        log('cannot reach the site; retrying', (e as Error).message);
        await sleep(10_000);
      }
    }
  })();
}

log(`running with ${WORKERS} workers`);
