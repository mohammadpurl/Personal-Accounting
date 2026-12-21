"""Email the daily database backup (or a failure notice) over SMTP.
Also sends the failure notice (BACKUP_KIND=files) and the weekly report
(files-report) of the daily files backup.

Standard library only, so the backup job installs nothing extra.

Usage:
  python3 send-backup-email.py success <archive-path>
  python3 send-backup-email.py failure
  python3 send-backup-email.py files-report

Exit codes: 0 sent; 1 bad setup or SMTP error; 3 the backup was too big to
attach, so a "not delivered" email was sent instead (the job must still show
as failed, but must not send a second failure email).

Environment:
  SMTP_HOST, SMTP_PORT (default 465 = SSL; any other port uses STARTTLS),
  SMTP_USERNAME, SMTP_PASSWORD
  BACKUP_EMAIL_TO      one address, or several separated by commas
  BACKUP_EMAIL_FROM    optional, defaults to SMTP_USERNAME
  BACKUP_RUN_URL       optional link to the job run (set by the workflow)
  BACKUP_GUIDE_URL     optional link to docs/backup.md (set by the workflow)
  FAILED_STEP          failure mode only: "dump" (default) or "email"
  BACKUP_KIND          failure mode only: "files" for the Storage files backup
                       (files-backup.yml); default is the database backup
  FILES_FAILURE_REASON files failure only: reason from files-backup.sh
  FILES_COUNT, FILES_BYTES, FILES_ADDED_7D, FILES_FREE_BYTES, FILES_TOTAL_BYTES
                       files-report only: numbers from files-backup.sh
  BACKUP_MAX_EMAIL_MB  optional, default 23: largest whole message as sent
                       (base64 + CRLF), with headroom under Gmail's 25 MB
  BACKUP_WARN_MB       optional, default 12: archive size that triggers a warning
  BACKUP_EMAIL_DRY_RUN=1 prints the message instead of sending it
"""

from __future__ import annotations

import html
import os
import smtplib
import ssl
import sys
from datetime import datetime, timedelta, timezone
from email.message import EmailMessage
from pathlib import Path

TEHRAN = timezone(timedelta(hours=3, minutes=30))  # Iran has no DST since 2022
PERSIAN_DIGITS = str.maketrans("0123456789.", "۰۱۲۳۴۵۶۷۸۹٫")
LRM = "‎"  # keeps "7-Zip" from rendering as "Zip-7" inside Persian text
EXIT_TOO_BIG = 3

JALALI_MONTHS = (
    "فروردین", "اردیبهشت", "خرداد", "تیر", "مرداد", "شهریور",
    "مهر", "آبان", "آذر", "دی", "بهمن", "اسفند",
)

GREEN, RED, AMBER, INK = "#15803d", "#b91c1c", "#b45309", "#1f2933"


def env(name: str, default: str | None = None) -> str:
    # An unset GitHub secret arrives as "", so treat "" like "missing".
    value = os.environ.get(name) or default
    if not value:
        sys.exit(f"send-backup-email: {name} is not set")
    return value


def env_number(name: str, default: float) -> float:
    raw = os.environ.get(name) or str(default)
    try:
        return float(raw)
    except ValueError:
        sys.exit(f"send-backup-email: {name} must be a number, got {raw!r}")


def fa(text: str) -> str:
    return text.translate(PERSIAN_DIGITS)


def to_jalali(gy: int, gm: int, gd: int) -> tuple[int, int, int]:
    """Gregorian -> Jalali (same algorithm as the jalaali-js package the app uses)."""
    g_d_m = (0, 31, 59, 90, 120, 151, 181, 212, 243, 273, 304, 334)
    gy2 = gy + 1 if gm > 2 else gy
    days = (
        355666 + 365 * gy + (gy2 + 3) // 4 - (gy2 + 99) // 100
        + (gy2 + 399) // 400 + gd + g_d_m[gm - 1]
    )
    jy = -1595 + 33 * (days // 12053)
    days %= 12053
    jy += 4 * (days // 1461)
    days %= 1461
    if days > 365:
        jy += (days - 1) // 365
        days = (days - 1) % 365
    if days < 186:
        return jy, 1 + days // 31, 1 + days % 31
    return jy, 7 + (days - 186) // 30, 1 + (days - 186) % 30


def human_size(n: int) -> str:
    if n < 1024 * 1024:
        return fa(f"{max(1, round(n / 1024))} کیلوبایت")
    return fa(f"{n / (1024 * 1024):.1f} مگابایت")


def recipients() -> list[str]:
    to = [a.strip() for a in env("BACKUP_EMAIL_TO").split(",") if a.strip()]
    if not to:
        sys.exit("send-backup-email: BACKUP_EMAIL_TO has no address")
    return to


# A message is a status headline plus groups of lines; each line is
# (persian_text, ltr_fragment_or_None). Groups are separated by a larger gap.
Line = tuple[str, str | None]


def render(status: str, colour: str, groups: list[list[Line]],
           link: tuple[str, str] | None, button: bool) -> tuple[str, str]:
    """Return (plain_text, html) for the message body."""
    plain_groups = [[t if f is None else f"{t}{f}" for t, f in g] for g in groups]
    plain = status + "\n\n" + "\n\n".join("\n".join(g) for g in plain_groups)
    if link:
        plain += f"\n\n{link[0]}: {link[1]}"

    p = 'dir="rtl" align="right" style="margin:{top}px 0 0;{extra}"'
    parts = [
        f'<p {p.format(top=0, extra=f"font-size:17px;font-weight:bold;color:{colour}")}>'
        f"{html.escape(status)}</p>"
    ]
    for group in groups:
        for li, (text, frag) in enumerate(group):
            top = 20 if li == 0 else 6
            # Keep "7-Zip" whole and left-to-right (no break at the hyphen).
            body = html.escape(text).replace(
                f"{LRM}7-Zip", '<span dir="ltr" style="white-space:nowrap">7-Zip</span>'
            )
            if frag is not None and frag.startswith("https://"):
                # A long raw URL wraps badly on phones: show a short link instead.
                href = html.escape(frag, quote=True)
                body = f'<a href="{href}" style="color:#1d4ed8">{html.escape(text.rstrip(": "))}</a>'
            elif frag is not None:
                body += f'<span dir="ltr">{html.escape(frag)}</span>'
            parts.append(f"<p {p.format(top=top, extra='')}>{body}</p>")
    if link:
        href = html.escape(link[1], quote=True)
        style = (
            "display:inline-block;padding:10px 18px;border:1px solid #1f2933;"
            "border-radius:6px;color:#1f2933;text-decoration:none;line-height:20px"
            if button else "color:#1d4ed8"
        )
        parts.append(
            f'<p {p.format(top=24, extra="")}><a href="{href}" style="{style}">'
            f"{html.escape(link[0])}</a></p>"
        )
    doc = (
        '<!doctype html><html lang="fa" dir="rtl"><head><meta charset="utf-8">'
        '<meta name="viewport" content="width=device-width,initial-scale=1"></head>'
        '<body dir="rtl" style="margin:0;padding:16px;background:#ffffff">'
        '<div dir="rtl" style="max-width:600px;margin-left:auto;'
        "font-family:Tahoma,'Segoe UI',Vazirmatn,Arial,sans-serif;font-size:15px;"
        f'line-height:1.9;color:{INK};text-align:right;overflow-wrap:anywhere;word-break:break-word">'
        + "".join(parts)
        + "</div></body></html>"
    )
    return plain, doc


# ---------- files backup (files-backup.yml) ----------

FILES_REASONS = {
    "time-limit": ("فرصت چهار ساعتهٔ این اجرا تمام شد و همهٔ فایل‌ها فرستاده نشدند. "
                   "شب بعد خودش از همان‌جا ادامه می‌دهد. در چند شب اول راه‌اندازی این طبیعی است."),
    "disk-full": "فضای سرور پشتیبان پر شده است. باید دیسک آن بزرگ‌تر شود.",
    "changed": ("یکی از فایل‌ها در Supabase تغییر کرده است و پشتیبان نسخهٔ قبلی‌اش را نگه داشته. "
                "فایل‌های تازهٔ دیگر پشتیبان گرفته شدند."),
    "password": "رمز پشتیبان فایل‌ها با پشتیبانِ روی سرور جور نیست.",
    "connection": "اتصال به سرور پشتیبان یا به Supabase برقرار نشد (مثلاً قطعی اینترنت یا خاموش بودن سرور).",
    "missing": "بعد از فرستادن، بعضی فایل‌ها در پشتیبان پیدا نشدند.",
    "config": "تنظیمات پشتیبان‌گیری ناقص یا نادرست است.",
}


def int_env(name: str) -> int | None:
    raw = (os.environ.get(name) or "").strip()
    return int(raw) if raw.isdigit() else None


def big_size(n: int) -> str:
    if n >= 1024 ** 3:
        return fa(f"{n / 1024 ** 3:.1f}".removesuffix(".0") + " گیگابایت")
    return human_size(n) if n > 0 else fa("0 مگابایت")


def files_failure(when: str) -> list[list[Line]]:
    first: list[Line] = [
        (f"زمان: {when}", None),
        ("پشتیبان‌گیری فایل‌ها (عکس رسیدها، ویس‌ها و اسناد) امروز کامل نشد.", None),
    ]
    code = os.environ.get("FILES_FAILURE_REASON") or ""
    reason = FILES_REASONS.get(code)
    if reason:
        first.append((f"علت: {reason}", None))
    # time-limit and changed: part of the new files did get backed up.
    which = "بخشی از فایل‌های تازه" if code in ("time-limit", "changed") else "فایل‌های تازه"
    return [
        first,
        [
            (f"{which} تا اجرای موفق بعدی پشتیبان ندارند. این خطا چیزی از پشتیبان شب‌های قبل پاک نمی‌کند "
             "و پشتیبان دیتابیس جداست.", None),
        ],
        [("همین ایمیل را برای برنامه‌نویس بفرستید. کار دیگری لازم نیست.", None)],
    ]


def files_report(when: str, day_fa: str, jd: int) -> tuple[str, str, str, list[list[Line]]]:
    count = int_env("FILES_COUNT")
    size = int_env("FILES_BYTES")
    added = int_env("FILES_ADDED_7D")
    free = int_env("FILES_FREE_BYTES")
    total = int_env("FILES_TOTAL_BYTES")
    facts: list[Line] = [(f"زمان: {when}", None)]
    if count is not None:
        facts.append((fa(f"تعداد فایل‌ها در پشتیبان: {count:,}").replace(",", "٬"), None))
    if size is not None:
        facts.append((f"حجم کل: {big_size(size)}", None))
    if added is not None:
        facts.append((fa(f"فایل‌های تازهٔ این هفته: {added:,}").replace(",", "٬"), None))
    groups: list[list[Line]] = [facts]
    status = "✓ گزارش هفتگی پشتیبان فایل‌ها: همه‌چیز درست است"
    colour = GREEN
    if free is not None and total:
        used_pct = round(100 * (total - free) / total)
        facts.append((f"فضای خالی سرور پشتیبان: {big_size(free)} از {big_size(total)} "
                      f"({fa(str(used_pct))}٪ پر)", None))
        if used_pct >= 80:
            status = "⚠ گزارش هفتگی پشتیبان فایل‌ها: فضای سرور رو به پر شدن است"
            colour = AMBER
            groups.append([(f"⚠ فضای سرور پشتیبان {fa(str(used_pct))}٪ پر است. "
                            "به برنامه‌نویس خبر دهید تا دیسک آن بزرگ‌تر شود.", None)])
    else:
        facts.append(("فضای خالی سرور پشتیبان: نامعلوم (به برنامه‌نویس خبر دهید)", None))
    groups.append([
        ("این گزارش هر شنبه صبح می‌آید. اگر شنبه‌ای نیامد، به برنامه‌نویس خبر دهید.", None),
        ("روزهای دیگر فقط وقتی مشکلی پیش بیاید ایمیل می‌آید.", None),
    ])
    if jd <= 7:
        groups.append([("یادآوری ماهانه: از برنامه‌نویس بخواهید بازگردانی آزمایشی فایل‌ها را هم انجام دهد.", None)])
    subject = (f"⚠️ گزارش هفتگی پشتیبان فایل‌ها: فضای سرور رو به پر شدن — {day_fa}" if colour == AMBER
               else f"✓ گزارش هفتگی پشتیبان فایل‌ها — {day_fa}")
    return subject, status, colour, groups


def build(mode: str, archive: Path | None, attach: bool = True) -> tuple[EmailMessage, bool]:
    """Build the email. Returns (message, attached)."""
    now = datetime.now(TEHRAN)
    jy, jm, jd = to_jalali(now.year, now.month, now.day)
    day_fa = fa(f"{jd} {JALALI_MONTHS[jm - 1]} {jy}")
    when = f"{day_fa}، ساعت {fa(now.strftime('%H:%M'))} به وقت تهران"
    run_url = os.environ.get("BACKUP_RUN_URL", "")
    guide_url = os.environ.get("BACKUP_GUIDE_URL", "")
    guide: Line = (
        ("راهنمای بازگردانی: ", guide_url) if guide_url
        else ("راهنمای بازگردانی: فایل RESTORE.txt داخل فایل پشتیبان", None)
    )
    attached = False
    button = False
    link = ("مشاهدهٔ این اجرا در GitHub", run_url) if run_url else None

    if mode == "success":
        assert archive is not None
        size = archive.stat().st_size
        warn_bytes = env_number("BACKUP_WARN_MB", 12) * 1024 * 1024
        if attach:
            attached = True
            subject = f"پشتیبان دیتابیس گرفته شد — {day_fa}"
            status, colour = "✓ پشتیبان امروز گرفته شد", GREEN
            groups: list[list[Line]] = [
                [
                    (f"زمان: {when}", None),
                    ("نام فایل: ", archive.name),
                    (f"حجم: {human_size(size)}", None),
                ],
                [
                    (f"فایل پیوست همین ایمیل است و با رمز پشتیبان در {LRM}7-Zip یا WinRAR باز می‌شود.", None),
                    ("رمز را جای امنی جدا از این ایمیل نگه دارید؛ بدون رمز، فایل باز نمی‌شود.", None),
                ],
                [
                    ("هر ایمیل یک نسخهٔ کامل از اطلاعات است. اگر ایمیل‌های قدیمی را پاک می‌کنید، "
                     "دست‌کم آخرین نسخهٔ هر ماه را نگه دارید.", None),
                    guide,
                ],
            ]
            if size >= warn_bytes:
                groups.insert(1, [(
                    f"⚠ حجم پشتیبان به {human_size(size)} رسیده و به سقف پیوست ایمیل نزدیک می‌شود. "
                    "به برنامه‌نویس خبر دهید تا روش نگهداری را عوض کند.", None)])
            if jd == 1:
                groups.append([(
                    "یادآوری ماهانه: امروز روز بازگردانی آزمایشی است. "
                    "از برنامه‌نویس بخواهید یک بار این فایل را روی یک پروژهٔ خالی بازگردانی کند.", None)])
        else:
            subject = f"⚠️ پشتیبان دیتابیس ارسال نشد (حجم زیاد) — {day_fa}"
            status, colour = "✗ پشتیبان امروز به دست شما نرسید", RED
            groups = [
                [
                    (f"زمان: {when}", None),
                    (f"پشتیبان گرفته شد، ولی حجمش ({human_size(size)}) از سقف پیوست ایمیل بیشتر است "
                     "و فرستاده نشد. هیچ نسخهٔ دیگری از آن نگه داشته نمی‌شود.", None),
                ],
                [("این ایمیل را برای برنامه‌نویس بفرستید تا روش نگهداری را عوض کند.", None)],
            ]
    elif mode == "files-report":
        subject, status, colour, groups = files_report(when, day_fa, jd)
        link = ("مشاهدهٔ این اجرا در GitHub", run_url) if run_url else None
    elif mode == "failure" and os.environ.get("BACKUP_KIND") == "files":
        if os.environ.get("FILES_FAILURE_REASON") == "time-limit":
            # Expected during the first nights: amber "partly done", not red.
            subject = f"⚠️ پشتیبان فایل‌ها نیمه‌کاره ماند — {day_fa}"
            status, colour = "◐ پشتیبان فایل‌های امروز نیمه‌کاره ماند", AMBER
        else:
            subject = f"⚠️ پشتیبان فایل‌ها گرفته نشد — {day_fa}"
            status, colour = "✗ پشتیبان فایل‌های امروز گرفته نشد", RED
        groups = files_failure(when)
        # The owner only forwards this email; the run link is for the developer.
        button = False
    else:
        failed_step = os.environ.get("FAILED_STEP") or "dump"
        button = True
        status, colour = "✗ پشتیبان امروز به دست شما نرسید", RED
        if failed_step == "email":
            subject = f"⚠️ پشتیبان دیتابیس ارسال نشد — {day_fa}"
            first = "پشتیبان گرفته شد، ولی فرستادن ایمیلش ناموفق بود. امروز نسخهٔ پشتیبانی در ایمیل شما نیست."
        else:
            subject = f"⚠️ پشتیبان دیتابیس گرفته نشد — {day_fa}"
            first = "پشتیبان‌گیری ناموفق بود. امروز نسخهٔ پشتیبان جدیدی وجود ندارد."
        groups = [
            [(f"زمان: {when}", None), (first, None)],
            [
                ("صفحهٔ اجرا را از لینک پایین همین ایمیل باز کنید و دکمهٔ Re-run jobs را بزنید.", None),
                ("اگر دوباره ناموفق بود، این ایمیل را برای برنامه‌نویس بفرستید.", None),
            ],
        ]

    plain, doc = render(status, colour, groups, link, button)
    msg = EmailMessage()
    msg["Subject"] = subject
    msg["From"] = os.environ.get("BACKUP_EMAIL_FROM") or env("SMTP_USERNAME")
    msg["To"] = ", ".join(recipients())
    msg.set_content(plain)
    msg.add_alternative(doc, subtype="html")
    if attached and archive is not None:
        msg.add_attachment(
            archive.read_bytes(),
            maintype="application",
            subtype="x-7z-compressed",
            filename=archive.name,
        )
    return msg, attached


def send(msg: EmailMessage) -> None:
    host = env("SMTP_HOST")
    port = int(env("SMTP_PORT", "465"))
    user = env("SMTP_USERNAME")
    password = env("SMTP_PASSWORD")
    context = ssl.create_default_context()
    if port == 465:
        with smtplib.SMTP_SSL(host, port, context=context, timeout=60) as smtp:
            smtp.login(user, password)
            smtp.send_message(msg)
    else:
        with smtplib.SMTP(host, port, timeout=60) as smtp:
            smtp.starttls(context=context)  # raises if the server cannot do TLS
            smtp.login(user, password)
            smtp.send_message(msg)


def main(argv: list[str]) -> int:
    if len(argv) < 2 or argv[1] not in ("success", "failure", "files-report"):
        sys.exit("usage: send-backup-email.py success <archive> | failure | files-report")
    archive = None
    if argv[1] == "success":
        if len(argv) < 3 or not Path(argv[2]).is_file():
            sys.exit("send-backup-email: archive file not found")
        archive = Path(argv[2])

    msg, attached = build(argv[1], archive)
    max_bytes = env_number("BACKUP_MAX_EMAIL_MB", 23) * 1000 * 1000
    # Measure what goes over the wire: SMTP sends CRLF line endings.
    wire_size = len(msg.as_bytes(policy=msg.policy.clone(linesep="\r\n")))
    if attached and wire_size > max_bytes:
        msg, attached = build(argv[1], archive, attach=False)
    too_big = argv[1] == "success" and not attached

    if os.environ.get("BACKUP_EMAIL_DRY_RUN") == "1":
        print(msg.as_string()[:6000])
    else:
        send(msg)
        # Never print the addresses: the job log of a public repository is public.
        print(f"send-backup-email: sent to {len(recipients())} recipient(s)")
    if too_big:
        # Tell the workflow a "not delivered" email already went out, so it
        # does not send a second, generic failure email.
        gh_out = os.environ.get("GITHUB_OUTPUT")
        if gh_out:
            with open(gh_out, "a", encoding="utf-8") as fh:
                fh.write("sent=too-big\n")
        return EXIT_TOO_BIG
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv))
