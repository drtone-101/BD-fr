// UI acceptance run in headless Chrome. Needs Playwright: NODE_PATH=$(npm root -g) node tests/e2e.js
// Saves screenshots to ./screenshots/
const { chromium } = require('playwright');
const path = require('node:path');
const fs = require('node:fs');
const assert = require('node:assert/strict');
const url = 'file://' + path.join(__dirname, '..', 'public', 'index.html');
const shots = path.join(__dirname, '..', 'screenshots');
fs.mkdirSync(shots, { recursive: true });

(async () => {
  const browser = await chromium.launch({ executablePath: process.env.CHROME || '/usr/bin/google-chrome', args: ['--no-sandbox'] });
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, timezoneId: 'Asia/Bangkok', locale: 'th-TH' });
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  page.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });
  page.on('request', r => { if (!r.url().startsWith('file:') && !r.url().startsWith('data:') && !r.url().startsWith('blob:')) errors.push('external request: ' + r.url()); });
  const shot = async (name, opts = {}) => { await page.evaluate(() => { document.getElementById('toasts').innerHTML = ''; }); await page.screenshot({ path: path.join(shots, name), ...opts }); };
  const t0 = Date.now();
  await page.goto(url);
  await page.waitForSelector('[data-testid=row]');
  console.log('load+render ms', Date.now() - t0);
  await shot('01-list.png');

  // US-04: 48h flag + filter
  assert.ok(await page.locator('[data-flag=overdue_first_contact]').count() >= 1);
  await page.selectOption('#f-flag', 'overdue_first_contact');
  const n48 = await page.locator('[data-testid=row]').count();
  assert.equal(n48, 1);
  await page.click('[data-action=reset-filters]');

  // US-02: search by phone in +66 format, by province
  const s0 = Date.now();
  await page.fill('#q', '+66 81 000 0004');
  assert.equal(await page.locator('[data-testid=row]').count(), 1);
  await page.fill('#q', 'เชียงใหม่');
  assert.equal(await page.locator('[data-testid=row]').count(), 1);
  console.log('search ms', Date.now() - s0);
  await page.fill('#q', '');

  // US-01: add + validation + duplicate
  await page.click('[data-testid=add-account]');
  await page.fill('#f-full_name', 'คุณทดสอบ ระบบ');
  await page.click('button[type=submit]');
  assert.ok(await page.locator('.err-summary').isVisible());
  await shot('02-form-validation.png');
  await page.fill('#f-phone', '0810000001'); // duplicate of demo_01
  await page.click('button[type=submit]');
  await page.waitForSelector('.modal');
  await shot('03-duplicate-phone.png');
  await page.click('.modal >> text=ยกเลิก');
  await page.fill('#f-phone', '089-555-1234');
  await page.fill('#f-province', 'ชลบุรี');
  await page.click('button[type=submit]');
  await page.waitForSelector('.detail-head');
  assert.ok((await page.textContent('.detail-head')).includes('สนใจใหม่'));

  // BR-04 via UI: move to contacted requires note
  await page.click('button[data-move=contacted]');
  await page.click('.modal >> text=ยืนยันย้ายสถานะ');
  assert.ok((await page.textContent('[data-err=note]')).length > 0);
  await shot('04-status-needs-note.png');
  await page.fill('#m-note', 'โทรคุยแล้ว สนใจแบบ Bay นัดคุยต่อพรุ่งนี้');
  await page.fill('#m-follow', '2026-12-18T10:00');
  await page.click('.modal >> text=ยืนยันย้ายสถานะ');
  await page.waitForSelector('.modal', { state: 'detached' });
  assert.ok((await page.textContent('.timeline')).includes('ติดต่อแล้ว'));

  // BR-11 in note
  await page.fill('#entry-body', 'เลขบัตร 1103700123456');
  await page.click('[data-action=save-entry]');
  assert.ok((await page.textContent('#entry-err')).includes('บัตรประชาชน'));
  await page.fill('#entry-body', '');

  // detail with rich demo data
  await page.goto(url + '#/account/demo_04');
  await page.waitForSelector('.stepper');
  await shot('05-detail-bd.png', { fullPage: true });

  // US-05: MKT read-only + comment
  await page.click('.role-seg button[data-role=MKT]');
  await page.goto(url + '#/account/demo_07');
  await page.waitForSelector('.readonly-note');
  assert.equal(await page.locator('button[data-move]').count(), 0);
  assert.equal(await page.locator('a[href^="#/edit"]').count(), 0);
  assert.equal(await page.locator('[data-action=delete]').count(), 0);
  assert.equal(await page.locator('#entry-followup').count(), 0);
  await page.fill('#entry-body', 'MKT: ขอรูปหน้าร้านสำหรับโพสต์เปิดสาขา');
  await page.click('[data-action=save-entry]');
  await page.waitForSelector('li[data-type=dept_comment] >> text=ขอรูปหน้าร้าน');
  await shot('06-detail-mkt-readonly.png', { fullPage: true });
  await page.goto(url + '#/list');
  await page.waitForSelector('[data-testid=row]');
  assert.equal(await page.locator('[data-testid=add-account]').count(), 0);
  await page.goto(url + '#/new');
  await page.waitForSelector('[data-testid=row]'); // redirected to list
  await page.click('.role-seg button[data-role=BD]');

  // Data page
  await page.goto(url + '#/data');
  await page.waitForSelector('text=ส่งออก (Export)');
  const csvPath = path.join(shots, 'sample-import.csv');
  fs.writeFileSync(csvPath, '\uFEFFfull_name,phone,province,status\r\nคุณนำเข้า หนึ่ง,0861112222,ตรัง,\r\n,,,\r\nไม่มีช่องทาง,,ตาก,\r\n');
  await page.setInputFiles('#import-file', csvPath);
  await page.waitForSelector('.import-summary');
  await shot('07-import-preview.png', { fullPage: true });
  fs.unlinkSync(csvPath);

  // Dashboard (CS role: read-only view works for everyone)
  await page.click('.role-seg button[data-role=CS]');
  await page.goto(url + '#/dashboard');
  await page.waitForSelector('.bars');
  assert.equal(await page.locator('.bar-row').count(), 8);
  await page.hover('.bar-row >> nth=0');
  await shot('09-dashboard.png', { fullPage: true });
  await page.click('.tile.tone-danger >> nth=0'); // 48h overdue tile -> filtered list
  await page.waitForSelector('[data-testid=row]');
  assert.equal(await page.locator('[data-testid=row]').count(), 1);
  assert.equal(await page.inputValue('#f-flag'), 'overdue_first_contact');

  // MKT list view screenshot
  await page.click('.role-seg button[data-role=CS]');
  await page.goto(url + '#/list');
  await page.waitForSelector('[data-testid=row]');
  await shot('08-list-cs.png');

  assert.deepEqual(errors, []);
  console.log('E2E OK');
  await browser.close();
})().catch(e => { console.error(e); process.exit(1); });
