'use client';
import Link from 'next/link';
import { useState } from 'react';
import { Icon } from './ui';
import { dueLabel } from './details';
import { monthRange } from './widgets';
import { useBook } from '@/state/book';
import { accountBalance, personOwed, spendBetween, stageSpent } from '@/lib/book';
import { formatShortToman, toPersianDigits } from '@/lib/money';
import { addDays, isoToJalali, JALALI_MONTHS } from '@/lib/jalali';

interface Alert { key: string; icon: string; tone: 'neg' | 'warn' | 'accent' | 'info'; text: string; href: string; cta: string }

function useAttention(): Alert[] {
  const { book, projectId } = useBook();
  const out: Alert[] = [];
  const ready = book.inbox.filter((i) => i.status === 'ready').length;
  if (ready) out.push({ key: 'inbox', icon: 'inbox', tone: 'accent', text: `${toPersianDigits(ready)} ورودی منتظر تأیید شماست`, href: '/inbox', cta: 'بررسی' });
  const pending = book.cheques.filter((c) => c.ledgerId === projectId && !c.voided && c.status === 'pending');
  const late = pending.filter((c) => c.dueDate < book.today);
  const soon = pending.filter((c) => c.dueDate >= book.today && c.dueDate <= addDays(book.today, 7));
  for (const c of [...late, ...soon]) {
    const who = book.people.find((p) => p.id === c.personId)?.fullName ?? '';
    out.push({ key: c.id, icon: 'receipt', tone: c.dueDate < book.today ? 'neg' : 'warn', href: '/cheques', cta: 'چک‌ها',
      text: `چک ${formatShortToman(c.amountRial)} تومانی ${c.direction === 'issued' ? 'به' : 'از'} ${who}، سررسید ${dueLabel(c.dueDate, book.today)}${c.direction === 'issued' ? '؛ موجودی حساب را ببینید' : ''}` });
  }
  const bounced = book.cheques.filter((c) => c.ledgerId === projectId && !c.voided && c.status === 'bounced');
  const ours = bounced.filter((c) => c.direction === 'issued'), theirs = bounced.filter((c) => c.direction === 'received');
  if (ours.length) out.push({ key: 'bounced-ours', icon: 'alert', tone: 'neg', href: '/cheques', cta: 'پیگیری', text: `${toPersianDigits(ours.length)} چک صادرهٔ شما برگشت خورده؛ پیش از ثبت در سامانه تسویه کنید` });
  if (theirs.length) out.push({ key: 'bounced', icon: 'alert', tone: 'neg', href: '/cheques', cta: 'پیگیری', text: `${toPersianDigits(theirs.length)} چک دریافتی برگشت خورده و هنوز وصول نشده` });
  const crewOwed = book.people.filter((p) => p.kind === 'crew').reduce((s, p) => s + personOwed(book, projectId, p.id), 0n);
  if (crewOwed > 0n) out.push({ key: 'crew', icon: 'hat', tone: 'warn', href: '/workers', cta: 'کارکرد', text: `${formatShortToman(crewOwed)} تومان دستمزد کارگرها هنوز پرداخت نشده` });
  const over = book.stages.filter((s) => s.ledgerId === projectId && s.budgetRial > 0n && stageSpent(book, projectId, s.id) > s.budgetRial);
  for (const s of over) out.push({ key: s.id, icon: 'layers', tone: 'warn', href: '/stages', cta: 'مراحل', text: `خرج مرحلهٔ «${s.name}» از برآورد گذشته` });
  const priority = { neg: 0, accent: 1, warn: 2, info: 3 };
  return out.sort((a, b) => priority[a.tone] - priority[b.tone]);
}

export function Dashboard() {
  const { book, projectId } = useBook();
  const alerts = useAttention();

  const t = isoToJalali(book.today);
  const [monthStart] = monthRange(t.jy, t.jm);
  const [expanded, setExpanded] = useState(false);
  const [showHistory, setShowHistory] = useState(false);
  const balance = book.accounts.filter(a => a.ledgerId === projectId)
    .reduce((sum, a) => sum + accountBalance(book, a.id), 0n);
  const spend = spendBetween(book, projectId, monthStart, book.today);
  const stages = book.stages.filter(s => s.ledgerId === projectId);
  const budget = stages.reduce((sum, s) => sum + s.budgetRial, 0n);
  const weighted = stages.reduce((sum, s) => sum + Number(s.budgetRial) * s.progressPct, 0);
  const progress = budget > 0n ? Math.round(weighted / Number(budget)) : null;

  return (
    <div className="overview">
      <section className="glass summary-strip" aria-label="خلاصهٔ پروژه">
        <Link href="/transactions">موجودی پروژه<b>{formatShortToman(balance)} <small>تومان</small></b></Link>
        <Link href="/transactions">هزینهٔ {JALALI_MONTHS[t.jm - 1]} تا امروز<b>{formatShortToman(spend)} <small>تومان</small></b></Link>
        <Link href="/stages">پیشرفت ساخت
          <b>{progress === null ? 'نامشخص' : <>{toPersianDigits(progress)}٪ <progress aria-label="پیشرفت ساخت" max={100} value={progress} /></>}</b>
        </Link>
      </section>

      <section className="glass" id="attention" aria-labelledby="attnTitle">
        <header>
          <h2 id="attnTitle">نیاز به پیگیری <small>({toPersianDigits(alerts.length)})</small></h2>
          {alerts.length > 3 && <button type="button" aria-controls="follow-ups" aria-expanded={expanded}
            onClick={() => setExpanded(!expanded)}>{expanded ? 'نمایش کمتر' : 'نمایش همه'}</button>}
        </header>
        <ul id="follow-ups">
          {(expanded ? alerts : alerts.slice(0, 3)).map(a => (
            <li key={a.key}>
              <Link href={a.href}>
                <Icon name={a.icon} className={a.tone === 'neg' ? 'urgent' : ''} />
                <span>{a.text}</span><strong>{a.cta}</strong><Icon name="left" size="sm" />
              </Link>
            </li>
          ))}
        </ul>
        {!alerts.length && <p>برای امروز موردی برای پیگیری ندارید.</p>}
      </section>

      <section className="glass" id="activity" aria-labelledby="actTitle">
        <header>
          <h2 id="actTitle">فعالیت‌های اخیر</h2>
          {book.activity.length > 4 && <button type="button" aria-controls="history-list" aria-expanded={showHistory}
            onClick={() => setShowHistory(!showHistory)}>{showHistory ? 'نمایش کمتر' : 'نمایش همه'}</button>}
        </header>
        <ol id="history-list">
          {(showHistory ? book.activity : book.activity.slice(0, 4)).map(a => {
            const row = <><span>{a.text}</span><small>{a.at}</small></>;
            return <li key={a.id}>{a.href ? <Link href={a.href}>{row}<Icon name="left" size="sm" /></Link> : <div>{row}</div>}</li>;
          })}
        </ol>
        {!book.activity.length && <p>هنوز فعالیتی ثبت نشده است.</p>}
      </section>
    </div>
  );
}
