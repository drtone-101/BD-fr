/* ===== WAG Franchise Tracker — UI layer. Talks to data only through `store` (DataStore). ===== */
(function () {
  'use strict';
  const { ENUMS, LABELS, Util, Rules, Stats, createDataStore, ValidationError, PermissionError, DuplicateError } = window.WAG;

  const PREFS_KEY = 'wag_franchise_tracker_ui';
  const PROVINCES = ['กรุงเทพมหานคร','กระบี่','กาญจนบุรี','กาฬสินธุ์','กำแพงเพชร','ขอนแก่น','จันทบุรี','ฉะเชิงเทรา','ชลบุรี','ชัยนาท','ชัยภูมิ','ชุมพร','เชียงราย','เชียงใหม่','ตรัง','ตราด','ตาก','นครนายก','นครปฐม','นครพนม','นครราชสีมา','นครศรีธรรมราช','นครสวรรค์','นนทบุรี','นราธิวาส','น่าน','บึงกาฬ','บุรีรัมย์','ปทุมธานี','ประจวบคีรีขันธ์','ปราจีนบุรี','ปัตตานี','พระนครศรีอยุธยา','พะเยา','พังงา','พัทลุง','พิจิตร','พิษณุโลก','เพชรบุรี','เพชรบูรณ์','แพร่','ภูเก็ต','มหาสารคาม','มุกดาหาร','แม่ฮ่องสอน','ยโสธร','ยะลา','ร้อยเอ็ด','ระนอง','ระยอง','ราชบุรี','ลพบุรี','ลำปาง','ลำพูน','เลย','ศรีสะเกษ','สกลนคร','สงขลา','สตูล','สมุทรปราการ','สมุทรสงคราม','สมุทรสาคร','สระแก้ว','สระบุรี','สิงห์บุรี','สุโขทัย','สุพรรณบุรี','สุราษฎร์ธานี','สุรินทร์','หนองคาย','หนองบัวลำภู','อ่างทอง','อำนาจเจริญ','อุดรธานี','อุตรดิตถ์','อุทัยธานี','อุบลราชธานี'];
  const SOURCES = ['Facebook', 'เว็บไซต์', 'LINE OA', 'งานแฟร์แฟรนไชส์', 'แนะนำต่อ', 'Walk-in', 'โทรเข้า', 'Lark (ข้อมูลเดิม)'];

  /* ---------- data mode: local (file://, localStorage) or server (Vercel API + Neon Auth) ---------- */
  let REMOTE = false;
  let store = null;
  let me = null; // server mode: { user_id, role, display_name, email }
  const memState = {};
  const memStorage = { getItem: k => (k in memState ? memState[k] : null), setItem: (k, v) => { memState[k] = String(v); } };
  function setRemoteState(state) {
    memState.wag_remote = JSON.stringify(state);
    store = createDataStore(memStorage, { key: 'wag_remote' });
    lastSync = Date.now();
  }
  let lastSync = 0;

  /* ---------- auth (Neon Auth via same-origin proxy at /api/auth) ---------- */
  const Auth = {
    jwt: null, exp: 0,
    async req(path, body) {
      const r = await fetch('/api/auth' + path, {
        method: body ? 'POST' : 'GET', credentials: 'same-origin',
        headers: body ? { 'content-type': 'application/json' } : {}, body: body ? JSON.stringify(body) : undefined
      });
      let data = null; try { data = await r.json(); } catch { /* empty */ }
      return { ok: r.ok, status: r.status, data, headers: r.headers };
    },
    async token() {
      if (Auth.jwt && Date.now() < Auth.exp - 60000) return Auth.jwt;
      const r = await Auth.req('/get-session');
      const jwt = r.headers.get('set-auth-jwt');
      if (!r.ok || !r.data || !jwt) { Auth.jwt = null; return null; }
      Auth.jwt = jwt;
      try { Auth.exp = JSON.parse(atob(jwt.split('.')[1].replace(/-/g, '+').replace(/_/g, '/'))).exp * 1000; } catch { Auth.exp = Date.now() + 5 * 60000; }
      return jwt;
    },
    async signOut() { await Auth.req('/sign-out', {}); Auth.jwt = null; me = null; location.hash = '#/list'; boot(); }
  };
  async function api(path, body) {
    const t = await Auth.token();
    if (!t) { me = null; renderLogin(); throw new Error('signed_out'); }
    const r = await fetch(path, { method: body ? 'POST' : 'GET', headers: Object.assign({ authorization: 'Bearer ' + t }, body ? { 'content-type': 'application/json' } : {}), body: body ? JSON.stringify(body) : undefined });
    let data = {}; try { data = await r.json(); } catch { /* empty */ }
    if (r.ok) return data;
    if (r.status === 422) throw new ValidationError(data.errors || {});
    if (r.status === 409 && data.existing) throw new DuplicateError(data.existing);
    if (r.status === 403 && data.error === 'forbidden') throw new PermissionError(data.action || 'op');
    if (r.status === 401 || (r.status === 403 && data.error === 'no_role')) {
      const e = new Error(data.error || 'unauthenticated'); e.auth = data; throw e;
    }
    throw new Error(data.message || data.error || ('HTTP ' + r.status));
  }
  async function syncState() {
    const r = await api('/api/state');
    me = r.user; prefs.role = me.role; prefs.user_id = me.user_id;
    setRemoteState(r.state);
  }

  /* All writes go through mutate(): local mode calls the DataStore, server mode calls /api/op (server re-checks role + rules). */
  const LOCAL_OPS = {
    createAccount: (i, o) => store.createAccount(i, actor(), o),
    updateAccount: (id, p, o) => store.updateAccount(id, p, actor(), o),
    changeStatus: (id, to, o) => store.changeStatus(id, to, o, actor()),
    addEntry: (id, b, o) => store.addEntry(id, b, actor(), o),
    softDelete: id => store.softDelete(id, actor()),
    restore: id => store.restore(id, actor()),
    markExported: () => store.markExported(),
    seedDemo: () => store.seedDemo(),
    clearDemo: () => store.clearDemo(),
    importJSON: obj => store.applyImport(store.planImportJSON(obj), actor()),
    importCSV: text => store.applyImport(store.planImportCSV(text), actor())
  };
  async function mutate(op, ...args) {
    if (!REMOTE) return LOCAL_OPS[op](...args);
    const r = await api('/api/op', { op, args });
    setRemoteState(r.state);
    return r.result;
  }

  /* ---------- UI state ---------- */
  const prefs = loadPrefs();
  const ui = {
    filters: { q: '', status: '', owner: '', flag: '', kind: '' },
    importPlan: null, importFileName: '', dashOwner: ''
  };
  function loadPrefs() {
    try { return Object.assign({ role: 'BD', user_id: null }, JSON.parse(localStorage.getItem(PREFS_KEY) || '{}')); }
    catch { return { role: 'BD', user_id: null }; }
  }
  function savePrefs() { localStorage.setItem(PREFS_KEY, JSON.stringify(prefs)); }
  function actor() {
    if (REMOTE && me) return { user_id: me.user_id, role: me.role, display_name: me.display_name };
    let users = store.listUsers(prefs.role);
    let u = users.find(x => x.user_id === prefs.user_id) || users[0];
    if (!u) u = { user_id: null, display_name: prefs.role, role: prefs.role };
    return { user_id: u.user_id, role: prefs.role, display_name: u.display_name };
  }
  const isBD = () => prefs.role === 'BD';

  /* ---------- helpers ---------- */
  const $ = (s, el = document) => el.querySelector(s);
  const $$ = (s, el = document) => Array.from(el.querySelectorAll(s));
  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  }
  const thDT = new Intl.DateTimeFormat('th-TH', { timeZone: 'Asia/Bangkok', day: 'numeric', month: 'short', year: '2-digit', hour: '2-digit', minute: '2-digit' });
  const thD = new Intl.DateTimeFormat('th-TH', { timeZone: 'Asia/Bangkok', day: 'numeric', month: 'short', year: '2-digit' });
  const fmtDT = iso => (Util.isValidDate(iso) ? thDT.format(new Date(iso)) : '-');
  const fmtD = iso => (Util.isValidDate(iso) ? thD.format(new Date(iso)) : '-');
  const userName = id => { const u = id && store.getUser(id); return u ? u.display_name : (id ? id : '—'); };
  const statusPill = s => `<span class="pill st-${esc(s)}">${esc(LABELS.status[s] || s)}</span>`;
  const kindBadge = s => Rules.isFranchisee(s) ? '<span class="badge franchisee">แฟรนไชซี</span>' : '<span class="badge lead">Lead</span>';
  const demoBadge = id => store.isDemoId(id) ? '<span class="badge demo" title="ข้อมูลตัวอย่าง">DEMO</span>' : '';
  const flagsHtml = flags => flags.length ? `<div class="flags">${flags.map(f => `<span class="flag ${f.level}" data-flag="${f.code}">${esc(f.label)}</span>`).join('')}</div>` : '<span class="muted small">—</span>';
  const opt = (v, label, sel) => `<option value="${esc(v)}"${String(sel) === String(v) ? ' selected' : ''}>${esc(label)}</option>`;

  function toast(msg, kind = '') {
    const wrap = $('#toasts');
    const t = document.createElement('div');
    t.className = 'toast ' + kind; t.setAttribute('role', 'status'); t.textContent = msg;
    wrap.appendChild(t);
    setTimeout(() => t.remove(), 3200);
  }

  /* ---------- modal ---------- */
  function openModal({ title, body, actions }) {
    closeModal();
    const root = $('#modal-root');
    const prevFocus = document.activeElement;
    root.innerHTML = `<div class="modal-backdrop"><div class="modal" role="dialog" aria-modal="true" aria-labelledby="modal-title">
      <header><h2 id="modal-title">${esc(title)}</h2></header><div class="body">${body}</div>
      <footer>${actions.map((a, i) => `<button type="button" class="btn ${a.kind || ''}" data-mi="${i}">${esc(a.label)}</button>`).join('')}</footer></div></div>`;
    const m = $('.modal', root);
    m.addEventListener('click', e => {
      const b = e.target.closest('[data-mi]');
      if (b) actions[+b.dataset.mi].onClick(m);
    });
    $('.modal-backdrop', root).addEventListener('mousedown', e => { if (e.target.classList.contains('modal-backdrop')) closeModal(); });
    root._prevFocus = prevFocus;
    const first = $('textarea, input, select', m) || $('footer .btn', m);
    if (first) first.focus();
    return m;
  }
  function closeModal() {
    const root = $('#modal-root');
    if (!root.innerHTML) return;
    root.innerHTML = '';
    if (root._prevFocus && root._prevFocus.focus) root._prevFocus.focus();
  }

  /* ---------- routing ---------- */
  function parseRoute() {
    const h = location.hash.replace(/^#\/?/, '');
    const [name, id] = h.split('/');
    return { name: name || 'list', id: id ? decodeURIComponent(id) : null };
  }
  function go(path) { location.hash = '#/' + path; }
  window.addEventListener('hashchange', render);

  /* ---------- chrome (top bar + banners) ---------- */
  function renderChrome(route) {
    $$('.nav a').forEach(a => a.setAttribute('aria-current', a.dataset.route === (route.name === 'account' || route.name === 'new' || route.name === 'edit' ? 'list' : route.name) ? 'page' : 'false'));
    $('#nav-trash').hidden = !isBD();
    $('.role-seg').hidden = REMOTE; $('#user-select').hidden = REMOTE; $('#role-label').hidden = REMOTE;
    $('#me-box').hidden = !REMOTE;
    if (REMOTE && me) $('#me-name').textContent = `${me.display_name} · ${me.role}${me.is_head ? ' (หัวหน้า)' : ''}`;
    $('#nav-users').hidden = !(REMOTE && me && me.is_head);
    $('#secnote-local').hidden = REMOTE; $('#secnote-server').hidden = !REMOTE;
    $$('.role-seg button').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.role === prefs.role)));
    const users = store.listUsers(prefs.role);
    const a = actor();
    $('#user-select').innerHTML = users.map(u => opt(u.user_id, u.display_name + (u.is_head ? ' · หัวหน้า' : ''), a.user_id)).join('');

    const banners = [];
    if (store.recoveredFromCorrupt) banners.push(`<div class="banner danger"><span class="grow">อ่านข้อมูลเดิมในเบราว์เซอร์ไม่ได้ ระบบเก็บสำเนาไว้แยกแล้วและเริ่มใหม่ กรุณาแจ้งผู้ดูแลก่อนลบข้อมูลใดๆ</span></div>`);
    if (store.hasDemo()) {
      banners.push(`<div class="banner demo" role="note"><strong>ข้อมูลตัวอย่าง (DEMO)</strong><span class="grow">รายการที่มีป้าย DEMO เป็นข้อมูลสมมติไว้ทดลองใช้เท่านั้น ไม่ใช่ลูกค้าจริง</span>
        ${isBD() ? '<button class="btn sm dark" data-action="clear-demo">ล้างข้อมูลตัวอย่าง</button>' : ''}</div>`);
    }
    if (!REMOTE && store.hasRealData() && Rules.exportOverdue(store.meta())) {
      banners.push(`<div class="banner warn"><span class="grow">ยังไม่ได้ Export สำรองข้อมูลเกิน 7 วัน ข้อมูลอยู่ในเบราว์เซอร์นี้เท่านั้น ถ้าล้าง cache ข้อมูลจะหาย</span><a class="btn sm" href="#/data">ไป Export</a></div>`);
    }
    $('#banners').innerHTML = banners.join('');
  }

  /* ---------- LIST ---------- */
  function flagMatch(acc, flag, flags) {
    if (!flag) return true;
    if (flag === 'any_overdue') return flags.some(f => f.code === 'overdue_first_contact' || f.code === 'followup_overdue');
    return flags.some(f => f.code === flag);
  }
  function filterAccounts(list) {
    const f = ui.filters;
    const q = f.q.trim().toLowerCase();
    const qPhone = Util.normalizePhone(q);
    const now = new Date();
    return list.map(a => ({ a, flags: Rules.flags(a, now) })).filter(({ a, flags }) => {
      if (f.status && a.status !== f.status) return false;
      if (f.owner === '__none' ? a.owner_user_id : (f.owner && a.owner_user_id !== f.owner)) return false;
      if (f.kind === 'lead' && Rules.isFranchisee(a.status)) return false;
      if (f.kind === 'franchisee' && !Rules.isFranchisee(a.status)) return false;
      if (!flagMatch(a, f.flag, flags)) return false;
      if (q) {
        const hay = [a.full_name, a.line_id, a.email, a.province, a.phone].map(x => String(x || '').toLowerCase());
        const hit = hay.some(h => h.includes(q)) || (qPhone.length >= 3 && Util.normalizePhone(a.phone).includes(qPhone));
        if (!hit) return false;
      }
      return true;
    });
  }
  const SEV = { danger: 0, warn: 1, info: 2, muted: 3 };
  function sortRows(rows) {
    const sev = r => r.flags.length ? Math.min(...r.flags.map(f => SEV[f.level])) : 9;
    return rows.sort((x, y) => sev(x) - sev(y)
      || String(x.a.next_followup_at || '9999').localeCompare(String(y.a.next_followup_at || '9999'))
      || String(y.a.updated_at).localeCompare(String(x.a.updated_at)));
  }

  function renderList() {
    const all = store.listAccounts();
    const app = $('#app');
    if (!all.length) {
      app.innerHTML = `<div class="page-head"><h1>ลูกค้าแฟรนไชส์</h1></div>${pdpaNotice()}
        <div class="card empty"><div class="big">ยังไม่มีลูกค้า</div>
        <div class="muted">เริ่มจากเพิ่มลูกค้ารายแรก หรือนำเข้าไฟล์ JSON/CSV ที่ Export ไว้</div>
        ${isBD() ? `<div class="actions"><a class="btn primary" href="#/new">+ เพิ่มลูกค้า</a><a class="btn" href="#/data">นำเข้าไฟล์ (Import)</a><button class="btn ghost" data-action="load-demo">โหลดข้อมูลตัวอย่าง</button></div>` : '<div class="muted small" style="margin-top:8px">รอทีม BD เพิ่มข้อมูล</div>'}</div>`;
      return;
    }
    const counts = {}; for (const s of ENUMS.status) counts[s] = 0;
    all.forEach(a => { counts[a.status] = (counts[a.status] || 0) + 1; });
    const f = ui.filters;
    const owners = store.listUsers('BD');
    app.innerHTML = `
      <div class="page-head"><h1>ลูกค้าแฟรนไชส์</h1><span class="muted">${all.length} ราย</span><span class="grow"></span>
        ${isBD() ? '<a class="btn primary" href="#/new" data-testid="add-account">+ เพิ่มลูกค้า</a>' : ''}</div>
      ${pdpaNotice()}
      <div class="stage-chips" role="group" aria-label="กรองตามขั้น pipeline">
        <button class="chip" data-stage="" aria-pressed="${!f.status}">ทั้งหมด <span class="n">${all.length}</span></button>
        ${ENUMS.status.map((s, i) => `${i > 0 && s !== 'lost' ? '<span class="arrow" aria-hidden="true">›</span>' : ''}<button class="chip" data-stage="${s}" aria-pressed="${f.status === s}">${i < 7 ? (i + 1) + '. ' : ''}${esc(LABELS.status[s])} <span class="n">${counts[s]}</span></button>`).join('')}
      </div>
      <div class="filters">
        <div class="search-wrap"><span class="ico" aria-hidden="true">⌕</span>
          <label class="sr-only" for="q">ค้นหา</label>
          <input id="q" type="search" placeholder="ค้นหา ชื่อ / เบอร์ / LINE / Email / จังหวัด   (กด / เพื่อค้นหา)" value="${esc(f.q)}" autocomplete="off"></div>
        <label class="sr-only" for="f-owner">ผู้รับผิดชอบ</label>
        <select id="f-owner">${opt('', 'ผู้รับผิดชอบ: ทั้งหมด', f.owner)}${owners.map(u => opt(u.user_id, u.display_name, f.owner)).join('')}${opt('__none', 'ยังไม่มีผู้รับผิดชอบ', f.owner)}</select>
        <label class="sr-only" for="f-flag">ธงเตือน</label>
        <select id="f-flag">${opt('', 'ธงเตือน: ทั้งหมด', f.flag)}${opt('overdue_first_contact', 'เฉพาะเกินกำหนด (เกิน 48 ชม.)', f.flag)}${opt('followup_overdue', 'นัดเลยกำหนด', f.flag)}${opt('followup_today', 'นัดวันนี้', f.flag)}${opt('no_followup', 'ไม่มีนัดครั้งต่อไป', f.flag)}${opt('any_overdue', 'เกินกำหนดทุกแบบ (48 ชม. + นัดเลย)', f.flag)}</select>
        <label class="sr-only" for="f-kind">ประเภท</label>
        <select id="f-kind">${opt('', 'ประเภท: ทั้งหมด', f.kind)}${opt('lead', 'Lead', f.kind)}${opt('franchisee', 'แฟรนไชซี', f.kind)}</select>
        <button class="btn" data-action="reset-filters">ล้างตัวกรอง</button>
      </div>
      <div id="results"></div>`;
    renderResults();
  }
  function pdpaNotice() {
    return `<div class="banner pdpa">🔒 <span class="grow"><b>PDPA:</b> เก็บเฉพาะข้อมูลที่จำเป็น (ชื่อ เบอร์ LINE Email) เพื่อติดตามการขายแฟรนไชส์เท่านั้น <b>ห้ามเก็บเลขบัตรประชาชนหรือสำเนาบัตร</b> ในทุกช่อง</span></div>`;
  }
  function renderResults() {
    const rows = sortRows(filterAccounts(store.listAccounts()));
    const el = $('#results');
    if (!el) return;
    if (!rows.length) {
      el.innerHTML = `<div class="card empty"><div class="big">ไม่พบรายการที่ตรงกับเงื่อนไข</div><div class="actions"><button class="btn" data-action="reset-filters">ล้างตัวกรอง</button></div></div>`;
      return;
    }
    el.innerHTML = `<div class="result-meta" aria-live="polite">แสดง ${rows.length} รายการ · เรียงจากธงเร่งด่วนก่อน แล้วตามวันนัด</div>
      <div class="card"><table class="list"><thead><tr>
        <th>ชื่อลูกค้า</th><th>ติดต่อ</th><th>จังหวัด</th><th>สถานะ</th><th>ผู้รับผิดชอบ</th><th>นัดครั้งต่อไป</th><th>ธงเตือน</th>
      </tr></thead><tbody>
      ${rows.map(({ a, flags }) => `<tr tabindex="0" data-open="${esc(a.account_id)}" data-testid="row">
        <td class="name-cell"><div class="nm">${esc(a.full_name)}${kindBadge(a.status)}${demoBadge(a.account_id)}</div><div class="sub">${esc(a.source || '')}${a.source ? ' · ' : ''}สนใจเมื่อ ${fmtD(a.interested_at)}</div></td>
        <td>${a.phone ? `<div>${esc(a.phone)}</div>` : ''}${a.line_id ? `<div class="small muted">LINE: ${esc(a.line_id)}</div>` : ''}${!a.phone && !a.line_id && a.email ? `<div class="small">${esc(a.email)}</div>` : ''}</td>
        <td>${esc(a.province || '-')}</td>
        <td>${statusPill(a.status)}</td>
        <td>${esc(userName(a.owner_user_id))}</td>
        <td>${Rules.needsFollowup(a.status) ? fmtDT(a.next_followup_at) : '<span class="muted small">—</span>'}</td>
        <td>${flagsHtml(flags)}</td></tr>`).join('')}
      </tbody></table></div>`;
  }

  /* ---------- DETAIL ---------- */
  function renderDetail(id) {
    const a = store.getAccount(id);
    const app = $('#app');
    if (!a) { app.innerHTML = `<a class="back" href="#/list">← กลับไปรายการ</a><div class="card empty"><div class="big">ไม่พบลูกค้ารายนี้</div></div>`; return; }
    if (a.is_deleted && !isBD()) { app.innerHTML = `<a class="back" href="#/list">← กลับไปรายการ</a><div class="card empty"><div class="big">รายการนี้ถูกลบแล้ว</div></div>`; return; }
    const flags = Rules.flags(a);
    const acts = store.listActivities(id);
    const bd = isBD() && !a.is_deleted;
    const ci = Rules.pipelineIndex(a.status);
    const lost = a.status === 'lost';

    const stepper = `<div class="stepper${lost ? ' lost' : ''}">${ENUMS.pipeline.map((s, i) => {
      const cls = !lost && i < ci ? 'done' : (!lost && i === ci ? 'current' : '');
      const inner = `<span class="dot">${!lost && i < ci ? '✓' : i + 1}</span><span>${esc(LABELS.status[s])}</span>`;
      return bd && s !== a.status
        ? `<button type="button" class="step clickable ${cls}" data-move="${s}" title="ย้ายไป: ${esc(LABELS.status[s])}">${inner}</button>`
        : `<div class="step ${cls}"${s === a.status ? ' aria-current="step"' : ''}>${inner}</div>`;
    }).join('')}</div>
    <div class="stepper-foot">${lost ? `<span><b>ไม่ไปต่อ</b> · เหตุผล: ${esc(a.lost_reason || '-')}</span>` : `<span class="muted">${bd ? 'คลิกที่ขั้นเพื่อย้ายสถานะ (ไปหน้าหรือถอยหลังได้ ระบบบันทึกทุกครั้ง)' : 'สถานะปัจจุบัน: ' + esc(LABELS.status[a.status])}</span>`}
      ${bd ? (lost ? '' : `<button class="btn sm danger" data-move="lost">ย้ายเป็น "ไม่ไปต่อ"</button>`) : ''}</div>`;

    const info = [
      ['phone', a.phone], ['line_id', a.line_id], ['email', a.email], ['source', a.source],
      ['interested_at', fmtDT(a.interested_at)], ['province', a.province],
      ['site_model', LABELS.site_model[a.site_model]], ['has_site', LABELS.has_site[a.has_site]], ['budget_range', LABELS.budget_range[a.budget_range]],
      ['readiness_note', a.readiness_note], ['owner_user_id', userName(a.owner_user_id)],
      ['next_followup_at', Rules.needsFollowup(a.status) ? fmtDT(a.next_followup_at) : 'ไม่ต้องนัด (สถานะนี้)'],
      ['first_contacted_at', fmtDT(a.first_contacted_at)], ['created_at', fmtDT(a.created_at)], ['updated_at', fmtDT(a.updated_at)]
    ].map(([k, v]) => `<dt>${esc(LABELS.field[k])}</dt><dd data-field="${k}">${v ? esc(v) : '<span class="muted">-</span>'}</dd>`).join('');

    const composer = a.is_deleted ? '' : (bd
      ? `<div class="card pad composer" id="composer"><h2>บันทึกการคุย / ตั้งนัดครั้งต่อไป</h2>
          <label class="sr-only" for="entry-body">บันทึกการคุย</label>
          <textarea id="entry-body" placeholder="คุยอะไรไปบ้าง ลูกค้าตอบว่าอย่างไร ขั้นต่อไปคืออะไร"></textarea>
          <div class="row"><label>นัดครั้งต่อไป<input type="datetime-local" id="entry-followup" value="${esc(Util.toBkkInput(a.next_followup_at))}"></label>
            <span style="flex:1"></span><button class="btn primary" data-action="save-entry">บันทึก</button></div>
          <div class="err" id="entry-err" role="alert"></div></div>`
      : `<div class="card pad composer" id="composer"><h2>เพิ่มคอมเมนต์ (${esc(prefs.role)})</h2>
          <label class="sr-only" for="entry-body">คอมเมนต์</label>
          <textarea id="entry-body" placeholder="สอบถามหรือแจ้งข้อมูลถึงทีม BD"></textarea>
          <div class="row"><span style="flex:1"></span><button class="btn primary" data-action="save-entry">เพิ่มคอมเมนต์</button></div>
          <div class="err" id="entry-err" role="alert"></div></div>`);

    app.innerHTML = `<a class="back" href="#/list">← กลับไปรายการ</a>
      ${a.is_deleted ? `<div class="banner danger"><span class="grow">รายการนี้อยู่ในถังขยะ</span>${isBD() ? '<button class="btn sm" data-action="restore">กู้คืน</button>' : ''}</div>` : ''}
      <div class="detail-head"><div class="grow"><h1>${esc(a.full_name)}${kindBadge(a.status)}${demoBadge(a.account_id)}</h1>
        <div class="meta">${statusPill(a.status)}${flags.length ? flagsHtml(flags) : ""}</div></div>
        ${bd ? `<a class="btn" href="#/edit/${encodeURIComponent(id)}">แก้ไขข้อมูล</a><button class="btn danger" data-action="delete">ลบ</button>` : ''}</div>
      <div class="card pad" style="margin-bottom:16px"><h2>Pipeline</h2>${stepper}</div>
      <div class="detail-grid">
        <div class="card pad"><h2>ข้อมูลลูกค้า</h2>${!isBD() ? '<div class="readonly-note">โหมดดูอย่างเดียว (' + esc(prefs.role) + ') แก้ไขข้อมูลไม่ได้ เพิ่มได้เฉพาะคอมเมนต์</div>' : ''}<dl class="info">${info}</dl></div>
        <div style="display:flex;flex-direction:column;gap:16px">${composer}
          <div class="card pad"><h2>ไทม์ไลน์ (${acts.length})</h2><ul class="timeline">${acts.map(timelineItem).join('') || '<li class="muted">ยังไม่มีกิจกรรม</li>'}</ul></div></div>
      </div>`;
    app.dataset.accountId = id;
  }
  function timelineItem(x) {
    const ico = { bd_note: '✎', dept_comment: '💬', status_change: '➜', system: '•' }[x.type] || '•';
    let body = '';
    if (x.type === 'status_change') body = `${esc(LABELS.status[x.from_status] || '-')} → <b>${esc(LABELS.status[x.to_status] || '-')}</b>${x.body ? ' · ' + esc(x.body) : ''}`;
    else body = esc(x.body);
    return `<li data-type="${x.type}"><span class="tl-ico tl-${x.type}" aria-hidden="true">${ico}</span><div>
      <div class="tl-head"><b>${esc(LABELS.activity_type[x.type])}</b> · ${esc(userName(x.author_user_id))} (${esc(x.author_role || '-')}) · ${fmtDT(x.created_at)}</div>
      <div class="tl-body">${body}</div></div></li>`;
  }

  function openStatusModal(id, to) {
    const a = store.getAccount(id);
    const needNote = a.status === 'new_interest' && !store.hasBdNote(id);
    const fi = Rules.pipelineIndex(a.status), ti = Rules.pipelineIndex(to);
    const backward = fi >= 0 && ti >= 0 && ti < fi;
    const showFollow = Rules.needsFollowup(to);
    const m = openModal({
      title: `ย้ายสถานะ: ${LABELS.status[a.status]} → ${LABELS.status[to]}`,
      body: `${backward ? '<div class="banner warn">เป็นการย้อนสถานะ ระบบจะบันทึกลงไทม์ไลน์</div>' : ''}
        ${to === 'lost' ? `<div class="fg"><label for="m-lost">เหตุผลที่ไม่ไปต่อ <span class="req">*</span></label><input id="m-lost" type="text" placeholder="เช่น งบไม่พอ, ได้ทำเลไม่ผ่าน"><div class="err" data-err="lost_reason"></div></div>` : ''}
        <div class="fg"><label for="m-note">บันทึกการคุย ${needNote ? '<span class="req">*</span>' : '(ไม่บังคับ)'}</label><textarea id="m-note" placeholder="${needNote ? 'ต้องมีบันทึกอย่างน้อย 1 ข้อความก่อนออกจากขั้น สนใจใหม่' : 'เพิ่มรายละเอียดถ้ามี'}"></textarea><div class="err" data-err="note"></div></div>
        ${showFollow ? `<div class="fg"><label for="m-follow">นัดครั้งต่อไป</label><input id="m-follow" type="datetime-local" value="${esc(Util.toBkkInput(a.next_followup_at))}"><div class="hint">ถ้าไม่ตั้ง จะขึ้นธง "ไม่มีนัดครั้งต่อไป"</div><div class="err" data-err="next_followup_at"></div></div>` : ''}
        <div class="err" data-err="status"></div>`,
      actions: [
        { label: 'ยกเลิก', onClick: closeModal },
        { label: 'ยืนยันย้ายสถานะ', kind: 'primary', onClick: async (m) => {
          $$('[data-err]', m).forEach(e => { e.textContent = ''; });
          const opts = { note: $('#m-note', m).value, lost_reason: to === 'lost' ? $('#m-lost', m).value : undefined };
          if (showFollow) opts.next_followup_at = Util.fromBkkInput($('#m-follow', m).value);
          try {
            await mutate('changeStatus', id, to, opts);
            closeModal(); toast(`ย้ายเป็น "${LABELS.status[to]}" แล้ว`); render();
          } catch (err) { showErrors(err, m); }
        } }
      ]
    });
    return m;
  }
  function showErrors(err, scope) {
    if (err instanceof ValidationError) {
      for (const [k, msg] of Object.entries(err.errors)) {
        const el = $(`[data-err="${k}"]`, scope);
        if (el) el.textContent = msg; else toast(msg, 'error');
      }
    } else if (err instanceof PermissionError) toast('บทบาทนี้ไม่มีสิทธิ์ทำรายการนี้', 'error');
    else { console.error(err); toast('เกิดข้อผิดพลาด: ' + err.message, 'error'); }
  }

  /* ---------- FORM (add / edit) ---------- */
  function renderForm(id) {
    const app = $('#app');
    if (!isBD()) { toast('เฉพาะ BD เท่านั้นที่เพิ่ม/แก้ไขข้อมูลได้', 'error'); go('list'); return; }
    const editing = !!id;
    const a = editing ? store.getAccount(id) : null;
    if (editing && (!a || a.is_deleted)) { go('list'); return; }
    const v = a || { site_model: 'unknown', has_site: 'unknown', budget_range: 'unknown', owner_user_id: actor().user_id, interested_at: new Date().toISOString() };
    const owners = store.listUsers('BD');
    const fld = (name, label, input, { req, hint, full } = {}) => `<div class="fg${full ? ' full' : ''}" data-fg="${name}"><label for="f-${name}">${label}${req ? ' <span class="req">*</span>' : ''}</label>${input}${hint ? `<div class="hint">${hint}</div>` : ''}<div class="err" data-err="${name}"></div></div>`;
    const txt = (name, type = 'text', extra = '') => `<input id="f-${name}" name="${name}" type="${type}" value="${esc(v[name] || '')}" ${extra}>`;
    const sel = (name, enumName) => `<select id="f-${name}" name="${name}">${ENUMS[enumName].map(x => opt(x, LABELS[enumName][x], v[name])).join('')}</select>`;
    app.innerHTML = `<a class="back" href="${editing ? '#/account/' + encodeURIComponent(id) : '#/list'}">← ยกเลิก</a>
      <h1>${editing ? 'แก้ไขข้อมูล: ' + esc(a.full_name) : 'เพิ่มลูกค้าใหม่'}</h1>
      <form class="card pad" id="acc-form" novalidate>
        <div id="err-summary"></div>
        <div class="form-grid">
          <div class="section-title">ข้อมูลติดต่อ</div>
          ${fld('full_name', 'ชื่อลูกค้า', txt('full_name', 'text', 'autocomplete="off"'), { req: true, full: true })}
          ${fld('phone', 'เบอร์โทร', txt('phone', 'tel'), { hint: 'กรอกได้ทั้ง 08x… หรือ +66… ระบบเช็กเบอร์ซ้ำให้' })}
          ${fld('line_id', 'LINE ID', txt('line_id'))}
          ${fld('email', 'Email', txt('email', 'email'))}
          ${fld('source', 'ช่องทางที่มา', txt('source', 'text', 'list="dl-source"'))}
          <div class="full err" data-err="contact" style="margin-top:-6px"></div>
          <div class="section-title">ความสนใจและความพร้อม</div>
          ${fld('interested_at', 'วันที่แจ้งความสนใจ', `<input id="f-interested_at" name="interested_at" type="datetime-local" value="${esc(Util.toBkkInput(v.interested_at))}">`, { hint: 'ใช้นับเวลา 48 ชม. สำหรับการติดต่อครั้งแรก' })}
          ${fld('province', 'จังหวัด', txt('province', 'text', 'list="dl-province"'))}
          ${fld('site_model', 'รูปแบบสาขาที่สนใจ', sel('site_model', 'site_model'))}
          ${fld('has_site', 'พื้นที่', sel('has_site', 'has_site'))}
          ${fld('budget_range', 'งบประมาณ', sel('budget_range', 'budget_range'))}
          ${fld('owner_user_id', 'ผู้รับผิดชอบ', `<select id="f-owner_user_id" name="owner_user_id">${opt('', '— ยังไม่กำหนด —', v.owner_user_id || '')}${owners.map(u => opt(u.user_id, u.display_name, v.owner_user_id)).join('')}</select>`)}
          ${fld('readiness_note', 'หมายเหตุความพร้อม', `<textarea id="f-readiness_note" name="readiness_note">${esc(v.readiness_note || '')}</textarea>`, { full: true, hint: 'ห้ามใส่เลขบัตรประชาชน' })}
          <div class="section-title">การติดตาม</div>
          ${fld('next_followup_at', 'นัดครั้งต่อไป', `<input id="f-next_followup_at" name="next_followup_at" type="datetime-local" value="${esc(Util.toBkkInput(v.next_followup_at))}">`)}
          <div class="fg"><label>สถานะ</label><div style="padding-top:6px">${statusPill(editing ? a.status : 'new_interest')} <span class="muted small">${editing ? 'เปลี่ยนสถานะได้ที่หน้ารายละเอียด' : 'ลูกค้าใหม่จะเริ่มที่ "สนใจใหม่"'}</span></div></div>
        </div>
        <div class="form-actions"><a class="btn" href="${editing ? '#/account/' + encodeURIComponent(id) : '#/list'}">ยกเลิก</a><button type="submit" class="btn primary">${editing ? 'บันทึกการแก้ไข' : 'บันทึกลูกค้า'}</button></div>
      </form>
      <datalist id="dl-province">${PROVINCES.map(p => `<option value="${p}">`).join('')}</datalist>
      <datalist id="dl-source">${SOURCES.map(p => `<option value="${p}">`).join('')}</datalist>`;
    $('#f-full_name').focus();
    $('#acc-form').addEventListener('submit', e => { e.preventDefault(); submitForm(id, false); });
  }
  function readForm() {
    const fd = new FormData($('#acc-form'));
    const o = {};
    for (const [k, val] of fd.entries()) o[k] = val;
    o.interested_at = Util.fromBkkInput(o.interested_at);
    o.next_followup_at = Util.fromBkkInput(o.next_followup_at);
    return o;
  }
  async function submitForm(id, allowDuplicate) {
    const form = $('#acc-form');
    $$('[data-err]', form).forEach(e => { e.textContent = ''; });
    $$('.fg', form).forEach(e => e.classList.remove('has-err'));
    $('#err-summary').innerHTML = '';
    const data = readForm();
    try {
      const saved = id ? await mutate('updateAccount', id, data, { allowDuplicate }) : await mutate('createAccount', data, { allowDuplicate });
      toast(id ? 'บันทึกการแก้ไขแล้ว' : 'เพิ่มลูกค้าแล้ว (สถานะ: สนใจใหม่)');
      go('account/' + encodeURIComponent(saved.account_id));
    } catch (err) {
      if (err instanceof DuplicateError) {
        const d = err.existing;
        openModal({
          title: 'เบอร์โทรนี้มีอยู่แล้ว',
          body: `<p>เบอร์ <b>${esc(data.phone)}</b> ซ้ำกับลูกค้า <b>${esc(d.full_name)}</b> (${esc(LABELS.status[d.status])}, ผู้รับผิดชอบ: ${esc(userName(d.owner_user_id))})</p><p class="muted small">ระบบเทียบเบอร์หลังปรับรูปแบบแล้ว เช่น +66 81… = 081…</p>`,
          actions: [
            { label: 'ยกเลิก', onClick: closeModal },
            { label: 'ไปที่รายการเดิม', onClick: () => { closeModal(); go('account/' + encodeURIComponent(d.account_id)); } },
            { label: id ? 'บันทึกต่อ' : 'สร้างรายการใหม่ต่อ', kind: 'primary', onClick: () => { closeModal(); submitForm(id, true); } }
          ]
        });
        return;
      }
      if (err instanceof ValidationError) {
        const items = [];
        for (const [k, msg] of Object.entries(err.errors)) {
          const el = $(`[data-err="${k}"]`, form);
          if (el) el.textContent = msg;
          const fg = $(`[data-fg="${k}"]`, form); if (fg) fg.classList.add('has-err');
          if (k === 'contact') ['phone', 'line_id', 'email'].forEach(c => $(`[data-fg="${c}"]`, form).classList.add('has-err'));
          items.push(`<li>${esc(LABELS.field[k] || k)}: ${esc(msg)}</li>`);
        }
        $('#err-summary').innerHTML = `<div class="err-summary" role="alert"><b>ยังบันทึกไม่ได้ กรุณาแก้ไข:</b><ul style="margin:4px 0 0 18px;padding:0">${items.join('')}</ul></div>`;
        const firstBad = $('.has-err input, .has-err select, .has-err textarea', form); if (firstBad) firstBad.focus();
        return;
      }
      showErrors(err, form);
    }
  }

  /* ---------- DATA (import / export) ---------- */
  function download(name, content, type) {
    const blob = new Blob([content], { type });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url; a.download = name; document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
  function stamp() { return Util.toBkkInput(new Date().toISOString()).replace(/[-:]/g, '').replace('T', '-'); }
  function renderData() {
    const meta = store.meta();
    const plan = ui.importPlan;
    $('#app').innerHTML = `<h1>นำเข้า / ส่งออกข้อมูล</h1>
      <div class="banner warn"><span class="grow">ข้อมูลเก็บใน<b>เบราว์เซอร์เครื่องนี้เท่านั้น</b> (localStorage) ไม่แชร์ข้ามเครื่องอัตโนมัติ ควร Export สำรองอย่างน้อยสัปดาห์ละครั้ง · Export ล่าสุด: <b>${meta.last_export_at ? fmtDT(meta.last_export_at) : 'ยังไม่เคย'}</b></span></div>
      <div class="data-grid">
        <div class="card pad"><h2>ส่งออก (Export)</h2>
          <div class="muted small">JSON = สำรองข้อมูลครบทุกอย่าง (ลูกค้า + ไทม์ไลน์ + ผู้ใช้) ใช้ Import กลับได้ · CSV = เปิดใน Excel/Google Sheets (UTF-8 BOM หัวคอลัมน์ตรงชื่อ field)</div>
          <div class="btn-row"><button class="btn primary" data-action="export-json">Export JSON (สำรองทั้งหมด)</button>
          <button class="btn" data-action="export-csv-accounts">CSV ลูกค้า</button><button class="btn" data-action="export-csv-activities">CSV ไทม์ไลน์</button></div>
        </div>
        <div class="card pad"><h2>นำเข้า (Import)</h2>
          ${isBD() ? `<div class="muted small">รองรับไฟล์ JSON ที่ Export จากระบบนี้ และ CSV ที่หัวคอลัมน์ตรงชื่อ field (เช่น full_name, phone, line_id, email, province) · ถ้า account_id ซ้ำ ระบบเก็บรายการที่ <b>updated_at ใหม่กว่า</b> และสรุปให้ดูก่อนยืนยัน</div>
          <div class="btn-row"><label class="btn" for="import-file">เลือกไฟล์ .json / .csv</label><input id="import-file" type="file" accept=".json,.csv,application/json,text/csv" class="sr-only"></div>
          <div id="import-area">${plan ? importSummary(plan) : ''}</div>`
          : '<div class="muted">เฉพาะ BD เท่านั้นที่นำเข้าข้อมูลได้</div>'}
        </div>
        ${isBD() ? `<div class="card pad"><h2>ข้อมูลตัวอย่าง (DEMO)</h2><div class="muted small">ใช้ทดลองระบบ รายการตัวอย่างมี id ขึ้นต้นด้วย demo_ ลบแล้วไม่กระทบข้อมูลจริง</div>
          <div class="btn-row">${store.hasDemo() ? '<button class="btn dark" data-action="clear-demo">ล้างข้อมูลตัวอย่าง</button>' : '<button class="btn" data-action="load-demo">โหลดข้อมูลตัวอย่าง</button>'}</div></div>` : ''}
      </div>`;
    const fi = $('#import-file');
    if (fi) fi.addEventListener('change', onImportFile);
  }
  function importSummary(p) {
    if (p.fatal) return `<div class="errlist" role="alert">ไฟล์ ${esc(ui.importFileName)}: ${esc(p.fatal)}</div>`;
    return `<div class="import-summary"><h2 style="margin-top:6px">สรุปก่อนนำเข้า: ${esc(ui.importFileName)}</h2>
      <table><tbody>
        <tr><td>ลูกค้าใหม่</td><td><b>${p.add.length}</b></td></tr>
        <tr><td>อัปเดต (ข้อมูลในไฟล์ใหม่กว่า)</td><td><b>${p.update.length}</b></td></tr>
        <tr><td>ข้าม (ในเครื่องนี้ใหม่กว่าหรือเท่ากัน)</td><td>${p.skip.length}</td></tr>
        ${p.source === 'json' ? `<tr><td>ไทม์ไลน์ที่จะเพิ่ม</td><td>${p.activities.length}</td></tr><tr><td>ผู้ใช้ใหม่</td><td>${p.users.length}</td></tr>` : ''}
        <tr><td>แถวว่างที่ข้าม</td><td>${p.skipped_empty}</td></tr>
        <tr><td>แถวที่มีปัญหา (ไม่นำเข้า)</td><td><b>${p.errors.length}</b></td></tr>
      </tbody></table>
      ${p.notes.map(n => `<div class="muted small">${esc(n)}</div>`).join('')}
      ${p.errors.length ? `<ul class="errlist" role="alert">${p.errors.map(e => `<li><b>${esc(e.row)}</b>: ${esc(e.message)}</li>`).join('')}</ul>` : ''}
      <div class="btn-row" style="margin-top:10px"><button class="btn primary" data-action="apply-import" ${p.add.length + p.update.length + p.activities.length === 0 ? 'disabled' : ''}>ยืนยันนำเข้า</button><button class="btn" data-action="cancel-import">ยกเลิก</button></div></div>`;
  }
  function onImportFile(e) {
    const file = e.target.files[0];
    if (!file) return;
    ui.importFileName = file.name;
    const reader = new FileReader();
    reader.onload = () => {
      const text = String(reader.result);
      if (/\.json$/i.test(file.name) || /^\s*[{[]/.test(text.replace(/^\uFEFF/, ''))) {
        try { const obj = JSON.parse(text.replace(/^\uFEFF/, '')); ui.importRaw = ['importJSON', obj]; ui.importPlan = store.planImportJSON(obj); }
        catch { ui.importPlan = { fatal: 'อ่านไฟล์ JSON ไม่ได้ (รูปแบบไม่ถูกต้อง)' }; }
      } else { ui.importRaw = ['importCSV', text]; ui.importPlan = store.planImportCSV(text); }
      renderData();
    };
    reader.onerror = () => { ui.importPlan = { fatal: 'อ่านไฟล์ไม่ได้' }; renderData(); };
    reader.readAsText(file, 'utf-8');
  }


  /* ---------- DASHBOARD (counts per status; read-only for every role) ---------- */
  function renderDashboard() {
    const accounts = store.listAccounts();
    const owner = ui.dashOwner;
    const s = Stats.summarize(accounts, new Date(), { owner });
    const owners = store.listUsers('BD');
    const pct = n => s.total ? Math.round(n / s.total * 100) : 0;
    const max = Math.max(1, ...ENUMS.status.map(k => s.byStatus[k]));
    const fc = s.firstContact;
    const rateTxt = fc.rate == null ? '—' : Math.round(fc.rate * 100) + '%';
    const tile = (label, value, sub, filter, tone = '') => `<button type="button" class="tile ${tone}" ${filter ? `data-goto='${esc(JSON.stringify(filter))}'` : 'disabled'}>
        <span class="t-label">${label}</span><span class="t-value">${value}</span>${sub ? `<span class="t-sub">${sub}</span>` : ''}</button>`;
    const bars = ENUMS.status.map((k, i) => {
      const n = s.byStatus[k];
      const w = n ? Math.max(1.5, n / max * 100) : 0;
      return `<button type="button" class="bar-row" data-goto='${esc(JSON.stringify({ status: k }))}' data-tip="${esc(LABELS.status[k])}: ${n} ราย (${pct(n)}% ของทั้งหมด) · คลิกเพื่อดูรายการ">
        <span class="bar-label">${i < 7 ? (i + 1) + '. ' : ''}${esc(LABELS.status[k])}</span>
        <span class="bar-track"><span class="bar-fill${k === 'lost' ? ' lost' : ''}" style="width:${w}%"></span></span>
        <span class="bar-val"><b>${n}</b> <span class="muted">${pct(n)}%</span></span></button>`;
    }).join('');
    const ownerRows = Stats.byOwner(accounts, store.listUsers(), new Date());
    $('#app').innerHTML = `
      <div class="page-head"><h1>Dashboard</h1><span class="muted small">สรุปจากข้อมูลในเครื่องนี้ · ไม่รวมรายการในถังขยะ</span><span class="grow"></span>
        <label class="sr-only" for="dash-owner">ผู้รับผิดชอบ</label>
        <select id="dash-owner" class="field-input" style="width:auto">${opt('', 'ผู้รับผิดชอบ: ทุกคน', owner)}${owners.map(u => opt(u.user_id, u.display_name, owner)).join('')}${opt('__none', 'ยังไม่มีผู้รับผิดชอบ', owner)}</select></div>
      <div class="tiles">
        ${tile('ลูกค้าทั้งหมด', s.total, `Lead ${s.leadsActive} · แฟรนไชซี ${s.franchisees} · ไม่ไปต่อ ${s.lost}`, owner ? { owner } : {})}
        ${tile('ติดต่อครั้งแรกภายใน 48 ชม.', rateTxt, fc.measured ? `${fc.onTime} จาก ${fc.measured} ราย · เป้า 100%` : 'ยังไม่มีข้อมูลให้วัด', null, fc.rate != null && fc.rate < 1 ? 'tone-warn' : '')}
        ${tile('เกิน 48 ชม. ยังไม่ติดต่อ', s.flagCounts.overdue_first_contact, `รอติดต่อ (ยังไม่เกิน) ${s.flagCounts.first_contact_pending}`, { flag: 'overdue_first_contact', owner }, s.flagCounts.overdue_first_contact ? 'tone-danger' : '')}
        ${tile('นัดเลยกำหนด', s.flagCounts.followup_overdue, '', { flag: 'followup_overdue', owner }, s.flagCounts.followup_overdue ? 'tone-danger' : '')}
        ${tile('นัดวันนี้', s.flagCounts.followup_today, '', { flag: 'followup_today', owner }, s.flagCounts.followup_today ? 'tone-warn' : '')}
        ${tile('ไม่มีนัดครั้งต่อไป', s.flagCounts.no_followup, '', { flag: 'no_followup', owner })}
      </div>
      <div class="dash-grid">
        <div class="card pad"><h2>จำนวนลูกค้าต่อสถานะ</h2><div class="muted small" style="margin:-4px 0 10px">คลิกแท่งเพื่อเปิดรายการของสถานะนั้น</div>
          <div class="bars" role="list">${bars}</div>
          <details class="table-view"><summary>ดูเป็นตาราง</summary><table class="mini"><thead><tr><th>สถานะ</th><th>จำนวน</th><th>%</th></tr></thead><tbody>
            ${ENUMS.status.map(k => `<tr><td>${esc(LABELS.status[k])}</td><td>${s.byStatus[k]}</td><td>${pct(s.byStatus[k])}%</td></tr>`).join('')}
            <tr><td><b>รวม</b></td><td><b>${s.total}</b></td><td>100%</td></tr></tbody></table></details></div>
        <div class="card pad"><h2>แยกตามผู้รับผิดชอบ</h2>
          <table class="mini owner-table"><thead><tr><th>ผู้รับผิดชอบ</th><th>ทั้งหมด</th><th>Lead</th><th>แฟรนไชซี</th><th>ไม่ไปต่อ</th><th>เกินกำหนด</th></tr></thead><tbody>
          ${ownerRows.map(r => `<tr><td><button type="button" class="linkish" data-goto='${esc(JSON.stringify({ owner: r.user_id }))}'>${esc(r.name)}</button></td><td>${r.total}</td><td>${r.leadsActive}</td><td>${r.franchisees}</td><td>${r.lost}</td>
            <td>${r.overdue ? `<button type="button" class="flag danger linkish-flag" data-goto='${esc(JSON.stringify({ owner: r.user_id, flag: 'any_overdue' }))}'>${r.overdue}</button>` : '0'}</td></tr>`).join('')}
          </tbody></table>
          <div class="muted small" style="margin-top:8px">"เกินกำหนด" = เกิน 48 ชม. ยังไม่ติดต่อ + นัดเลยกำหนด</div></div>
      </div>
      <div id="tip" class="tip" role="tooltip" hidden></div>`;
  }

  /* ---------- USERS (server mode, BD head only) ---------- */
  async function renderUsers() {
    if (!(REMOTE && me && me.is_head)) { go('list'); return; }
    const app = $('#app');
    app.innerHTML = '<div class="muted" style="padding:20px">กำลังโหลด…</div>';
    let users = [];
    try { users = (await api('/api/users')).users; } catch (err) { showErrors(err); return; }
    if (parseRoute().name !== 'users') return;
    const roleOpts = sel => ['BD', 'MKT', 'CS'].map(r => opt(r, r, sel)).join('');
    app.innerHTML = `<h1>ผู้ใช้งาน</h1>
      <div class="muted small" style="margin:-6px 0 12px">เฉพาะหัวหน้า BD · BD แก้ไขข้อมูลได้ทั้งหมด, MKT/CS ดู + คอมเมนต์ · ผู้ใช้เปลี่ยนรหัสผ่านเองไม่ได้ ให้หัวหน้าตั้งรหัสใหม่ให้</div>
      <div class="dash-grid">
        <div class="card"><table class="list"><thead><tr><th>ชื่อ</th><th>username</th><th>บทบาท</th><th>สถานะ</th><th></th></tr></thead><tbody>
        ${users.map(u => `<tr><td class="name-cell"><div class="nm">${esc(u.display_name)}${u.is_head ? '<span class="badge franchisee">หัวหน้า</span>' : ''}</div></td>
          <td>${esc(u.username || '—')}</td><td>${esc(u.role)}</td>
          <td>${u.is_active ? (u.has_login ? '<span class="flag info">ใช้งาน</span>' : '<span class="flag muted">ไม่มีบัญชี login</span>') : '<span class="flag danger">ปิดใช้งาน</span>'}</td>
          <td style="text-align:right;white-space:nowrap">
            <button class="btn sm" data-user-edit="${esc(u.user_id)}" data-name="${esc(u.display_name)}" data-role="${esc(u.role)}" data-head="${u.is_head ? 1 : 0}">แก้ไข</button>
            ${u.has_login ? `<button class="btn sm" data-user-pass="${esc(u.user_id)}" data-name="${esc(u.display_name)}">ตั้งรหัสใหม่</button>` : ''}
            ${u.user_id === me.user_id ? '' : `<button class="btn sm ${u.is_active ? 'danger' : ''}" data-user-active="${esc(u.user_id)}" data-to="${u.is_active ? 0 : 1}">${u.is_active ? 'ปิดใช้งาน' : 'เปิดใช้งาน'}</button>`}
          </td></tr>`).join('')}
        </tbody></table></div>
        <form class="card pad" id="f-user-new" novalidate><h2>เพิ่มผู้ใช้</h2>
          <div class="fg"><label for="nu-name">ชื่อที่แสดง</label><input id="nu-name" required><div class="err" data-err="display_name"></div></div>
          <div class="fg"><label for="nu-user">ชื่อผู้ใช้ (a-z, 0-9, . _ -)</label><input id="nu-user" autocapitalize="none" spellcheck="false" autocomplete="off" required><div class="err" data-err="username"></div></div>
          <div class="fg"><label for="nu-role">บทบาท</label><select id="nu-role">${roleOpts('BD')}</select><div class="err" data-err="role"></div></div>
          <div class="fg"><label><input type="checkbox" id="nu-head" style="width:auto"> หัวหน้า BD (จัดการผู้ใช้ได้)</label></div>
          <div class="fg"><label for="nu-pass">รหัสผ่านเริ่มต้น (อย่างน้อย 8 ตัวอักษร)</label><input id="nu-pass" type="password" autocomplete="new-password" required><div class="err" data-err="password"></div></div>
          <button class="btn primary" type="submit">เพิ่มผู้ใช้</button>
          <div class="muted small" style="margin-top:8px">แจ้ง username และรหัสผ่านให้ผู้ใช้ทางช่องทางส่วนตัว</div>
        </form>
      </div>`;
  }
  async function usersCall(body, scope) {
    try { await api('/api/users', body); toast('บันทึกแล้ว'); renderUsers(); return true; }
    catch (err) {
      if (err instanceof ValidationError && scope) { for (const [k, m] of Object.entries(err.errors)) { const el = $(`[data-err="${k}"]`, scope); if (el) el.textContent = m; else toast(m, 'error'); } }
      else showErrors(err);
      return false;
    }
  }
  document.addEventListener('submit', async e => {
    if (e.target.id !== 'f-user-new') return;
    e.preventDefault();
    const f = e.target; $$('[data-err]', f).forEach(x => { x.textContent = ''; });
    const btn = $('button[type=submit]', f); btn.disabled = true;
    await usersCall({ action: 'create', display_name: $('#nu-name').value, username: $('#nu-user').value.trim().toLowerCase(), role: $('#nu-role').value, is_head: $('#nu-head').checked, password: $('#nu-pass').value }, f);
    btn.disabled = false;
  });
  document.addEventListener('click', e => {
    const ed = e.target.closest('[data-user-edit]');
    if (ed) {
      openModal({ title: 'แก้ไขผู้ใช้', body: `<div class="fg"><label for="eu-name">ชื่อที่แสดง</label><input id="eu-name" value="${esc(ed.dataset.name)}"></div>
          <div class="fg"><label for="eu-role">บทบาท</label><select id="eu-role">${['BD', 'MKT', 'CS'].map(r => opt(r, r, ed.dataset.role)).join('')}</select><div class="err" data-err="role"></div></div>
          <div class="fg"><label><input type="checkbox" id="eu-head" style="width:auto" ${ed.dataset.head === '1' ? 'checked' : ''}> หัวหน้า BD</label></div>`,
        actions: [{ label: 'ยกเลิก', onClick: closeModal }, { label: 'บันทึก', kind: 'primary', onClick: async m => {
          if (await usersCall({ action: 'update', user_id: ed.dataset.userEdit, display_name: $('#eu-name', m).value, role: $('#eu-role', m).value, is_head: $('#eu-head', m).checked }, m)) closeModal();
        } }] });
      return;
    }
    const pw = e.target.closest('[data-user-pass]');
    if (pw) {
      openModal({ title: 'ตั้งรหัสผ่านใหม่: ' + pw.dataset.name, body: `<div class="fg"><label for="rp-pass">รหัสผ่านใหม่ (อย่างน้อย 8 ตัวอักษร)</label><input id="rp-pass" type="password" autocomplete="new-password"><div class="err" data-err="password"></div></div>`,
        actions: [{ label: 'ยกเลิก', onClick: closeModal }, { label: 'ตั้งรหัสผ่าน', kind: 'primary', onClick: async m => {
          if (await usersCall({ action: 'reset_password', user_id: pw.dataset.userPass, password: $('#rp-pass', m).value }, m)) closeModal();
        } }] });
      return;
    }
    const ac = e.target.closest('[data-user-active]');
    if (ac) usersCall({ action: 'set_active', user_id: ac.dataset.userActive, active: ac.dataset.to === '1' });
  });

  /* ---------- TRASH ---------- */
  function renderTrash() {
    if (!isBD()) { go('list'); return; }
    const rows = store.listAccounts({ onlyDeleted: true });
    $('#app').innerHTML = `<h1>ถังขยะ</h1><div class="muted small" style="margin-bottom:10px">รายการที่ลบจะถูกซ่อนจากหน้ารายการ แต่ยังเก็บไว้พร้อมไทม์ไลน์ กู้คืนได้ตลอด</div>
      ${rows.length ? `<div class="card"><table class="list"><thead><tr><th>ชื่อลูกค้า</th><th>สถานะก่อนลบ</th><th>ลบเมื่อ</th><th></th></tr></thead><tbody>
      ${rows.map(a => `<tr data-open="${esc(a.account_id)}" tabindex="0"><td class="name-cell"><div class="nm">${esc(a.full_name)}${demoBadge(a.account_id)}</div><div class="sub">${esc(a.phone || a.line_id || a.email || '')}</div></td>
        <td>${statusPill(a.status)}</td><td>${fmtDT(a.updated_at)}</td><td style="text-align:right"><button class="btn sm" data-restore="${esc(a.account_id)}">กู้คืน</button></td></tr>`).join('')}
      </tbody></table></div>` : '<div class="card empty"><div class="big">ถังขยะว่าง</div></div>'}`;
  }

  /* ---------- render ---------- */
  function render(opts) {
    if (!store) return;
    if (REMOTE && !me) return renderLogin('signin');
    const r = parseRoute();
    closeModal();
    renderChrome(r);
    if (r.name === 'account' && r.id) renderDetail(r.id);
    else if (r.name === 'new') renderForm(null);
    else if (r.name === 'edit' && r.id) renderForm(r.id);
    else if (r.name === 'dashboard') renderDashboard();
    else if (r.name === 'data') renderData();
    else if (r.name === 'trash') renderTrash();
    else if (r.name === 'users') renderUsers();
    else renderList();
    if (!(opts && opts.keepScroll)) window.scrollTo(0, 0);
  }

  /* ---------- global events ---------- */
  document.addEventListener('click', async e => {
    const t = e.target;
    const roleBtn = !REMOTE && t.closest('.role-seg button');
    if (roleBtn) {
      prefs.role = roleBtn.dataset.role; prefs.user_id = (store.listUsers(prefs.role)[0] || {}).user_id || null; savePrefs();
      const r = parseRoute();
      if (!isBD() && ['new', 'edit', 'trash'].includes(r.name)) go('list'); else render();
      toast(`สลับเป็นบทบาท ${prefs.role}${isBD() ? '' : ' (ดู + คอมเมนต์ได้อย่างเดียว)'}`);
      return;
    }
    const gotoEl = t.closest('[data-goto]');
    if (gotoEl) {
      const f = JSON.parse(gotoEl.dataset.goto);
      ui.filters = { q: '', status: f.status || '', owner: f.owner || '', flag: f.flag || '', kind: f.kind || '' };
      go('list'); return;
    }
    const stage = t.closest('[data-stage]');
    if (stage) { ui.filters.status = stage.dataset.stage; renderList(); return; }
    const move = t.closest('[data-move]');
    if (move) { openStatusModal($('#app').dataset.accountId, move.dataset.move); return; }
    const restoreBtn = t.closest('[data-restore]');
    if (restoreBtn) { e.stopPropagation(); try { await mutate('restore', restoreBtn.dataset.restore); toast('กู้คืนแล้ว'); render(); } catch (err) { showErrors(err); } return; }
    const act = t.closest('[data-action]');
    if (act) { if (act.disabled) return; act.disabled = true; try { await handleAction(act.dataset.action); } catch (err) { showErrors(err); } finally { act.disabled = false; } return; }
    const row = t.closest('[data-open]');
    if (row && !t.closest('a,button')) go('account/' + encodeURIComponent(row.dataset.open));
  });
  document.addEventListener('keydown', e => {
    if (e.key === 'Escape' && $('#modal-root').innerHTML) { closeModal(); return; }
    const row = e.target.closest && e.target.closest('tr[data-open]');
    if (row && e.key === 'Enter') { go('account/' + encodeURIComponent(row.dataset.open)); return; }
    const typing = /^(INPUT|TEXTAREA|SELECT)$/.test(e.target.tagName);
    if (!typing && e.key === '/' && $('#q')) { e.preventDefault(); $('#q').focus(); }
    if (!typing && (e.key === 'n' || e.key === 'N') && isBD() && parseRoute().name === 'list' && !$('#modal-root').innerHTML) { e.preventDefault(); go('new'); }
  });
  document.addEventListener('input', e => {
    if (e.target.id === 'q') { ui.filters.q = e.target.value; renderResults(); }
  });
  document.addEventListener('change', e => {
    const id = e.target.id;
    if (id === 'f-owner') { ui.filters.owner = e.target.value; renderResults(); }
    else if (id === 'f-flag') { ui.filters.flag = e.target.value; renderResults(); }
    else if (id === 'f-kind') { ui.filters.kind = e.target.value; renderResults(); }
    else if (id === 'dash-owner') { ui.dashOwner = e.target.value; renderDashboard(); }
    else if (id === 'user-select') { prefs.user_id = e.target.value; savePrefs(); toast('เปลี่ยนผู้ใช้เป็น ' + actor().display_name); }
  });

  function moveTip(e) {
    const tip = $('#tip'); if (!tip) return;
    const el = e.target.closest && e.target.closest('[data-tip]');
    if (!el) { tip.hidden = true; return; }
    tip.textContent = el.dataset.tip; tip.hidden = false;
    const r = el.getBoundingClientRect();
    const x = e.type === 'focusin' ? r.left + r.width / 2 : e.clientX;
    const y = e.type === 'focusin' ? r.top : e.clientY;
    tip.style.left = Math.min(window.innerWidth - tip.offsetWidth - 8, x + 12) + 'px';
    tip.style.top = (y - tip.offsetHeight - 10) + 'px';
  }
  document.addEventListener('mousemove', moveTip);
  document.addEventListener('focusin', moveTip);

  async function handleAction(name) {
    const id = $('#app').dataset.accountId;
    switch (name) {
      case 'sign-out': await Auth.signOut(); break;
      case 'reset-filters': ui.filters = { q: '', status: '', owner: '', flag: '', kind: '' }; renderList(); break;
      case 'save-entry': {
        const body = $('#entry-body').value;
        const opts = isBD() ? { next_followup_at: Util.fromBkkInput($('#entry-followup').value) } : {};
        try { await mutate('addEntry', id, body, opts); toast(isBD() ? 'บันทึกแล้ว' : 'เพิ่มคอมเมนต์แล้ว'); render(); }
        catch (err) {
          if (err instanceof ValidationError) $('#entry-err').textContent = Object.values(err.errors).join(' · ');
          else showErrors(err, $('#composer'));
        }
        break;
      }
      case 'delete': {
        const a = store.getAccount(id);
        openModal({ title: 'ลบลูกค้ารายนี้?', body: `<p>ย้าย <b>${esc(a.full_name)}</b> ไปถังขยะ ข้อมูลและไทม์ไลน์ยังอยู่ กู้คืนได้ที่เมนู "ถังขยะ"</p>`,
          actions: [{ label: 'ยกเลิก', onClick: closeModal }, { label: 'ย้ายไปถังขยะ', kind: 'danger', onClick: async () => { try { await mutate('softDelete', id); } catch (err) { showErrors(err); return; } closeModal(); toast('ย้ายไปถังขยะแล้ว'); go('list'); } }] });
        break;
      }
      case 'restore': await mutate('restore', id); toast('กู้คืนแล้ว'); render(); break;
      case 'clear-demo':
        openModal({ title: 'ล้างข้อมูลตัวอย่าง?', body: '<p>ลบเฉพาะรายการที่มีป้าย DEMO (id ขึ้นต้นด้วย demo_) ข้อมูลจริงที่เพิ่มเองไม่ถูกลบ</p>',
          actions: [{ label: 'ยกเลิก', onClick: closeModal }, { label: 'ล้างข้อมูลตัวอย่าง', kind: 'dark', onClick: async () => { try { await mutate('clearDemo'); } catch (err) { showErrors(err); return; } closeModal(); toast('ล้างข้อมูลตัวอย่างแล้ว'); render(); } }] });
        break;
      case 'load-demo': await mutate('seedDemo'); toast('โหลดข้อมูลตัวอย่างแล้ว'); render(); break;
      case 'export-json': download(`wag-franchise-backup-${stamp()}.json`, JSON.stringify(store.exportData(), null, 2), 'application/json'); await mutate('markExported'); toast('Export JSON แล้ว'); render(); break;
      case 'export-csv-accounts': download(`wag-franchise-accounts-${stamp()}.csv`, store.accountsCSV(), 'text/csv;charset=utf-8'); await mutate('markExported'); toast('Export CSV ลูกค้าแล้ว'); render(); break;
      case 'export-csv-activities': download(`wag-franchise-activities-${stamp()}.csv`, store.activitiesCSV(), 'text/csv;charset=utf-8'); toast('Export CSV ไทม์ไลน์แล้ว'); break;
      case 'apply-import': {
        try { const r = await mutate(ui.importRaw[0], ui.importRaw[1]); ui.importPlan = null; ui.importRaw = null; toast(`นำเข้าแล้ว: ใหม่ ${r.added} · อัปเดต ${r.updated}`); render(); }
        catch (err) { showErrors(err); }
        break;
      }
      case 'cancel-import': ui.importPlan = null; renderData(); break;
    }
  }

  /* ---------- login screen (server mode) ---------- */
  const LOGIN_DOMAIN = 'bd-fr.invalid'; // must match lib/server.js
  const toLoginEmail = u => `${String(u).trim().toLowerCase()}@${LOGIN_DOMAIN}`;
  let needsBootstrap = false;
  function renderLogin(step = 'signin', username = '', msg = '') {
    $('#banners').innerHTML = '';
    document.body.classList.add('signed-out');
    const box = (title, inner) => `<div class="card pad login"><div class="login-brand">Lodon Wash &amp; GO · Franchise Tracker</div><h1>${title}</h1>${msg ? `<div class="err-summary" role="alert">${esc(msg)}</div>` : ''}${inner}</div>`;
    const forms = {
      signin: box('เข้าสู่ระบบ', `<form id="f-auth" data-step="signin">
          <div class="fg"><label for="a-user">ชื่อผู้ใช้ (username)</label><input id="a-user" autocomplete="username" autocapitalize="none" spellcheck="false" required value="${esc(username)}"></div>
          <div class="fg"><label for="a-pass">รหัสผ่าน</label><input id="a-pass" type="password" autocomplete="current-password" required></div>
          <button class="btn primary" type="submit" style="width:100%;justify-content:center">เข้าสู่ระบบ</button></form>
        <div class="muted small" style="margin-top:12px">ยังไม่มีบัญชีหรือลืมรหัสผ่าน ติดต่อหัวหน้า BD</div>`),
      bootstrap: box('ตั้งค่าผู้ดูแลคนแรก', `<p class="muted small">ระบบยังไม่มีผู้ใช้ บัญชีที่สร้างตรงนี้จะเป็น <b>หัวหน้า BD</b> ที่เพิ่มผู้ใช้คนอื่นได้ ทำได้ครั้งเดียวเท่านั้น</p>
        <form id="f-auth" data-step="bootstrap">
          <div class="fg"><label for="a-name">ชื่อที่แสดง</label><input id="a-name" required></div>
          <div class="fg"><label for="a-user">ชื่อผู้ใช้ (a-z, 0-9, . _ -)</label><input id="a-user" autocomplete="username" autocapitalize="none" spellcheck="false" pattern="[a-z0-9][a-z0-9._\\-]{2,29}" required></div>
          <div class="fg"><label for="a-pass">รหัสผ่าน (อย่างน้อย 8 ตัวอักษร)</label><input id="a-pass" type="password" minlength="8" autocomplete="new-password" required></div>
          <button class="btn primary" type="submit" style="width:100%;justify-content:center">สร้างบัญชีผู้ดูแล</button></form>`),
      norole: box('ยังไม่ได้รับสิทธิ์ใช้งาน', `<p>บัญชี <b>${esc(username)}</b> ยังไม่มีบทบาทในระบบ หรือถูกปิดการใช้งาน</p>
        <p class="muted">ติดต่อหัวหน้า BD แล้วกด "ลองอีกครั้ง"</p>
        <div class="btn-row"><button class="btn primary" data-retry>ลองอีกครั้ง</button><button class="btn" data-action="sign-out">ออกจากระบบ</button></div>`)
    };
    $('#app').innerHTML = `<div class="login-wrap">${forms[step]}</div>`;
    const f = $('#f-auth'); if (f) { const first = $('input', f); if (first && !first.value) first.focus(); else { const p = $('input[type=password]', f); if (p) p.focus(); } }
  }
  document.addEventListener('submit', async e => {
    if (e.target.id !== 'f-auth') return;
    e.preventDefault();
    const f = e.target, step = f.dataset.step, btn = $('button[type=submit]', f);
    btn.disabled = true;
    const username = $('#a-user', f).value.trim().toLowerCase();
    const password = $('#a-pass', f).value;
    try {
      if (step === 'signin') {
        const r = await Auth.req('/sign-in/email', { email: toLoginEmail(username), password });
        if (!r.ok) return renderLogin('signin', username, r.status === 403 ? 'บัญชีนี้ถูกปิดการใช้งาน' : 'ชื่อผู้ใช้หรือรหัสผ่านไม่ถูกต้อง');
        return boot();
      }
      if (step === 'bootstrap') {
        if (!/^[a-z0-9][a-z0-9._-]{2,29}$/.test(username) || username.startsWith('demo')) return renderLogin('bootstrap', '', 'ชื่อผู้ใช้ไม่ถูกรูปแบบ');
        const name = $('#a-name', f).value.trim();
        const r = await Auth.req('/sign-up/email', { email: toLoginEmail(username), password, name });
        if (!r.ok) return renderLogin('bootstrap', '', (r.data && r.data.message) || 'สร้างบัญชีไม่สำเร็จ');
        Auth.jwt = null;
        await api('/api/bootstrap', { display_name: name });
        return boot();
      }
    } catch (err) {
      renderLogin(step, username, 'เกิดข้อผิดพลาด: ' + err.message);
    } finally { btn.disabled = false; }
  });
  document.addEventListener('click', async e => {
    if (e.target.closest('[data-retry]')) boot();
  });

  async function detectServer() {
    if (!/^https?:$/.test(location.protocol)) return false;
    try { const r = await fetch('/api/health', { cache: 'no-store' }); if (!r.ok) return false; const h = await r.json(); needsBootstrap = !!h.needsBootstrap; return h.mode === 'server'; }
    catch { return false; }
  }
  async function boot() {
    REMOTE = await detectServer();
    if (!REMOTE) {
      store = createDataStore(window.localStorage);
      store.ensureUsers();
      if (store.wasFresh) store.seedDemo();
      document.body.classList.remove('signed-out');
      render();
      return;
    }
    $('.role-seg').hidden = true; $('#user-select').hidden = true; $('#role-label').hidden = true;
    $('#secnote-local').hidden = true; $('#secnote-server').hidden = false;
    $('#app').innerHTML = '<div class="muted" style="padding:40px;text-align:center">กำลังโหลด…</div>';
    if (!(await Auth.token())) return renderLogin(needsBootstrap ? 'bootstrap' : 'signin');
    try { await syncState(); }
    catch (err) {
      if (err.auth && err.auth.error === 'no_role') return renderLogin('norole', err.auth.username || '');
      if (err.message === 'signed_out') return;
      return renderLogin('signin', '', 'เชื่อมต่อ server ไม่ได้: ' + err.message);
    }
    document.body.classList.remove('signed-out');
    render();
  }
  // Keep shared data fresh when several people use it.
  async function refreshIfStale() {
    if (!REMOTE || !me || document.hidden || $('#modal-root').innerHTML || Date.now() - lastSync < 30000) return;
    const active = document.activeElement;
    if (active && /^(INPUT|TEXTAREA|SELECT)$/.test(active.tagName) && active.value) return; // don't wipe what someone is typing
    try { await syncState(); render({ keepScroll: true }); } catch { /* ignore */ }
  }
  window.addEventListener('focus', refreshIfStale);
  setInterval(refreshIfStale, 60000);

  boot();
})();
