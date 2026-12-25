// Shared by the cloud worker and trusted relay.
// speech-to-text behind one interface so providers can be compared on real voices and swapped, and the
// The caller selects one client per billing profile for both operations.
import {DEFAULT_MODEL} from './models';
import {measured,tokens,type Recorder} from './meter';
import OpenAI, { toFile } from 'openai';
import { zodTextFormat } from 'openai/helpers/zod';
import { z } from 'zod';
import { buildInstructions, ExtractionSchema, PROMPT_VERSION, type ExtractContext, type Extraction } from './extract';

export interface Transcript { text: string; provider: string; model: string; ms: number }
export interface SpeechToText {
  name: string;
  transcribe(audio: Uint8Array, opts: { filename: string; keywords?: string[]; prompt?: string }): Promise<Transcript>;
}

/** OpenAI speech-to-text (default model gpt-transcribe; set STT_MODEL to try gpt-4o-transcribe or whisper-1). */
export function openAiStt(client: OpenAI, model = process.env.STT_MODEL || 'gpt-transcribe', record?:Recorder): SpeechToText {
  return {
    name: `openai:${model}`,
    async transcribe(audio, { filename, keywords, prompt }) {
      return measured(model,record,async usage=>{
        const t0 = Date.now();
        const supportsHints = model === 'gpt-transcribe';
        const r = await client.audio.transcriptions.create({
          file: await toFile(audio, filename),
          model,
          prompt,
          ...(supportsHints ? { languages: ['fa'], keywords: keywords?.slice(0, 100) } : { language: 'fa' }),
        });
        if(r.usage?.type==='duration')usage.seconds=r.usage.seconds;
        if(r.usage?.type==='tokens')Object.assign(usage,tokens(r.usage));
        return { text: r.text.trim(), provider: 'openai', model, ms: Date.now() - t0 };
      });
    },
  };
}

/** Words the speech model should expect: names of people, accounts and stages, and common site words. */
export function sttKeywords(ctx: ExtractContext): string[] {
  const site = ['تنخواه', 'کارت به کارت', 'پایا', 'ساتنا', 'چک', 'صیادی', 'سررسید', 'قرارداد', 'پیش‌فاکتور', 'صورت‌حساب', 'صورت‌جلسه', 'تحویل'];
  return [...new Set([...ctx.people.map((p) => p.name), ...ctx.accounts.map((a) => a.name), ...ctx.stages.map((s) => s.name), ...site])]
    .filter((k) => k && !/[<>\r\n]/.test(k));
}

export interface ExtractInput { text?: string; imageDataUrl?: string; additionalImages?: string[]; pdfs?:string[]; documents?:{filename:string;file_data:string}[]; context: ExtractContext }

/** One call to the model: the instructions, then the text and/or image; the answer is parsed against the schema. */
export async function extractWithOpenAI(client: OpenAI, input: ExtractInput, model = DEFAULT_MODEL, record?:Recorder): Promise<{ out: Extraction; ocr?:string|null; model: string; promptVersion: string }> {
  const content: OpenAI.Responses.ResponseInputContent[] = [];
  if (input.text) content.push({ type: 'input_text', text: input.text });
  input.pdfs?.forEach((file_data,i)=>content.push({type:'input_file',filename:'document-'+i+'.pdf',file_data}));
  for(const doc of input.documents??[])content.push({type:'input_file',...doc});
  if (input.imageDataUrl) content.push({ type: 'input_image', image_url: input.imageDataUrl, detail: 'high' });
  for (const image_url of input.additionalImages ?? []) content.push({ type:'input_image', image_url, detail:'high' });
  if (!content.length) throw new Error('nothing to read');
  return measured(model,record,async usage=>{
    usage.images=content.filter(part=>part.type==='input_image').length;
    usage.documents=content.filter(part=>part.type==='input_file').length;
    const r = await client.responses.parse({
      model,
      input: [
        { role: 'system', content: buildInstructions(input.context) },
        { role: 'user', content },
      ],
      text: { format: zodTextFormat(ExtractionSchema.extend({ocr:z.string().nullable().describe('Verbatim legible printed text of the supplied image or PDF including invoice rows, null without a document.')}), 'site_records') },
      store: false,
    });
    Object.assign(usage,tokens(r.usage));
    if (!r.output_parsed) throw new Error('the model returned no records');
    return { out: r.output_parsed, ocr:r.output_parsed.ocr, model, promptVersion: PROMPT_VERSION };
  });
}
