'use client';

import {useEffect,useId,useRef,useState,type RefObject} from 'react';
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
  const time=[Math.floor(elapsed/60),elapsed%60].map(x=>String(x).padStart(2,'0')).join(':');
  return <div className={s.signal}>
    <div className={s.status}><span role="status"><i/>در حال ضبط</span><time dir="ltr">{toPersianDigits(time)}</time></div>
    <canvas ref={canvas} className={s.wave} aria-hidden="true"/>
    {signal!=='normal'&&<small role="status">{signal==='silent'?'صدایی دریافت نمی‌شود. میکروفن را بررسی کنید.':'نمایش موج در دسترس نیست. ضبط ادامه دارد.'}</small>}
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
  voice?:File; busy:boolean; startIntent:RefObject<boolean>;
  onChange:(file?:File)=>void; onRecording:(active:boolean)=>void;
};
export function VoiceRecorder({voice,busy,onChange,onRecording,startIntent}:Props){
  const [phase,setPhase]=useState<'idle'|'permission'|'live'|'finishing'>('idle');
  const [live,setLive]=useState<{stream:MediaStream;started:number}>();
  const [error,setError]=useState('');
  const button=useRef<HTMLButtonElement>(null);
  const recorder=useRef<MediaRecorder|null>(null);
  const attempt=useRef({id:0});
  const panel=useRef<HTMLDivElement>(null);
  useEffect(()=>{
    if(phase==='live'||phase==='permission')panel.current?.scrollIntoView({block:'center'});
  },[phase]);
  useEffect(()=>{
    const session=attempt.current;
    const frame=requestAnimationFrame(()=>{
      if(startIntent.current&&button.current){
        startIntent.current=false;
        button.current.click();
      }
    });
    return ()=>{
      cancelAnimationFrame(frame);session.id++;
      recorder.current?.stream.getTracks().forEach(track=>track.stop());
    };
  },[startIntent]);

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
          onChange(file);
          if(file.size>25*1024*1024)setError('ویس بیشتر از ۲۵ مگابایت است. از منوی پخش آن را ذخیره کنید و فایل کوتاه‌تری بفرستید.');
        }
      };
      mic.start(1000);
      setLive({stream,started:performance.now()});setPhase('live');
    }catch{
      stream?.getTracks().forEach(t=>t.stop());
      if(attempt.current.id===id){
        idle();setError('ضبط ممکن نشد. دسترسی میکروفن را بررسی کنید یا فایل صوتی بفرستید.');
      }
    }
  }
  return <div ref={panel} className={s.recorder} data-phase={phase}>
    {phase==='idle'?<>
      {voice&&<div className={s.preview}><b>ویس آمادهٔ ارسال</b><Player blob={voice}/></div>}
      <button type="button" ref={button} className={s.start} disabled={busy} onClick={start}><Icon name="mic"/>{voice?'ضبط دوباره':'ضبط ویس'}</button>
      {voice&&<button type="button" disabled={busy} onClick={()=>onChange()}><Icon name="x"/>حذف ویس</button>}
    </>:<>
      {phase==='live'&&live?<><LiveSignal {...live}/>
        <button type="button" className={s.stop} onClick={()=>{
          const mic=recorder.current;
          if(mic?.state==='recording'){setPhase('finishing');mic.stop()}
        }}><i/>توقف ضبط</button></>:<span role="status">{phase==='permission'?'منتظر مجوز میکروفن…':'آماده‌سازی ویس…'}</span>}
      {phase!=='finishing'&&<button type="button" className={s.cancel} onClick={cancel}>لغو ضبط</button>}
    </>}
    {error&&<span className={s.error} role="alert">{error}</span>}
  </div>;
}

export function VoiceMessage({file,status,load}:{file:RecordItem['files'][number];status:string;load:()=>Promise<Blob>}){
  const [audio,setAudio]=useState<Blob>();
  const [loading,setLoading]=useState(false);
  const [failed,setFailed]=useState(false);
  const [open,setOpen]=useState(false);
  const id=useId();
  const text=file.transcript?.trim()||'';
  const excerpt=text.split('\n').slice(0,4).join('\n').slice(0,220).trimEnd();
  const long=excerpt.length<text.length;
  return <div className={s.message}>
    {audio?<Player blob={audio} autoplay/>:<button type="button" disabled={loading} onClick={async()=>{
      setLoading(true);
      try{setAudio(await load())}catch{setFailed(true)}finally{setLoading(false)}
    }}><span aria-hidden="true">▶</span>{loading?'دریافت صدا…':failed?'تلاش دوباره برای پخش':'پخش ویس'}</button>}
    <b>متن ویس</b>
    <p id={id}>{text?long&&!open?excerpt+'…':text:['processing','queued'].includes(status)?'در انتظار تبدیل صدا به متن…':'متن ویس در دسترس نیست. برای ثبت دستی، صدا را پخش کنید.'}</p>
    {long&&<button type="button" className={s.toggle} aria-expanded={open} aria-controls={id} onClick={()=>setOpen(!open)}>{open?'نمایش کمتر':'نمایش بیشتر'}</button>}
  </div>;
}
