'use client';
import {type ReactNode} from 'react';
import {motion} from 'motion/react';
import { Dropdown, Icon, useToast } from './ui';
import { ShellFrame, usePref, announce, type NavItem } from './shell-frame';
import { usePathname, useRouter } from 'next/navigation';
import { useSheets } from './sheets-context';
import { useBook } from '@/state/book';
import { setPendingSearch } from '@/state/handoff';
import { addDays } from '@/lib/jalali';
import { formatJalali } from '@/lib/jalali';
const NAV_MAIN: NavItem[] = [
  { href: '/', icon: 'grid', label: 'داشبورد' },
  { href: '/inbox', icon: 'inbox', label: 'منتظر تأیید', badge: 'inbox' },
  { href: '/transactions', icon: 'swap', label: 'حساب‌ها و تراکنش‌ها' },
  { href: '/cheques', icon: 'receipt', label: 'چک‌ها', badge: 'cheques' },
  { href: '/people', icon: 'users', label: 'اشخاص' },
  { href: '/records', icon: 'folder', label: 'پرونده‌های واقعی' },
];
const NAV_PROJECT: NavItem[] = [
  { href: '/stages', icon: 'layers', label: 'مراحل ساخت', live: true },
  { href: '/workers', icon: 'hat', label: 'کارکرد کارگرها' },
  { href: '/documents', icon: 'folder', label: 'اسناد و نقشه‌ها' },
  { href: '/notes', icon: 'check-board', label: 'یادداشت‌ها' },
  { href: '/archive', icon: 'clip', label: 'بایگانی' },
  { href: '/guide', icon: 'msg', label: 'راهنمای ثبت' },
];
const TITLES: Record<string, string> = Object.fromEntries([...NAV_MAIN, ...NAV_PROJECT].filter((n) => n.href).map((n) => [n.href!, n.label]));

const demoHidden = () => { try { return sessionStorage.getItem('demo-bar') === 'hidden'; } catch { return false; } };
const hideDemo = () => { try { sessionStorage.setItem('demo-bar', 'hidden'); } catch { /* private mode */ } announce(); };

export function AppShell({ children }: { children: ReactNode }) {
  const { book } = useBook();
  const toast = useToast();
  const {openAssistant}=useSheets();
  const pathname=usePathname();
  const router=useRouter();
  const demoOff=usePref(demoHidden,false);
  const pending = book.inbox.filter((i) => i.status === 'ready').length;
  const chequesDue = book.cheques.filter((c) => !c.voided && c.status === 'pending' && c.dueDate <= addDays(book.today, 7)).length;
  return <ShellFrame title={TITLES[pathname]??'دفتر ساختمان'} active={pathname} workspaceName={book.workspaceName}
    ownerName={book.ownerName} main={NAV_MAIN} project={NAV_PROJECT} calm={pathname==='/'}
    pending={pending} chequesDue={chequesDue}
    subtitle={<>{formatJalali(book.today,{weekday:true})} <span className="sample-chip">{pathname === '/' ? 'نمونه · تغییرات ذخیره نمی‌شوند' : 'دادهٔ نمونه'}</span></>}
    floating={pathname !== '/' && <button className="fab" type="button" onClick={() => openAssistant()}><Icon name="mic" />دستیار</button>}
    toolbar={<>
          <span className="sr-only" id="projectDdLbl">دفتر</span>
          <Dropdown className="project-dd" labelledBy="projectDdLbl" value="project"
            options={[{ value: 'project', label: `پروژه: ${book.ledgers.find((l) => l.kind === 'project')?.name ?? ''}`, hint: book.projectHint }, { value: 'company', label: 'دفتر شرکت', hint: 'هزینه‌های جاری' }, { value: 'personal', label: 'دفتر شخصی', hint: 'خانواده' }]}
            onChange={(v) => { if (v !== 'project') toast('دفترهای دیگر بعد از وصل شدن به سرور باز می‌شوند', undefined, 'info'); }} />
          <label className="top-search">
            <Icon name="search" size="sm" />
            <span className="sr-only">جستجو در تراکنش‌ها</span>
            <input type="search" placeholder="جستجو در تراکنش‌ها…" onKeyDown={(e) => {
              if (e.key !== 'Enter') return;
              const q = (e.target as HTMLInputElement).value;
              setPendingSearch(q);
              // the list may already exist (kept from an earlier visit): tell it directly, then go there
              window.dispatchEvent(new CustomEvent('tx-search', { detail: q }));
              if (pathname !== '/transactions') router.push('/transactions');
            }} />
          </label>
          <motion.button className={pathname === '/' ? 'btn primary capture-top' : 'btn capture-top soft'} type="button" whileTap={{ scale: 0.95 }} onClick={() => openAssistant()}>
            <Icon name="mic" />{pathname === '/' ? 'ثبت با دستیار' : 'دستیار'}
          </motion.button>
    </>}>
        {!demoOff && pathname !== '/' && (
          <div className="demo-bar glass" role="note">
            <Icon name="alert" size="sm" />
            <span className="demo-text"><b>نسخهٔ نمایشی.</b><span className="demo-long"> هنوز به سرور وصل نیست: ویس ضبط نمی‌شود، عکس‌ها خوانده نمی‌شوند و هر تغییری با تازه کردن صفحه پاک می‌شود.</span><span className="demo-short"> تغییرها ذخیره نمی‌شوند.</span></span>
            <button className="icon-btn sm demo-x" type="button" aria-label="بستن این پیام" onClick={hideDemo}><Icon name="x" size="sm" /></button>
          </div>
        )}
    {children}
  </ShellFrame>;
}
