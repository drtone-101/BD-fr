# CHANGELOG — WAG Franchise Tracker

## v2.1.0 — 2026-12-17 (login ด้วย username)
Requested by the user: login with a custom username + password instead of email.
### Data model
- `app_user.username` (text, unique) added. `email` stays but is no longer used for login.
- A login account in Neon Auth uses the internal email `<username>@bd-fr.invalid`; `app_user` is matched by `auth_user_id` only.
### Changed
- Email sign-up and OTP verification removed (email verification turned off in Neon Auth). Public sign-up is closed after the first admin is created.
- First-run "bootstrap" form: the first account becomes BD head + Neon Auth admin.
- New page `#/users` (BD head only): add user, edit name/role, reset password, deactivate/activate. Server: `api/users.js` (Neon Auth admin API), `api/bootstrap.js`.
- No self-service password reset (no real email); the BD head resets passwords.

## v2.0.0 — 2026-12-17 (Phase 3: shared database + real login)
Approved by the user to move beyond Phase 1. Two run modes from the same code:
- **Server mode** (Vercel + Neon): real login with Neon Auth (email + password, email verified by OTP). Roles come from the database and every write is re-checked on the server with the same `core.js` rules.
- **Local mode** (open `public/index.html` as a file): unchanged v1 behaviour with localStorage and the role switcher.

### Data model
- Postgres tables `franchise_account`, `activity` follow PRD section 11 field names and enums (CHECK constraints). Timestamps are `timestamptz`.
- `user` is stored as table `app_user` with the PRD fields (`user_id`, `display_name`, `role`, `is_head`) **plus new fields**: `email` (login email, unique), `auth_user_id` (Neon Auth user id, bound on first verified sign-in), `is_active`, `created_at`.
- New table `app_meta` (key/value) replaces `meta` in localStorage (`first_used_at`, `last_export_at`).
- `owner_user_id` has no foreign key on purpose, so imports with unknown owners do not fail.
- Hard delete is refused server-side except for demo records (`demo_` ids); everything else stays soft-delete (BR-08).

### Structure
- `public/` = static site (`index.html`, `core.js`, `app.js`, `fonts/`); `api/` = Vercel functions (`health`, `me`, `state`, `op`); `lib/server.js` = auth + DB + op runner; `db/schema.sql`, `db/add-user.sql`.
- The single-file `index.html` of v1 is now split into `index.html` + `core.js` + `app.js` + font files (still no build step).

## v1.1.0 — 2026-12-17
### Added
- Dashboard page (`#/dashboard`, all roles): totals, first-contact-within-48h rate (PRD section 5 metric), flag counts, bar chart of accounts per status, per-owner table, owner filter. Every tile/bar/row opens the list with that filter.
- `Stats` module in core (`summarize`, `byOwner`) + 1 new rule test.

### Data model
- No change (schema_version stays 1). Dashboard is computed from existing fields only.
- 48h rate definition: on time = `first_contacted_at - interested_at <= 48h`; late = contacted after 48h, or still `overdue_first_contact`. Leads still inside the 48h window are not counted yet.

## v1.0.0 — 2026-12-17
First v1 build (Deployment Phase 1: single static `index.html`, data in localStorage).

### Data model (schema_version 1) — initial, follows PRD section 11 exactly
- `franchise_account`: account_id, full_name, phone, line_id, email, source, interested_at, province, site_model, has_site, budget_range, readiness_note, status, owner_user_id, next_followup_at, first_contacted_at, lost_reason, is_deleted, created_at, updated_at
- `activity`: activity_id, account_id, type, body, from_status, to_status, author_user_id, author_role, created_at
- `user`: user_id, display_name, role, is_head
- Enums: status, role, site_model, activity_type, budget_range (+ has_site = yes/no/unknown) as in PRD
- Storage: localStorage key `wag_franchise_tracker_v1` → `{ schema_version, users, accounts, activities, meta: { first_used_at, last_export_at } }`
- UI prefs (role, current user) stored separately in `wag_franchise_tracker_ui` (not business data)
- Timestamps: ISO 8601. Date-time inputs are Bangkok wall time saved with `+07:00`.

### Implementation notes (no data model change)
- Demo records use ids starting with `demo_` (users `u_demo_*`) instead of an extra field, so "clear demo" never touches real data.
- Unreadable localStorage is copied to `wag_franchise_tracker_v1_corrupt_<ts>` before starting fresh.
