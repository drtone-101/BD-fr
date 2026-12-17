// Server op runner: permissions + rules enforced server-side, using an in-memory "database".
const test = require('node:test');
const assert = require('node:assert/strict');
const { runOp, WAG } = require('../lib/server');

function fakeDb() {
  const db = { state: { schema_version: 1, users: WAG.Demo.users(), accounts: [], activities: [], meta: { first_used_at: null, last_export_at: null } }, saves: 0 };
  db.io = {
    loadState: async () => JSON.parse(JSON.stringify(db.state)),
    saveDiff: async (before, after) => { db.saves++; db.state = JSON.parse(JSON.stringify(after)); }
  };
  return db;
}
const BD = { user_id: 'u_demo_bd_a', role: 'BD' };
const MKT = { user_id: 'u_demo_mkt', role: 'MKT' };

test('BD creates; MKT cannot create/edit/move/delete but can comment', async () => {
  const db = fakeDb();
  const { result: a } = await runOp(BD, 'createAccount', [{ full_name: 'A', phone: '0811111111' }], db.io);
  assert.equal(a.status, 'new_interest');
  for (const [op, args] of [['createAccount', [{ full_name: 'B', phone: '0822222222' }]], ['updateAccount', [a.account_id, { full_name: 'Z' }]],
    ['changeStatus', [a.account_id, 'contacted', { note: 'x' }]], ['softDelete', [a.account_id]], ['seedDemo', []], ['importCSV', ['full_name,phone\nX,0833333333']]]) {
    await assert.rejects(runOp(MKT, op, args, db.io), e => e.status === 403, op);
  }
  await runOp(MKT, 'addEntry', [a.account_id, 'ขอข้อมูลเพิ่ม'], db.io);
  const c = db.state.activities.find(x => x.type === 'dept_comment');
  assert.equal(c.author_role, 'MKT');
  assert.equal(c.author_user_id, 'u_demo_mkt');
});

test('Rules return 422 / 409 and nothing is saved', async () => {
  const db = fakeDb();
  await assert.rejects(runOp(BD, 'createAccount', [{ full_name: 'A' }], db.io), e => e.status === 422 && !!e.body.errors.contact);
  await runOp(BD, 'createAccount', [{ full_name: 'A', phone: '0811111111' }], db.io);
  const saves = db.saves;
  await assert.rejects(runOp(BD, 'createAccount', [{ full_name: 'B', phone: '+66811111111' }], db.io), e => e.status === 409);
  assert.equal(db.saves, saves);
  await assert.rejects(runOp(BD, 'addEntry', [db.state.accounts[0].account_id, '1103700123456'], db.io), e => e.status === 422);
});

test('Unknown ops and client-supplied actor are ignored', async () => {
  const db = fakeDb();
  await assert.rejects(runOp(BD, 'exportData', [], db.io), e => e.status === 400);
  const { result } = await runOp(BD, 'createAccount', [{ full_name: 'A', line_id: 'x', owner_user_id: 'u_demo_bd_b' }, { allowDuplicate: true }], db.io);
  const log = db.state.activities.find(x => x.account_id === result.account_id);
  assert.equal(log.author_user_id, 'u_demo_bd_a');
});

test('BR-04 enforced server-side', async () => {
  const db = fakeDb();
  const { result: a } = await runOp(BD, 'createAccount', [{ full_name: 'A', phone: '0811111111' }], db.io);
  await assert.rejects(runOp(BD, 'changeStatus', [a.account_id, 'contacted', {}], db.io), e => e.status === 422 && !!e.body.errors.note);
});
