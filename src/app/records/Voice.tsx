'use client';

import {useEffect,useId,useRef,useState} from 'react';
import {Icon} from '@/components/ui';
import {toPersianDigits} from '@/lib/money';
import type {RecordItem} from '@/lib/dossier';
import s from './voice.module.css';

function LiveSignal({stream,started}:{stream:MediaStream;started:number}){
  const canvas=useRef<HTMLCanvasElement>(null);
  const [elapsed,setElapsed]=useState(0);
  const [signal,setSignal]=useState<'normal'|'silent'|'unavailable'>('normal');
  useEffect(()=>{
    const timer=setInterval(()=>setElapsed(Math.floor((performance.now()-started)/1000)),250);
    return ()=>clearInterval(timer);
  },[started]);
  useEffect(()=>{
    const element=canvas.current!;
    let context:AudioContext|undefined;
    let frame=0,active=true;
    const levels:number[]=[];
    let last=0,heard=performance.now();
    function unavailable(){if(active)setSignal('unavailable')}
    try{
      const paint=element.getContext('2d');
      if(!paint)throw Error();
      context=new AudioContext();
      const analyser=context.createAnalyser();
      analyser.fftSize=1024;
      context.createMediaStreamSource(stream).connect(analyser);
      const samples=new Float32Array(analyser.fftSize);
      function draw(now:number){
        if(!active)return;
        frame=requestAnimationFrame(draw);
        if(now-last<45)return;
        last=now;
        analyser.getFloatTimeDomainData(samples);
        const rms=Math.sqrt(samples.reduce((sum,x)=>sum+x*x,0)/samples.length);
        if(rms>0.008)heard=now;
        setSignal(now-heard>3000?'silent':'normal');
        const w=element.clientWidth,h=element.clientHeight;
        const scale=window.devicePixelRatio||1;
        if(element.width!==Math.round(w*scale)||element.height!==Math.round(h*scale)){
          element.width=Math.round(w*scale);element.height=Math.round(h*scale);
        }
        paint!.setTransform(scale,0,0,scale,0,0);
        paint!.clearRect(0,0,w,h);
        paint!.fillStyle=getComputedStyle(element).color;
        const count=Math.floor(w/5);
        levels.push(Math.min(1,Math.sqrt(rms)*2.6));
        if(levels.length>count)levels.splice(0,levels.length-count);
        for(let n=0;n<count;n++){
          const bar=Math.max(2,(levels[levels.length-1-n]||0)*(h-4));
          paint!.globalAlpha=n<levels.length?1:0.25;
          paint!.fillRect(w-5*n-4,(h-bar)/2,3,bar);
        }
      }
      void context.resume().then(()=>{if(active)frame=requestAnimationFrame(draw)},unavailable);
    }catch{queueMicrotask(unavailable)}
    return ()=>{active=false;cancelAnimationFrame(frame);void context?.close().catch(()=>{})};
  },[stream]);
  return <div className={s.signal}>
    <span role="status" className="sr-only">در حال ضبط</span>
    <canvas ref={canvas} className={s.wave} aria-hidden="true"/>
    <time dir="ltr">{clock(elapsed)}</time>
    {signal!=='normal'&&<small role="status">{signal==='silent'?'صدایی دریافت نمی‌شود. میکروفن را بررسی کنید.':'نمایش موج در دسترس نیست. ضبط ادامه دارد.'}</small>}
  </div>
}
function clock(seconds:number){
  const n=Math.floor(seconds);
  return toPersianDigits([Math.floor(n/60),n%60].map(x=>String(x).padStart(2,'0')).join(':'));
}

function Preview({voice,seconds,inbox=false}:{voice:Blob;seconds:number;inbox?:boolean}){
  const audio=useRef<HTMLAudioElement>(null);
  const [playing,play]=useState(false);
  const [position,move]=useState(0);
  const [duration,length]=useState(seconds);
  const [failed,fail]=useState(false);
  useEffect(()=>{
    const el=audio.current!,url=URL.createObjectURL(voice);
    el.src=url;
    return ()=>{el.pause();el.removeAttribute('src');URL.revokeObjectURL(url)};
  },[voice]);
  const label=inbox?(playing?'مکث ویس':'پخش ویس'):(playing?'مکث پیش‌نمایش':'پخش پیش‌نمایش');
  return <div className={s.preview}>
    <audio ref={audio} preload="metadata" onPlay={()=>play(true)} onPause={()=>play(false)}
      onLoadedMetadata={e=>{
        const el=e.currentTarget;
        if(inbox&&!Number.isFinite(el.duration)&&el.buffered.length)length(el.buffered.end(el.buffered.length-1));
      }}
      onDurationChange={e=>{const d=e.currentTarget.duration;if(Number.isFinite(d)&&d>0)length(d)}}
      onTimeUpdate={e=>move(e.currentTarget.currentTime)} onEnded={()=>move(0)}/>
    <button type="button" aria-label={label} title={label} onClick={()=>{
      const el=audio.current!;
      fail(false);
      if(el.paused)void el.play().catch(()=>fail(true));else el.pause();
    }}>
      <svg width="20" height="20" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
        <path d={playing?'M5 4h5v16H5zM14 4h5v16h-5z':'M6 4Q6 2 8 3L21 11Q22 12 21 13L8 21Q6 22 6 20Z'}/>
      </svg>
    </button>
    <div className={s.timeline} dir="ltr">
      <input type="range" disabled={!duration} aria-label="موقعیت پخش ویس" min={0} max={duration||1} value={Math.min(position,duration)} step="0.01"
        onChange={e=>{const t=e.target.valueAsNumber;audio.current!.currentTime=t;move(t)}}/>
      <time>{inbox?clock(position)+(duration?' / '+clock(Math.max(1,Math.round(duration))):''):clock(playing||position>0?position:Math.max(1,Math.round(duration)))}</time>
    </div>
    {failed&&<small role="alert">پخش ویس ممکن نشد.</small>}
  </div>
}

function Player({blob,autoplay=false}:{blob:Blob;autoplay?:boolean}){
  const audio=useRef<HTMLAudioElement>(null);
  useEffect(()=>{
    const el=audio.current!,url=URL.createObjectURL(blob);
    el.src=url;
    if(autoplay)void el.play().catch(()=>{});
    return ()=>{el.pause();el.removeAttribute('src');URL.revokeObjectURL(url)};
  },[blob,autoplay]);
  return <audio className={s.player} controls ref={audio} aria-label="پخش پیام صوتی"/>;
}

type Props={
  voice?:File; busy:boolean;
  onChange:(file?:File)=>void; onRecording:(active:boolean)=>void;
};
export function VoiceRecorder({voice,busy,onChange,onRecording}:Props){
  const [phase,setPhase]=useState<'idle'|'permission'|'live'|'finishing'>('idle');
  const [live,setLive]=useState<{stream:MediaStream;started:number}>();
  const [error,setError]=useState('');

  const recorder=useRef<MediaRecorder|null>(null);
  const attempt=useRef({id:0});
  const [seconds,setSeconds]=useState(0);
  const main=useRef<HTMLButtonElement>(null);
  useEffect(()=>{
    const session=attempt.current;
    return ()=>{
      session.id++;
      recorder.current?.stream.getTracks().forEach(track=>track.stop());
    };
  },[]);

  function idle(){
    recorder.current=null;setLive(undefined);setPhase('idle');onRecording(false);
  }
  function cancel(){
    attempt.current.id++;
    const mic=recorder.current;
    if(mic?.state==='recording')mic.stop();
    mic?.stream.getTracks().forEach(track=>track.stop());
    idle();
  }
  async function start(){
    if(phase!=='idle'||busy)return;
    const id=++attempt.current.id;
    setPhase('permission');onRecording(true);setError('');
    let stream:MediaStream|undefined;
    try{
      const mime=['audio/webm','audio/mp4','audio/ogg'].find(type=>MediaRecorder.isTypeSupported(type));
      if(!mime)throw Error();
      stream=await navigator.mediaDevices.getUserMedia({audio:true});
      if(attempt.current.id!==id){stream.getTracks().forEach(t=>t.stop());return}
      const mic=new MediaRecorder(stream,{mimeType:mime});
      recorder.current=mic;
      const parts:Blob[]=[];
      let bytes=0;
      mic.ondataavailable=e=>{
        if(!e.data.size||id!==attempt.current.id)return;
        parts.push(e.data);bytes+=e.data.size;
        if(bytes>=24*1024*1024&&mic.state==='recording'){
          setError('ضبط نزدیک سقف حجم متوقف شد. ادامه را در یک پیام دیگر ضبط کنید.');
          setPhase('finishing');mic.stop();
        }
      };
      mic.onerror=()=>{
        if(attempt.current.id!==id)return;
        cancel();setError('ضبط قطع شد. دوباره تلاش کنید.');
      };
      mic.onstop=()=>{
        mic.stream.getTracks().forEach(t=>t.stop());
        if(attempt.current.id!==id)return;
        idle();
        const file=new File(parts,'voice.'+mime.split('/')[1],{type:mime});
        if(!file.size)setError('صدا ضبط نشد. دوباره تلاش کنید.');
        else {
          setSeconds((performance.now()-started)/1000);
          onChange(file);
          if(file.size>25*1024*1024)setError('ویس بیشتر از ۲۵ مگابایت است. فایل کوتاه‌تری بفرستید.');
        }
      };
      const started=performance.now();
      mic.start(1000);
      setLive({stream,started});setPhase('live');
    }catch{
      stream?.getTracks().forEach(t=>t.stop());
      if(attempt.current.id===id){
        idle();setError('ضبط ممکن نشد. دسترسی میکروفن را بررسی کنید یا فایل صوتی بفرستید.');
      }
    }
  }
  const label=phase==='live'?'توقف ضبط':phase==='permission'?'منتظر مجوز میکروفن':phase==='finishing'?'آماده‌سازی ویس':voice?'ضبط دوباره':'ضبط ویس';
  return <div className={s.recorder} data-phase={phase}>
    <button type="button" ref={main} className={phase==='live'?s.stop:s.start}
      disabled={phase==='idle'&&busy} aria-label={label} title={label}
      aria-busy={phase==='permission'||phase==='finishing'}
      onClick={()=>{
        if(phase==='idle')return void start();
        const mic=recorder.current;
        if(phase==='live'&&mic?.state==='recording'){setPhase('finishing');mic.stop()}
      }}>
      {phase==='live'?<i aria-hidden="true"/>:<Icon name="mic"/>}
    </button>
    {phase==='idle'&&voice&&<Preview voice={voice} seconds={seconds}/>}
    {phase==='live'&&live&&<LiveSignal {...live}/>}
    {(phase==='permission'||phase==='finishing')&&<small role="status">{label}…</small>}
    {(phase==='idle'?voice:phase!=='finishing')&&<button type="button" className={s.cancel}
      disabled={phase==='idle'&&busy} aria-label={phase==='idle'?'حذف ویس':'لغو ضبط'} title={phase==='idle'?'حذف ویس':'لغو ضبط'}
      onClick={()=>{
        if(phase==='idle'){onChange();setError('')}else cancel();
        main.current?.focus({preventScroll:true});
      }}>
      <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <path d="M3 6h18M9 6V3h6v3M5 6l1 14q0 1 2 1h8q2 0 2-1l1-14M10 10v7m4-7v7"/>
      </svg>
    </button>}
    {error&&<span className={s.error} role="alert">{error}</span>}
  </div>;
}

type MessageProps={file:RecordItem['files'][number];status:string} & (
  {load:()=>Promise<Blob>;inline?:never} |
  {inline:{blob?:Blob;download:()=>void;retry:React.ReactNode};load?:never}
);
export function VoiceMessage({file,status,load,inline}:MessageProps){
  const [audio,setAudio]=useState<Blob>();
  const [loading,setLoading]=useState(false);
  const [failed,setFailed]=useState(false);
  const [open,setOpen]=useState(false);
  const id=useId();
  const text=file.transcript?.trim()||'';
  const excerpt=text.split('\n').slice(0,4).join('\n').slice(0,220).trimEnd();
  const long=excerpt.length<text.length;
  const playButton=load&&<button type="button" aria-label={failed?'تلاش دوباره برای پخش':'پخش ویس'} disabled={loading} onClick={async()=>{
    setLoading(true);
    try{setAudio(await load())}catch{setFailed(true)}finally{setLoading(false)}
  }}><span aria-hidden="true">▶</span>{loading?'دریافت صدا…':failed?'تلاش دوباره برای پخش':'پخش ویس'}</button>;
  return <div className={inline?s.inboxVoice:s.message}>
    {inline?<div className={s.controls}>
      {inline.blob?<Preview voice={inline.blob} seconds={0} inbox/>:inline.retry||<small role="status">آماده‌سازی پخش…</small>}
      <button type="button" aria-label="دانلود ویس" title="دانلود ویس" onClick={inline.download} disabled={!inline.blob}>
        <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <path d="M12 3v12m-5-5 5 5 5-5M4 15v4a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-4"/>
        </svg>
      </button>
    </div>:audio?<Player blob={audio} autoplay/>:playButton}
    {(!inline||text)&&<b>متن ویس</b>}
    <p id={id}>{text?long&&!open?excerpt+'…':text:['processing','queued'].includes(status)?'در انتظار تبدیل صدا به متن…':inline?'متن ویس در دسترس نیست.':'متن ویس در دسترس نیست. برای ثبت دستی، صدا را پخش کنید.'}</p>
    {long&&<button type="button" className={s.toggle} aria-expanded={open} aria-controls={id} onClick={()=>setOpen(!open)}>{open?'نمایش کمتر':'نمایش بیشتر'}</button>}
  </div>;
}
