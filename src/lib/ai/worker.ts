import {mapBounded} from '../network';
// One job on the relay: a voice is turned into text; then the text, transcripts and photo are read by the AI and
// handed back as draft cards. Every call carries the job's lease, so a worker whose claim was taken over cannot write.
// While the job runs it sends a heartbeat, so a long voice is not handed to a second worker. Any failure is reported:
// retried later, or — when retrying cannot help — the item is shown as failed at once. (A worker that dies mid-job
// reports nothing; the queue hands the job out again and gives up once its attempts are used.)
import type { SpeechToText,ExtractInput } from './providers';
import { normFa } from '../text';
import { TEXT_DOCUMENTS } from '../media-types';
import { sttKeywords } from './providers';
import { toDrafts, type ExtractContext, type Extraction } from './extract';
import { READABLE_IMAGE } from '../media-types'; // what the AI can look at; HEIC and the rest stay as files

export interface Job {
  job: { id: number; kind: string; attempts: number; lease: string };
  inbox: { id: string; text: string | null };
  today: string;
  media: { id: string; kind: 'voice' | 'image' | 'document' | 'video' | 'other'; mime: string; storage_path: string; transcript: string | null; caption?: string | null }[];
  people: ExtractContext['people']; accounts: ExtractContext['accounts']; stages: ExtractContext['stages'];
}
export interface WorkerDeps {
  file(job: number, lease: string, media: string): Promise<{ bytes: Uint8Array; mime: string }>;
  heartbeat(job: number, lease: string): Promise<unknown>;
  stt: SpeechToText;
  extract(input: ExtractInput): Promise<{ out: Extraction; ocr?:string|null; model: string; promptVersion: string }>;
  post(action: 'transcript' | 'extraction' | 'fail', body: JobResult): Promise<unknown>;
  personalBilling?:boolean;
  heartbeatMs?: number;
}
type JobResult={job:number;lease:string} & (
  | {items:{media:string;text:string}[];model:string}
  | {cards:unknown[];chips:string[];highlights:string[];ocr?:string|null;model:string;promptVersion:string}
  | {error:string;permanent:boolean}
);

/** A failure that retrying cannot fix (the file itself is the problem). */
export class PermanentError extends Error {}

const ctxOf = (j: Job): ExtractContext => ({ today: j.today, people: j.people, accounts: j.accounts, stages: j.stages });
const ext = (mime: string, path: string) => path.split('.').pop() || (mime.split('/')[1] ?? 'bin');
const IMAGE_MAX = 15 * 1024 * 1024;
const VOICE_MAX = 25 * 1024 * 1024; // the speech-to-text upload limit

async function run(j: Job, d: WorkerDeps, lease: string): Promise<void> {
  if (j.job.kind === 'transcribe') {
    const voices = await mapBounded(j.media.filter(x=>x.kind==='voice'),2,async m=>{
      const f = await d.file(j.job.id, lease, m.id);
      if (f.bytes.byteLength > VOICE_MAX) throw new PermanentError('voice is longer than the speech-to-text limit (25 MB)');
      const t = await d.stt.transcribe(f.bytes, { filename: `voice.${ext(m.mime, m.storage_path)}`, keywords: sttKeywords(ctxOf(j)), prompt: 'پیام فارسی پروژه. نام‌ها، مبالغ، واحد پول و تاریخ‌ها را دقیق بنویس.' });
      if (!t.text.trim()) throw new Error('empty transcript');
      return {item:{media:m.id,text:t.text},model:t.provider+':'+t.model};
    });
    const items=voices.map(v=>v.item);
    const model=voices.at(-1)?.model??d.stt.name;
    if (!items.length) throw new PermanentError('no voice in this item');
    await d.post('transcript', { job: j.job.id, lease, items, model });
    return;
  }
  if (j.job.kind === 'extract') {
    const parts: string[] = [];
    if (j.inbox.text) parts.push(j.inbox.text);
    for (const m of j.media) {
      if (m.kind === 'voice' && m.transcript) parts.push(m.transcript);
      if (m.caption && !parts.includes(m.caption)) parts.push(m.caption);
      if (m.kind === 'document' || (m.kind === 'image' && !READABLE_IMAGE.test(m.mime))) parts.push(`(یک فایل ${ext(m.mime, m.storage_path).toUpperCase()} هم فرستاده شد)`);
    }
    const images:string[] = [];
    const pdfs:string[] = [];
    const documents:NonNullable<ExtractInput['documents']>=[];
    let total = 0;
    for(const doc of j.media.filter(m=>m.kind==='document'&&(m.mime==='application/pdf'||Object.hasOwn(TEXT_DOCUMENTS,m.mime)))){
      const f=await d.file(j.job.id,lease,doc.id);
      total+=f.bytes.byteLength;
      if(total>30*1024*1024) throw new PermanentError('oversized documents');
      const file_data='data:'+doc.mime+';base64,'+Buffer.from(f.bytes).toString('base64');
      if(doc.mime==='application/pdf')pdfs.push(file_data);
      else documents.push({filename:'file-'+documents.length+'.'+TEXT_DOCUMENTS[doc.mime],file_data});
    }
    for (const img of j.media.filter((m) => m.kind === 'image' && READABLE_IMAGE.test(m.mime))) {
      const f = await d.file(j.job.id, lease, img.id);
      total += f.bytes.byteLength;
      if (total > 30*1024*1024 || f.bytes.byteLength > IMAGE_MAX || !READABLE_IMAGE.test(f.mime)) throw new PermanentError('unreadable or oversized images');
      images.push(`data:${f.mime};base64,${Buffer.from(f.bytes).toString('base64')}`);
    }
    const [imageDataUrl,...additionalImages] = images;
    const text = parts.join('\n').trim() || undefined;
    if (!text && !imageDataUrl && !pdfs.length && !documents.length) throw new PermanentError('nothing to read in this item');
    const r = await d.extract({ text, imageDataUrl, additionalImages, pdfs, documents, context: ctxOf(j) });
    const done = toDrafts(r.out, ctxOf(j));
    // One spoken event can supply a missing name or project account. Never
    // propagate a match across multiple events, or override a flagged ambiguity.
    if(done.cards.length===1 && j.media.some(m=>m.kind==='voice'&&m.transcript)){
      const {kind,fields,guess}=done.cards[0];
      const words=(s:string)=>' '+normFa(s).replace(/[^\p{L}\p{N}]+/gu,' ').trim()+' ';
      const spoken=words(j.media.filter(m=>m.kind==='voice').map(m=>m.transcript).join(' '));
      const personKey=kind==='work_log'?'crew_person_id':'person_id';
      if(['payment','receipt','work_log','cheque'].includes(kind)&&!fields[personKey]&&!guess.person_id&&!guess[personKey]){
        const matches=j.people.filter(p=>[p.name,...(p.aliases||[])].some(n=>words(n).trim().length>=3&&spoken.includes(words(n))));
        if(matches.length===1)fields[personKey]=matches[0].id;
      }
      if((kind==='payment'||kind==='receipt'||(kind==='work_log'&&fields.paid))&&!fields.account_id&&!guess.account_id
        &&!fields.source_number&&j.accounts.length===1&&j.accounts[0].ledgerKind==='project'){
        fields.account_id=j.accounts[0].id;
      }
    }
    // document cards are filed with the files of this message, in order (a drawing, a contract …)
    const docFiles = [...j.media.filter((m) => m.kind === 'document'), ...j.media.filter((m) => m.kind === 'image')];
    const inputs=[...docFiles.filter(m=>m.kind==='document'&&m.mime==='application/pdf'),
      ...docFiles.filter(m=>m.kind==='document'&&Object.hasOwn(TEXT_DOCUMENTS,m.mime)),
      ...docFiles.filter(m=>m.kind==='image'&&READABLE_IMAGE.test(m.mime))];
    let nextFile = 0;
    const cards = done.cards.map(({ kind, fields, guess },index) => {
      const indexes=r.out.cards[index]?.attachment_numbers??[];
      const chosen=[...new Set(indexes.map(n=>inputs[n-1]?.id).filter(Boolean))];
      if(chosen.length){
        if(kind==='document')nextFile++;
        return {kind,guess,fields:{...fields,attachments:chosen,...(kind==='document'?{media_ids:chosen}:{})}};
      }
      if(inputs.length>1&&done.cards.length>1&&kind==='payment'){
        guess.attachments='پیوست‌های فیش را انتخاب کنید.';
        return {kind,guess,fields:{...fields,attachments:[]}};
      }
      const file = kind === 'document' ? docFiles[nextFile++] : undefined;
      if(!file)return {kind,guess,fields};
      // Preserve the primary original. Include additional pages the model actually read.
      const media_ids=done.cards.length===1?docFiles.filter(m=>m===file||READABLE_IMAGE.test(m.mime)
        ||m.mime==='application/pdf'||Object.hasOwn(TEXT_DOCUMENTS,m.mime)).map(m=>m.id):[file.id];
      return {kind,guess,fields:{...fields,media_ids}};
    });
    if(!cards.length) cards.push({kind:'daily_note',fields:{body:text||r.ocr||'فایل پیوست'},guess:{body:'مورد مشخصی تشخیص داده نشد. متن را بررسی کنید.'}});
    await d.post('extraction', { job: j.job.id, lease, cards, chips: done.chips, highlights: r.out.highlights,
      ocr:docFiles.length===1?r.ocr??null:null, model: r.model, promptVersion: r.promptVersion });
    return;
  }
  throw new PermanentError(`unknown job kind ${j.job.kind}`);
}

export async function processJob(j: Job, d: WorkerDeps): Promise<'done' | 'failed'> {
  const lease = j.job.lease;
  const beat = setInterval(() => { d.heartbeat(j.job.id, lease).catch(() => undefined); }, d.heartbeatMs ?? 60_000);
  try {
    await run(j, d, lease);
    return 'done';
  } catch (e) {
    const err = e as Error & { status?: number;code?:string };
    if(d.personalBilling&&([400,401,403,404,422].includes(err.status??0)||err.code==='insufficient_quota'||err.code==='credit_balance_exhausted')){
      await d.post('fail',{job:j.job.id,lease,error:'Project model unavailable',permanent:true});
      return 'failed';
    }
    if(err.status===429&&['credit_balance_exhausted','insufficient_quota'].includes(err.code||'')){
      await d.post('fail',{job:j.job.id,lease,error:'provider_quota',permanent:false});
      return 'failed';
    }
    // the AI service refusing this input itself (too large, unsupported or unreadable file) will refuse it again; a
    // 400 about our settings (model, parameters, key) is not the file's fault and is retried, so a fixed setting helps
    const aboutSettings = /parameter|model|api key|organization|permission/i.test(err.message);
    const aboutTheFile = !aboutSettings && /file|audio|image|format|decode|duration|too (long|large)|unsupported/i.test(err.message);
    const permanent = e instanceof PermanentError || [413, 415].includes(err.status ?? 0) || ([400, 422].includes(err.status ?? 0) && aboutTheFile);
    await d.post('fail', { job: j.job.id, lease, error: d.personalBilling?'Project model unavailable':err.message, permanent }).catch(() => undefined);
    return 'failed';
  } finally {
    clearInterval(beat);
  }
}
