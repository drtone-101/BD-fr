# CHANGELOG — WAG Franchise Tracker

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
