// Run: node --test tests/rules.test.js   (from the folder that contains index.html)
// Loads the <script id="core"> block from index.html, so it tests exactly what ships.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const html = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');
const core = /<script id="core">([\s\S]*?)<\/script>/.exec(html)[1];

function fresh(nowIso = '2026-12-17T03:00:00Z') { // 10:00 Bangkok
  const ctx = { Intl, Date, Math, JSON, Object, Array, String, Number, RegExp, Error, Set, console };
  ctx.globalThis = ctx;
  vm.createContext(ctx);
  vm.runInContext(core, ctx);
  const W = ctx.WAG;
  let now = new Date(nowIso);
  W.Clock.now = () => new Date(now.getTime());
  const mem = {};
  const storage = { getItem: k => (k in mem ? mem[k] : null), setItem: (k, v) => { mem[k] = String(v); } };
  const store = W.createDataStore(storage);
  store.ensureUsers();
  return { W, store, mem, setNow: iso => { now = new Date(iso); } };
}
const BD = { user_id: 'u_demo_bd_a', role: 'BD' };
const MKT = { user_id: 'u_demo_mkt', role: 'MKT' };
const CS = { user_id: 'u_demo_cs', role: 'CS' };

test('US-01: create with name + 1 contact -> status new_interest, listed', () => {
  const { store } = fresh();
  const a = store.createAccount({ full_name: 'ทดสอบ', line_id: 'abc' }, BD);
  assert.equal(a.status, 'new_interest');
  assert.ok(store.listAccounts().some(x => x.account_id === a.account_id));
  const acts = store.listActivities(a.account_id);
  assert.equal(acts[0].type, 'system');
});

test('BR-09: no phone/line/email -> cannot save', () => {
  const { store, W } = fresh();
  assert.throws(() => store.createAccount({ full_name: 'x' }, BD), e => e instanceof W.ValidationError && !!e.errors.contact);
  assert.throws(() => store.createAccount({ phone: '0812345678' }, BD), e => !!e.errors.full_name);
});

test('BR-10 + edge 3: duplicate phone across +66/0 formats warns; allowDuplicate overrides', () => {
  const { store, W } = fresh();
  store.createAccount({ full_name: 'A', phone: '081-234-5678' }, BD);
  assert.throws(() => store.createAccount({ full_name: 'B', phone: '+66 81 234 5678' }, BD), e => e instanceof W.DuplicateError);
  assert.ok(store.createAccount({ full_name: 'B', phone: '+66812345678' }, BD, { allowDuplicate: true }));
  assert.equal(W.Util.normalizePhone('0066812345678'), '0812345678');
  assert.equal(W.Util.normalizePhone('+66 0812345678'), '0812345678');
});

test('BR-10: deleted record is not a duplicate', () => {
  const { store } = fresh();
  const a = store.createAccount({ full_name: 'A', phone: '0812345678' }, BD);
  store.softDelete(a.account_id, BD);
  assert.ok(store.createAccount({ full_name: 'B', phone: '0812345678' }, BD));
});

test('BR-03 / US-04: overdue_first_contact only after 48h without first contact', () => {
  const { store, W, setNow } = fresh('2026-12-17T03:00:00Z');
  const a = store.createAccount({ full_name: 'A', phone: '0812345678', interested_at: '2026-12-15T02:00:00Z' }, BD); // 49h ago
  const codes = acc => W.Rules.flags(acc, W.Clock.now()).map(f => f.code);
  assert.ok(codes(store.getAccount(a.account_id)).includes('overdue_first_contact'));
  const b = store.createAccount({ full_name: 'B', phone: '0812345679', interested_at: '2026-12-15T04:00:00Z' }, BD); // 47h ago
  assert.ok(!codes(store.getAccount(b.account_id)).includes('overdue_first_contact'));
  assert.ok(codes(store.getAccount(b.account_id)).includes('first_contact_pending'));
  setNow('2026-12-17T05:00:01Z');
  assert.ok(codes(store.getAccount(b.account_id)).includes('overdue_first_contact'));
});

test('BR-04: leaving new_interest needs >=1 note and sets first_contacted_at; clears 48h flag', () => {
  const { store, W } = fresh();
  const a = store.createAccount({ full_name: 'A', phone: '0812345678', interested_at: '2026-12-10T00:00:00Z' }, BD);
  assert.throws(() => store.changeStatus(a.account_id, 'contacted', {}, BD), e => !!e.errors.note);
  const r = store.changeStatus(a.account_id, 'contacted', { note: 'โทรแล้ว' }, BD);
  assert.equal(r.status, 'contacted');
  assert.ok(r.first_contacted_at);
  assert.ok(!W.Rules.flags(r, W.Clock.now()).some(f => f.code === 'overdue_first_contact'));
});

test('BR-04: an existing bd_note satisfies the note requirement', () => {
  const { store } = fresh();
  const a = store.createAccount({ full_name: 'A', phone: '0812345678' }, BD);
  store.addEntry(a.account_id, 'โทรไม่ติด', BD);
  assert.equal(store.changeStatus(a.account_id, 'contacted', {}, BD).status, 'contacted');
});

test('US-03 / BR-12: status change logs from, to, who, when; backward allowed (edge 7)', () => {
  const { store } = fresh();
  const a = store.createAccount({ full_name: 'A', phone: '0812345678' }, BD);
  store.changeStatus(a.account_id, 'site_review', { note: 'x' }, BD);
  store.changeStatus(a.account_id, 'contacted', {}, BD);
  const sc = store.listActivities(a.account_id).filter(x => x.type === 'status_change');
  assert.equal(sc.length, 2);
  const back = sc.find(x => x.to_status === 'contacted');
  assert.equal(back.from_status, 'site_review');
  assert.equal(back.author_user_id, 'u_demo_bd_a');
  assert.equal(back.author_role, 'BD');
  assert.ok(back.created_at);
  assert.match(back.body, /ย้อน/);
});

test('BR-07: lost requires lost_reason', () => {
  const { store } = fresh();
  const a = store.createAccount({ full_name: 'A', phone: '0812345678' }, BD);
  store.addEntry(a.account_id, 'n', BD);
  assert.throws(() => store.changeStatus(a.account_id, 'lost', {}, BD), e => !!e.errors.lost_reason);
  assert.equal(store.changeStatus(a.account_id, 'lost', { lost_reason: 'งบไม่พอ' }, BD).lost_reason, 'งบไม่พอ');
});

test('BR-05 / BR-06 / edge 8: no follow-up, overdue, today; none for open/lost', () => {
  const { W } = fresh('2026-12-17T03:00:00Z');
  const now = W.Clock.now();
  const f = (status, next) => Array.from(W.Rules.flags({ status, next_followup_at: next, first_contacted_at: 'x', interested_at: '2026-12-01T00:00:00Z' }, now), x => x.code);
  assert.deepEqual(f('contacted', null), ['no_followup']);
  assert.deepEqual(f('contacted', '2026-12-16T23:00:00+07:00'), ['followup_overdue']);
  assert.deepEqual(f('contacted', '2026-12-17T00:30:00+07:00'), ['followup_today']); // earlier today, Bangkok
  assert.deepEqual(f('contacted', '2026-12-18T09:00:00+07:00'), []);
  assert.deepEqual(f('open', null), []);
  assert.deepEqual(f('lost', '2026-12-01T00:00:00+07:00'), []);
});

test('NFR-09: "today" uses Asia/Bangkok, not UTC', () => {
  const { W } = fresh('2026-12-17T18:30:00Z'); // 01:30 on 18 Dec in Bangkok
  const flags = W.Rules.flags({ status: 'contacted', first_contacted_at: 'x', next_followup_at: '2026-12-17T20:00:00+07:00' }, W.Clock.now());
  assert.deepEqual(Array.from(flags, x => x.code), ['followup_overdue']);
});

test('BR-01 / BR-02 / US-05: MKT/CS read + comment only', () => {
  const { store, W } = fresh();
  const a = store.createAccount({ full_name: 'A', phone: '0812345678' }, BD);
  for (const who of [MKT, CS]) {
    assert.throws(() => store.createAccount({ full_name: 'B', phone: '0812345670' }, who), W.PermissionError);
    assert.throws(() => store.updateAccount(a.account_id, { full_name: 'Z' }, who), W.PermissionError);
    assert.throws(() => store.changeStatus(a.account_id, 'contacted', { note: 'x' }, who), W.PermissionError);
    assert.throws(() => store.softDelete(a.account_id, who), W.PermissionError);
    assert.throws(() => store.addEntry(a.account_id, 'x', who, { next_followup_at: '2026-12-20T10:00:00+07:00' }), W.PermissionError);
    store.addEntry(a.account_id, `comment from ${who.role}`, who);
  }
  const c = store.listActivities(a.account_id).filter(x => x.type === 'dept_comment');
  assert.equal(c.length, 2);
  assert.deepEqual(c.map(x => x.author_role).sort(), ['CS', 'MKT']);
});

test('BR-08: soft delete keeps record + activity, restore works', () => {
  const { store } = fresh();
  const a = store.createAccount({ full_name: 'A', phone: '0812345678' }, BD);
  store.softDelete(a.account_id, BD);
  assert.ok(!store.listAccounts().some(x => x.account_id === a.account_id));
  assert.ok(store.listAccounts({ onlyDeleted: true }).some(x => x.account_id === a.account_id));
  store.restore(a.account_id, BD);
  assert.ok(store.listAccounts().some(x => x.account_id === a.account_id));
  const bodies = store.listActivities(a.account_id).map(x => x.body);
  assert.ok(bodies.some(b => /ลบ/.test(b)) && bodies.some(b => /กู้คืน/.test(b)));
});

test('BR-11: 13-digit national ID blocked in notes, comments, readiness_note, lost_reason', () => {
  const { store, W } = fresh();
  assert.throws(() => store.createAccount({ full_name: 'A', phone: '0812345678', readiness_note: 'บัตร 1103700123456' }, BD), e => !!e.errors.readiness_note);
  const a = store.createAccount({ full_name: 'A', phone: '0812345678' }, BD);
  assert.throws(() => store.addEntry(a.account_id, 'เลขบัตร 1-1037-00123-45-6', BD), e => !!e.errors.body);
  assert.throws(() => store.addEntry(a.account_id, '1103700123456', MKT), e => !!e.errors.body);
  assert.ok(!W.Util.containsNationalId('โทร 081-234-5678 หรือ 0812345678'));
});

test('BR-13: franchisee badge from signed onward', () => {
  const { W } = fresh();
  assert.equal(W.Rules.isFranchisee('proposal'), false);
  assert.equal(W.Rules.isFranchisee('signed'), true);
  assert.equal(W.Rules.isFranchisee('open'), true);
  assert.equal(W.Rules.isFranchisee('lost'), false);
});

test('Edit logs changed fields (BR-12) and does not touch status', () => {
  const { store } = fresh();
  const a = store.createAccount({ full_name: 'A', phone: '0812345678' }, BD);
  const u = store.updateAccount(a.account_id, { province: 'ชลบุรี', status: 'open' }, BD);
  assert.equal(u.province, 'ชลบุรี');
  assert.equal(u.status, 'new_interest');
  assert.ok(store.listActivities(a.account_id).some(x => /จังหวัด/.test(x.body)));
});

test('Export/Import JSON round trip + merge: newer updated_at wins (edge 2)', () => {
  const A = fresh('2026-12-17T03:00:00Z');
  const acc = A.store.createAccount({ full_name: 'A', phone: '0812345678' }, BD);
  const dump1 = JSON.parse(JSON.stringify(A.store.exportData()));
  const B = fresh('2026-12-17T03:00:00Z');
  let plan = B.store.planImportJSON(dump1);
  assert.equal(plan.add.length, 1);
  B.store.applyImport(plan, BD);
  assert.equal(B.store.getAccount(acc.account_id).full_name, 'A');
  // A edits later -> B imports -> updated
  A.setNow('2026-12-17T05:00:00Z');
  A.store.updateAccount(acc.account_id, { full_name: 'A2' }, BD);
  plan = B.store.planImportJSON(JSON.parse(JSON.stringify(A.store.exportData())));
  assert.equal(plan.update.length, 1);
  B.store.applyImport(plan, BD);
  assert.equal(B.store.getAccount(acc.account_id).full_name, 'A2');
  // older file -> skipped
  plan = B.store.planImportJSON(dump1);
  assert.equal(plan.skip.length, 1);
  assert.equal(plan.update.length, 0);
});

test('CSV export has BOM + field headers; CSV import reports bad rows and skips empty rows', () => {
  const { store } = fresh();
  store.createAccount({ full_name: 'A, "quoted"', phone: '0812345678' }, BD);
  const csv = store.accountsCSV();
  assert.equal(csv.charCodeAt(0), 0xFEFF);
  assert.ok(csv.slice(1).startsWith('account_id,full_name,phone'));
  const B = fresh();
  const plan = B.store.planImportCSV(csv);
  assert.equal(plan.add.length, 1);
  assert.equal(plan.add[0].full_name, 'A, "quoted"');
  const bad = B.store.planImportCSV('\uFEFFfull_name,phone,status\r\nดี,0811111111,\r\n,,\r\nไม่มีช่องทาง,,\r\nผิดสถานะ,0822222222,xyz\r\n');
  assert.equal(bad.add.length, 1);
  assert.equal(bad.skipped_empty, 1);
  assert.equal(bad.errors.length, 2);
});

test('Demo data is labelled and removable without touching real data', () => {
  const { store } = fresh();
  store.seedDemo();
  assert.ok(store.hasDemo());
  const real = store.createAccount({ full_name: 'จริง', phone: '0899999999' }, BD);
  store.clearDemo();
  assert.ok(!store.hasDemo());
  assert.ok(store.getAccount(real.account_id));
});

test('NFR-05: 500 records filter quickly', () => {
  const { store, W } = fresh();
  for (let i = 0; i < 500; i++) store.createAccount({ full_name: 'ลูกค้า ' + i, line_id: 'l' + i }, BD);
  const t0 = Date.now();
  const list = store.listAccounts();
  const hits = list.filter(a => a.full_name.includes('49')).map(a => W.Rules.flags(a));
  assert.ok(hits.length > 0);
  assert.ok(Date.now() - t0 < 500);
});

test('Corrupt storage is backed up, not overwritten silently', () => {
  const ctxStore = {};
  const { W } = fresh();
  const storage = { getItem: k => ctxStore[k] ?? null, setItem: (k, v) => { ctxStore[k] = v; } };
  ctxStore.wag_franchise_tracker_v1 = '{broken';
  const s = W.createDataStore(storage);
  assert.ok(s.recoveredFromCorrupt);
  assert.ok(Object.keys(ctxStore).some(k => k.startsWith('wag_franchise_tracker_v1_corrupt_')));
});

test('Dashboard Stats: counts per status, flags, 48h first-contact rate, owner filter', () => {
  const { store, W } = fresh('2026-12-17T03:00:00Z');
  const a = store.createAccount({ full_name: 'A', phone: '0811111111', interested_at: '2026-12-10T00:00:00Z' }, BD); // overdue 48h
  const b = store.createAccount({ full_name: 'B', phone: '0822222222', interested_at: '2026-12-17T00:00:00Z' }, BD); // pending
  store.changeStatus(b.account_id, 'contacted', { note: 'ok' }, BD); // contacted within 48h
  const c = store.createAccount({ full_name: 'C', phone: '0833333333' }, { user_id: 'u_demo_bd_b', role: 'BD' });
  store.softDelete(c.account_id, BD);
  const s = W.Stats.summarize(store.listAccounts({ includeDeleted: true }), W.Clock.now());
  assert.equal(s.total, 2); // deleted excluded
  assert.equal(s.byStatus.new_interest, 1);
  assert.equal(s.byStatus.contacted, 1);
  assert.equal(s.flagCounts.overdue_first_contact, 1);
  assert.equal(s.firstContact.onTime, 1);
  assert.equal(s.firstContact.late, 1);
  assert.equal(s.firstContact.rate, 0.5);
  assert.equal(W.Stats.summarize(store.listAccounts(), W.Clock.now(), { owner: 'u_demo_bd_b' }).total, 0);
  const rows = W.Stats.byOwner(store.listAccounts(), store.listUsers(), W.Clock.now());
  const mine = rows.find(r => r.user_id === 'u_demo_bd_a');
  assert.equal(mine.total, 2);
  assert.equal(mine.overdue, 1);
});
