-- KTPursuit: alumni directory, recruiting experiences and import logs.
--
-- Security model (keep it simple):
--   * Row Level Security is ON for every table and there are NO policies, so the browser's
--     anon key and signed-in users can't read or write anything directly.
--   * The Next.js server uses the service-role key (never sent to the browser) and only after
--     it has checked that the signed-in user is a KTP member (see lib/auth/access.ts).
--   * Every function below is executable by service_role only.
--   * Emails / LinkedIn URLs leave the database only for people whose "Contact Y/N" is yes.
--   * Phone numbers are never imported.

-- ---------------------------------------------------------------------------
-- Tables
-- ---------------------------------------------------------------------------

create table if not exists public.import_runs (
  id            uuid primary key default gen_random_uuid(),
  kind          text not null check (kind in ('directory', 'recruiting')),
  source        text not null check (source in ('google_sheets', 'csv', 'pdf', 'sample')),
  source_ref    text,                       -- spreadsheet id or uploaded file name
  status        text not null default 'running' check (status in ('running', 'succeeded', 'failed')),
  triggered_by  text,                       -- 'cron' | 'admin:<email>' | 'cli'
  started_at    timestamptz not null default now(),
  finished_at   timestamptz,
  stats         jsonb not null default '{}'::jsonb,
  warnings      jsonb not null default '[]'::jsonb,
  error         text
);
create index if not exists import_runs_kind_started_idx on public.import_runs (kind, started_at desc);

create table if not exists public.companies (
  id            uuid primary key default gen_random_uuid(),
  key           text not null unique check (key <> ''),   -- normalized: "google", "jpmorgan chase"
  display_name  text not null,
  aliases       text[] not null default '{}',             -- spellings seen in the sources
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now()
);

create table if not exists public.members (
  id                     uuid primary key default gen_random_uuid(),
  identity_key           text not null unique,  -- 'email:<addr>' | 'name:<n>|class:<c>' | 'row:<tab>:<n>'
  full_name              text not null,
  email                  text,                  -- private: only released when contact_permission = 'yes'
  linkedin_url           text,                  -- private: same rule
  pledge_class           text,
  grad_semester          text,
  major                  text,
  member_status          text not null default 'unknown' check (member_status in ('alumni', 'active', 'unknown')),
  contact_permission     text not null default 'unknown' check (contact_permission in ('yes', 'no', 'unknown')),
  current_location       text,
  current_position_text  text,                  -- original text, kept verbatim
  past_positions_text    text,                  -- original text, kept verbatim
  source_tabs            text[] not null default '{}',
  source_rows            jsonb not null default '[]'::jsonb,  -- [{tab,row,lastUpdate,raw}] (no phone numbers)
  source_last_update     text,
  needs_review           boolean not null default false,
  review_reasons         text[] not null default '{}',
  first_imported_at      timestamptz not null default now(),
  last_synced_at         timestamptz not null default now(),
  removed_at             timestamptz,           -- set when the person disappears from the sheet
  last_import_run_id     uuid references public.import_runs (id) on delete set null
);
create index if not exists members_email_idx on public.members (lower(email)) where email is not null;
create index if not exists members_active_idx on public.members (id) where removed_at is null;

create table if not exists public.employment_experiences (
  id             uuid primary key default gen_random_uuid(),
  member_id      uuid not null references public.members (id) on delete cascade,
  company_id     uuid references public.companies (id) on delete set null,  -- null = company not identified
  fingerprint    text not null,          -- stable hash of field + original text
  source_field   text not null check (source_field in ('current', 'past')),
  raw_text       text not null,
  company_text   text,
  role           text,
  category       text not null check (category in ('current', 'past', 'incoming')),
  is_internship  boolean not null default false,
  period_text    text,                   -- dates exactly as written; never parsed
  confidence     text not null check (confidence in ('high', 'medium', 'low')),
  needs_review   boolean not null default false,
  review_reason  text,
  updated_at     timestamptz not null default now(),
  unique (member_id, fingerprint)
);
create index if not exists employment_company_idx on public.employment_experiences (company_id);

create table if not exists public.recruiting_experiences (
  id                 uuid primary key default gen_random_uuid(),
  source_key         text not null unique,  -- hash(submission timestamp + company)
  submitted_at       timestamptz,
  submitted_at_text  text,
  submitter_name     text,
  company_id         uuid not null references public.companies (id),
  company_text       text not null,
  role               text,
  role_type          text not null default 'unknown' check (role_type in ('internship', 'full-time', 'unknown')),
  season             text,
  stages             text[] not null default '{}',
  stages_text        text,
  details            text,
  additional_info    text,
  recruiter_text     text,
  source_format      text not null check (source_format in ('csv', 'pdf', 'google_sheets')),
  needs_review       boolean not null default false,
  review_reasons     text[] not null default '{}',
  import_run_id      uuid references public.import_runs (id) on delete set null,
  created_at         timestamptz not null default now(),
  updated_at         timestamptz not null default now()
);
create index if not exists recruiting_company_idx on public.recruiting_experiences (company_id);

create table if not exists public.recruiter_contacts (
  id                        uuid primary key default gen_random_uuid(),
  company_id                uuid not null references public.companies (id),
  name                      text,
  email                     text not null,
  email_normalized          text generated always as (lower(email)) stored,
  source                    text not null default 'recruiting_form',
  source_date               timestamptz,   -- when a member reported it (NOT when it was verified)
  verification_status       text not null default 'unverified' check (verification_status in ('unverified', 'verified', 'outdated')),
  verified_at               timestamptz,
  recruiting_experience_id  uuid references public.recruiting_experiences (id) on delete set null,
  created_at                timestamptz not null default now(),
  updated_at                timestamptz not null default now(),
  unique (company_id, email_normalized)
);

-- ---------------------------------------------------------------------------
-- Lock everything down: RLS on, no policies, no direct grants to client roles.
-- ---------------------------------------------------------------------------
do $$
declare t text;
begin
  foreach t in array array['import_runs','companies','members','employment_experiences','recruiting_experiences','recruiter_contacts'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('alter table public.%I force row level security', t);
    if exists (select 1 from pg_roles where rolname = 'anon') then
      execute format('revoke all on public.%I from anon', t);
    end if;
    if exists (select 1 from pg_roles where rolname = 'authenticated') then
      execute format('revoke all on public.%I from authenticated', t);
    end if;
    -- Explicit, rather than relying on Supabase's default privileges.
    if exists (select 1 from pg_roles where rolname = 'service_role') then
      execute format('grant select, insert, update, delete on public.%I to service_role', t);
    end if;
  end loop;
  if exists (select 1 from pg_roles where rolname = 'service_role') then
    grant usage on schema public to service_role;
  end if;
end $$;

-- ---------------------------------------------------------------------------
-- Write path: one transaction per import
-- ---------------------------------------------------------------------------

create or replace function public.upsert_company(p_key text, p_name text, p_aliases text[])
returns uuid language sql as $$
  insert into public.companies (key, display_name, aliases)
  values (p_key, coalesce(nullif(p_name, ''), p_key), coalesce(p_aliases, '{}'))
  on conflict (key) do update
    set display_name = excluded.display_name,
        aliases = (select array(select distinct unnest(public.companies.aliases || excluded.aliases) order by 1)),
        updated_at = now()
  returning id;
$$;

/**
 * Apply a normalized directory snapshot (built by lib/directory/normalize.ts).
 * Upserts members by identity_key, replaces each member's experiences, and marks people who
 * are no longer in the sheet as removed (soft delete, so history is kept).
 * Refuses to remove more than half the directory unless p_allow_mass_removal is true:
 * that usually means a tab was renamed or the read was partial.
 */
create or replace function public.apply_directory_snapshot(
  p_payload jsonb,
  p_triggered_by text default null,
  p_allow_mass_removal boolean default false
) returns jsonb language plpgsql as $$
declare
  v_run uuid;
  v_active_before int;
  v_incoming int;
  v_removed int;
  v_inserted int;
  v_updated int;
  v_exp int;
  v_now timestamptz := now();
begin
  insert into public.import_runs (kind, source, source_ref, triggered_by, warnings)
  values ('directory', coalesce(p_payload #>> '{source,kind}', 'google_sheets'), p_payload #>> '{source,ref}',
          p_triggered_by, coalesce(p_payload -> 'warnings', '[]'::jsonb))
  returning id into v_run;

  -- Companies
  perform public.upsert_company(c.key, c."displayName", c.aliases)
  from jsonb_to_recordset(coalesce(p_payload -> 'companies', '[]'::jsonb))
       as c(key text, "displayName" text, aliases text[]);

  drop table if exists _members;
  create temporary table _members on commit drop as
  select * from jsonb_to_recordset(coalesce(p_payload -> 'members', '[]'::jsonb)) as m(
    "identityKey" text, "fullName" text, email text, "linkedinUrl" text, "pledgeClass" text,
    "gradSemester" text, major text, status text, "contactPermission" text, "currentLocation" text,
    "currentPositionText" text, "pastPositionsText" text, "sourceTabs" text[], "sourceRows" jsonb,
    "sourceLastUpdate" text, "needsReview" boolean, "reviewReasons" text[], experiences jsonb
  );

  select count(*) into v_incoming from _members;
  select count(*) into v_active_before from public.members where removed_at is null;
  if not p_allow_mass_removal and v_active_before >= 20 and v_incoming < v_active_before * 0.5 then
    raise exception 'Refusing to sync: the sheet has % people but the directory has % (more than half would be removed). Check the tab names, or re-run with mass removal allowed.', v_incoming, v_active_before;
  end if;

  select count(*) into v_updated from _members m join public.members x on x.identity_key = m."identityKey";

  insert into public.members as t (
    identity_key, full_name, email, linkedin_url, pledge_class, grad_semester, major, member_status,
    contact_permission, current_location, current_position_text, past_positions_text, source_tabs,
    source_rows, source_last_update, needs_review, review_reasons, last_synced_at, removed_at, last_import_run_id
  )
  select "identityKey", "fullName", email, "linkedinUrl", "pledgeClass", "gradSemester", major,
         coalesce(status, 'unknown'), coalesce("contactPermission", 'unknown'), "currentLocation",
         "currentPositionText", "pastPositionsText", coalesce("sourceTabs", '{}'), coalesce("sourceRows", '[]'::jsonb),
         "sourceLastUpdate", coalesce("needsReview", false), coalesce("reviewReasons", '{}'), v_now, null, v_run
  from _members
  on conflict (identity_key) do update set
    full_name = excluded.full_name, email = excluded.email, linkedin_url = excluded.linkedin_url,
    pledge_class = excluded.pledge_class, grad_semester = excluded.grad_semester, major = excluded.major,
    member_status = excluded.member_status, contact_permission = excluded.contact_permission,
    current_location = excluded.current_location, current_position_text = excluded.current_position_text,
    past_positions_text = excluded.past_positions_text, source_tabs = excluded.source_tabs,
    source_rows = excluded.source_rows, source_last_update = excluded.source_last_update,
    needs_review = excluded.needs_review, review_reasons = excluded.review_reasons,
    last_synced_at = v_now, removed_at = null, last_import_run_id = v_run;
  v_inserted := v_incoming - v_updated;

  update public.members set removed_at = v_now, last_import_run_id = v_run
  where removed_at is null and identity_key not in (select "identityKey" from _members);
  get diagnostics v_removed = row_count;

  -- Experiences: replace each synced member's set (keeping rows whose text didn't change).
  drop table if exists _exp;
  create temporary table _exp on commit drop as
  select x.id as member_id, e.*
  from _members m
  join public.members x on x.identity_key = m."identityKey"
  cross join lateral jsonb_to_recordset(coalesce(m.experiences, '[]'::jsonb)) as e(
    fingerprint text, "sourceField" text, "rawText" text, "companyText" text, "companyKey" text,
    role text, category text, "isInternship" boolean, "periodText" text, confidence text,
    "needsReview" boolean, "reviewReason" text
  );

  delete from public.employment_experiences ee
  using public.members x
  where ee.member_id = x.id
    and x.identity_key in (select "identityKey" from _members)
    and not exists (select 1 from _exp e where e.member_id = ee.member_id and e.fingerprint = ee.fingerprint);

  insert into public.employment_experiences as t (
    member_id, company_id, fingerprint, source_field, raw_text, company_text, role, category,
    is_internship, period_text, confidence, needs_review, review_reason, updated_at
  )
  select e.member_id, c.id, e.fingerprint, e."sourceField", e."rawText", e."companyText", e.role, e.category,
         coalesce(e."isInternship", false), e."periodText", e.confidence, coalesce(e."needsReview", false), e."reviewReason", v_now
  from _exp e
  left join public.companies c on c.key = e."companyKey"
  on conflict (member_id, fingerprint) do update set
    company_id = excluded.company_id, source_field = excluded.source_field, raw_text = excluded.raw_text,
    company_text = excluded.company_text, role = excluded.role, category = excluded.category,
    is_internship = excluded.is_internship, period_text = excluded.period_text, confidence = excluded.confidence,
    needs_review = excluded.needs_review, review_reason = excluded.review_reason, updated_at = v_now;
  select count(*) into v_exp from _exp;

  update public.import_runs set
    status = 'succeeded', finished_at = clock_timestamp(),
    stats = coalesce(p_payload -> 'stats', '{}'::jsonb) || jsonb_build_object(
      'inserted', v_inserted, 'updated', v_updated, 'removed', v_removed, 'experiencesWritten', v_exp)
  where id = v_run;

  return jsonb_build_object('runId', v_run, 'inserted', v_inserted, 'updated', v_updated, 'removed', v_removed, 'experiences', v_exp);
end $$;

/**
 * Apply recruiting-form responses (lib/recruiting/parse.ts). Additive: nothing is deleted.
 * A CSV import replaces text that came from a (clipped) PDF import, never the other way round.
 * Recruiter verification status is never overwritten by an import.
 */
create or replace function public.apply_recruiting_import(p_payload jsonb, p_triggered_by text default null)
returns jsonb language plpgsql as $$
declare
  v_run uuid;
  v_exp int;
  v_rec int;
  v_now timestamptz := now();
begin
  insert into public.import_runs (kind, source, source_ref, triggered_by, warnings)
  values ('recruiting', coalesce(p_payload ->> 'sourceFormat', 'csv'), p_payload ->> 'sourceRef', p_triggered_by,
          coalesce(p_payload -> 'warnings', '[]'::jsonb))
  returning id into v_run;

  drop table if exists _rx;
  create temporary table _rx on commit drop as
  select * from jsonb_to_recordset(coalesce(p_payload -> 'experiences', '[]'::jsonb)) as r(
    "sourceKey" text, "submittedAt" timestamptz, "submittedAtText" text, "submitterName" text,
    "companyKey" text, "companyName" text, "companyText" text, role text, "roleType" text, season text,
    stages text[], "stagesText" text, details text, "additionalInfo" text, "recruiterText" text,
    "sourceFormat" text, "needsReview" boolean, "reviewReasons" text[], recruiters jsonb
  );

  perform public.upsert_company("companyKey", "companyName", array["companyText"])
  from (select distinct on ("companyKey") * from _rx order by "companyKey") s;

  insert into public.recruiting_experiences as t (
    source_key, submitted_at, submitted_at_text, submitter_name, company_id, company_text, role, role_type,
    season, stages, stages_text, details, additional_info, recruiter_text, source_format, needs_review,
    review_reasons, import_run_id, updated_at
  )
  select r."sourceKey", r."submittedAt", r."submittedAtText", r."submitterName", c.id, r."companyText", r.role,
         coalesce(r."roleType", 'unknown'), r.season, coalesce(r.stages, '{}'), r."stagesText", r.details,
         r."additionalInfo", r."recruiterText", r."sourceFormat", coalesce(r."needsReview", false),
         coalesce(r."reviewReasons", '{}'), v_run, v_now
  from _rx r join public.companies c on c.key = r."companyKey"
  on conflict (source_key) do update set
    submitted_at = excluded.submitted_at, submitted_at_text = excluded.submitted_at_text,
    submitter_name = excluded.submitter_name, company_id = excluded.company_id, company_text = excluded.company_text,
    role = excluded.role, role_type = excluded.role_type, season = excluded.season, stages = excluded.stages,
    stages_text = excluded.stages_text, details = excluded.details, additional_info = excluded.additional_info,
    recruiter_text = excluded.recruiter_text, source_format = excluded.source_format,
    needs_review = excluded.needs_review, review_reasons = excluded.review_reasons,
    import_run_id = excluded.import_run_id, updated_at = v_now
  where t.source_format = 'pdf' or excluded.source_format <> 'pdf';
  select count(*) into v_exp from _rx;

  insert into public.recruiter_contacts as t (company_id, name, email, source_date, recruiting_experience_id)
  select distinct on (c.id, lower(rc.email)) c.id, rc.name, rc.email, rc."sourceDate", re.id
  from _rx r
  cross join lateral jsonb_to_recordset(coalesce(r.recruiters, '[]'::jsonb)) as rc(name text, email text, "sourceDate" timestamptz)
  join public.companies c on c.key = r."companyKey"
  join public.recruiting_experiences re on re.source_key = r."sourceKey"
  where rc.email is not null and rc.email <> ''
  order by c.id, lower(rc.email), rc."sourceDate" desc nulls last
  on conflict (company_id, email_normalized) do update set
    name = coalesce(excluded.name, t.name),
    source_date = greatest(t.source_date, excluded.source_date),
    recruiting_experience_id = case when excluded.source_date >= coalesce(t.source_date, '-infinity') then excluded.recruiting_experience_id else t.recruiting_experience_id end,
    updated_at = v_now;
  get diagnostics v_rec = row_count;

  update public.import_runs set status = 'succeeded', finished_at = clock_timestamp(),
    stats = coalesce(p_payload -> 'stats', '{}'::jsonb) || jsonb_build_object('experiencesWritten', v_exp, 'recruitersWritten', v_rec)
  where id = v_run;
  return jsonb_build_object('runId', v_run, 'experiences', v_exp, 'recruiters', v_rec);
end $$;

-- ---------------------------------------------------------------------------
-- Read path (called by the server after it has authorized the user)
-- ---------------------------------------------------------------------------

/** Aggregate counts per company: unique people, never employment-record counts. Not personal data. */
create or replace function public.company_network_stats(p_keys text[])
returns table (company_key text, total int, current int, historical int, alumni int, actives int, insights int, recruiters int)
language sql stable as $$
  with k as (select distinct unnest(p_keys) as key),
  people as (
    select c.key, m.id as member_id, m.member_status,
           bool_or(e.category = 'current') as is_current,
           bool_or(e.category = 'past') as is_past
    from public.companies c
    join public.employment_experiences e on e.company_id = c.id
    join public.members m on m.id = e.member_id and m.removed_at is null
    where c.key in (select key from k)
    group by c.key, m.id, m.member_status
  )
  select k.key,
         coalesce((select count(*) from people p where p.key = k.key), 0)::int,
         coalesce((select count(*) from people p where p.key = k.key and p.is_current), 0)::int,
         coalesce((select count(*) from people p where p.key = k.key and not p.is_current and p.is_past), 0)::int,
         coalesce((select count(*) from people p where p.key = k.key and p.member_status = 'alumni'), 0)::int,
         coalesce((select count(*) from people p where p.key = k.key and p.member_status = 'active'), 0)::int,
         coalesce((select count(*) from public.recruiting_experiences r join public.companies c on c.id = r.company_id where c.key = k.key), 0)::int,
         coalesce((select count(*) from public.recruiter_contacts r join public.companies c on c.id = r.company_id where c.key = k.key and r.verification_status <> 'outdated'), 0)::int
  from k;
$$;

/**
 * People connected to each company, for signed-in members. Excludes anyone who said
 * "don't contact" (they still count in the aggregate numbers). Email and LinkedIn are
 * returned ONLY when the person said yes to being contacted.
 */
create or replace function public.company_connections(p_keys text[])
returns table (
  company_key text, member_id uuid, full_name text, pledge_class text, member_status text,
  contact_permission text, linkedin_url text, email text, role text, company_name text,
  category text, is_internship boolean, period_text text, needs_review boolean
) language sql stable as $$
  select c.key, m.id, m.full_name, m.pledge_class, m.member_status, m.contact_permission,
         case when m.contact_permission = 'yes' then m.linkedin_url end,
         case when m.contact_permission = 'yes' then m.email end,
         e.role, c.display_name, e.category, e.is_internship, e.period_text, e.needs_review
  from public.companies c
  join public.employment_experiences e on e.company_id = c.id
  join public.members m on m.id = e.member_id
  where c.key = any (p_keys) and m.removed_at is null and m.contact_permission <> 'no'
  order by c.key, m.full_name;
$$;

create or replace function public.company_insights(p_keys text[])
returns table (
  company_key text, id uuid, role text, role_type text, season text, stages text[], details text,
  additional_info text, submitted_at timestamptz, submitter_name text, source_format text
) language sql stable as $$
  select c.key, r.id, r.role, r.role_type, r.season, r.stages, r.details, r.additional_info,
         r.submitted_at, r.submitter_name, r.source_format
  from public.recruiting_experiences r join public.companies c on c.id = r.company_id
  where c.key = any (p_keys)
  order by c.key, r.submitted_at desc nulls last;
$$;

create or replace function public.company_recruiters(p_keys text[])
returns table (
  company_key text, id uuid, name text, email text, source_date timestamptz,
  verification_status text, verified_at timestamptz
) language sql stable as $$
  select c.key, r.id, r.name, r.email, r.source_date, r.verification_status, r.verified_at
  from public.recruiter_contacts r join public.companies c on c.id = r.company_id
  where c.key = any (p_keys) and r.verification_status <> 'outdated'
  order by c.key, r.source_date desc nulls last;
$$;

/** Is this verified email someone in the directory? Used to authorize sign-ins. */
create or replace function public.is_directory_member(p_email text)
returns boolean language sql stable as $$
  select exists (
    select 1 from public.members
    where removed_at is null and email is not null and lower(email) = lower(trim(p_email))
  ) or exists (
    -- Secondary emails that were merged during dedupe live in source rows.
    select 1 from public.members m, jsonb_array_elements(m.source_rows) r, jsonb_each_text(r -> 'raw') kv
    where m.removed_at is null and kv.key ilike '%mail%' and kv.key not ilike '%list%'
      and lower(trim(kv.value)) = lower(trim(p_email))
  );
$$;

/** Version of the directory data: changes on every successful directory import. */
create or replace function public.directory_info()
returns table (version text, synced_at timestamptz)
language sql stable as $$
  select id::text, finished_at from public.import_runs
  where kind = 'directory' and status = 'succeeded'
  order by finished_at desc limit 1;
$$;

/** Admin dashboard data: recent runs and how many records need a human look. */
create or replace function public.admin_overview()
returns jsonb language sql stable as $$
  select jsonb_build_object(
    'runs', coalesce((select jsonb_agg(r order by r.started_at desc) from (
      select id, kind, source, source_ref, status, triggered_by, started_at, finished_at, stats, error,
             jsonb_array_length(warnings) as warning_count, warnings
      from public.import_runs order by started_at desc limit 20) r), '[]'::jsonb),
    'members', (select count(*) from public.members where removed_at is null),
    'membersRemoved', (select count(*) from public.members where removed_at is not null),
    'membersNeedingReview', (select count(*) from public.members where removed_at is null and needs_review),
    'experiencesNeedingReview', (select count(*) from public.employment_experiences e join public.members m on m.id = e.member_id where m.removed_at is null and e.needs_review),
    'recruitingExperiences', (select count(*) from public.recruiting_experiences),
    'recruiterContacts', (select count(*) from public.recruiter_contacts),
    'companies', (select count(*) from public.companies)
  );
$$;

-- Only the server (service_role) may call these.
do $$
declare f text;
begin
  foreach f in array array[
    'upsert_company(text,text,text[])',
    'apply_directory_snapshot(jsonb,text,boolean)',
    'apply_recruiting_import(jsonb,text)',
    'company_network_stats(text[])',
    'company_connections(text[])',
    'company_insights(text[])',
    'company_recruiters(text[])',
    'is_directory_member(text)',
    'directory_info()',
    'admin_overview()'
  ] loop
    execute format('revoke all on function public.%s from public', f);
    if exists (select 1 from pg_roles where rolname = 'anon') then
      execute format('revoke all on function public.%s from anon', f);
    end if;
    if exists (select 1 from pg_roles where rolname = 'authenticated') then
      execute format('revoke all on function public.%s from authenticated', f);
    end if;
    if exists (select 1 from pg_roles where rolname = 'service_role') then
      execute format('grant execute on function public.%s to service_role', f);
    end if;
  end loop;
end $$;
