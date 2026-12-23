import {SpeedInsights} from '@vercel/speed-insights/next';
import type { Metadata, Viewport } from 'next';
import './fonts.css';
import { SPRITE } from '@/components/sprite';
import './globals.css';
import './app.css';
import './overview.css';


export const metadata: Metadata = {
  title: 'دفتر پروژه',
  description: 'مدیریت پروژه، اسناد و حسابداری با ویس، متن و تصویر',
};

export const viewport: Viewport = { width: 'device-width', initialScale: 1, viewportFit: 'cover' };

// Palette and light/dark choice from Settings, applied before the first paint so the page never flashes.
const THEME_INIT = `try{var d=document.documentElement,h=localStorage.getItem('hue'),m=localStorage.getItem('mode');d.dataset.hue=['green','gold','blue','violet','teal'].indexOf(h)>-1?h:'green';if(m==='light'||m==='dark')d.dataset.theme=m;}catch(e){}`;

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="fa" dir="rtl" data-hue="green" suppressHydrationWarning>
      <head>
        <link rel="preload" href="/vazirmatn-arabic.woff2" as="font" type="font/woff2" crossOrigin="anonymous"/>
        <script dangerouslySetInnerHTML={{ __html: THEME_INIT }} />
      </head>
      <body>
        <div aria-hidden="true" style={{ position: 'absolute', width: 0, height: 0, overflow: 'hidden' }} dangerouslySetInnerHTML={{ __html: SPRITE }} />
        {children}
        {process.env.VERCEL==='1'&&<SpeedInsights/>}
      </body>
    </html>
  );
}
