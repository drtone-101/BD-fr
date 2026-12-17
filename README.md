# WAG Franchise Tracker (v1, Phase 1)

เปิดไฟล์ `index.html` ด้วย Chrome/Edge (ดับเบิลคลิกได้เลย ไม่ต้องติดตั้งอะไร ใช้ offline ได้)

- ข้อมูลเก็บใน localStorage ของเบราว์เซอร์เครื่องนั้น ไม่แชร์ข้ามเครื่อง → กด Export JSON สำรองสม่ำเสมอ
- ครั้งแรกจะมีข้อมูลตัวอย่าง (ป้าย DEMO) กด "ล้างข้อมูลตัวอย่าง" ก่อนใช้จริง
- คีย์ลัด: `/` = ค้นหา, `n` = เพิ่มลูกค้า (BD), `Esc` = ปิดหน้าต่าง

## Tests
- Business rules + acceptance criteria: `node --test tests/rules.test.js` (Node 18+)
- UI end-to-end (headless Chrome, needs Playwright): `node tests/e2e.js`

## Code map (inside index.html)
- `<script id="core">` — `ENUMS`, `Rules` (BR-01..13), `CSV`, `Demo`, `createDataStore()` (the only module touching storage; swap for an API later)
- `<script id="ui">` — screens: list, detail, add/edit, import/export, trash
- `:root` CSS variables — WAG brand tokens
