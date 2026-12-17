/* ===== WAG Franchise Tracker — core (enums, rules, DataStore). No DOM access here. ===== */
(function (root) {
  'use strict';

  const SCHEMA_VERSION = 1;
  const TZ = 'Asia/Bangkok';
  const HOUR_MS = 3600 * 1000;
  const FIRST_CONTACT_LIMIT_MS = 48 * HOUR_MS;
  const EXPORT_REMINDER_DAYS = 7;
  const DEMO_PREFIX = 'demo_';

  /* ---------- Enums (PRD section 11 — single source of truth) ---------- */
  const ENUMS = Object.freeze({
    status: Object.freeze(['new_interest', 'contacted', 'site_review', 'proposal', 'signed', 'preparing_open', 'open', 'lost']),
    pipeline: Object.freeze(['new_interest', 'contacted', 'site_review', 'proposal', 'signed', 'preparing_open', 'open']),
    role: Object.freeze(['BD', 'MKT', 'CS']),
    site_model: Object.freeze(['bay', 'drivethru_inline', 'drivethru_inout', 'unknown']),
    activity_type: Object.freeze(['bd_note', 'dept_comment', 'status_change', 'system']),
    budget_range: Object.freeze(['lt_1m', '1m_to_2m', 'gt_2m', 'unknown']),
    has_site: Object.freeze(['yes', 'no', 'unknown'])
  });

  const ACCOUNT_FIELDS = Object.freeze([
    'account_id', 'full_name', 'phone', 'line_id', 'email', 'source', 'interested_at', 'province',
    'site_model', 'has_site', 'budget_range', 'readiness_note', 'status', 'owner_user_id',
    'next_followup_at', 'first_contacted_at', 'lost_reason', 'is_deleted', 'created_at', 'updated_at'
  ]);
  const ACTIVITY_FIELDS = Object.freeze([
    'activity_id', 'account_id', 'type', 'body', 'from_status', 'to_status', 'author_user_id', 'author_role', 'created_at'
  ]);
  const USER_FIELDS = Object.freeze(['user_id', 'display_name', 'role', 'is_head']);

  // Fields BD may set through the add/edit form. Status-related fields change only via changeStatus().
  const EDITABLE_FIELDS = Object.freeze([
    'full_name', 'phone', 'line_id', 'email', 'source', 'interested_at', 'province', 'site_model',
    'has_site', 'budget_range', 'readiness_note', 'owner_user_id', 'next_followup_at'
  ]);

  /* ---------- Thai UI labels ---------- */
  const LABELS = Object.freeze({
    status: {
      new_interest: 'สนใจใหม่', contacted: 'ติดต่อแล้ว', site_review: 'ดูทำเล/พื้นที่', proposal: 'ส่งข้อเสนอ',
      signed: 'เซ็นสัญญา', preparing_open: 'เตรียมเปิดสาขา', open: 'เปิดสาขาแล้ว', lost: 'ไม่ไปต่อ'
    },
    role: { BD: 'BD', MKT: 'MKT', CS: 'CS' },
    site_model: { bay: 'แบบ Bay (ช่องล้าง)', drivethru_inline: 'Drive-thru แบบ Inline', drivethru_inout: 'Drive-thru แบบ In-Out', unknown: 'ยังไม่ระบุ' },
    budget_range: { lt_1m: 'น้อยกว่า 1 ล้านบาท', '1m_to_2m': '1–2 ล้านบาท', gt_2m: 'มากกว่า 2 ล้านบาท', unknown: 'ยังไม่ระบุ' },
    has_site: { yes: 'มีพื้นที่แล้ว', no: 'ยังไม่มีพื้นที่', unknown: 'ยังไม่ระบุ' },
    activity_type: { bd_note: 'บันทึกการคุย', dept_comment: 'คอมเมนต์', status_change: 'เปลี่ยนสถานะ', system: 'ระบบ' },
    field: {
      full_name: 'ชื่อลูกค้า', phone: 'เบอร์โทร', line_id: 'LINE ID', email: 'Email', source: 'ช่องทางที่มา',
      interested_at: 'วันที่แจ้งความสนใจ', province: 'จังหวัด', site_model: 'รูปแบบสาขาที่สนใจ', has_site: 'พื้นที่',
      budget_range: 'งบประมาณ', readiness_note: 'หมายเหตุความพร้อม', status: 'สถานะ', owner_user_id: 'ผู้รับผิดชอบ',
      next_followup_at: 'นัดครั้งต่อไป', first_contacted_at: 'ติดต่อครั้งแรก', lost_reason: 'เหตุผลที่ไม่ไปต่อ',
      is_deleted: 'ถูกลบ', created_at: 'สร้างเมื่อ', updated_at: 'แก้ไขล่าสุด', contact: 'ช่องทางติดต่อ'
    }
  });

  /* ---------- Errors ---------- */
  class ValidationError extends Error {
    constructor(errors) { super('validation_failed'); this.name = 'ValidationError'; this.errors = errors; }
  }
  class PermissionError extends Error {
    constructor(action) { super('permission_denied:' + action); this.name = 'PermissionError'; this.action = action; }
  }
  class DuplicateError extends Error {
    constructor(existing) { super('duplicate_phone'); this.name = 'DuplicateError'; this.existing = existing; }
  }

  /* ---------- Clock (injectable for tests) ---------- */
  const Clock = { now: () => new Date() };

  /* ---------- Util ---------- */
  const Util = {
    nowIso() { return Clock.now().toISOString(); },
    uid(prefix) {
      const rnd = Math.random().toString(36).slice(2, 8);
      return `${prefix}_${Clock.now().getTime().toString(36)}${rnd}`;
    },
    bkkParts(d) {
      const fmt = new Intl.DateTimeFormat('en-CA', {
        timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23'
      });
      const o = {};
      for (const p of fmt.formatToParts(d)) o[p.type] = p.value;
      return o;
    },
    /** 'YYYY-MM-DD' of the given instant in Asia/Bangkok. */
    bkkDate(x) {
      const d = x instanceof Date ? x : new Date(x);
      if (isNaN(d)) return null;
      const p = Util.bkkParts(d);
      return `${p.year}-${p.month}-${p.day}`;
    },
    /** ISO -> value for <input type="datetime-local"> in Bangkok time. */
    toBkkInput(iso) {
      if (!iso) return '';
      const d = new Date(iso);
      if (isNaN(d)) return '';
      const p = Util.bkkParts(d);
      return `${p.year}-${p.month}-${p.day}T${p.hour}:${p.minute}`;
    },
    /** datetime-local value (Bangkok wall time) -> ISO string with +07:00 offset. */
    fromBkkInput(v) {
      if (!v) return null;
      const m = /^(\d{4}-\d{2}-\d{2})T(\d{2}:\d{2})(:\d{2})?$/.exec(v);
      if (!m) return null;
      return `${m[1]}T${m[2]}:00+07:00`;
    },
    isValidDate(x) { return x != null && x !== '' && !isNaN(new Date(x)); },
    /** Normalize Thai phone numbers so +66 / 0066 / 0 forms compare equal (edge case 3). */
    normalizePhone(p) {
      if (!p) return '';
      let d = String(p).replace(/\D/g, '');
      if (d.startsWith('0066')) d = d.slice(4);
      else if (d.startsWith('66') && d.length >= 11) d = d.slice(2);
      else return d;
      return d.startsWith('0') ? d : '0' + d;
    },
    /** BR-11: Thai national ID = 13 digits, contiguous or in the 1-2345-67890-12-3 layout. */
    containsNationalId(text) {
      if (!text) return false;
      return /(?<!\d)(?:\d{13}|\d[ -]\d{4}[ -]\d{5}[ -]\d{2}[ -]\d)(?!\d)/.test(String(text));
    },
    trimOrNull(v) {
      if (v == null) return null;
      const s = String(v).trim();
      return s === '' ? null : s;
    },
    clone(o) { return o == null ? o : JSON.parse(JSON.stringify(o)); }
  };

  /* ---------- Business rules (PRD section 10) ---------- */
  const NID_MSG = 'ห้ามเก็บเลขบัตรประชาชน (พบตัวเลข 13 หลัก) กรุณาลบออกก่อนบันทึก';

  const Rules = {
    /** BR-01 / BR-02 */
    can(role, action) {
      if (role === 'BD') return true;
      if (role === 'MKT' || role === 'CS') return action === 'read' || action === 'comment';
      return false;
    },
    pipelineIndex(status) { return ENUMS.pipeline.indexOf(status); },
    /** BR-13: signed and later = franchisee, otherwise lead. */
    isFranchisee(status) {
      return status !== 'lost' && Rules.pipelineIndex(status) >= Rules.pipelineIndex('signed');
    },
    needsFollowup(status) { return status !== 'open' && status !== 'lost'; },
    /** BR-03, BR-05, BR-06 (+ edge case 8: today vs overdue). */
    flags(acc, now) {
      now = now || Clock.now();
      const out = [];
      if (!acc || acc.is_deleted) return out;
      if (acc.status === 'new_interest' && !acc.first_contacted_at && Util.isValidDate(acc.interested_at)) {
        const elapsed = now.getTime() - new Date(acc.interested_at).getTime();
        if (elapsed > FIRST_CONTACT_LIMIT_MS) {
          out.push({ code: 'overdue_first_contact', level: 'danger', label: 'เกิน 48 ชม.' });
        } else {
          const left = Math.max(1, Math.ceil((FIRST_CONTACT_LIMIT_MS - elapsed) / HOUR_MS));
          out.push({ code: 'first_contact_pending', level: 'info', label: `ต้องติดต่อภายใน ${left} ชม.` });
        }
      }
      if (Rules.needsFollowup(acc.status)) {
        if (!acc.next_followup_at) {
          out.push({ code: 'no_followup', level: 'muted', label: 'ไม่มีนัดครั้งต่อไป' });
        } else {
          const d = Util.bkkDate(acc.next_followup_at);
          const today = Util.bkkDate(now);
          if (d < today) out.push({ code: 'followup_overdue', level: 'danger', label: 'นัดเลยกำหนด' });
          else if (d === today) out.push({ code: 'followup_today', level: 'warn', label: 'นัดวันนี้' });
        }
      }
      return out;
    },
    /** BR-09, BR-11 + basic field checks. Returns {ok, errors}. */
    validateAccount(acc) {
      const e = {};
      if (!Util.trimOrNull(acc.full_name)) e.full_name = 'กรุณากรอกชื่อลูกค้า';
      if (!Util.trimOrNull(acc.phone) && !Util.trimOrNull(acc.line_id) && !Util.trimOrNull(acc.email)) {
        e.contact = 'ต้องมีช่องทางติดต่ออย่างน้อย 1 ช่อง (เบอร์โทร / LINE / Email)';
      }
      if (Util.trimOrNull(acc.phone)) {
        const n = Util.normalizePhone(acc.phone);
        if (n.length < 9 || n.length > 10) e.phone = 'เบอร์โทรไม่ถูกต้อง (ควรเป็น 9–10 หลัก)';
      }
      if (Util.trimOrNull(acc.email) && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(acc.email.trim())) e.email = 'รูปแบบ Email ไม่ถูกต้อง';
      if (acc.site_model && !ENUMS.site_model.includes(acc.site_model)) e.site_model = 'ค่าไม่ถูกต้อง';
      if (acc.has_site && !ENUMS.has_site.includes(acc.has_site)) e.has_site = 'ค่าไม่ถูกต้อง';
      if (acc.budget_range && !ENUMS.budget_range.includes(acc.budget_range)) e.budget_range = 'ค่าไม่ถูกต้อง';
      if (acc.status && !ENUMS.status.includes(acc.status)) e.status = 'สถานะไม่ถูกต้อง';
      if (acc.interested_at && !Util.isValidDate(acc.interested_at)) e.interested_at = 'วันที่ไม่ถูกต้อง';
      if (acc.next_followup_at && !Util.isValidDate(acc.next_followup_at)) e.next_followup_at = 'วันที่ไม่ถูกต้อง';
      for (const f of ['full_name', 'readiness_note', 'lost_reason', 'source', 'line_id', 'email', 'province']) {
        if (Util.containsNationalId(acc[f])) e[f] = NID_MSG;
      }
      if (acc.status === 'lost' && !Util.trimOrNull(acc.lost_reason)) e.lost_reason = 'กรุณาระบุเหตุผลที่ไม่ไปต่อ';
      return { ok: Object.keys(e).length === 0, errors: e };
    },
    /** BR-11 for notes/comments. */
    validateText(text, { required = true } = {}) {
      const t = Util.trimOrNull(text);
      if (required && !t) return 'กรุณาพิมพ์ข้อความ';
      if (Util.containsNationalId(t)) return NID_MSG;
      return null;
    },
    /** BR-04, BR-07, BR-11 for a status change. */
    validateStatusChange(acc, to, { note, lost_reason, hasBdNote } = {}) {
      const e = {};
      if (!ENUMS.status.includes(to)) e.status = 'สถานะไม่ถูกต้อง';
      else if (to === acc.status) e.status = 'เป็นสถานะนี้อยู่แล้ว';
      const noteErr = Rules.validateText(note, { required: false });
      if (noteErr) e.note = noteErr;
      if (acc.status === 'new_interest' && to !== 'new_interest' && !hasBdNote && !Util.trimOrNull(note)) {
        e.note = 'ต้องมีบันทึกการคุยอย่างน้อย 1 ข้อความก่อนย้ายออกจาก "สนใจใหม่"';
      }
      if (to === 'lost') {
        if (!Util.trimOrNull(lost_reason)) e.lost_reason = 'กรุณาระบุเหตุผลที่ไม่ไปต่อ';
        else if (Util.containsNationalId(lost_reason)) e.lost_reason = NID_MSG;
      }
      return { ok: Object.keys(e).length === 0, errors: e };
    },
    /** NFR-06: remind when last export (or first use) is older than 7 days. */
    exportOverdue(meta, now) {
      now = now || Clock.now();
      const ref = (meta && (meta.last_export_at || meta.first_used_at)) || null;
      if (!ref) return false;
      return now.getTime() - new Date(ref).getTime() > EXPORT_REMINDER_DAYS * 24 * HOUR_MS;
    }
  };


  /* ---------- Dashboard aggregates (read-only, no data model change) ---------- */
  const Stats = {
    ownerMatch(a, owner) { return !owner || (owner === '__none' ? !a.owner_user_id : a.owner_user_id === owner); },
    summarize(accounts, now, { owner } = {}) {
      now = now || Clock.now();
      const list = accounts.filter(a => !a.is_deleted && Stats.ownerMatch(a, owner));
      const byStatus = {}; ENUMS.status.forEach(s => { byStatus[s] = 0; });
      const flagCounts = { overdue_first_contact: 0, first_contact_pending: 0, followup_overdue: 0, followup_today: 0, no_followup: 0 };
      let leadsActive = 0, franchisees = 0, onTime = 0, late = 0;
      for (const a of list) {
        byStatus[a.status] = (byStatus[a.status] || 0) + 1;
        if (Rules.isFranchisee(a.status)) franchisees++; else if (a.status !== 'lost') leadsActive++;
        const fl = Rules.flags(a, now);
        for (const f of fl) if (f.code in flagCounts) flagCounts[f.code]++;
        // PRD section 5 metric: first contact within 48h of interested_at
        if (a.first_contacted_at && Util.isValidDate(a.interested_at) && Util.isValidDate(a.first_contacted_at)) {
          if (new Date(a.first_contacted_at) - new Date(a.interested_at) <= FIRST_CONTACT_LIMIT_MS) onTime++; else late++;
        } else if (fl.some(f => f.code === 'overdue_first_contact')) late++;
      }
      const measured = onTime + late;
      return { total: list.length, byStatus, flagCounts, leadsActive, franchisees, lost: byStatus.lost,
        firstContact: { onTime, late, measured, rate: measured ? onTime / measured : null } };
    },
    byOwner(accounts, users, now) {
      now = now || Clock.now();
      const rows = users.filter(u => u.role === 'BD').map(u => ({ user_id: u.user_id, name: u.display_name }));
      rows.push({ user_id: '__none', name: 'ยังไม่มีผู้รับผิดชอบ' });
      return rows.map(r => {
        const s = Stats.summarize(accounts, now, { owner: r.user_id });
        return Object.assign(r, { total: s.total, leadsActive: s.leadsActive, franchisees: s.franchisees, lost: s.lost,
          overdue: s.flagCounts.overdue_first_contact + s.flagCounts.followup_overdue });
      }).filter(r => r.user_id !== '__none' || r.total > 0);
    }
  };

  /* ---------- CSV helpers (UTF-8 BOM, header = field names) ---------- */
  const CSV = {
    escape(v) {
      if (v == null) return '';
      let s = typeof v === 'boolean' ? String(v) : String(v);
      if (/^[=@]/.test(s) || /^[+-][^\d\s]/.test(s)) s = "'" + s; // spreadsheet formula injection guard
      return /[",\r\n]/.test(s) || /^\s|\s$/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
    },
    stringify(rows, fields) {
      const lines = [fields.join(',')];
      for (const r of rows) lines.push(fields.map(f => CSV.escape(r[f])).join(','));
      return '\uFEFF' + lines.join('\r\n') + '\r\n';
    },
    parse(text) {
      text = String(text || '').replace(/^\uFEFF/, '');
      const rows = [];
      let row = [], field = '', i = 0, q = false;
      while (i < text.length) {
        const c = text[i];
        if (q) {
          if (c === '"') { if (text[i + 1] === '"') { field += '"'; i += 2; continue; } q = false; i++; continue; }
          field += c; i++; continue;
        }
        if (c === '"' && field === '') { q = true; i++; continue; }
        if (c === ',') { row.push(field); field = ''; i++; continue; }
        if (c === '\r') { i++; continue; }
        if (c === '\n') { row.push(field); rows.push(row); row = []; field = ''; i++; continue; }
        field += c; i++;
      }
      if (field !== '' || row.length) { row.push(field); rows.push(row); }
      return rows;
    },
    unguard(s) { return typeof s === 'string' && /^'[=+\-@]/.test(s) ? s.slice(1) : s; }
  };

  /* ---------- Demo data (clearly labelled; ids start with demo_) ---------- */
  const Demo = {
    users() {
      return [
        { user_id: 'u_demo_bd_head', display_name: 'หัวหน้า BD (ตัวอย่าง)', role: 'BD', is_head: true },
        { user_id: 'u_demo_bd_a', display_name: 'BD เอ (ตัวอย่าง)', role: 'BD', is_head: false },
        { user_id: 'u_demo_bd_b', display_name: 'BD บี (ตัวอย่าง)', role: 'BD', is_head: false },
        { user_id: 'u_demo_mkt', display_name: 'MKT (ตัวอย่าง)', role: 'MKT', is_head: false },
        { user_id: 'u_demo_cs', display_name: 'CS (ตัวอย่าง)', role: 'CS', is_head: false }
      ];
    },
    build(now) {
      now = now || Clock.now();
      const t = h => new Date(now.getTime() + h * HOUR_MS).toISOString();
      const day = d => { // Bangkok 10:00 on now + d days
        const base = Util.bkkDate(new Date(now.getTime() + d * 24 * HOUR_MS));
        return `${base}T10:00:00+07:00`;
      };
      const A = [];
      const X = [];
      let seq = 0;
      const act = (account_id, type, body, author, role, at, from_status = null, to_status = null) => {
        X.push({ activity_id: `demo_act_${String(++seq).padStart(3, '0')}`, account_id, type, body, from_status, to_status, author_user_id: author, author_role: role, created_at: at });
      };
      const acc = (o) => {
        const rec = Object.assign({
          phone: null, line_id: null, email: null, source: null, province: null, site_model: 'unknown', has_site: 'unknown',
          budget_range: 'unknown', readiness_note: null, owner_user_id: 'u_demo_bd_a', next_followup_at: null,
          first_contacted_at: null, lost_reason: null, is_deleted: false
        }, o);
        rec.created_at = rec.created_at || rec.interested_at;
        rec.updated_at = rec.updated_at || rec.created_at;
        A.push(rec);
        act(rec.account_id, 'system', 'สร้างลูกค้าใหม่', rec.owner_user_id, 'BD', rec.created_at, null, 'new_interest');
        return rec;
      };
      const move = (rec, from, to, by, at, note) => {
        if (note) act(rec.account_id, 'bd_note', note, by, 'BD', at);
        act(rec.account_id, 'status_change', '', by, 'BD', at, from, to);
      };

      acc({ account_id: 'demo_01', full_name: 'คุณสมชาย ใจดี', phone: '081-000-0001', line_id: 'demo.somchai', source: 'Facebook', province: 'ชลบุรี',
        interested_at: t(-60), status: 'new_interest', site_model: 'bay', readiness_note: 'สนใจเปิดใกล้มหาวิทยาลัย' });

      acc({ account_id: 'demo_02', full_name: 'คุณมานี มีทรัพย์', phone: '+66 81 000 0002', email: 'demo02@example.com', source: 'เว็บไซต์', province: 'นนทบุรี',
        interested_at: t(-5), status: 'new_interest', owner_user_id: 'u_demo_bd_b', next_followup_at: day(1), budget_range: '1m_to_2m' });

      const r3 = acc({ account_id: 'demo_03', full_name: 'คุณวีระ ก้าวหน้า', phone: '081-000-0003', line_id: 'demo.weera', source: 'งานแฟร์แฟรนไชส์', province: 'เชียงใหม่',
        interested_at: t(-24 * 10), status: 'contacted', first_contacted_at: t(-24 * 9), next_followup_at: day(-2), site_model: 'drivethru_inline', has_site: 'no', budget_range: '1m_to_2m' });
      move(r3, 'new_interest', 'contacted', 'u_demo_bd_a', t(-24 * 9), 'โทรคุยครั้งแรก สนใจ Drive-thru ขอข้อมูลงบลงทุนเพิ่ม');

      const r4 = acc({ account_id: 'demo_04', full_name: 'คุณสุดา รักงาน', phone: '081-000-0004', email: 'demo04@example.com', source: 'แนะนำต่อ', province: 'ขอนแก่น',
        interested_at: t(-24 * 20), status: 'site_review', first_contacted_at: t(-24 * 19), next_followup_at: day(0), site_model: 'drivethru_inout', has_site: 'yes', budget_range: 'gt_2m',
        readiness_note: 'มีที่ดินติดถนนมิตรภาพ ประมาณ 1 ไร่', owner_user_id: 'u_demo_bd_head' });
      move(r4, 'new_interest', 'contacted', 'u_demo_bd_head', t(-24 * 19), 'คุยทาง LINE แล้ว ส่ง company profile ให้');
      move(r4, 'contacted', 'site_review', 'u_demo_bd_head', t(-24 * 12), 'นัดลงพื้นที่ดูทำเลวันนี้');

      const r5 = acc({ account_id: 'demo_05', full_name: 'คุณประเสริฐ ทองดี', phone: '081-000-0005', source: 'Facebook', province: 'ภูเก็ต',
        interested_at: t(-24 * 30), status: 'proposal', first_contacted_at: t(-24 * 29), site_model: 'bay', has_site: 'yes', budget_range: 'gt_2m', owner_user_id: 'u_demo_bd_b' });
      move(r5, 'new_interest', 'contacted', 'u_demo_bd_b', t(-24 * 29), 'โทรคุยแล้ว สนใจมาก');
      move(r5, 'contacted', 'site_review', 'u_demo_bd_b', t(-24 * 22), null);
      move(r5, 'site_review', 'proposal', 'u_demo_bd_b', t(-24 * 6), 'ส่งข้อเสนอแพ็กเกจ 4 Bay แล้ว รอตอบกลับ');

      const r6 = acc({ account_id: 'demo_06', full_name: 'คุณอรุณี แสงทอง', phone: '081-000-0006', email: 'demo06@example.com', source: 'เว็บไซต์', province: 'นครราชสีมา',
        interested_at: t(-24 * 60), status: 'signed', first_contacted_at: t(-24 * 59), next_followup_at: day(3), site_model: 'drivethru_inline', has_site: 'yes', budget_range: 'gt_2m' });
      move(r6, 'new_interest', 'contacted', 'u_demo_bd_a', t(-24 * 59), 'คุยครั้งแรก');
      move(r6, 'contacted', 'site_review', 'u_demo_bd_a', t(-24 * 45), null);
      move(r6, 'site_review', 'proposal', 'u_demo_bd_a', t(-24 * 30), null);
      move(r6, 'proposal', 'signed', 'u_demo_bd_a', t(-24 * 5), 'เซ็นสัญญาเรียบร้อย');

      const r7 = acc({ account_id: 'demo_07', full_name: 'คุณกิตติ พัฒนา', phone: '081-000-0007', line_id: 'demo.kitti', source: 'งานแฟร์แฟรนไชส์', province: 'สมุทรปราการ',
        interested_at: t(-24 * 120), status: 'preparing_open', first_contacted_at: t(-24 * 119), next_followup_at: day(7), site_model: 'bay', has_site: 'yes', budget_range: '1m_to_2m', owner_user_id: 'u_demo_bd_head' });
      move(r7, 'new_interest', 'contacted', 'u_demo_bd_head', t(-24 * 119), null);
      move(r7, 'contacted', 'site_review', 'u_demo_bd_head', t(-24 * 100), null);
      move(r7, 'site_review', 'proposal', 'u_demo_bd_head', t(-24 * 80), null);
      move(r7, 'proposal', 'signed', 'u_demo_bd_head', t(-24 * 40), null);
      move(r7, 'signed', 'preparing_open', 'u_demo_bd_head', t(-24 * 10), 'เริ่มก่อสร้างแล้ว คาดเปิดต้นเดือนหน้า');
      act('demo_07', 'dept_comment', 'MKT: ขอวันเปิดที่แน่นอนเพื่อวางแผนโปรโมชันเปิดสาขา', 'u_demo_mkt', 'MKT', t(-24 * 2));

      const r8 = acc({ account_id: 'demo_08', full_name: 'คุณนภา สดใส', phone: '081-000-0008', email: 'demo08@example.com', source: 'แนะนำต่อ', province: 'กรุงเทพมหานคร',
        interested_at: t(-24 * 200), status: 'open', first_contacted_at: t(-24 * 199), site_model: 'drivethru_inout', has_site: 'yes', budget_range: 'gt_2m', owner_user_id: 'u_demo_bd_b' });
      move(r8, 'new_interest', 'contacted', 'u_demo_bd_b', t(-24 * 199), null);
      move(r8, 'contacted', 'site_review', 'u_demo_bd_b', t(-24 * 180), null);
      move(r8, 'site_review', 'proposal', 'u_demo_bd_b', t(-24 * 160), null);
      move(r8, 'proposal', 'signed', 'u_demo_bd_b', t(-24 * 120), null);
      move(r8, 'signed', 'preparing_open', 'u_demo_bd_b', t(-24 * 60), null);
      move(r8, 'preparing_open', 'open', 'u_demo_bd_b', t(-24 * 14), 'เปิดสาขาเรียบร้อย');
      act('demo_08', 'dept_comment', 'CS: รับเรื่องดูแลหลังเปิดสาขาแล้ว', 'u_demo_cs', 'CS', t(-24 * 13));

      const r9 = acc({ account_id: 'demo_09', full_name: 'คุณธนา มั่นคง', phone: '081-000-0009', source: 'Facebook', province: 'ระยอง',
        interested_at: t(-24 * 40), status: 'lost', first_contacted_at: t(-24 * 39), lost_reason: 'งบประมาณยังไม่พอในตอนนี้ ขอกลับมาคุยปีหน้า', budget_range: 'lt_1m' });
      move(r9, 'new_interest', 'contacted', 'u_demo_bd_a', t(-24 * 39), 'คุยแล้ว งบไม่ถึง');
      act('demo_09', 'status_change', 'เหตุผล: งบประมาณยังไม่พอในตอนนี้ ขอกลับมาคุยปีหน้า', 'u_demo_bd_a', 'BD', t(-24 * 30), 'contacted', 'lost');

      const r10 = acc({ account_id: 'demo_10', full_name: 'คุณปิยะ ชื่นใจ', phone: '081-000-0010', source: 'เว็บไซต์', province: 'สงขลา',
        interested_at: t(-24 * 15), status: 'contacted', first_contacted_at: t(-24 * 14), next_followup_at: day(2), is_deleted: true });
      move(r10, 'new_interest', 'contacted', 'u_demo_bd_a', t(-24 * 14), 'ข้อมูลซ้ำกับ lead อื่น');
      act('demo_10', 'system', 'ลบ (ย้ายไปถังขยะ)', 'u_demo_bd_a', 'BD', t(-24 * 1));

      return { accounts: A, activities: X };
    }
  };

  /* ---------- DataStore: the only module that touches persistence ---------- */
  function createDataStore(storage, opts = {}) {
    const KEY = opts.key || 'wag_franchise_tracker_v1';
    let wasFresh = false;
    let recoveredFromCorrupt = false;
    let state = load();

    function emptyState() {
      return { schema_version: SCHEMA_VERSION, users: [], accounts: [], activities: [], meta: { first_used_at: Util.nowIso(), last_export_at: null } };
    }
    function load() {
      const raw = storage.getItem(KEY);
      if (!raw) { wasFresh = true; return emptyState(); }
      try {
        const s = JSON.parse(raw);
        if (!s || !Array.isArray(s.accounts)) throw new Error('bad_shape');
        s.users = s.users || []; s.activities = s.activities || []; s.meta = s.meta || { first_used_at: Util.nowIso(), last_export_at: null };
        return s;
      } catch (err) {
        // Never silently overwrite unreadable data: keep a copy aside.
        storage.setItem(`${KEY}_corrupt_${Date.now()}`, raw);
        recoveredFromCorrupt = true;
        wasFresh = true;
        return emptyState();
      }
    }
    function save() { storage.setItem(KEY, JSON.stringify(state)); }
    function requireRole(actor, action) {
      if (!actor || !Rules.can(actor.role, action)) throw new PermissionError(action);
    }
    function findAcc(id) {
      const a = state.accounts.find(x => x.account_id === id);
      if (!a) throw new Error('not_found:' + id);
      return a;
    }
    function log(account_id, type, body, actor, extra = {}) {
      const a = {
        activity_id: Util.uid('act'), account_id, type, body: body || '',
        from_status: extra.from_status || null, to_status: extra.to_status || null,
        author_user_id: actor ? actor.user_id : null, author_role: actor ? actor.role : null,
        created_at: extra.created_at || Util.nowIso()
      };
      state.activities.push(a);
      return a;
    }
    function sanitize(input) {
      const out = {};
      for (const f of EDITABLE_FIELDS) {
        if (!(f in input)) continue;
        out[f] = Util.trimOrNull(input[f]);
      }
      return out;
    }
    function fmtFollowup(iso) {
      if (!iso) return '-';
      const p = Util.bkkParts(new Date(iso));
      return `${p.day}/${p.month}/${p.year} ${p.hour}:${p.minute}`;
    }
    function hasBdNote(id) { return state.activities.some(a => a.account_id === id && a.type === 'bd_note'); }

    const api = {
      KEY,
      get wasFresh() { return wasFresh; },
      get recoveredFromCorrupt() { return recoveredFromCorrupt; },
      meta() { return Util.clone(state.meta); },

      /* users */
      listUsers(role) { return Util.clone(state.users.filter(u => !role || u.role === role)); },
      getUser(id) { return Util.clone(state.users.find(u => u.user_id === id) || null); },

      /* accounts */
      listAccounts({ includeDeleted = false, onlyDeleted = false } = {}) {
        return Util.clone(state.accounts.filter(a => onlyDeleted ? a.is_deleted : (includeDeleted || !a.is_deleted)));
      },
      getAccount(id) { return Util.clone(state.accounts.find(a => a.account_id === id) || null); },
      hasBdNote,
      /** BR-10: duplicate phone among active records. */
      findDuplicatePhone(phone, excludeId) {
        const n = Util.normalizePhone(phone);
        if (!n) return null;
        return Util.clone(state.accounts.find(a => !a.is_deleted && a.account_id !== excludeId && Util.normalizePhone(a.phone) === n) || null);
      },
      createAccount(input, actor, { allowDuplicate = false } = {}) {
        requireRole(actor, 'create');
        const data = sanitize(input);
        const rec = Object.assign({
          account_id: Util.uid('acc'), full_name: null, phone: null, line_id: null, email: null, source: null,
          interested_at: null, province: null, site_model: 'unknown', has_site: 'unknown', budget_range: 'unknown',
          readiness_note: null, owner_user_id: actor.user_id, next_followup_at: null
        }, data);
        const now = Util.nowIso();
        Object.assign(rec, {
          interested_at: rec.interested_at || now, status: 'new_interest', first_contacted_at: null, lost_reason: null,
          is_deleted: false, created_at: now, updated_at: now
        });
        rec.site_model = rec.site_model || 'unknown'; rec.has_site = rec.has_site || 'unknown'; rec.budget_range = rec.budget_range || 'unknown';
        const v = Rules.validateAccount(rec);
        if (!v.ok) throw new ValidationError(v.errors);
        if (!allowDuplicate) { const dup = api.findDuplicatePhone(rec.phone); if (dup) throw new DuplicateError(dup); }
        // keep field order stable
        const ordered = {}; for (const f of ACCOUNT_FIELDS) ordered[f] = rec[f] === undefined ? null : rec[f];
        state.accounts.push(ordered);
        log(ordered.account_id, 'system', 'สร้างลูกค้าใหม่', actor, { to_status: 'new_interest' });
        save();
        return Util.clone(ordered);
      },
      updateAccount(id, patch, actor, { allowDuplicate = false } = {}) {
        requireRole(actor, 'edit');
        const acc = findAcc(id);
        if (acc.is_deleted) throw new Error('deleted');
        const data = sanitize(patch);
        const merged = Object.assign({}, acc, data);
        for (const f of ['site_model', 'has_site', 'budget_range']) merged[f] = merged[f] || 'unknown';
        if (!merged.interested_at) merged.interested_at = acc.interested_at;
        const v = Rules.validateAccount(merged);
        if (!v.ok) throw new ValidationError(v.errors);
        const phoneChanged = Util.normalizePhone(merged.phone) !== Util.normalizePhone(acc.phone);
        if (phoneChanged && !allowDuplicate) { const dup = api.findDuplicatePhone(merged.phone, id); if (dup) throw new DuplicateError(dup); }
        const changed = EDITABLE_FIELDS.filter(f => (merged[f] || null) !== (acc[f] || null));
        if (!changed.length) return Util.clone(acc);
        for (const f of changed) acc[f] = merged[f];
        acc.updated_at = Util.nowIso();
        const labels = changed.map(f => LABELS.field[f]);
        let body = 'แก้ไขข้อมูล: ' + labels.join(', ');
        if (changed.includes('next_followup_at')) body += ` (นัดครั้งต่อไป: ${fmtFollowup(acc.next_followup_at)})`;
        log(id, 'system', body, actor);
        save();
        return Util.clone(acc);
      },
      /** FR-03 / BR-04 / BR-07 / BR-12. Forward and backward moves allowed. */
      changeStatus(id, to, { note, lost_reason, next_followup_at } = {}, actor) {
        requireRole(actor, 'change_status');
        const acc = findAcc(id);
        if (acc.is_deleted) throw new Error('deleted');
        const v = Rules.validateStatusChange(acc, to, { note, lost_reason, hasBdNote: hasBdNote(id) });
        if (!v.ok) throw new ValidationError(v.errors);
        if (next_followup_at !== undefined && next_followup_at && !Util.isValidDate(next_followup_at)) {
          throw new ValidationError({ next_followup_at: 'วันที่ไม่ถูกต้อง' });
        }
        const now = Util.nowIso();
        const from = acc.status;
        const noteText = Util.trimOrNull(note);
        if (noteText) log(id, 'bd_note', noteText, actor, { created_at: now });
        acc.status = to;
        if (from === 'new_interest' && !acc.first_contacted_at) acc.first_contacted_at = now;
        let body = '';
        const fi = Rules.pipelineIndex(from), ti = Rules.pipelineIndex(to);
        if (fi >= 0 && ti >= 0 && ti < fi) body = 'ย้อนสถานะ';
        if (to === 'lost') { acc.lost_reason = Util.trimOrNull(lost_reason); body = 'เหตุผล: ' + acc.lost_reason; }
        if (from === 'lost') body = 'กลับมาติดตามอีกครั้ง';
        log(id, 'status_change', body, actor, { from_status: from, to_status: to, created_at: now });
        if (next_followup_at !== undefined) {
          const nf = Util.trimOrNull(next_followup_at);
          if ((nf || null) !== (acc.next_followup_at || null)) {
            acc.next_followup_at = nf;
            log(id, 'system', nf ? `ตั้งนัดครั้งต่อไป: ${fmtFollowup(nf)}` : 'ล้างนัดครั้งต่อไป', actor, { created_at: now });
          }
        }
        acc.updated_at = now;
        save();
        return Util.clone(acc);
      },
      /** FR-04 / FR-07: BD note (with optional next follow-up) or MKT/CS comment. */
      addEntry(id, body, actor, { next_followup_at } = {}) {
        requireRole(actor, 'comment');
        const acc = findAcc(id);
        if (acc.is_deleted) throw new Error('deleted');
        const isBD = actor.role === 'BD';
        if (next_followup_at !== undefined && !isBD) throw new PermissionError('set_followup');
        const nf = next_followup_at === undefined ? undefined : Util.trimOrNull(next_followup_at);
        const followupChanged = nf !== undefined && (nf || null) !== (acc.next_followup_at || null);
        const err = Rules.validateText(body, { required: !followupChanged });
        if (err) throw new ValidationError({ body: err });
        if (nf && !Util.isValidDate(nf)) throw new ValidationError({ next_followup_at: 'วันที่ไม่ถูกต้อง' });
        const now = Util.nowIso();
        const text = Util.trimOrNull(body);
        if (text) log(id, isBD ? 'bd_note' : 'dept_comment', text, actor, { created_at: now });
        if (followupChanged) {
          acc.next_followup_at = nf;
          acc.updated_at = now;
          log(id, 'system', nf ? `ตั้งนัดครั้งต่อไป: ${fmtFollowup(nf)}` : 'ล้างนัดครั้งต่อไป', actor, { created_at: now });
        }
        save();
        return Util.clone(acc);
      },
      /** BR-08 */
      softDelete(id, actor) {
        requireRole(actor, 'delete');
        const acc = findAcc(id);
        if (acc.is_deleted) return Util.clone(acc);
        acc.is_deleted = true; acc.updated_at = Util.nowIso();
        log(id, 'system', 'ลบ (ย้ายไปถังขยะ)', actor);
        save();
        return Util.clone(acc);
      },
      restore(id, actor) {
        requireRole(actor, 'restore');
        const acc = findAcc(id);
        if (!acc.is_deleted) return Util.clone(acc);
        acc.is_deleted = false; acc.updated_at = Util.nowIso();
        log(id, 'system', 'กู้คืนจากถังขยะ', actor);
        save();
        return Util.clone(acc);
      },

      /* activities */
      listActivities(accountId) {
        return Util.clone(state.activities.filter(a => a.account_id === accountId)
          .sort((a, b) => (b.created_at > a.created_at ? 1 : b.created_at < a.created_at ? -1 : (b.activity_id > a.activity_id ? 1 : -1))));
      },

      /* demo data */
      isDemoId(id) { return typeof id === 'string' && id.startsWith(DEMO_PREFIX); },
      hasDemo() { return state.accounts.some(a => api.isDemoId(a.account_id)); },
      hasRealData() { return state.accounts.some(a => !api.isDemoId(a.account_id)); },
      ensureUsers() {
        if (!state.users.length) { state.users = Demo.users(); save(); }
      },
      seedDemo() {
        for (const u of Demo.users()) if (!state.users.some(x => x.user_id === u.user_id)) state.users.push(u);
        const d = Demo.build(Clock.now());
        state.accounts = state.accounts.filter(a => !api.isDemoId(a.account_id)).concat(d.accounts.map(a => {
          const o = {}; for (const f of ACCOUNT_FIELDS) o[f] = a[f] === undefined ? null : a[f]; return o;
        }));
        state.activities = state.activities.filter(a => !api.isDemoId(a.account_id)).concat(d.activities);
        save();
      },
      clearDemo() {
        state.accounts = state.accounts.filter(a => !api.isDemoId(a.account_id));
        state.activities = state.activities.filter(a => !api.isDemoId(a.account_id));
        // Drop demo users only when real users exist (server mode), so local mode keeps a usable role switcher.
        if (state.users.some(u => !String(u.user_id).startsWith('u_demo_'))) {
          state.users = state.users.filter(u => !String(u.user_id).startsWith('u_demo_'));
        }
        save();
      },

      /* export (FR-09, section 12) */
      exportData() {
        return { app: 'wag-franchise-tracker', schema_version: SCHEMA_VERSION, exported_at: Util.nowIso(),
          users: Util.clone(state.users), accounts: Util.clone(state.accounts), activities: Util.clone(state.activities) };
      },
      accountsCSV() { return CSV.stringify(state.accounts, ACCOUNT_FIELDS); },
      activitiesCSV() { return CSV.stringify(state.activities, ACTIVITY_FIELDS); },
      markExported() { state.meta.last_export_at = Util.nowIso(); save(); },

      /* import: plan first (summary shown to user), then apply. Merge by account_id, newer updated_at wins. */
      planImportJSON(obj) {
        const plan = newPlan('json');
        if (!obj || typeof obj !== 'object' || !Array.isArray(obj.accounts)) {
          plan.fatal = 'ไฟล์ JSON ไม่ใช่ไฟล์สำรองของ WAG Franchise Tracker (ไม่พบ accounts)';
          return plan;
        }
        (obj.accounts || []).forEach((raw, i) => classify(plan, raw, `บัญชีลูกค้าลำดับที่ ${i + 1}`, false));
        const knownIds = new Set(state.accounts.map(a => a.account_id).concat(plan.add.map(a => a.account_id)));
        const existingActs = new Set(state.activities.map(a => a.activity_id));
        (obj.activities || []).forEach((raw, i) => {
          const label = `activity ลำดับที่ ${i + 1}`;
          if (!raw || !raw.activity_id || !raw.account_id) { plan.errors.push({ row: label, message: 'ไม่มี activity_id หรือ account_id' }); return; }
          if (existingActs.has(raw.activity_id)) return;
          if (!ENUMS.activity_type.includes(raw.type)) { plan.errors.push({ row: label, message: `type ไม่ถูกต้อง: ${raw.type}` }); return; }
          if (!knownIds.has(raw.account_id)) { plan.errors.push({ row: label, message: `ไม่พบลูกค้า ${raw.account_id}` }); return; }
          if (Util.containsNationalId(raw.body)) { plan.errors.push({ row: label, message: NID_MSG }); return; }
          const o = {}; for (const f of ACTIVITY_FIELDS) o[f] = raw[f] === undefined ? null : raw[f];
          plan.activities.push(o);
        });
        (obj.users || []).forEach(u => {
          if (u && u.user_id && ENUMS.role.includes(u.role) && !state.users.some(x => x.user_id === u.user_id)) {
            plan.users.push({ user_id: u.user_id, display_name: String(u.display_name || u.user_id), role: u.role, is_head: !!u.is_head });
          }
        });
        return plan;
      },
      planImportCSV(text) {
        const plan = newPlan('csv');
        const rows = CSV.parse(text);
        if (!rows.length) { plan.fatal = 'ไฟล์ว่าง'; return plan; }
        const header = rows[0].map(h => h.trim());
        if (!header.includes('full_name')) {
          plan.fatal = 'หัวคอลัมน์ไม่ตรงรูปแบบ (ต้องมีอย่างน้อย full_name และชื่อคอลัมน์ตรงกับชื่อ field เช่น phone, line_id, email)';
          return plan;
        }
        const unknown = header.filter(h => h && !ACCOUNT_FIELDS.includes(h));
        if (unknown.length) plan.notes.push(`ข้ามคอลัมน์ที่ไม่รู้จัก: ${unknown.join(', ')}`);
        for (let r = 1; r < rows.length; r++) {
          const cells = rows[r];
          if (cells.every(c => !String(c).trim())) { plan.skipped_empty += 1; continue; }
          const raw = {};
          header.forEach((h, i) => { if (ACCOUNT_FIELDS.includes(h)) raw[h] = CSV.unguard(cells[i] == null ? '' : cells[i]); });
          classify(plan, raw, `แถวที่ ${r + 1}`, true);
        }
        return plan;
      },
      applyImport(plan, actor) {
        requireRole(actor, 'import');
        if (plan.fatal) throw new Error(plan.fatal);
        for (const u of plan.users) if (!state.users.some(x => x.user_id === u.user_id)) state.users.push(u);
        for (const a of plan.add) {
          state.accounts.push(a);
        }
        for (const a of plan.update) {
          const i = state.accounts.findIndex(x => x.account_id === a.account_id);
          if (i >= 0) state.accounts[i] = a;
        }
        const existingActs = new Set(state.activities.map(a => a.activity_id));
        for (const x of plan.activities) if (!existingActs.has(x.activity_id)) state.activities.push(x);
        for (const a of plan.add) log(a.account_id, 'system', 'นำเข้าจากไฟล์ (รายการใหม่)', actor);
        for (const a of plan.update) log(a.account_id, 'system', 'นำเข้าจากไฟล์ (อัปเดตเป็นข้อมูลที่ใหม่กว่า)', actor);
        save();
        return { added: plan.add.length, updated: plan.update.length, activities: plan.activities.length };
      }
    };

    function newPlan(source) {
      return { source, add: [], update: [], skip: [], activities: [], users: [], errors: [], notes: [], skipped_empty: 0, fatal: null };
    }
    function classify(plan, raw, label, allowNewId) {
      const now = Util.nowIso();
      const a = {};
      for (const f of ACCOUNT_FIELDS) {
        let v = raw[f];
        if (typeof v === 'string') v = v.trim();
        a[f] = v === '' || v === undefined ? null : v;
      }
      if (!a.account_id) {
        if (!allowNewId) { plan.errors.push({ row: label, message: 'ไม่มี account_id' }); return; }
        a.account_id = Util.uid('acc');
      }
      a.status = a.status || 'new_interest';
      for (const f of ['site_model', 'has_site', 'budget_range']) a[f] = a[f] || 'unknown';
      a.is_deleted = a.is_deleted === true || a.is_deleted === 'true' || a.is_deleted === '1' || a.is_deleted === 1;
      a.created_at = a.created_at || now;
      a.updated_at = a.updated_at || a.created_at;
      a.interested_at = a.interested_at || a.created_at;
      const v = Rules.validateAccount(a);
      for (const f of ['created_at', 'updated_at', 'first_contacted_at']) {
        if (a[f] && !Util.isValidDate(a[f])) v.errors[f] = 'วันที่ไม่ถูกต้อง';
      }
      const errs = Object.entries(v.errors);
      if (errs.length) {
        plan.errors.push({ row: `${label}${a.full_name ? ' (' + a.full_name + ')' : ''}`, message: errs.map(([f, m]) => `${LABELS.field[f] || f}: ${m}`).join(' · ') });
        return;
      }
      const existing = state.accounts.find(x => x.account_id === a.account_id) || plan.add.find(x => x.account_id === a.account_id);
      if (!existing) plan.add.push(a);
      else if (new Date(a.updated_at) > new Date(existing.updated_at)) plan.update.push(a);
      else plan.skip.push({ account_id: a.account_id, full_name: a.full_name, reason: 'ข้อมูลในเครื่องนี้ใหม่กว่าหรือเท่ากัน' });
    }

    return api;
  }

  root.WAG = {
    SCHEMA_VERSION, ENUMS, LABELS, ACCOUNT_FIELDS, ACTIVITY_FIELDS, USER_FIELDS, EDITABLE_FIELDS,
    Clock, Util, Rules, Stats, CSV, Demo, createDataStore, ValidationError, PermissionError, DuplicateError
  };
})(typeof window !== 'undefined' ? window : globalThis);
