-- WAG Franchise Tracker schema (Neon Postgres). Field names = PRD section 11.
create table if not exists app_user (
  user_id text primary key,
  display_name text not null,
  role text not null check (role in ('BD','MKT','CS')),
  is_head boolean not null default false,
  email text unique,            -- login email; first verified sign-in with this email is bound to auth_user_id
  auth_user_id text unique,     -- Neon Auth user id (JWT sub)
  is_active boolean not null default true,
  created_at timestamptz not null default now()
);
create table if not exists franchise_account (
  account_id text primary key,
  full_name text not null,
  phone text, line_id text, email text, source text,
  interested_at timestamptz,
  province text,
  site_model text not null default 'unknown' check (site_model in ('bay','drivethru_inline','drivethru_inout','unknown')),
  has_site text not null default 'unknown' check (has_site in ('yes','no','unknown')),
  budget_range text not null default 'unknown' check (budget_range in ('lt_1m','1m_to_2m','gt_2m','unknown')),
  readiness_note text,
  status text not null check (status in ('new_interest','contacted','site_review','proposal','signed','preparing_open','open','lost')),
  owner_user_id text,
  next_followup_at timestamptz,
  first_contacted_at timestamptz,
  lost_reason text,
  is_deleted boolean not null default false,
  created_at timestamptz not null,
  updated_at timestamptz not null
);
create table if not exists activity (
  activity_id text primary key,
  account_id text not null references franchise_account(account_id) on delete cascade,
  type text not null check (type in ('bd_note','dept_comment','status_change','system')),
  body text not null default '',
  from_status text, to_status text,
  author_user_id text,
  author_role text check (author_role in ('BD','MKT','CS')),
  created_at timestamptz not null
);
create index if not exists activity_account_idx on activity(account_id, created_at);
create table if not exists app_meta (key text primary key, value jsonb);
