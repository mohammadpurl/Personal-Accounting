'use client';
// The frame around every page: sidebar (collapsible on desktop, a drawer on phones)
// with a sliding pill on the current page, top bar with the page title, the assistant button, and Settings.
import { useCallback, useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from 'react';
import { animate, MotionConfig, stagger, useReducedMotion } from 'motion/react';
import { EASE, Icon, Sheet, SheetHead, useToast } from './ui';
import Link from 'next/link';
import { toPersianDigits } from '@/lib/money';
import { includesFa, initialsFa } from '@/lib/text';

export type NavItem = { id?: string; action?: () => void; href?: string; soon?: string; icon: string; label: string; badge?: 'inbox' | 'cheques'; live?: boolean };
const HUES = [
  { k: 'green', v: 'سبز دفتر', c: ['#0b3a3d', '#06665c', '#a9ddc7'] },
  { k: 'gold', v: 'طلایی', c: ['#0f1e37', '#c9a227', '#07111f'] },
  { k: 'blue', v: 'آبی یخی', c: ['#2563eb', '#7c3aed', '#0891b2'] },
  { k: 'violet', v: 'بنفش یاسی', c: ['#7c3aed', '#db2777', '#4f46e5'] },
  { k: 'teal', v: 'فیروزه‌ای', c: ['#0d9488', '#0284c7', '#059669'] },
] as const;
const MODES = [{ k: 'system', v: 'مثل سیستم' }, { k: 'light', v: 'روشن' }, { k: 'dark', v: 'تیره' }] as const;
type Mode = (typeof MODES)[number]['k'];

const store = (k: string, v: string) => { try { localStorage.setItem(k, v); } catch { /* private mode */ } };
const recall = (k: string) => { try { return localStorage.getItem(k); } catch { return null; } };
const root = () => document.documentElement;
const isDark = () => {
  const t = root().getAttribute('data-theme');
  return t ? t === 'dark' : !matchMedia('(prefers-color-scheme: light)').matches;
};

// Preferences live in localStorage / <html> attributes / media queries; components read them as external stores.
const PREFS_EVENT = 'prefs-change';
export const announce = () => window.dispatchEvent(new Event(PREFS_EVENT));
function subscribePrefs(cb: () => void) {
  const mqs = ['(prefers-color-scheme: light)', '(max-width: 960px)'].map((q) => matchMedia(q));
  mqs.forEach((m) => m.addEventListener('change', cb));
  window.addEventListener(PREFS_EVENT, cb);
  window.addEventListener('storage', cb);
  return () => { mqs.forEach((m) => m.removeEventListener('change', cb)); window.removeEventListener(PREFS_EVENT, cb); window.removeEventListener('storage', cb); };
}
export const usePref = <T,>(get: () => T, server: T) => useSyncExternalStore(subscribePrefs, get, () => server);
const getMode = (): Mode => { const m = recall('mode'); return m === 'light' || m === 'dark' ? m : 'system'; };
// Pressing a control shrinks it a little (Motion); .capture-top has its own whileTap.
const PRESSABLE = '.btn:not(.capture-top), .icon-btn, .cap-opt, .nav a, .nav button, .theme-btn, .dp-day, .pages button, .seg button, .dd-btn, .tx-open, .hue-card, .collapse-btn, .toast-act, .stage.more button';

function applyMode(mode: Mode) {
  store('mode', mode);
  if (mode === 'system') root().removeAttribute('data-theme');
  else root().dataset.theme = mode;
  announce();
}

export function ThemeSwitch() {
  const dark = usePref(isDark, false);
  return <button className="theme-btn" type="button" role="switch" aria-checked={dark}
    aria-label="حالت شب" title={dark ? 'تغییر به حالت روشن' : 'تغییر به حالت تیره'}
    onClick={() => applyMode(isDark() ? 'light' : 'dark')}>
    {dark ? <svg aria-hidden="true" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round">
      <circle cx="12" cy="12" r="4"/><path d="M12 2v2m0 16v2M2 12h2m16 0h2M5 5l1.4 1.4m11.2 11.2L19 19M5 19l1.4-1.4M17.6 6.4 19 5"/>
    </svg> : <Icon name="moon" size="sm" />}
  </button>;
}

type FrameProps = {
  children: ReactNode; title: string; active: string; workspaceName:string; ownerName:string;
  main: NavItem[]; project: NavItem[]; subtitle:ReactNode; toolbar:ReactNode;
  footer?:ReactNode; floating?:ReactNode; calm?:boolean; pending?:number; chequesDue?:number;
};

import {ProjectMark} from './project-mark';

export function ShellFrame({children,title,active,workspaceName,ownerName,main,project,subtitle,toolbar,footer,floating,
  calm:isDashboard=false,pending=0,chequesDue=0}:FrameProps) {
  const toast = useToast();
  const reduce = useReducedMotion();
  const collapsed = usePref(() => recall('sb-collapsed') === '1', false);
  const narrow = usePref(() => matchMedia('(max-width: 960px)').matches, false);

  const hue = usePref(() => root().getAttribute('data-hue') ?? 'green', 'green');
  const mode = usePref(getMode, 'system' as Mode);
  const [drawerWanted, setDrawer] = useState(false);
  const drawer = narrow && drawerWanted;
  const [filter, setFilter] = useState('');
  const [settings, setSettings] = useState(false);
  const topbar = useRef<HTMLElement>(null);
  // entrances: the top bar drops in and the menu items slide in one after another (Motion)
  useEffect(() => {
    const items = Array.from(document.querySelectorAll<HTMLElement>('#sidebar .nav li.pre-in'));
    document.documentElement.setAttribute('data-entered', ''); // items shown later (menu filter) are not hidden again
    topbar.current?.classList.remove('pre-drop');
    if (reduce) return;
    const a = topbar.current ? animate(topbar.current, { y: [-16, 0] }, { duration: 0.6, ease: EASE }) : null;
    const b = animate(items, { opacity: [0, 1], x: [18, 0] }, { duration: 0.5, ease: EASE, delay: stagger(0.035, { startDelay: 0.1 }) });
    return () => { a?.stop(); b.stop(); };
  }, [reduce]);
  const sidebar = useRef<HTMLElement>(null), scroller = useRef<HTMLDivElement>(null), pill = useRef<HTMLSpanElement>(null);
  const menuBtn = useRef<HTMLButtonElement>(null);
  const drawerOpener = useRef<HTMLButtonElement|null>(null);
  const badges = { inbox: pending, cheques: chequesDue };

  // drawer: page is inert while open; closed drawer is inert on phones. While a window is open it owns inert.
  useEffect(() => {
    const apply = () => {
      if (document.body.hasAttribute('data-sheet')) return;
      const main = document.querySelector<HTMLElement>('.main'), fab = document.querySelector<HTMLElement>('.fab,[data-assistant-launcher]');
      if (sidebar.current) sidebar.current.inert = narrow && !drawer;
      if (main) main.inert = narrow && drawer;
      if (fab) fab.inert = narrow && drawer;
    };
    apply();
    addEventListener('sheet-closed', apply);
    return () => removeEventListener('sheet-closed', apply);
  }, [narrow, drawer]);
  const openDrawer = (o: boolean, opener?:HTMLButtonElement) => {
    if (opener) drawerOpener.current=opener;
    setDrawer(o);
    requestAnimationFrame(() => {
      if (o) (sidebar.current?.querySelector<HTMLElement>('.nav .active') ?? sidebar.current?.querySelector<HTMLElement>('.drawer-close'))?.focus();
      else (drawerOpener.current??menuBtn.current)?.focus();
    });
  };
  useEffect(() => {
    if (!drawer) return;
    const k = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      e.preventDefault();
      setDrawer(false);
      requestAnimationFrame(() => (drawerOpener.current??menuBtn.current)?.focus());
    };
    addEventListener('keydown', k);
    return () => removeEventListener('keydown', k);
  }, [drawer]);

  // Motion: controls shrink a little while pressed; the glass catches a soft light under the pointer
  useEffect(() => {
    if (reduce) return;
    let pressed: Element | null = null;
    const down = (e: PointerEvent) => {
      const el = (e.target as Element | null)?.closest?.(PRESSABLE);
      if (!el || (el as HTMLButtonElement).disabled) return;
      pressed = el;
      animate(el, { scale: 0.95 }, { duration: 0.12, ease: 'easeOut' });
    };
    const up = () => {
      if (!pressed) return;
      animate(pressed, { scale: 1 }, { type: 'spring', stiffness: 520, damping: 24 });
      pressed = null;
    };
    document.addEventListener('pointerdown', down);
    document.addEventListener('pointerup', up);
    document.addEventListener('pointercancel', up);
    return () => { document.removeEventListener('pointerdown', down); document.removeEventListener('pointerup', up); document.removeEventListener('pointercancel', up); };
  }, [reduce]);
  useEffect(() => {
    if (isDashboard || reduce || !matchMedia('(hover: hover)').matches) return;
    let raf = 0, last: PointerEvent | null = null;
    const paint = () => {
      raf = 0;
      const g = (last?.target as Element | null)?.closest?.('.glass') as HTMLElement | null;
      if (!g || !last) return;
      const r = g.getBoundingClientRect();
      g.style.setProperty('--mx', `${last.clientX - r.left}px`);
      g.style.setProperty('--my', `${last.clientY - r.top}px`);
    };
    const move = (e: PointerEvent) => { last = e; if (!raf) raf = requestAnimationFrame(paint); };
    document.addEventListener('pointermove', move, { passive: true });
    return () => { document.removeEventListener('pointermove', move); cancelAnimationFrame(raf); };
  }, [isDashboard, reduce]);

  // GSAP: the glass pill slides to the active item
  const movePill = useCallback((animate: boolean) => {
    const a = sidebar.current?.querySelector<HTMLElement>('.nav .active');
    const p = pill.current;
    if (!p) return;
    if (!a || !a.offsetParent) { p.style.opacity = '0'; return; }
    const li = a.parentElement as HTMLElement;
    p.style.opacity = '1';
    p.style.transition=animate&&!reduce?'transform .45s ease-out,height .45s ease-out':'none';
    p.style.transform='translateY('+li.offsetTop+'px)';
    p.style.height=a.offsetHeight+'px';
  }, [reduce]);
  useEffect(() => { movePill(true); }, [active, movePill]);
  // after moving to another page, focus its title (not on first load, so «رفتن به محتوا» stays the first Tab stop)
  const firstPath = useRef(active);
  useEffect(() => { if (active !== firstPath.current) {
    firstPath.current=active;
    document.getElementById('pageTitle')?.focus({preventScroll:true});
  } }, [active]);
  useEffect(() => { movePill(false); const t = setTimeout(() => movePill(true), 380); return () => clearTimeout(t); }, [collapsed, filter, movePill]);
  useEffect(() => {
    const r = () => movePill(false);
    addEventListener('resize', r);
    return () => removeEventListener('resize', r);
  }, [movePill]);

  const toggleCollapsed = () => { store('sb-collapsed', collapsed ? '0' : '1'); announce(); };
  const applyHue = (k: string) => { root().setAttribute('data-hue', k); store('hue', k); announce(); };
  const navItem = (item: NavItem, i: number) => {
    if (filter.trim() && !includesFa(item.label, filter)) return null;
    const inner = (
      <>
        <Icon name={item.icon} />
        <span className="lbl">{item.label}</span>
        {item.badge && badges[item.badge] > 0 && <span className="badge num" aria-label={item.badge === 'inbox' ? `${toPersianDigits(pending)} مورد منتظر` : `${toPersianDigits(chequesDue)} چک نزدیک سررسید`}>{toPersianDigits(badges[item.badge])}</span>}
        {item.live && <><span className="dot" title="کار در جریان" aria-hidden="true" /><span className="sr-only">، کار در جریان</span></>}
      </>
    );
    return (
      <li key={item.label} className="pre-in" style={{ ['--i' as string]: i }}>
        {item.action ? (
          <button type="button" title={item.label} className={active===item.id?'active':undefined} aria-current={active===item.id?'page':undefined}
            onClick={()=>{if(narrow)setDrawer(false);item.action?.()}}>{inner}</button>
        ) : item.href ? (
          <Link href={item.href} title={item.label} className={active === item.href ? 'active' : undefined} aria-current={active === item.href ? 'page' : undefined}
            onClick={() => { if (narrow) setDrawer(false); }}>{inner}</Link>
        ) : (
          <button type="button" title={item.label} onClick={() => toast(item.soon!, undefined, 'info')}>{inner}</button>
        )}
      </li>
    );
  };

  return (
    <MotionConfig reducedMotion="user">
    <div className="app" id="app" data-dashboard={isDashboard || undefined}>

      <aside ref={sidebar} id="sidebar" aria-label="منوی اصلی"
        className={`sidebar glass${collapsed && !narrow ? ' collapsed' : ''}${drawer ? ' open' : ''}`}>
        <div className="brand">
          <div className="brand-mark" style={isDashboard?{background:'#122439'}:undefined}>{isDashboard?<ProjectMark/>:<Icon name="building" />}</div>
          <div className="brand-text"><b>دفتر پروژه</b><span dir="auto" title={workspaceName}>{workspaceName}</span></div>
          <button className="collapse-btn" type="button" aria-label={collapsed ? 'باز کردن منو' : 'جمع کردن منو'} aria-expanded={!collapsed} onClick={toggleCollapsed}>
            <Icon name="dbl" size="sm" />
          </button>
          <button className="icon-btn drawer-close" type="button" aria-label="بستن منو" onClick={() => openDrawer(false)}><Icon name="x" /></button>
        </div>
        <label className="side-search" title="جستجو" onClick={() => { if (collapsed && !narrow) toggleCollapsed(); }}>
          <Icon name="search" size="sm" />
          <span className="sr-only">جستجو در منو</span>
          <input type="search" placeholder="جستجو در منو" value={filter} onChange={(e) => setFilter(e.target.value)} />
        </label>
        <div className="side-scroll" ref={scroller}>
          <span className="nav-ind" ref={pill} aria-hidden="true" />
          <div className="nav-label">اصلی</div>
          <ul className="nav">{main.map((it, i) => navItem(it, i))}</ul>
          <div className="nav-label">پروژه</div>
          <ul className="nav">{project.map((it, i) => navItem(it, main.length + i))}</ul>
        </div>
        <div className="side-foot">
          <ul className="nav">
            {footer}
            <li>
              <button type="button" title="تنظیمات" aria-haspopup="dialog" onClick={() => { if (narrow) setDrawer(false); setSettings(true); }}>
                <Icon name="sliders" /><span className="lbl">تنظیمات</span>
              </button>
            </li>
          </ul>
          <div className="user">
            <span className="avatar" aria-hidden="true">{initialsFa(ownerName)}</span>
            <div style={{minWidth:0,overflow:'hidden',textOverflow:'ellipsis'}} title={ownerName}><b dir="auto">{ownerName}</b><small>صاحب‌کار</small></div>
            <ThemeSwitch />
          </div>
        </div>
      </aside>
      {drawer && <div className="drawer-scrim" onClick={() => openDrawer(false)} />}

      <div className="main" id="top">
        <a className="skip-link" href="#content">رفتن به محتوای صفحه</a>
        <header className="topbar glass pre-drop" ref={topbar}>
          <button ref={menuBtn} className="icon-btn menu-btn" type="button" aria-label="باز کردن منو" aria-controls="sidebar" aria-expanded={drawer} onClick={e => openDrawer(true,e.currentTarget)}>
            <Icon name="menu" />
          </button>
          <div className="page-title">
            <h1 id="pageTitle" tabIndex={-1}>{title}</h1>
            <p>{subtitle}</p>
          </div>
          {toolbar}
        </header>
        <div id="content" className="page">{children}</div>
        {isDashboard && <nav className="mobile-tabs" aria-label="دسترسی سریع">
          {['home','inbox','cheques','accounts'].map(id => {
            const item = [...main,...project].find(entry => entry.id === id);
            return item?.action && <button key={id} type="button" aria-current={active===id?'page':undefined} onClick={item.action}>
              <Icon name={item.icon}/>{item.label}
            </button>;
          })}
          <button type="button" aria-controls="sidebar" aria-expanded={drawer} onClick={e=>openDrawer(true,e.currentTarget)}><Icon name="menu"/>بیشتر</button>
        </nav>}
      </div>
      {floating}

      <Sheet open={settings} onClose={() => setSettings(false)} returnFocus=".menu-btn">
        <SheetHead icon="sliders" kind="voice" title="تنظیمات" sub="فقط روی همین دستگاه ذخیره می‌شود" onClose={() => setSettings(false)} />
        <div className="sheet-body">
          <section className="set-sec">
            <h3 className="set-h" id="setHueH">رنگ داشبورد</h3>
            <div className="hue-cards" role="radiogroup" aria-labelledby="setHueH" onKeyDown={(e) => radioKeys(e, HUES.map((h) => h.k), hue, applyHue)}>
              {HUES.map((h) => (
                <button key={h.k} type="button" role="radio" className="hue-card" data-k={h.k} aria-checked={h.k === hue} tabIndex={h.k === hue ? 0 : -1} onClick={() => applyHue(h.k)}>
                  <span className="hue-prev" aria-hidden="true" style={{ ['--p1' as string]: h.c[0], ['--p2' as string]: h.c[1], ['--p3' as string]: h.c[2] }}>
                    <i /><i /><i /><span className="hue-glass"><b /><b /><b /></span><Icon name="check" size="sm" className="hue-tick" />
                  </span>
                  <span className="hue-name">{h.v}</span>
                </button>
              ))}
            </div>
          </section>
          <section className="set-sec">
            <h3 className="set-h" id="setModeH">حالت نمایش</h3>
            <div className="seg mode-seg" role="radiogroup" aria-labelledby="setModeH" onKeyDown={(e) => radioKeys(e, MODES.map((m) => m.k), mode, (k) => applyMode(k as Mode))}>
              {MODES.map((m) => (
                <button key={m.k} type="button" role="radio" data-k={m.k} aria-checked={m.k === mode} tabIndex={m.k === mode ? 0 : -1} onClick={() => applyMode(m.k)}>{m.v}</button>
              ))}
            </div>
            <p className="why">«مثل سیستم» یعنی داشبورد همان حالت روشن یا تیرهٔ گوشی یا کامپیوترتان را می‌گیرد.</p>
          </section>
        </div>
        <div className="sheet-foot"><button className="btn primary" type="button" onClick={() => setSettings(false)}><Icon name="check" />انجام شد</button></div>
      </Sheet>

    </div>
    </MotionConfig>
  );
}

/** Arrow keys move the choice inside a radio group (RTL: left is "next"). */
function radioKeys(e: React.KeyboardEvent, keys: readonly string[], current: string, set: (k: string) => void) {
  const step = ({ ArrowLeft: 1, ArrowDown: 1, ArrowRight: -1, ArrowUp: -1 } as Record<string, number>)[e.key];
  if (!step) return;
  e.preventDefault();
  const group = e.currentTarget as HTMLElement;
  const next = keys[(keys.indexOf(current) + step + keys.length) % keys.length];
  set(next);
  requestAnimationFrame(() => group.querySelector<HTMLElement>(`[data-k="${next}"]`)?.focus());
}
