# WAG Franchise Tracker (BD-fr)

เครื่องมือภายในทีม BD ของ Lodon Wash & GO สำหรับติดตามลูกค้าแฟรนไชส์ (lead → แฟรนไชซี)

## 2 โหมด จากโค้ดชุดเดียวกัน
| โหมด | เปิดอย่างไร | ข้อมูลอยู่ที่ | สิทธิ์ |
|---|---|---|---|
| **Server** (ใช้จริง) | URL บน Vercel | Neon Postgres (ข้อมูลชุดเดียวกันทุกคน) | login ด้วย Neon Auth, บทบาทมาจากตาราง `app_user`, server ตรวจทุกการแก้ไข |
| **Local** (ทดลอง/offline) | ดับเบิลคลิก `public/index.html` | localStorage ของเครื่องนั้น | สลับบทบาทบนหน้าจอ (ไม่ใช่ security) |

## เพิ่มผู้ใช้ (server mode)
1. รัน `db/add-user.sql` ใน Neon SQL editor (ใส่ชื่อ, บทบาท BD/MKT/CS, อีเมล)
2. ให้ผู้ใช้เปิดเว็บ → "ลงทะเบียนครั้งแรก" ด้วยอีเมลเดียวกัน → กรอกรหัสยืนยันจากอีเมล
3. ถอนสิทธิ์: `update app_user set is_active = false where email = '...'`

## Environment variables (Vercel)
- `DATABASE_URL` — Neon pooled connection string (secret)
- `NEON_AUTH_BASE_URL` — Neon Auth base URL (used by `api/auth/[...path].js`, the same-origin auth proxy)

## Tests
- `npm test` — business rules (PRD §7, §10) + server permission tests
- `node tests/e2e.js` — UI end-to-end in headless Chrome (needs Playwright), local mode

## Code map
- `public/core.js` — enums, `Rules` (BR-01..13), `Stats`, `CSV`, `createDataStore()`; used by browser **and** server
- `public/app.js` — screens + `mutate()` (local DataStore or `/api/op`)
- `lib/server.js` — JWT verify (JWKS), load/save Postgres, `runOp()`
