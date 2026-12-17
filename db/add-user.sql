-- Give someone access. Run in the Neon SQL editor (project wag-franchise-tracker).
-- They then open the site, choose "ลงทะเบียนครั้งแรก" with the SAME email, and verify it with the emailed code.
insert into app_user (user_id, display_name, role, is_head, email)
values ('u_' || substr(md5(random()::text), 1, 10), 'ชื่อที่แสดง', 'BD', false, 'name@company.com');
-- role: 'BD' (edit everything) | 'MKT' | 'CS' (read + comment)
-- Remove access: update app_user set is_active = false where email = 'name@company.com';
