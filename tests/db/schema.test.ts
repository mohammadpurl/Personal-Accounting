import { beforeAll, describe, expect, it } from 'vitest';
import type { PGlite } from '@electric-sql/pglite';
import { asService, asUser, freshDb, one, rows, sha } from './harness';

const OWNER = '00000000-0000-4000-8000-000000000001';
const FOREMAN = '00000000-0000-4000-8000-000000000002';
const SUPERVISOR = '00000000-0000-4000-8000-000000000003';
const ACCOUNTANT = '00000000-0000-4000-8000-000000000004';
const STRANGER = '00000000-0000-4000-8000-000000000005';

const M = 1_000_000n * 10n; // one million Toman in Rial

it('files a voice note directly under the project but keeps payments tied to people',async()=>{
  const {inbox,drafts}=await inboxWithDrafts([
    {kind:'daily_note',fields:{body:'project update'}},
    {kind:'payment',fields:{amount_rial:'100',account_id:bank}},
  ]);
  await asUser(db,OWNER,async()=>{
    const {items}=await one<{items:{id:string;revision:string}[]}>(db,`select dossier($1,'{"action":"queue"}')->'items' items`,[project]);
    const revision=items.find(i=>i.id===inbox)!.revision;
    const confirm=(people:string[])=>db.query('select dossier($1,$2)',[project,JSON.stringify({action:'confirm',id:inbox,revision,people})]);
    await expect(confirm(['project','project'])).rejects.toThrow();
    await confirm(['project','skip']);
    expect(await one(db,'select body from daily_notes where draft_id=$1',[drafts[0]])).toMatchObject({body:'project update'});
    await db.query('select undo_inbox($1)',[inbox]);
  });
});
it('an owner files a shared voice per card, including via a linked bot, with no stale or repeated approval', async () => {
  const { inbox, media, drafts } = await inboxWithDrafts([
    { kind: 'daily_note', fields: { body: 'delivery' } },
    { kind: 'payment', fields: { account_id: bank, amount_rial: '900' } },
  ]);
  const request = async (action: string, args = {}) => (await one<{ r: {
    items: { id: string; revision: string; cards: { kind: string }[]; files: { transcript: string }[] }[]
  } }>(db, 'select dossier($1,$2) r', [project, JSON.stringify({action,...args})])).r;
  await asService(db, async () => {
    await db.query("update media set transcript='voice text' where id=$1",[media]);
    await db.query("insert into user_identities(user_id,channel,external_user_id,phone,default_ledger_id) values ($1,'telegram','88888','+989120000009',$2)",[OWNER,project]);
  });
  await asUser(db, FOREMAN, async () => { await expect(request('queue')).rejects.toThrow(/owner/); });
  const approval = await asUser(db, OWNER, async () => {
    expect((await request('history',{person:crew})).items).toHaveLength(0);
    const revision = (await request('queue')).items.find(i=>i.id===inbox)!.revision;
    const args = {id:inbox,revision,people:[crew,rezaei.slice(0,8)+':'+bank.slice(0,8)],files:{[drafts[0]]:[media],[drafts[1]]:[]}};
    await expect(request('confirm',{...args,files:{[drafts[0]]:[STRANGER]}})).rejects.toThrow(/attachment/);
    await expect(request('confirm',{...args,revision:'stale'})).rejects.toThrow(/review/);
    await expect(request('confirm',{...args,people:[crew,STRANGER]})).rejects.toThrow();
    return args;
  });
  await asService(db, async () => {
    await db.query("select bot_dossier('telegram','88888',$1)",[JSON.stringify({action:'confirm',...approval})]);
  });
  await asUser(db,OWNER,async () => {
    await expect(request('confirm',approval)).rejects.toThrow();
    const result = (await request('history',{person:crew})).items[0];
    expect(result.files[0].transcript).toBe('voice text');
    expect((await request('search',{q:'voice text'})).items[0].id).toBe(inbox);
    expect(result.cards.map(c=>c.kind)).toEqual(['daily_note']);
    expect((await request('history',{person:rezaei})).items[0].cards[0].kind).toBe('payment');
    expect((await request('history',{person:rezaei})).items[0].files).toHaveLength(0);
    await db.query('select undo_inbox($1)',[inbox]);
    expect((await request('history',{person:crew})).items).toHaveLength(0);
  });
});

let db: PGlite;
let ws: string;
let project: string;
let personal: string;
let bank: string;
let cash: string;
let personalBank: string;
let rezaei: string;
let crew: string;
let omid: string;
let frame: string;

it('scopes assignments, balances and schedules to the project owner',async()=>{
  const work=async (request:object)=>(await one<{v:{tasks:{id:string;late:boolean;done:boolean}[];progress:unknown[]}}>(db,
    'select project_work($1,$2) v',[project,JSON.stringify(request)])).v;
  await asUser(db,STRANGER,async()=>{await expect(work({action:'report'})).rejects.toThrow(/owner/)});
  await asUser(db,OWNER,async()=>{
    const r=await work({action:'task',title:'inspection',stage:frame,person:crew,due:'2020-01-02'});
    expect(r.tasks[0].late).toBe(true);
    expect(r.progress.length).toBeGreaterThan(0);
    expect((await work({action:'toggle',id:r.tasks[0].id,done:true})).tasks[0].done).toBe(true);
    await db.query("select dossier($1, '{\"action\":\"report\"}')",[project]);
  });
});

async function inboxWithDrafts(drafts: { kind: string; fields: Record<string, unknown> }[], sender = OWNER, kind='voice') {
  return asService(db, async () => {
    const media = await one<{ id: string }>(db,
      `insert into media (ledger_id, kind, channel, sender_user_id, external_chat_id, external_message_id, storage_path, mime, size_bytes, sha256)
       values ($1::uuid, $4, 'bale', $2, 'c1', gen_random_uuid()::text, $1::text || '/inbox/' || gen_random_uuid() || '.ogg', 'audio/ogg', 4096, $3) returning id`,
      [project, sender, sha(Math.floor(Math.random() * 1e9)),kind]);
    const ib = await one<{ id: string }>(db,
      `insert into inbox_items (ledger_id, channel, sender_user_id, status) values ($1, 'bale', $2, 'ready') returning id`, [project, sender]);
    await db.query(`insert into inbox_item_media (inbox_item_id, media_id) values ($1, $2)`, [ib.id, media.id]);
    const ids: string[] = [];
    for (const [i, d] of drafts.entries()) {
      const r = await one<{ id: string }>(db,
        `insert into drafts (inbox_item_id, ledger_id, ord, kind, fields) values ($1, $2, $3, $4, $5) returning id`,
        [ib.id, project, i, d.kind, JSON.stringify(d.fields)]);
      ids.push(r.id);
    }
    return { inbox: ib.id, drafts: ids, media: media.id };
  });
}

const balance = (account: string) =>
  asUser(db, OWNER, async () => BigInt((await one<{ b: string }>(db, `select balance_rial::text b from account_balances where account_id = $1`, [account])).b));
const owed = (person: string) =>
  asUser(db, OWNER, async () => BigInt((await rows<{ o: string }>(db, `select owed_rial::text o from person_balances where ledger_id = $1 and person_id = $2`, [project, person]))[0]?.o ?? '0'));
const stageSpent = (stage: string) =>
  asUser(db, OWNER, async () => BigInt((await one<{ s: string }>(db, `select spent_rial::text s from stage_spend where stage_id = $1`, [stage])).s));

beforeAll(async () => {
  db = await freshDb();
  for (const [id, email] of [[OWNER, 'o'], [FOREMAN, 'f'], [SUPERVISOR, 's'], [ACCOUNTANT, 'a'], [STRANGER, 'x']]) {
    await db.query(`insert into auth.users (id, email) values ($1, $2)`, [id, email]);
  }
  await asUser(db, OWNER, async () => {
    ws = (await one<{ id: string }>(db, `select create_workspace('شرکت نمونه') id`)).id;
    project = (await one<{ id: string }>(db, `select create_project($1, 'ساختمان بهار', 'تهران') id`, [ws])).id;
    personal = (await one<{ id: string }>(db, `select id from ledgers where workspace_id = $1 and kind = 'personal'`, [ws])).id;
    for (const [u, r] of [[FOREMAN, 'foreman'], [SUPERVISOR, 'supervisor'], [ACCOUNTANT, 'accountant']]) {
      await db.query(`insert into memberships (ledger_id, user_id, role) values ($1, $2, $3)`, [project, u, r]);
    }
    bank = (await one<{ id: string }>(db, `insert into accounts (ledger_id, kind, name) values ($1, 'bank', 'بانک ملت') returning id`, [project])).id;
    cash = (await one<{ id: string }>(db, `insert into accounts (ledger_id, kind, name) values ($1, 'cash', 'تنخواه کارگاه') returning id`, [project])).id;
    personalBank = (await one<{ id: string }>(db, `insert into accounts (ledger_id, kind, name) values ($1, 'bank', 'پاسارگاد') returning id`, [personal])).id;
    rezaei = (await one<{ id: string }>(db, `insert into people (workspace_id, kind, full_name, role_title, aliases) values ($1, 'contractor', 'حسین رضایی', 'آرماتوربند', '{آقای رضایی}') returning id`, [ws])).id;
    crew = (await one<{ id: string }>(db, `insert into people (workspace_id, kind, full_name) values ($1, 'crew', 'کارگران روزمزد') returning id`, [ws])).id;
    omid = (await one<{ id: string }>(db, `insert into people (workspace_id, kind, full_name) values ($1, 'supplier', 'مصالح‌فروشی امید') returning id`, [ws])).id;
    frame = (await one<{ id: string }>(db, `select id from stages where ledger_id = $1 and template_code = 'frame'`, [project])).id;
    // Rezaei is already owed 18 million for earlier work
    await db.query(`insert into obligations (ledger_id, person_id, stage_id, occurred_on, amount_rial, kind) values ($1, $2, $3, '2026-11-01', $4, 'work')`,
      [project, rezaei, frame, (18n * M).toString()]);
  });
}, 60_000);

describe('setting up', () => {
  it('a new project gets all 25 stages with their steps and checkpoints', async () => {
    await asUser(db, OWNER, async () => {
      expect((await one<{ n: number }>(db, `select count(*)::int n from stages where ledger_id = $1`, [project])).n).toBe(25);
      expect((await one<{ n: number }>(db, `select count(*)::int n from stage_steps where ledger_id = $1`, [project])).n).toBe(102);
      expect((await one<{ n: number }>(db, `select count(*)::int n from stage_steps where ledger_id = $1 and is_checkpoint`, [project])).n).toBeGreaterThan(10);
    });
  });

  it('the workspace owner owns the company, personal and project ledgers', async () => {
    const r = await rows<{ kind: string; role: string }>(db,
      `select l.kind::text, m.role::text from ledgers l join memberships m on m.ledger_id = l.id and m.user_id = $1 where l.workspace_id = $2 order by l.kind`, [OWNER, ws]);
    expect(r.map((x) => `${x.kind}:${x.role}`).sort()).toEqual(['company:owner', 'personal:owner', 'project:owner']);
  });
});

describe('who sees what', () => {
  it('foreman and supervisor cannot see accounts, transactions or budgets; the accountant can', async () => {
    for (const u of [FOREMAN, SUPERVISOR]) {
      await asUser(db, u, async () => {
        expect(await rows(db, `select * from accounts`)).toHaveLength(0);
        expect(await rows(db, `select * from transactions`)).toHaveLength(0);
        expect(await rows(db, `select * from stage_budgets`)).toHaveLength(0);
        expect((await rows(db, `select * from stages`)).length).toBe(25);
      });
    }
    await asUser(db, ACCOUNTANT, async () => {
      expect((await rows(db, `select * from accounts`)).length).toBe(2); // project accounts, not the personal one
    });
  });

  it('nobody outside sees anything', async () => {
    await asUser(db, STRANGER, async () => {
      expect(await rows(db, `select * from ledgers`)).toHaveLength(0);
      expect(await rows(db, `select * from stages`)).toHaveLength(0);
      expect(await rows(db, `select * from people`)).toHaveLength(0);
    });
  });

  it('document categories follow the role defaults', async () => {
    await asUser(db, OWNER, async () => {
      await db.query(
        `insert into documents (ledger_id, category_code, discipline_code, title, status, is_financial) values
          ($1, 'property', null, 'سند مالکیت', 'approved', false),
          ($1, 'drawings', 'structural', 'نقشهٔ سازه (پیش‌نویس)', 'draft', false),
          ($1, 'drawings', 'structural', 'نقشهٔ سازه (اجرایی)', 'executive', false),
          ($1, 'supervision', null, 'قرارداد ناظر', 'approved', true),
          ($1, 'supervision', null, 'صورت‌جلسهٔ ناظر', 'approved', false),
          ($1, 'insurance', null, 'فیش بیمه', 'approved', true)`, [project]);
    });
    const seen = (u: string) => asUser(db, u, async () => (await rows<{ title: string }>(db, `select title from documents order by title`)).map((r) => r.title));
    expect(await seen(OWNER)).toHaveLength(6);
    expect(await seen(FOREMAN)).toEqual(['نقشهٔ سازه (اجرایی)']);
    expect((await seen(SUPERVISOR)).sort()).toEqual(['صورت‌جلسهٔ ناظر', 'نقشهٔ سازه (اجرایی)', 'نقشهٔ سازه (پیش‌نویس)'].sort());
    expect(await seen(ACCOUNTANT)).toEqual(['فیش بیمه']);
  });
});

describe('confirming a voice note', () => {
  it('unpaid wages become an obligation, paying an old debt is not a new cost, a document waits for its file', async () => {
    const { inbox, drafts, media } = await inboxWithDrafts([
      { kind: 'work_log', fields: { headcount: 5, wage_rial: (12n * M / 10n).toString(), stage_id: frame, crew_person_id: crew, work_date: '2026-11-10', paid: false } },
      { kind: 'payment', fields: { amount_rial: (12n * M).toString(), account_id: bank, person_id: rezaei, settles: true, method: 'کارت به کارت' } },
      { kind: 'document', fields: { title: 'نامهٔ تمدید پروانه', category_code: 'municipality' } },
      { kind: 'daily_note', fields: { body: 'آرماتورهای سقف طبقهٔ دوم تأیید شد', stage_id: frame } },
    ]);
    const bankBefore = await balance(bank);

    await asUser(db, FOREMAN, async () => {
      await expect(db.query(`select confirm_inbox($1, $2)`, [inbox, drafts])).rejects.toThrow(/only the owner/);
    });
    await asUser(db, OWNER, async () => {
      await db.query(`select confirm_inbox($1, $2)`, [inbox, drafts]);
    });

    expect(await balance(bank)).toBe(bankBefore - 12n * M);
    await asUser(db, OWNER, async () => {
      expect((await one<{ d: string }>(db, `select description d from transactions where draft_id = $1`, [drafts[1]])).d).toBe('پرداخت به حسین رضایی');
    });
    expect(await owed(crew)).toBe(6n * M);
    expect(await owed(rezaei)).toBe(6n * M); // 18 owed − 12 paid
    expect(await stageSpent(frame)).toBe(18n * M + 6n * M); // the old 18 + today's wages; the payment adds nothing
    await asUser(db, OWNER, async () => {
      expect((await one<{ status: string }>(db, `select status::text from documents where title = 'نامهٔ تمدید پروانه'`)).status).toBe('awaiting_file');
      expect((await one<{ n: number }>(db, `select count(*)::int n from media_links where media_id = $1`, [media])).n).toBe(5);
      const audit = await rows<{ source: string; draft_id: string | null; table_name: string }>(db,
        `select source, draft_id::text, table_name from audit_log where draft_id = any($1::uuid[])`, [drafts]);
      expect(audit.length).toBeGreaterThan(0);
      expect(audit.every((a) => a.source === 'draft')).toBe(true);
    });
  });

  it('undo puts everything back', async () => {
    const { inbox, drafts } = await inboxWithDrafts([
      { kind: 'payment', fields: { amount_rial: (3n * M).toString(), account_id: cash, person_id: omid, stage_id: frame, description: '۲۰ کیسه سیمان' } },
      { kind: 'stage_progress', fields: { stage_id: frame, progress_pct: 70, status: 'in_progress' } },
    ]);
    const before = { cash: await balance(cash), spent: await stageSpent(frame) };
    await asUser(db, OWNER, async () => { await db.query(`select confirm_inbox($1, $2)`, [inbox, drafts]); });
    expect(await balance(cash)).toBe(before.cash - 3n * M);
    expect(await stageSpent(frame)).toBe(before.spent + 3n * M); // a cash purchase is a cost
    await asUser(db, OWNER, async () => {
      expect((await one<{ p: number }>(db, `select progress_pct p from stages where id = $1`, [frame])).p).toBe(70);
      await db.query(`select undo_inbox($1)`, [inbox]);
      expect((await one<{ p: number }>(db, `select progress_pct p from stages where id = $1`, [frame])).p).toBe(0);
      expect((await one<{ s: string }>(db, `select status::text s from inbox_items where id = $1`, [inbox])).s).toBe('ready');
      expect((await rows(db, `select * from drafts where inbox_item_id = $1 and status = 'pending'`, [inbox])).length).toBe(2);
    });
    expect(await balance(cash)).toBe(before.cash);
    expect(await stageSpent(frame)).toBe(before.spent);
  });

  it('only the chosen cards are recorded; edits made on the review sheet win over the AI', async () => {
    const { inbox, drafts } = await inboxWithDrafts([
      { kind: 'payment', fields: { amount_rial: (4n * M).toString(), account_id: bank, person_id: omid } },
      { kind: 'daily_note', fields: { body: 'یادداشت اضافه' } },
    ]);
    const before = await balance(bank);
    await asUser(db, OWNER, async () => {
      await db.query(`select confirm_inbox($1, $2, $3)`, [inbox, [drafts[0]], JSON.stringify({ [drafts[0]]: { amount_rial: (5n * M).toString() } })]);
      expect((await one<{ s: string }>(db, `select status::text s from drafts where id = $1`, [drafts[1]])).s).toBe('dropped');
    });
    expect(await balance(bank)).toBe(before - 5n * M);
  });

  it('a transfer slip to an unknown payee creates that person once on confirm; a picked person wins over the name', async () => {
    const { inbox, drafts } = await inboxWithDrafts([
      { kind: 'payment', fields: { amount_rial: (2n * M).toString(), account_id: bank, new_person_name: 'محمد کریمی' } },
      { kind: 'payment', fields: { amount_rial: (1n * M).toString(), account_id: bank, new_person_name: 'محمد کریمی' } },
      { kind: 'payment', fields: { amount_rial: (1n * M).toString(), account_id: bank, new_person_name: 'نام دیگر' } },
    ]);
    await asUser(db, OWNER, async () => {
      await db.query(`select confirm_inbox($1, $2, $3)`, [inbox, drafts, JSON.stringify({ [drafts[2]]: { person_id: omid } })]);
    });
    const made = await rows<{ id: string; kind: string }>(db, `select id, kind::text from people where full_name = 'محمد کریمی'`);
    expect(made).toHaveLength(1);
    expect(made[0].kind).toBe('other');
    expect(await rows(db, `select 1 from people where full_name = 'نام دیگر'`)).toHaveLength(0);
    const tx = await rows<{ person_id: string }>(db, `select person_id from transactions where draft_id = any($1) order by amount_rial`, [drafts]);
    expect(tx.map((t) => t.person_id).sort()).toEqual([made[0].id, made[0].id, omid].sort());
  });

  it('personal money spent on the project is recorded as the project owing the personal ledger', async () => {
    const { inbox, drafts } = await inboxWithDrafts([
      { kind: 'payment', fields: { amount_rial: (124n * M / 100n).toString(), account_id: personalBank, description: 'قبض برق کارگاه' } },
    ]);
    await asUser(db, OWNER, async () => { await db.query(`select confirm_inbox($1, $2)`, [inbox, drafts]); });
    await asUser(db, ACCOUNTANT, async () => {
      const r = await rows<{ amount_rial: string }>(db, `select amount_rial::text from inter_ledger_balances where debtor_ledger_id = $1 and creditor_ledger_id = $2`, [project, personal]);
      expect(r.map((x) => BigInt(x.amount_rial))).toEqual([124n * M / 100n]);
      expect(await rows(db, `select * from accounts where id = $1`, [personalBank])).toHaveLength(0); // still can't see the personal account
    });
  });

  it('a transfer is two legs that sum to zero; a single leg is refused', async () => {
    const { inbox, drafts } = await inboxWithDrafts([
      { kind: 'transfer', fields: { amount_rial: (30n * M).toString(), from_account_id: bank, to_account_id: cash } },
    ]);
    const b = await balance(bank), c = await balance(cash);
    await asUser(db, OWNER, async () => { await db.query(`select confirm_inbox($1, $2)`, [inbox, drafts]); });
    expect(await balance(bank)).toBe(b - 30n * M);
    expect(await balance(cash)).toBe(c + 30n * M);
    await asUser(db, OWNER, async () => {
      await expect(db.query(
        `insert into transactions (ledger_id, account_id, occurred_on, amount_rial, transfer_id) values ($1, $2, current_date, -1000, gen_random_uuid())`,
        [project, bank])).rejects.toThrow(/two legs/);
    });
  });

  it('bad cards are refused with a clear reason', async () => {
    const { inbox, drafts } = await inboxWithDrafts([{ kind: 'payment', fields: { amount_rial: '0', account_id: bank } }]);
    await asUser(db, OWNER, async () => {
      await expect(db.query(`select confirm_inbox($1, $2)`, [inbox, drafts])).rejects.toThrow(/positive amount/);
    });
  });
});

describe('the archive and the history cannot be rewritten', () => {
  it('an original file cannot be changed or deleted, only hidden', async () => {
    const { media } = await inboxWithDrafts([]);
    await asService(db, async () => {
      await expect(db.query(`update media set sha256 = $2 where id = $1`, [media, sha(1)])).rejects.toThrow(/cannot be changed/);
      await expect(db.query(`delete from media where id = $1`, [media])).rejects.toThrow(/never deleted/);
      await db.query(`update media set transcript = 'متن ویس' where id = $1`, [media]);
    });
    await asUser(db, OWNER, async () => {
      await db.query(`update media set hidden_at = now() where id = $1`, [media]);
      expect((await one<{ by: string }>(db, `select hidden_by::text by from media where id = $1`, [media])).by).toBe(OWNER);
    });
  });

  it('the change history is append-only, even for the server', async () => {
    await asService(db, async () => {
      await expect(db.query(`update audit_log set source = 'x'`)).rejects.toThrow(/append-only/);
      await expect(db.query(`delete from audit_log`)).rejects.toThrow(/append-only/);
    });
  });

  it('the same incoming message cannot be queued twice; failures retry later, then stop', async () => {
    await asService(db, async () => {
      await db.query(`insert into jobs (kind, dedupe_key) values ('transcribe', 'bale:c1:42')`);
      await expect(db.query(`insert into jobs (kind, dedupe_key) values ('transcribe', 'bale:c1:42')`)).rejects.toThrow(/duplicate/);
      const j = await one<{ id: number; attempts: number }>(db, `select * from claim_job(array['transcribe'])`);
      expect(j.attempts).toBe(1);
      await db.query(`select finish_job($1, false, 'network down')`, [j.id]);
      const after = await one<{ status: string; later: boolean }>(db, `select status::text, next_run_at > now() later from jobs where id = $1`, [j.id]);
      expect(after).toEqual({ status: 'pending', later: true });
    });
    await asUser(db, OWNER, async () => {
      await expect(db.query(`select * from jobs`)).rejects.toThrow(/permission denied/);
    });
  });
});

describe('archive files in storage', () => {
  it('a file can be read exactly when its archive row is visible', async () => {
    const { media } = await inboxWithDrafts([], FOREMAN);
    const path = (await one<{ p: string }>(db, `select storage_path p from media where id = $1`, [media])).p;
    await db.query(`insert into storage.objects (bucket_id, name) values ('archive', $1)`, [path]);
    const canRead = (u: string) => asUser(db, u, async () => (await rows(db, `select 1 from storage.objects where name = $1`, [path])).length === 1);
    expect(await canRead(OWNER)).toBe(true);
    expect(await canRead(FOREMAN)).toBe(true); // they sent it
    expect(await canRead(SUPERVISOR)).toBe(false);
    expect(await canRead(STRANGER)).toBe(false);
  });
});

describe('linking a messenger account', () => {
  it('needs the sender\'s own contact, the right phone and a fresh code', async () => {
    await db.query(`insert into profiles (id, full_name, phone) values ($1, 'سرکارگر', '+989121234567')`, [FOREMAN]);
    const code = await asUser(db, FOREMAN, async () => (await one<{ c: string }>(db, `select create_link_code() c`)).c);
    await asService(db, async () => {
      await expect(db.query(`select link_identity('bale', '111', '222', '+989121234567', $1)`, [code])).rejects.toThrow(/own number/);
      await expect(db.query(`select link_identity('bale', '111', '111', '+989120000000', $1)`, [code])).rejects.toThrow(/not the one/);
      await db.query(`select link_identity('bale', '111', '111', '+989121234567', $1)`, [code]);
      await expect(db.query(`select link_identity('bale', '111', '111', '+989121234567', $1)`, [code])).rejects.toThrow(/wrong or expired/);
    });
    await asUser(db, FOREMAN, async () => {
      expect(await rows(db, `select * from user_identities`)).toHaveLength(1);
      await expect(db.query(`select link_identity('bale', '9', '9', '+989121234567', '000000')`)).rejects.toThrow(/permission denied/);
    });
  });
});

describe('attacks found in review are refused', () => {
  const ATTACKER = '00000000-0000-4000-8000-000000000006';
  let aws: string; let aproject: string; let victimTx: string;

  beforeAll(async () => {
    await db.query(`insert into auth.users (id, email) values ($1, 'evil')`, [ATTACKER]);
    await asUser(db, ATTACKER, async () => {
      aws = (await one<{ id: string }>(db, `select create_workspace('شرکت دیگر') id`)).id;
      aproject = (await one<{ id: string }>(db, `select create_project($1, 'پروژهٔ دیگر', 'کرج') id`, [aws])).id;
    });
    await asUser(db, OWNER, async () => {
      victimTx = (await one<{ id: string }>(db,
        `insert into transactions (ledger_id, account_id, occurred_on, amount_rial, is_cost, description) values ($1, $2, current_date, -7000, true, 'هدف') returning id`,
        [project, bank])).id;
    });
  });

  it('undo voids only what that item created in its own ledger, and drafts cannot be edited directly', async () => {
    const ib = await asService(db, async () => {
      const i = await one<{ id: string }>(db,
        `insert into inbox_items (ledger_id, channel, status, resolved_at) values ($1, 'web', 'confirmed', now()) returning id`, [aproject]);
      await db.query(`insert into drafts (inbox_item_id, ledger_id, kind, status, result) values ($1, $2, 'payment', 'accepted', $3)`,
        [i.id, aproject, JSON.stringify({ created: [{ table: 'transactions', id: victimTx }] })]);
      return i.id;
    });
    await asUser(db, ATTACKER, async () => {
      await expect(db.query(`update drafts set result = '{}' where inbox_item_id = $1`, [ib])).rejects.toThrow(/permission denied/);
      await db.query(`select undo_inbox($1)`, [ib]);
    });
    await asService(db, async () => {
      expect((await one<{ v: string | null }>(db, `select voided_at::text v from transactions where id = $1`, [victimTx])).v).toBeNull();
    });
  });

  it('a file of another ledger cannot be reached through preview_path or a document version', async () => {
    const victim = await inboxWithDrafts([]);
    const victimPath = (await one<{ p: string }>(db, `select storage_path p from media where id = $1`, [victim.media])).p;
    await db.query(`insert into storage.objects (bucket_id, name) values ('archive', $1)`, [victimPath]);
    const own = await asService(db, async () => (await one<{ id: string }>(db,
      `insert into media (ledger_id, kind, channel, sender_user_id, storage_path, mime, size_bytes, sha256)
       values ($1::uuid, 'image', 'web', $2, $1::text || '/inbox/own.jpg', 'image/jpeg', 10, $3) returning id`, [aproject, ATTACKER, sha(77)])).id);
    await asUser(db, ATTACKER, async () => {
      await expect(db.query(`update media set preview_path = $2 where id = $1`, [own, victimPath])).rejects.toThrow(/permission denied/);
    });
    // even if such a path were ever stored, the file stays closed: the path must start with the file's own ledger
    await asService(db, async () => { await db.query(`update media set preview_path = $2 where id = $1`, [own, victimPath]); });
    await asUser(db, ATTACKER, async () => {
      expect(await rows(db, `select 1 from storage.objects where name = $1`, [victimPath])).toHaveLength(0);
      const doc = await one<{ id: string }>(db, `insert into documents (ledger_id, category_code, title) values ($1, 'property', 'سند') returning id`, [aproject]);
      await expect(db.query(`insert into document_versions (document_id, ledger_id, version_no, media_id) values ($1, $2, 1, $3)`, [doc.id, aproject, victim.media]))
        .rejects.toThrow(/row-level security/);
    });
    const other = await inboxWithDrafts([{ kind: 'document', fields: { title: 'نقشه', category_code: 'drawings', media_ids: [victim.media] } }]);
    await asUser(db, OWNER, async () => {
      await expect(db.query(`select confirm_inbox($1, $2)`, [other.inbox, other.drafts])).rejects.toThrow(/must come from this item/);
    });
  });

  it('the owner role is never granted or taken through memberships, and a ledger cannot move to another workspace', async () => {
    await asUser(db, OWNER, async () => {
      await expect(db.query(`insert into memberships (ledger_id, user_id, role) values ($1, $2, 'owner')`, [project, ATTACKER])).rejects.toThrow(/row-level security/);
      await db.query(`delete from memberships where ledger_id = $1 and user_id = $2`, [project, OWNER]);
      await expect(db.query(`update ledgers set workspace_id = $2 where id = $1`, [project, aws])).rejects.toThrow(/permission denied/);
    });
    expect((await one<{ n: number }>(db, `select count(*)::int n from memberships where ledger_id = $1 and user_id = $2 and role = 'owner'`, [project, OWNER])).n).toBe(1);
    await asUser(db, ACCOUNTANT, async () => {
      await expect(db.query(`insert into memberships (ledger_id, user_id, role) values ($1, $2, 'foreman')`, [project, ATTACKER])).rejects.toThrow(/row-level security/);
    });
  });

  it('the foreman cannot delete stages or fake a step; supervisor checkpoints are closed by the supervisor', async () => {
    const step = (checkpoint: boolean) => one<{ id: string }>(db,
      `select id from stage_steps where ledger_id = $1 and is_checkpoint = $2 and done_at is null order by ord limit 1`, [project, checkpoint]);
    const plain = (await step(false)).id, check = (await step(true)).id;
    await asUser(db, FOREMAN, async () => {
      await db.query(`delete from stages where ledger_id = $1`, [project]);
      await expect(db.query(`insert into stages (ledger_id, ord, name, phase) values ($1, 99, 'x', 'build')`, [project])).rejects.toThrow();
      await expect(db.query(`update stage_steps set done_by = $2 where id = $1`, [plain, SUPERVISOR])).rejects.toThrow(/permission denied/);
      await expect(db.query(`update stage_steps set is_checkpoint = false where id = $1`, [check])).rejects.toThrow(/permission denied/);
      await db.query(`update stage_steps set done_at = now() where id = $1`, [plain]);
      await expect(db.query(`update stage_steps set done_at = now() where id = $1`, [check])).rejects.toThrow(/supervisor/);
    });
    await asUser(db, SUPERVISOR, async () => { await db.query(`update stage_steps set done_at = now() where id = $1`, [check]); });
    const r = await rows<{ id: string; by: string }>(db, `select id, done_by::text by from stage_steps where id = any($1::uuid[])`, [[plain, check]]);
    expect(Object.fromEntries(r.map((x) => [x.id, x.by]))).toEqual({ [plain]: FOREMAN, [check]: SUPERVISOR });
    expect((await one<{ n: number }>(db, `select count(*)::int n from stages where ledger_id = $1`, [project])).n).toBe(25);
  });

  it('the accountant cannot move money in the personal account of the owner', async () => {
    await asUser(db, ACCOUNTANT, async () => {
      await expect(db.query(`insert into transactions (ledger_id, account_id, occurred_on, amount_rial) values ($1, $2, current_date, -1000)`, [project, personalBank]))
        .rejects.toThrow(/row-level security/);
      await expect(db.query(`update transactions set account_id = $2 where id = $1`, [victimTx, personalBank])).rejects.toThrow(/row-level security/);
    });
  });

  it('inter-ledger debt follows account changes, voids and transfers in both directions; balances count every ledger', async () => {
    const net = () => asUser(db, OWNER, async () => BigInt((await one<{ n: string }>(db,
      `select (coalesce(sum(amount_rial) filter (where debtor_ledger_id = $1), 0) - coalesce(sum(amount_rial) filter (where creditor_ledger_id = $1), 0))::text n
       from inter_ledger_balances where voided_at is null and $2 in (debtor_ledger_id, creditor_ledger_id)`, [project, personal])).n));
    const start = await net();
    await asUser(db, OWNER, async () => {
      await db.query(`update transactions set account_id = $2 where id = $1`, [victimTx, personalBank]); // paid from personal after all
    });
    expect(await net()).toBe(start + 7000n);
    await asUser(db, OWNER, async () => { await db.query(`update transactions set voided_at = now() where id = $1`, [victimTx]); });
    expect(await net()).toBe(start);
    const t = await inboxWithDrafts([
      { kind: 'transfer', fields: { amount_rial: '50000', from_account_id: personalBank, to_account_id: bank } },
      { kind: 'transfer', fields: { amount_rial: '20000', from_account_id: bank, to_account_id: personalBank } },
    ]);
    await asUser(db, OWNER, async () => { await db.query(`select confirm_inbox($1, $2)`, [t.inbox, t.drafts]); });
    expect(await net()).toBe(start + 30000n); // 50 000 lent to the project, 20 000 paid back
    // a personal matter paid from the project bank: owner and accountant see the same bank balance
    await asUser(db, OWNER, async () => {
      await db.query(`insert into transactions (ledger_id, account_id, occurred_on, amount_rial) values ($1, $2, current_date, -1500)`, [personal, bank]);
    });
    const ownerSees = await balance(bank);
    const accountantSees = await asUser(db, ACCOUNTANT, async () => BigInt((await one<{ b: string }>(db, `select balance_rial::text b from account_balances where account_id = $1`, [bank])).b));
    expect(accountantSees).toBe(ownerSees);
    await asUser(db, ACCOUNTANT, async () => {
      expect(await rows(db, `select * from account_balances where account_id = $1`, [personalBank])).toHaveLength(0);
    });
    await asUser(db, FOREMAN, async () => { expect(await rows(db, `select * from account_balances`)).toHaveLength(0); });
  });

  it('settling a debt needs the person; a job whose worker died is picked up again', async () => {
    const s = await inboxWithDrafts([{ kind: 'payment', fields: { amount_rial: '1000', account_id: bank, settles: true } }]);
    await asUser(db, OWNER, async () => {
      await expect(db.query(`select confirm_inbox($1, $2)`, [s.inbox, s.drafts])).rejects.toThrow(/needs the person/);
    });
    await asService(db, async () => {
      await db.query(`insert into jobs (kind, dedupe_key, status, locked_at) values ('ocr', 'web:stale', 'running', now() - interval '11 minutes')`);
      await db.query(`insert into jobs (kind, dedupe_key, status, locked_at) values ('ocr', 'web:busy', 'running', now() - interval '1 minute')`);
      const j = await one<{ dedupe_key: string; attempts: number }>(db, `select * from claim_job(array['ocr'])`);
      expect(j.dedupe_key).toBe('web:stale');
      expect((await one<{ k: string | null }>(db, `select (claim_job(array['ocr'])).dedupe_key k`)).k).toBeNull();
    });
  });
});

describe('leaks found in QA are closed', () => {
  it('the accountant does not read hidden documents through the history, nor the project budget', async () => {
    await asUser(db, OWNER, async () => {
      await db.query(`insert into documents (ledger_id, category_code, title, status, is_financial) values ($1, 'property', 'سند ملکی محرمانه', 'approved', false)`, [project]);
      await db.query(`insert into documents (ledger_id, category_code, title, status, is_financial) values ($1, 'municipality', 'فیش عوارض نوسازی', 'approved', true)`, [project]);
      await db.query(`insert into documents (ledger_id, category_code, title, status, is_financial) values ($1, 'municipality', 'نامهٔ شهرداری', 'approved', false)`, [project]);
      await db.query(`insert into project_budgets (ledger_id, budget_rial) values ($1, 50000000000)`, [project]);
    });
    await asUser(db, ACCOUNTANT, async () => {
      const titles = (await rows<{ t: string }>(db, `select new_row ->> 'title' t from audit_log where table_name = 'documents'`)).map((r) => r.t);
      expect(titles).not.toContain('سند ملکی محرمانه');
      expect(titles).toContain('فیش عوارض نوسازی');
      expect(titles).not.toContain('نامهٔ شهرداری'); // from the municipality file the accountant sees only the fee receipts
      expect((await rows<{ title: string }>(db, `select title from documents where category_code = 'municipality'`)).map((r) => r.title)).toEqual(['فیش عوارض نوسازی']);
      expect(await rows(db, `select * from audit_log where table_name in ('memberships', 'people', 'stages')`)).toHaveLength(0);
      expect(await rows(db, `select * from project_budgets`)).toHaveLength(1);
    });
    for (const u of [FOREMAN, SUPERVISOR]) {
      await asUser(db, u, async () => {
        expect(await rows(db, `select * from project_budgets`)).toHaveLength(0);
        expect(Object.keys((await rows<Record<string, unknown>>(db, `select * from projects`))[0])).not.toContain('budget_rial');
      });
    }
  });

  it('the foreman reports progress through the owner; stage changes need the owner', async () => {
    await asUser(db, FOREMAN, async () => {
      await db.query(`update stages set progress_pct = 99 where id = $1`, [frame]);
    });
    expect((await one<{ p: number }>(db, `select progress_pct p from stages where id = $1`, [frame])).p).not.toBe(99);
  });

  it('each stage of a project gets its document checklist once; financial items only for money roles', async () => {
    await asService(db, async () => {
      expect((await one<{ n: number }>(db, `select instantiate_stages($1) n`, [project])).n).toBe(0);
    });
    const count = (u: string) => asUser(db, u, async () => (await one<{ n: number }>(db, `select count(*)::int n from stage_docs where ledger_id = $1`, [project])).n);
    const all = await count(OWNER);
    expect(all).toBeGreaterThan(40);
    expect(await count(ACCOUNTANT)).toBe(all);
    expect(await count(FOREMAN)).toBeLessThan(all);
    expect((await one<{ n: number }>(db, `select count(*)::int n from stages where ledger_id = $1`, [project])).n).toBe(25);
  });

  it('the same message is archived once and its origin cannot be rewritten', async () => {
    await asService(db, async () => {
      const ins = `insert into media (ledger_id, kind, channel, external_chat_id, external_message_id, storage_path, mime, size_bytes, sha256)
                   values ($1, 'image', 'telegram', 'c9', 'm9', $2, 'image/jpeg', 5, $3) returning id`;
      const m = await one<{ id: string }>(db, ins, [project, `${project}/inbox/a.jpg`, sha(91)]);
      await expect(db.query(ins, [project, `${project}/inbox/b.jpg`, sha(92)])).rejects.toThrow(/duplicate/);
      await expect(db.query(`update media set caption = 'دست‌کاری' where id = $1`, [m.id])).rejects.toThrow(/cannot be changed/);
      await expect(db.query(`update media set external_message_id = 'x' where id = $1`, [m.id])).rejects.toThrow(/cannot be changed/);
    });
  });

  it('linking a messenger account is kept in the history; link codes come from the secure generator', async () => {
    const n = await asService(db, async () => (await one<{ n: number }>(db, `select count(*)::int n from audit_log where table_name = 'user_identities'`)).n);
    expect(n).toBeGreaterThan(0);
    const codes = await asUser(db, SUPERVISOR, async () => {
      const out: string[] = [];
      for (let i = 0; i < 5; i++) out.push((await one<{ c: string }>(db, `select create_link_code() c`)).c);
      return out;
    });
    expect(codes.every((c) => /^\d{6}$/.test(c))).toBe(true);
  });
});

describe('round-2 review attacks are refused', () => {
  it('a transfer cannot be split by clearing one leg; legs the caller cannot see still count', async () => {
    const t = await inboxWithDrafts([{ kind: 'transfer', fields: { amount_rial: '40000', from_account_id: bank, to_account_id: cash } }]);
    await asUser(db, OWNER, async () => { await db.query(`select confirm_inbox($1, $2)`, [t.inbox, t.drafts]); });
    const leg = (await one<{ id: string }>(db, `select id from transactions where draft_id = $1 limit 1`, [t.drafts[0]])).id;
    await asUser(db, ACCOUNTANT, async () => {
      await expect(db.query(`update transactions set transfer_id = null where id = $1`, [leg])).rejects.toThrow(/permission denied/);
      await expect(db.query(`update transactions set amount_rial = -1 where id = $1`, [leg])).rejects.toThrow(/two legs/);
    });
  });

  it('ledger, draft and creator are not editable; an account cannot move ledgers', async () => {
    await asUser(db, ACCOUNTANT, async () => {
      await expect(db.query(`update accounts set ledger_id = $2 where id = $1`, [bank, personal])).rejects.toThrow(/permission denied/);
      const tx = (await one<{ id: string }>(db, `select id from transactions where ledger_id = $1 and transfer_id is null and voided_at is null limit 1`, [project])).id;
      for (const col of ['ledger_id', 'draft_id', 'created_by', 'voided_by']) {
        await expect(db.query(`update transactions set ${col} = null where id = $1`, [tx])).rejects.toThrow(/permission denied/);
      }
      const o = await one<{ created_by: string }>(db,
        `insert into obligations (ledger_id, person_id, occurred_on, amount_rial, kind, created_by) values ($1, $2, current_date, 1000, 'other', $3) returning created_by::text`,
        [project, omid, OWNER]);
      expect(o.created_by).toBe(ACCOUNTANT);
    });
  });

  it('a voided record is restored only by the owner, and the database records who voided it', async () => {
    const id = await asUser(db, FOREMAN, async () =>
      (await one<{ id: string }>(db, `insert into daily_notes (ledger_id, note_date, body) values ($1, current_date, 'یادداشت') returning id`, [project])).id);
    await asUser(db, OWNER, async () => { await db.query(`update daily_notes set voided_at = now() where id = $1`, [id]); });
    expect((await one<{ by: string }>(db, `select voided_by::text by from daily_notes where id = $1`, [id])).by).toBe(OWNER);
    await asUser(db, FOREMAN, async () => {
      await expect(db.query(`update daily_notes set voided_at = null where id = $1`, [id])).rejects.toThrow(/only the owner/);
    });
  });

  it('writes cannot point at another project\'s stage, a stranger, or another ledger\'s file', async () => {
    const other = await asUser(db, OWNER, async () => (await one<{ id: string }>(db, `select create_project($1, 'پروژهٔ دوم', 'تهران') id`, [ws])).id);
    const otherStage = (await one<{ id: string }>(db, `select id from stages where ledger_id = $1 limit 1`, [other])).id;
    await db.query(`insert into memberships (ledger_id, user_id, role) values ($1, $2, 'accountant') on conflict do nothing`, [other, ACCOUNTANT]);
    await asUser(db, ACCOUNTANT, async () => {
      await expect(db.query(`insert into obligations (ledger_id, person_id, stage_id, occurred_on, amount_rial, kind) values ($1, $2, $3, current_date, 1000, 'other')`,
        [project, omid, otherStage])).rejects.toThrow(/stage is not in this ledger/);
    });
    const strangerPerson = await asUser(db, STRANGER, async () => {
      const w = (await one<{ id: string }>(db, `select create_workspace('دیگری') id`)).id;
      return (await one<{ id: string }>(db, `insert into people (workspace_id, kind, full_name) values ($1, 'other', 'غریبه') returning id`, [w])).id;
    });
    await asUser(db, OWNER, async () => {
      await expect(db.query(`insert into transactions (ledger_id, account_id, occurred_on, amount_rial, person_id) values ($1, $2, current_date, -10, $3)`,
        [project, bank, strangerPerson])).rejects.toThrow(/not in this workspace/);
    });
  });

  it('only the owner changes what makes a document visible; the foreman does not read AI drafts', async () => {
    const doc = await asUser(db, OWNER, async () => (await one<{ id: string }>(db,
      `insert into documents (ledger_id, category_code, title, status, is_financial) values ($1, 'insurance', 'فیش بیمهٔ مهر', 'approved', true) returning id`, [project])).id);
    await asUser(db, ACCOUNTANT, async () => {
      await expect(db.query(`update documents set is_financial = false where id = $1`, [doc])).rejects.toThrow(/only the owner/);
      await expect(db.query(`update documents set ledger_id = $2 where id = $1`, [doc, personal])).rejects.toThrow(/permission denied/);
      await db.query(`update documents set title = 'فیش بیمهٔ مهر ۱۴۰۵' where id = $1`, [doc]);
    });
    await inboxWithDrafts([{ kind: 'payment', fields: { amount_rial: '5000', account_id: bank } }], FOREMAN);
    await asUser(db, FOREMAN, async () => { expect(await rows(db, `select * from drafts`)).toHaveLength(0); });
  });

  it('nobody claims a phone number: profiles get it from the verified sign-in only', async () => {
    await asUser(db, STRANGER, async () => {
      await expect(db.query(`insert into profiles (id, full_name, phone) values ($1, 'x', '+989129999999')`, [STRANGER])).rejects.toThrow(/permission denied/);
    });
    await asUser(db, FOREMAN, async () => {
      await expect(db.query(`update profiles set phone = '+989120000001' where id = $1`, [FOREMAN])).rejects.toThrow(/permission denied/);
      await db.query(`update profiles set full_name = 'رحیم' where id = $1`, [FOREMAN]);
    });
  });

  it('undoing an older progress report never wipes a newer one', async () => {
    const a = await inboxWithDrafts([{ kind: 'stage_progress', fields: { stage_id: frame, progress_pct: 30 } }]);
    const b = await inboxWithDrafts([{ kind: 'stage_progress', fields: { stage_id: frame, progress_pct: 60 } }]);
    await asUser(db, OWNER, async () => {
      await db.query(`select confirm_inbox($1, $2)`, [a.inbox, a.drafts]);
      await db.query(`select confirm_inbox($1, $2)`, [b.inbox, b.drafts]);
      await expect(db.query(`select undo_inbox($1)`, [a.inbox])).rejects.toThrow(/stage changed/);
      await db.query(`select undo_inbox($1)`, [b.inbox]);
      expect((await one<{ p: number }>(db, `select progress_pct p from stages where id = $1`, [frame])).p).toBe(30);
    });
  });
});

describe('round-2 QA findings', () => {
  it('the accountant cannot touch documents they cannot see, even without a WHERE', async () => {
    const id = await asUser(db, OWNER, async () => (await one<{ id: string }>(db,
      `insert into documents (ledger_id, category_code, title, status) values ($1, 'property', 'سند سری', 'approved') returning id`, [project])).id);
    await asUser(db, ACCOUNTANT, async () => { await db.query(`update documents set title = 'hacked'`); });
    expect((await one<{ t: string }>(db, `select title t from documents where id = $1`, [id])).t).toBe('سند سری');
  });
  it('a verified phone reaches the profile; the owner reads the history of people', async () => {
    const u = '00000000-0000-4000-8000-000000000009';
    await db.query(`insert into auth.users (id, email, phone) values ($1, 'p', '989121112233')`, [u]);
    expect((await one<{ p: string }>(db, `select phone p from profiles where id = $1`, [u])).p).toBe('+989121112233');
    await asUser(db, OWNER, async () => {
      expect((await rows(db, `select * from audit_log where table_name = 'people'`)).length).toBeGreaterThan(0);
    });
    await asUser(db, ACCOUNTANT, async () => { expect(await rows(db, `select * from audit_log where table_name = 'people'`)).toHaveLength(0); });
  });
});

describe('round-3 findings', () => {
  it('one item with two progress reports on a stage undoes back to where it started', async () => {
    const start = (await one<{ p: number }>(db, `select progress_pct p from stages where id = $1`, [frame])).p;
    const x = await inboxWithDrafts([
      { kind: 'stage_progress', fields: { stage_id: frame, progress_pct: 40 } },
      { kind: 'stage_progress', fields: { stage_id: frame, progress_pct: 50 } },
    ]);
    await asUser(db, OWNER, async () => {
      await db.query(`select confirm_inbox($1, $2)`, [x.inbox, x.drafts]);
      await db.query(`select undo_inbox($1)`, [x.inbox]);
    });
    expect((await one<{ p: number }>(db, `select progress_pct p from stages where id = $1`, [frame])).p).toBe(start);
    const empty = await inboxWithDrafts([{ kind: 'stage_progress', fields: { stage_id: frame } }]);
    await asUser(db, OWNER, async () => {
      await expect(db.query(`select confirm_inbox($1, $2)`, [empty.inbox, empty.drafts])).rejects.toThrow(/percent or a status/);
    });
  });
  it('deletion time cannot be back-dated; a file\'s hider is written by the database only', async () => {
    const id = await asUser(db, OWNER, async () =>
      (await one<{ id: string }>(db, `insert into daily_notes (ledger_id, note_date, body) values ($1, current_date, 'x') returning id`, [project])).id);
    await asUser(db, OWNER, async () => { await db.query(`update daily_notes set voided_at = '2020-01-01' where id = $1`, [id]); });
    expect((await one<{ y: number }>(db, `select extract(year from voided_at)::int y from daily_notes where id = $1`, [id])).y).toBeGreaterThan(2020);
    const { media } = await inboxWithDrafts([]);
    await asUser(db, OWNER, async () => {
      await expect(db.query(`update media set hidden_by = $2 where id = $1`, [media, ACCOUNTANT])).rejects.toThrow(/permission denied/);
    });
  });
  it('a phone that is not an Iranian mobile never blocks sign-up', async () => {
    const u = '00000000-0000-4000-8000-00000000000a';
    await db.query(`insert into auth.users (id, email, phone) values ($1, 'q', '14155550100')`, [u]);
    expect(await rows(db, `select phone from profiles where id = $1 and phone is not null`, [u])).toHaveLength(0);
  });
});

describe('cheques', () => {
  it('a cheque card waits in «چک‌ها»; clearing moves the money, bouncing takes it back; only money roles see it', async () => {
    const x = await inboxWithDrafts([{ kind: 'cheque', fields: { direction: 'issued', description:'steel', amount_rial: '900000000', person_id: omid, due_date: '2026-11-26', account_id: bank, sayad_no: '1405090500123456', stage_id: frame } }]);
    await asUser(db, OWNER, async () => { await db.query(`select confirm_inbox($1, $2)`, [x.inbox, x.drafts]); });
    const id = (await one<{ id: string }>(db, `select id from cheques where draft_id = $1`, [x.drafts[0]])).id;
    const before = await balance(bank);
    await asUser(db, FOREMAN, async () => { expect(await rows(db, `select * from cheques`)).toHaveLength(0); });
    await asUser(db, ACCOUNTANT, async () => {
      await expect(db.query(`update cheques set status = 'cleared' where id = $1`, [id])).rejects.toThrow(/permission denied/);
      await db.query(`select set_cheque_status($1, 'cleared')`, [id]);
    });
    expect(await balance(bank)).toBe(before - 900000000n);
    await asUser(db, OWNER, async () => {
      await expect(db.query(`update cheques set amount_rial = 1 where id = $1`, [id])).rejects.toThrow(/cleared cheque/);
      await expect(db.query(`select undo_inbox($1)`, [x.inbox])).rejects.toThrow(/no longer pending/);
      await db.query(`select set_cheque_status($1, 'bounced')`, [id]);
    });
    expect(await balance(bank)).toBe(before);
    await asUser(db, FOREMAN, async () => {
      await expect(db.query(`select set_cheque_status($1, 'cleared')`, [id])).rejects.toThrow(/only the owner or the accountant/);
    });
  });
  it('an issued cheque needs its account; the same Sayad number is not recorded twice', async () => {
    const bad = await inboxWithDrafts([{ kind: 'cheque', fields: { direction: 'issued', amount_rial: '1000', person_id: omid, due_date: '2026-12-01' } }]);
    await asUser(db, OWNER, async () => {
      await expect(db.query(`select confirm_inbox($1, $2)`, [bad.inbox, bad.drafts])).rejects.toThrow(/drawn on/);
      await db.query(`insert into cheques (ledger_id, direction, amount_rial, person_id, due_date, description, payee_name, sayad_no) values ($1, 'received', 5, $2, '2026-12-01', 'sale', 'Example', '1111222233334444')`, [project, omid]);
      await expect(db.query(`insert into cheques (ledger_id, direction, amount_rial, person_id, due_date, description, payee_name, sayad_no) values ($1, 'received', 5, $2, '2026-12-01', 'sale', 'Example', '1111222233334444')`, [project, omid]))
        .rejects.toThrow(/duplicate/);
    });
  });
});

describe('cheque lock', () => {
  it('a client cannot switch off the lock on a cleared cheque', async () => {
    const id = await asUser(db, OWNER, async () => {
      const c = await one<{ id: string }>(db, `insert into cheques (ledger_id, direction, amount_rial, person_id, due_date, account_id, description) values ($1, 'issued', 1000, $2, '2026-12-01', $3, 'steel') returning id`, [project, omid, bank]);
      await db.query(`select set_cheque_status($1, 'cleared')`, [c.id]);
      return c.id;
    });
    await asUser(db, OWNER, async () => {
      await db.query(`select set_config('app.cheque_status', 'on', false)`);
      await expect(db.query(`update cheques set amount_rial = 1 where id = $1`, [id])).rejects.toThrow(/cleared cheque/);
    });
  });
});

describe('cheque review round', () => {
  it('a cheque cannot be inserted already cleared, nor with a foreign transaction to void', async () => {
    const strangerTx = await asService(db, async () => (await one<{ id: string }>(db, `select id from transactions where ledger_id <> $1 limit 1`, [project]))?.id);
    await asUser(db, ACCOUNTANT, async () => {
      await expect(db.query(`insert into cheques (ledger_id, direction, amount_rial, person_id, due_date, account_id, status, transaction_id) values ($1, 'issued', 5, $2, '2026-12-01', $3, 'cleared', $4)`,
        [project, omid, bank, strangerTx ?? null])).rejects.toThrow(/permission denied/);
    });
  });
  it('the transaction of a cleared cheque is changed only through the cheque', async () => {
    const { id, tx } = await asUser(db, OWNER, async () => {
      const c = await one<{ id: string }>(db, `insert into cheques (ledger_id, direction, amount_rial, person_id, due_date, account_id, description) values ($1, 'issued', 7000, $2, '2026-12-02', $3, 'steel') returning id`, [project, omid, bank]);
      const t = await one<{ tx: string }>(db, `select set_cheque_status($1, 'cleared')::text tx`, [c.id]);
      return { id: c.id, tx: t.tx };
    });
    await asUser(db, ACCOUNTANT, async () => {
      await expect(db.query(`update transactions set amount_rial = -1 where id = $1`, [tx])).rejects.toThrow(/belongs to a cheque/);
      await expect(db.query(`update transactions set voided_at = now() where id = $1`, [tx])).rejects.toThrow(/belongs to a cheque/);
      await db.query(`select set_cheque_status($1, 'pending')`, [id]);
      expect((await one<{ v: boolean }>(db, `select voided_at is not null v from transactions where id = $1`, [tx])).v).toBe(true);
      expect((await rows(db, `select * from audit_log where table_name = 'cheques'`)).length).toBeGreaterThan(0);
    });
  });
  it('the same Sayad number may sit in two different ledgers', async () => {
    await asUser(db, OWNER, async () => {
      await db.query(`insert into cheques (ledger_id, direction, amount_rial, person_id, due_date, description, payee_name, sayad_no) values ($1, 'received', 5, $2, '2026-12-01', 'sale', 'Example', '9999888877776666')`, [project, omid]);
      await db.query(`insert into cheques (ledger_id, direction, amount_rial, person_id, due_date, description, payee_name, sayad_no) values ($1, 'received', 5, $2, '2026-12-01', 'sale', 'Example', '9999888877776666')`, [personal, omid]);
    });
  });
});

describe('cheque link survives reopening', () => {
  it('the old transaction of a reopened cheque cannot be restored, so the money is never counted twice', async () => {
    const { id, tx } = await asUser(db, OWNER, async () => {
      const c = await one<{ id: string }>(db, `insert into cheques (ledger_id, direction, amount_rial, person_id, due_date, account_id, description) values ($1, 'issued', 1000, $2, '2026-12-03', $3, 'steel') returning id`, [project, omid, bank]);
      const t = await one<{ tx: string }>(db, `select set_cheque_status($1, 'cleared')::text tx`, [c.id]);
      await db.query(`select set_cheque_status($1, 'pending')`, [c.id]);
      return { id: c.id, tx: t.tx };
    });
    await asUser(db, OWNER, async () => {
      await expect(db.query(`update transactions set voided_at = null where id = $1`, [tx])).rejects.toThrow(/belongs to a cheque/);
      await expect(db.query(`update transactions set occurred_on = '2026-01-01' where id = $1`, [tx])).rejects.toThrow(/belongs to a cheque/);
      await expect(db.query(`insert into transactions (ledger_id, account_id, occurred_on, amount_rial, cheque_id) values ($1, $2, current_date, -5, $3)`, [project, bank, id]))
        .rejects.toThrow(/permission denied/);
    });
  });
});

describe('message pipeline (bot → archive → relay → drafts)', () => {
  it('a linked voice becomes drafts the owner confirms; the sender is told; the same message is taken once', async () => {
    await asService(db, async () => {
      await db.query(`insert into user_identities (user_id, channel, external_user_id, phone) values ($1, 'bale', 'u-owner', '+989120000009') on conflict do nothing`, [OWNER]);
    });
    const path = `${project}/inbox/voice-pipe.ogg`;
    const files = JSON.stringify([{ storage_path: path, mime: 'audio/ogg', size_bytes: 2048, sha256: sha(4242), kind: 'voice', duration_ms: 9000 }]);
    const ib = await asService(db, async () => (await one<{ id: string }>(db, `select ingest_message('bale', 'u-owner', '9009', '1', null, $1) id`, [files])).id);
    const again = await asService(db, async () => (await one<{ id: string }>(db, `select ingest_message('bale', 'u-owner', '9009', '1', null, $1) id`, [files])).id);
    expect(again).toBe(ib);
    await asService(db, async () => {
      await expect(db.query(`select ingest_message('bale', 'stranger', '1', '1', 'سلام')`)).rejects.toThrow(/not linked/);
      const t = await one<{ id: number; kind: string; lease: string }>(db, `select * from claim_job(array['transcribe'])`);
      expect(t.kind).toBe('transcribe');
      const ctx = await one<{ c: { inbox: { id: string }; media: { id: string }[]; people: unknown[]; stages: unknown[]; today: string } }>(db, `select job_context($1) c`, [t.id]);
      expect(ctx.c.inbox.id).toBe(ib);
      expect(ctx.c.today).toBe((await one<{ d: string }>(db, `select ((received_at at time zone 'Asia/Tehran')::date)::text d from inbox_items where id = $1`, [ib])).d);
      expect(ctx.c.people.length).toBeGreaterThan(0);
      const items = JSON.stringify([{ media: ctx.c.media[0].id, text: 'امروز پنج کارگر داشتیم' }]);
      await expect(db.query(`select save_transcript($1, gen_random_uuid(), $2, 'test-stt')`, [t.id, items])).rejects.toThrow(/no longer running/);
      await db.query(`select save_transcript($1, $2, $3, 'test-stt')`, [t.id, t.lease, items]);
      const e = await one<{ id: number; kind: string; lease: string }>(db, `select * from claim_job(array['extract'])`);
      expect(e.kind).toBe('extract');
      const cards = JSON.stringify([{ kind: 'work_log', fields: { headcount: 5, wage_rial: '12000000', paid: false, crew_person_id: crew, stage_id: frame }, guess: { paid: 'گفته نشد' } }]);
      await db.query(`select save_extraction($1, $2, $3, array['کارکرد ۵ نفر'], array['پنج کارگر'], null, 'test-model', 'v1')`, [e.id, e.lease, cards]);
      // the relay never heard the answer and reports a failure: the finished job stays finished
      await db.query(`select fail_job($1, $2, 'timeout')`, [e.id, e.lease]);
      expect((await one<{ s: string }>(db, `select status::text s from jobs where id = $1`, [e.id])).s).toBe('done');
      const item = await one<{ status: string; chips: string[] }>(db, `select status::text, chips from inbox_items where id = $1`, [ib]);
      expect(item).toEqual({ status: 'ready', chips: ['کارکرد ۵ نفر'] });
      const n = await one<{ payload: { chat_id: string; text: string } }>(db, `select payload from jobs where kind = 'notify_bale' and dedupe_key = $1`, [`understood:${ib}`]);
      expect(n.payload.chat_id).toBe('9009');
      expect(n.payload.text).toMatch(/کارکرد ۵ نفر/);
    });
    const drafts = await asService(db, async () => (await rows<{ id: string }>(db, `select id from drafts where inbox_item_id = $1`, [ib])).map((d) => d.id));
    await asUser(db, OWNER, async () => {
      await db.query(`select confirm_inbox($1, $2)`, [ib, drafts]);
      expect((await one<{ s: string }>(db, `select status::text s from inbox_items where id = $1`, [ib])).s).toBe('confirmed');
    });
    // a confirmed item is never reopened: nothing to claim, and an old claim cannot write
    await asService(db, async () => {
      expect((await one<{ k: string | null }>(db, `select (claim_job(array['extract'])).kind::text k`)).k).toBeNull();
      expect((await one<{ n: number }>(db, `select count(*)::int n from drafts where inbox_item_id = $1 and status = 'pending'`, [ib])).n).toBe(0);
    });
  });
  it('a job taken over after a stall: the first worker can no longer write; a heartbeat keeps a long job its own', async () => {
    await asService(db, async () => {
      const ib = (await one<{ id: string }>(db, `select ingest_message('bale', 'u-owner', '9009', '44', 'دو میلیون به امید دادم') id`)).id;
      const a = await one<{ id: number; lease: string }>(db, `select * from claim_job(array['extract'])`);
      await db.query(`select job_heartbeat($1, $2)`, [a.id, a.lease]);
      expect((await one<{ k: string | null }>(db, `select (claim_job(array['extract'])).kind::text k`)).k).toBeNull(); // still its own
      await db.query(`update jobs set locked_at = now() - interval '11 minutes' where id = $1`, [a.id]);
      const b = await one<{ id: number; lease: string }>(db, `select * from claim_job(array['extract'])`);
      expect(b.id).toBe(a.id);
      expect(b.lease).not.toBe(a.lease);
      await expect(db.query(`select save_extraction($1, $2, '[]', '{}', '{}', null, 'm', 'v')`, [a.id, a.lease])).rejects.toThrow(/no longer running/);
      await db.query(`select fail_job($1, $2, 'late')`, [a.id, a.lease]); // the old worker's failure changes nothing
      expect((await one<{ s: string }>(db, `select status::text s from jobs where id = $1`, [a.id])).s).toBe('running');
      await db.query(`select save_extraction($1, $2, '[]', '{}', '{}', null, 'm', 'v')`, [b.id, b.lease]);
      expect((await one<{ s: string }>(db, `select status::text s from inbox_items where id = $1`, [ib])).s).toBe('ready');
      // a bot can close only replies of its own channel
      const reply = await one<{ id: number; kind: string; lease: string; payload: { reply_to: string } }>(db, `select * from claim_job(array['notify_bale'])`);
      expect(reply.kind).toBe('notify_bale');
      expect(reply.payload.reply_to).toMatch(/^\d+$/); // the reply quotes the message it is about
      await expect(db.query(`select finish_notify($1, $2, 'telegram', true)`, [reply.id, reply.lease])).rejects.toThrow(/not a running reply/);
      await expect(db.query(`select finish_notify($1, gen_random_uuid(), 'bale', true)`, [reply.id])).rejects.toThrow(/not a running reply/);
      await db.query(`select finish_notify($1, $2, 'bale', true)`, [reply.id, reply.lease]);
    });
  });
  it('a file must sit under its own ledger, the server functions are closed to clients, and a job that keeps failing marks the item', async () => {
    const bad = JSON.stringify([{ storage_path: `${personal}/inbox/x.jpg`, mime: 'image/jpeg', size_bytes: 10, sha256: sha(5151), kind: 'image' }]);
    await asService(db, async () => {
      await expect(db.query(`select ingest_message('bale', 'u-owner', '9009', '2', null, $1)`, [bad])).rejects.toThrow(/its own ledger/);
      const ib = (await one<{ id: string }>(db, `select ingest_message('bale', 'u-owner', '9009', '3', 'سه میلیون به امید دادم') id`)).id;
      await db.query(`update jobs set max_attempts = 1 where dedupe_key = $1`, [`inbox:${ib}`]);
      const j = await one<{ id: number; lease: string }>(db, `select * from claim_job(array['extract'])`);
      await db.query(`select fail_job($1, $2, 'model unavailable')`, [j.id, j.lease]);
      expect((await one<{ s: string; e: string }>(db, `select status::text s, error e from inbox_items where id = $1`, [ib]))).toEqual({ s: 'failed', e: 'model unavailable' });
    });
    await asUser(db, OWNER, async () => {
      await expect(db.query(`select ingest_message('bale', 'u-owner', '1', '1', 'x')`)).rejects.toThrow(/permission denied/);
      await expect(db.query(`select job_context(1)`)).rejects.toThrow(/permission denied/);
    });
  });
});

describe('the sender hears back even when it fails', () => {
  it('a job that fails for good queues a reply to the same chat', async () => {
    const ib = await asService(db, async () => (await one<{ id: string }>(db, `select ingest_message('bale', 'u-owner', '7707', '77', 'سلام') id`)).id);
    await asService(db, async () => {
      // a failure that retrying cannot fix ends the job at once, whatever its attempts
      const j = await one<{ id: number; lease: string }>(db, `select * from claim_job(array['extract'])`);
      await db.query(`select fail_job($1, $2, 'boom', true)`, [j.id, j.lease]);
      const n = await one<{ payload: { chat_id: string; text: string } }>(db, `select payload from jobs where kind = 'notify_bale' and dedupe_key = $1`, [`failed:${ib}`]);
      expect(n.payload.chat_id).toBe('7707');
      expect(n.payload.text).toMatch(/نتوانستم/);
    });
  });
  it('a job whose worker dies every time is given up once its attempts are used, and the sender is told', async () => {
    await asService(db, async () => {
      const ib = (await one<{ id: string }>(db, `select ingest_message('bale', 'u-owner', '7707', '78', 'سلام') id`)).id;
      await db.query(`update jobs set max_attempts = 2 where dedupe_key = $1`, [`inbox:${ib}`]);
      for (let i = 0; i < 2; i++) {
        const j = await one<{ id: number }>(db, `select * from claim_job(array['extract'])`);
        expect(j.id).not.toBeNull();
        await db.query(`update jobs set locked_at = now() - interval '11 minutes' where id = $1`, [j.id]); // it died
      }
      expect((await one<{ k: string | null }>(db, `select (claim_job(array['extract'])).kind::text k`)).k).toBeNull();
      expect((await one<{ s: string }>(db, `select status::text s from jobs where dedupe_key = $1 and kind = 'extract'`, [`inbox:${ib}`])).s).toBe('failed');
      expect((await one<{ s: string }>(db, `select status::text s from inbox_items where id = $1`, [ib])).s).toBe('failed');
      expect((await one<{ n: number }>(db, `select count(*)::int n from jobs where dedupe_key = $1`, [`failed:${ib}`])).n).toBe(1);
    });
  });
  it('a video with nothing written is archived as it is: no AI job, no failure reply', async () => {
    await asService(db, async () => {
      const files = JSON.stringify([{ storage_path: `${project}/inbox/clip.mp4`, mime: 'video/mp4', size_bytes: 4096, sha256: sha(8181), kind: 'video', duration_ms: 5000 }]);
      const ib = (await one<{ id: string }>(db, `select ingest_message('bale', 'u-owner', '7707', '81', null, $1) id`, [files])).id;
      expect((await one<{ s: string }>(db, `select status::text s from inbox_items where id = $1`, [ib])).s).toBe('ready');
      expect((await one<{ n: number }>(db, `select count(*)::int n from jobs where dedupe_key = $1`, [`inbox:${ib}`])).n).toBe(0);
    });
  });
  it('the day of a message is when it was sent; a time from far away is not believed', async () => {
    await asService(db, async () => {
      const late = (await one<{ id: string }>(db, `select ingest_message('bale', 'u-owner', '7707', '79', 'سلام', '[]', null, now() - interval '20 hours') id`)).id;
      const wild = (await one<{ id: string }>(db, `select ingest_message('bale', 'u-owner', '7707', '80', 'سلام', '[]', null, '2001-01-01') id`)).id;
      const age = async (id: string) => (await one<{ h: number }>(db, `select (extract(epoch from now() - received_at) / 3600)::float8 h from inbox_items where id = $1`, [id])).h;
      expect(await age(late)).toBeGreaterThan(19);
      expect(await age(wild)).toBeLessThan(1);
    });
  });
  it('deduplicates web uploads, checks ownership, and never notifies a group',async()=>{
    const json=JSON.stringify([{path:project+'/inbox/web.ogg',kind:'voice',mime:'audio/ogg',size:22,hash:sha(121)}]);
    const upload=(actor:string)=>one<{id:string}>(db,'select web_intake($1,$2,$3,null,$4) id',[actor,project,OWNER,json]);
    await asUser(db,OWNER,async()=>{await expect(upload(OWNER)).rejects.toThrow(/permission denied/)});
    await asService(db,async()=>{
      await expect(upload(FOREMAN)).rejects.toThrow(/owner/);
      const first=await upload(OWNER);
      expect(await upload(OWNER)).toEqual(first);
      expect((await one<{kind:string}>(db,"select kind from jobs where dedupe_key=$1",['inbox:'+first.id])).kind).toBe('transcribe');
      const shared=await one<{id:string}>(db,"select ingest_message('telegram','88888','-100','600','test') id");
      expect((await one<{chat:string|null}>(db,'select chat_id chat from inbox_items where id=$1',[shared.id])).chat).toBeNull();
      await db.query("select queue_due('telegram')");
    });
  });
});

it('isolates bank files, matches one printed number and reserves cheque leaves per account',async()=>{
  const {media}=await inboxWithDrafts([],OWNER,'image');
  await asService(db,()=>db.query("update media set ocr_text='رسید انتقال شماره حساب: ۰۰۱۲۳۴۵۶' where id=$1",[media]));
  const add=(name:string)=>one<{id:string}>(db,`insert into accounts(ledger_id,name,kind,bank_name,account_number,holder_name)
    values($1,$2,'bank',$2,'00123456','owner') returning id`,[project,name]);
  const receipts=async(id:string)=>(await db.query('select * from bank_receipts($1)',[id])).rows;
  const account=await asUser(db,OWNER,async()=>{
    const {id}=await add('bank A');
    expect(await receipts(id)).toMatchObject([{file_id:media,confirmed:false}]);
    await add('bank B');
    expect(await receipts(id)).toEqual([]);
    const book=(start:string)=>db.query(`insert into cheque_books(ledger_id,account_id,holder,first_no,last_no)
      values($1,$2,'owner',$3,'120')`,[project,id,start]);
    await book('0100');
    await expect(book('120')).rejects.toThrow();
    const issue=(num:string)=>db.query(`insert into cheques(ledger_id,account_id,direction,person_id,amount_rial,due_date,description,cheque_number)
       values($1,$2,'issued',$3,5000,current_date,'test leaf',$4)`,[project,id,crew,num]);
    await issue('0102');
    await expect(issue('102')).rejects.toThrow();
    return id;
  });
  await asService(db,()=>db.query(`insert into transactions(ledger_id,account_id,amount_rial,occurred_on,source_media_id)
    values($1,$2,500,current_date,$3)`,[project,account,media]));
  await asUser(db,OWNER,async()=>expect(await receipts(account)).toMatchObject([{file_id:media,confirmed:true}]));
  await asUser(db,STRANGER,async()=>{
    expect(await receipts(account)).toEqual([]);
    expect((await db.query('select * from cheque_books')).rows).toEqual([]);
  });
});

it('keeps counterparties out of balances and books and suggests missing details without mutating them',async()=>{
  const {media}=await inboxWithDrafts([],OWNER,'image');
  await asService(db,()=>db.query("update media set ocr_text='رسید انتقال کارت ۶۰۳۷ ۹۹۰۰ ۰۰۰۰ ۱۲۳۴ شبا IR123456789012345678901234' where id=$1",[media]));
  await asUser(db,OWNER,async()=>{
    const external=async(type:string,card:string|null)=>one<{id:string}>(db,`insert into accounts
      (ledger_id,name,kind,bank_name,ownership,holder_name,holder_person_id,card_number,account_number)
      select $1,'external','bank','test',$2,full_name,id,$3,$4 from people where id=$5 returning id`,
      [project,type,card,type==='owner'?'78941':null,crew]);
    await expect(external('person',null)).rejects.toThrow();
    const person=await external('person','6037990000001234');
    const owner=await external('owner',null);
    for(const a of [person,owner]){
      expect((await db.query('select * from account_balances where account_id=$1',[a.id])).rows).toEqual([]);
      expect(await one(db,'select can_use_account($1,$2) ok',[a.id,project])).toEqual({ok:false});
      await expect(db.query("insert into cheque_books(ledger_id,account_id,holder,first_no,last_no) values($1,$2,'external','10','19')",[project,a.id])).rejects.toThrow();
    }
    expect((await db.query('select file_id from bank_receipts($1)',[person.id])).rows).toEqual([{file_id:media}]);
    expect(await one(db,'select suggested_iban from bank_suggestion($1)',[person.id])).toEqual({suggested_iban:'IR123456789012345678901234'});
    expect(await one(db,'select iban from accounts where id=$1',[person.id])).toEqual({iban:null});
    await db.query("update accounts set iban='IR123456789012345678901234' where id=$1",[person.id]);
    expect((await db.query('select * from bank_suggestion($1)',[person.id])).rows).toEqual([]);
  });
});

it('filters queue before paging, normalizes Persian digits and keeps wildcards literal',async()=>{
  for(let i=0;i<6;i++)await inboxWithDrafts([{kind:'daily_note',fields:{body:'پروژه کیان 42 ردیف '+i}}]);
  await asUser(db,OWNER,async()=>{
    const page=async(args:object)=>one<{n:number}>(db,"select jsonb_array_length(dossier($1,$2)->'items') n",[project,JSON.stringify({action:'queue',filter:'ready',term:'كيان ۴۲',...args})]);
    expect((await page({preview:true})).n).toBe(5);
    expect((await page({offset:5})).n).toBe(1);
    expect((await page({term:'كيان %'})).n).toBe(0);
    expect((await page({filter:'failed'})).n).toBe(0);
  });
  await asUser(db,STRANGER,async()=>{await expect(db.query("select dossier($1,$2)",[project,JSON.stringify({action:'queue',term:'کیان'})])).rejects.toThrow()});
});

it('files purchase rows and a summary without spending, and links a slip to both accounts once',async()=>{
  const lines=[{name:'cement',quantity:'2',unit:'bag',unit_price_rial:'100',line_total_rial:'200'}];
  const doc=await inboxWithDrafts([{kind:'document',fields:{title:'invoice',category_code:'purchase',invoice_no:'001',line_items:lines,synopsis:'materials',invoice_total_rial:'200'}}],OWNER,'document');
  const dest=await asUser(db,OWNER,async()=>{
    const revision=async()=>{
      const {items}=await one<{items:{id:string;revision:string}[]}>(db,`select dossier($1,'{"action":"queue"}')->'items' items`,[project]);
      return items.find(i=>i.id===doc.inbox)!.revision;
    };
    const body={id:doc.inbox,people:[crew],files:{[doc.drafts[0]]:[doc.media]}};
    await db.query('select edit_proposal($1,$2)',[project,JSON.stringify({...body,action:'save',revision:await revision(),edits:{[doc.drafts[0]]:{line_items:lines,invoice_no:'002',invoice_total_rial:'200'}}})]);
    await db.query('select dossier($1,$2)',[project,JSON.stringify({...body,action:'confirm',revision:await revision()})]);
    expect(await one(db,'select invoice_no,issued_by_person_id from documents where draft_id=$1',[doc.drafts[0]])).toEqual({invoice_no:'002',issued_by_person_id:crew});
    expect(await one(db,'select synopsis,line_items,is_financial from documents where draft_id=$1',[doc.drafts[0]])).toEqual({synopsis:'materials',line_items:lines,is_financial:true});
    expect((await db.query('select id from transactions where draft_id=$1',[doc.drafts[0]])).rows).toHaveLength(0);
    return (await one<{id:string}>(db,`insert into accounts
      (ledger_id,name,kind,bank_name,ownership,holder_name,holder_person_id,card_number)
      select $1,'supplier bank','bank','test','person',full_name,id,'6104000000001234' from people where id=$2 returning id`,[project,crew])).id;
  });
  const slip=await inboxWithDrafts([{kind:'payment',fields:{amount_rial:'200',account_id:bank,destination_number:'۶۱۰۴ ۰۰۰۰ ۰۰۰۰ ۱۲۳۴'}}],OWNER,'image');
  await asUser(db,OWNER,async()=>{
    await expect(db.query('select confirm_inbox($1,$2,$3)',[slip.inbox,slip.drafts,JSON.stringify({[slip.drafts[0]]:{person_id:rezaei}})])).rejects.toThrow();
    await db.query('select confirm_inbox($1,$2,$3)',[slip.inbox,slip.drafts,JSON.stringify({[slip.drafts[0]]:{attachments:[slip.media]}})]);
    expect((await db.query('select account_id,person_id,destination_account_id,amount_rial::text from transactions where draft_id=$1',[slip.drafts[0]])).rows)
      .toEqual([{account_id:bank,person_id:crew,destination_account_id:dest,amount_rial:'-200'}]);
    for(const id of [bank,dest])expect((await db.query('select confirmed from bank_receipts($1) where file_id=$2',[id,slip.media])).rows).toEqual([{confirmed:true}]);
  });
});
