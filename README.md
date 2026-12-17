# WAG Franchise Tracker (BD-fr)

เครื่องมือภายในทีม BD ของ Lodon Wash & GO สำหรับติดตามลูกค้าแฟรนไชส์ (lead → แฟรนไชซี)

## 2 โหมด จากโค้ดชุดเดียวกัน
| โหมด | เปิดอย่างไร | ข้อมูลอยู่ที่ | สิทธิ์ |
|---|---|---|---|
| **Server** (ใช้จริง) | URL บน Vercel | Neon Postgres (ข้อมูลชุดเดียวกันทุกคน) | login ด้วย Neon Auth, บทบาทมาจากตาราง `app_user`, server ตรวจทุกการแก้ไข |
| **Local** (ทดลอง/offline) | ดับเบิลคลิก `public/index.html` | localStorage ของเครื่องนั้น | สลับบทบาทบนหน้าจอ (ไม่ใช่ security) |

## ผู้ใช้งาน (server mode) — login ด้วย username + รหัสผ่าน
1. ครั้งแรก: เปิดเว็บ → ฟอร์ม "ตั้งค่าผู้ดูแลคนแรก" → ตั้ง username + รหัสผ่าน → กลายเป็นหัวหน้า BD (admin)
2. หัวหน้า BD เพิ่มคนอื่นที่เมนู **ผู้ใช้งาน** (username, ชื่อที่แสดง, บทบาท BD/MKT/CS, รหัสผ่านเริ่มต้น) แล้วส่ง username/รหัสให้เจ้าตัวเอง
3. รีเซ็ตรหัสผ่าน / ปิด-เปิดสิทธิ์ ทำในหน้าเดียวกัน (ไม่ลบผู้ใช้ เพื่อเก็บประวัติ)
- เบื้องหลัง: Neon Auth ไม่มี username login จึงแปลง username เป็นอีเมลภายใน `username@bd-fr.invalid` (ส่งเมลไม่ได้จริง) ⇒ ไม่มี "ลืมรหัสผ่าน" ทางอีเมล ต้องให้หัวหน้า BD รีเซ็ต
- username: a-z 0-9 . _ - ยาว 3–30 ตัว (ตัวพิมพ์เล็ก)

## Environment variables (Vercel)
- `DATABASE_URL` — Neon pooled connection string (secret)
- `NEON_AUTH_BASE_URL` — Neon Auth base URL (used by `api/auth-proxy.js` via rewrite `/api/auth/*`, the same-origin auth proxy)

## Tests
- `npm test` — business rules (PRD §7, §10) + server permission tests
- `node tests/e2e.js` — UI end-to-end in headless Chrome (needs Playwright), local mode

## Code map
- `public/core.js` — enums, `Rules` (BR-01..13), `Stats`, `CSV`, `createDataStore()`; used by browser **and** server
- `public/app.js` — screens + `mutate()` (local DataStore or `/api/op`)
- `lib/server.js` — JWT verify (JWKS), load/save Postgres, `runOp()`
