-- Database tests for the KTPursuit migration. Synthetic data only.
-- Run against a THROWAWAY database (see scripts/test-db.sh):
--   psql "$TEST_DATABASE_URL" -v ON_ERROR_STOP=1 -f supabase/tests/directory_test.sql
-- Every check raises an exception on failure, so a clean run means everything passed.

\set ON_ERROR_STOP 1
begin;

set local role service_role;

-- 1. First import: three people, one opted out of contact.
select public.apply_directory_snapshot($json${
  "source": {"kind": "google_sheets", "ref": "test-sheet"},
  "companies": [
    {"key": "google", "displayName": "Google", "aliases": ["Google LLC"]},
    {"key": "amazon", "displayName": "Amazon", "aliases": ["AWS"]},
    {"key": "meta", "displayName": "Meta", "aliases": ["Facebook"]}
  ],
  "members": [
    {"identityKey": "email:a@example.com", "fullName": "Test Person A", "email": "a@example.com",
     "linkedinUrl": "https://linkedin.com/in/test-a", "status": "alumni", "contactPermission": "yes",
     "sourceTabs": ["Alumni + Actives"], "sourceRows": [], "experiences": [
       {"fingerprint": "a1", "sourceField": "current", "rawText": "SWE at Google", "companyText": "Google", "companyKey": "google", "role": "SWE", "category": "current", "isInternship": false, "confidence": "high", "needsReview": false},
       {"fingerprint": "a2", "sourceField": "past", "rawText": "AWS - SDE Intern", "companyText": "AWS", "companyKey": "amazon", "role": "SDE Intern", "category": "past", "isInternship": true, "confidence": "high", "needsReview": false},
       {"fingerprint": "a3", "sourceField": "past", "rawText": "Google - STEP Intern", "companyText": "Google", "companyKey": "google", "role": "STEP Intern", "category": "past", "isInternship": true, "confidence": "high", "needsReview": false}
     ]},
    {"identityKey": "email:b@example.com", "fullName": "Test Person B", "email": "b@example.com",
     "linkedinUrl": "https://linkedin.com/in/test-b", "status": "alumni", "contactPermission": "no",
     "sourceTabs": ["Alumni + Actives"], "sourceRows": [], "experiences": [
       {"fingerprint": "b1", "sourceField": "past", "rawText": "Google - PM", "companyText": "Google", "companyKey": "google", "role": "PM", "category": "past", "isInternship": false, "confidence": "high", "needsReview": false}
     ]},
    {"identityKey": "email:c@example.com", "fullName": "Test Person C", "email": "c@example.com",
     "linkedinUrl": "https://linkedin.com/in/test-c", "status": "active", "contactPermission": "unknown",
     "sourceTabs": ["Alumni + Actives"], "sourceRows": [{"tab": "Alumni + Actives", "row": 4, "lastUpdate": null, "raw": {"Email": "c-alt@example.com"}}], "experiences": [
       {"fingerprint": "c1", "sourceField": "current", "rawText": "Meta SWE Intern", "companyText": "Meta", "companyKey": "meta", "role": "SWE Intern", "category": "current", "isInternship": true, "confidence": "medium", "needsReview": false},
       {"fingerprint": "c2", "sourceField": "past", "rawText": "did stuff", "companyText": null, "companyKey": null, "role": null, "category": "past", "isInternship": false, "confidence": "low", "needsReview": true}
     ]}
  ],
  "stats": {"members": 3}, "warnings": []
}$json$::jsonb, 'test');

do $$
declare s record; n int;
begin
  -- Unique people, not records: A has two Google entries but counts once.
  select * into s from public.company_network_stats(array['google']);
  assert s.total = 2, format('google total should be 2, got %s', s.total);
  assert s.current = 1, format('google current should be 1, got %s', s.current);
  assert s.historical = 1, format('google historical should be 1, got %s', s.historical);
  assert s.alumni = 2, 'google alumni should be 2';

  select * into s from public.company_network_stats(array['meta']);
  assert s.total = 1 and s.actives = 1, 'meta should have one active member';

  -- Unknown companies return zeros, not missing rows.
  select * into s from public.company_network_stats(array['nonexistent']);
  assert s.total = 0, 'unknown company should be 0';

  -- B opted out: not listed, but still counted above.
  select count(distinct member_id) into n from public.company_connections(array['google']);
  assert n = 1, format('only A should be listed at google, got %s', n);
  assert not exists (select 1 from public.company_connections(array['google']) where full_name = 'Test Person B'), 'opted-out member listed';

  -- Email/LinkedIn only for contact = yes.
  assert (select bool_and(email = 'a@example.com' and linkedin_url is not null) from public.company_connections(array['google'])), 'A email should be visible';
  assert (select bool_and(email is null and linkedin_url is null) from public.company_connections(array['meta'])), 'C (unknown permission) must not expose contact info';

  -- Low-confidence entries have no company, so they never count.
  assert (select count(*) from public.employment_experiences where company_id is null) = 1, 'unparsed entry kept without company';

  -- Membership check, including a secondary email from a merged row.
  assert public.is_directory_member('A@Example.com'), 'member email check should be case-insensitive';
  assert public.is_directory_member('c-alt@example.com'), 'secondary email should count';
  assert not public.is_directory_member('stranger@example.com'), 'stranger is not a member';
end $$;

-- 2. Second import: C left the sheet, A's Amazon internship was deleted from the cell.
select public.apply_directory_snapshot($json${
  "source": {"kind": "google_sheets", "ref": "test-sheet"},
  "companies": [{"key": "google", "displayName": "Google", "aliases": ["Google"]}],
  "members": [
    {"identityKey": "email:a@example.com", "fullName": "Test Person A", "email": "a@example.com", "status": "alumni", "contactPermission": "yes",
     "experiences": [
       {"fingerprint": "a1", "sourceField": "current", "rawText": "SWE at Google", "companyText": "Google", "companyKey": "google", "role": "Senior SWE", "category": "current", "isInternship": false, "confidence": "high", "needsReview": false}
     ]},
    {"identityKey": "email:b@example.com", "fullName": "Test Person B", "email": "b@example.com", "status": "alumni", "contactPermission": "no",
     "experiences": [
       {"fingerprint": "b1", "sourceField": "past", "rawText": "Google - PM", "companyText": "Google", "companyKey": "google", "role": "PM", "category": "past", "isInternship": false, "confidence": "high", "needsReview": false}
     ]}
  ]
}$json$::jsonb, 'test');

do $$
declare s record;
begin
  assert (select removed_at is not null from public.members where identity_key = 'email:c@example.com'), 'C should be soft-removed';
  select * into s from public.company_network_stats(array['meta']);
  assert s.total = 0, 'removed member must not be counted';
  select * into s from public.company_network_stats(array['amazon']);
  assert s.total = 0, 'deleted experience must not be counted';
  assert (select role from public.employment_experiences where fingerprint = 'a1') = 'Senior SWE', 'experience should be updated in place';
  assert not public.is_directory_member('c@example.com'), 'removed member can no longer sign in';
  assert (select count(*) from public.import_runs where kind = 'directory' and status = 'succeeded') = 2, 'two runs logged';
  assert (select version is not null from public.directory_info()), 'directory version available';
end $$;

-- 3. Safety guard: refusing to remove more than half the directory.
select public.apply_directory_snapshot(jsonb_build_object(
  'members', (select jsonb_agg(jsonb_build_object('identityKey', 'email:bulk' || g || '@example.com', 'fullName', 'Bulk ' || g, 'experiences', '[]'::jsonb)) from generate_series(1, 30) g)
), 'test');

do $$
begin
  begin
    perform public.apply_directory_snapshot('{"members": [{"identityKey": "email:a@example.com", "fullName": "Test Person A", "experiences": []}]}'::jsonb, 'test');
    raise exception 'mass removal guard did not fire';
  exception when raise_exception then
    if sqlerrm not like 'Refusing to sync%' then raise; end if;
  end;
  assert (select count(*) from public.members where removed_at is null) = 30, 'failed sync must not change anything';
end $$;

-- 4. Recruiting imports: separate from employment; CSV beats PDF; verification kept.
select public.apply_recruiting_import($json${
  "sourceFormat": "pdf", "sourceRef": "responses.pdf",
  "experiences": [
    {"sourceKey": "r1", "submittedAt": "2024-10-10T11:45:58Z", "companyKey": "netflix", "companyName": "Netflix", "companyText": "Netflix",
     "role": "SWE Intern (cut off", "roleType": "internship", "season": "Summer 2025", "stages": ["OA"], "details": "clipped text",
     "sourceFormat": "pdf", "needsReview": true, "reviewReasons": ["pdf"],
     "recruiters": [{"name": null, "email": "Recruiter@Example.com", "sourceDate": "2024-10-10T11:45:58Z"}]}
  ]
}$json$::jsonb, 'test');

update public.recruiter_contacts set verification_status = 'verified', verified_at = now();

select public.apply_recruiting_import($json${
  "sourceFormat": "csv", "sourceRef": "responses.csv",
  "experiences": [
    {"sourceKey": "r1", "submittedAt": "2024-10-10T11:45:58Z", "companyKey": "netflix", "companyName": "Netflix", "companyText": "Netflix",
     "role": "SWE Intern, Summer 2025", "roleType": "internship", "season": "Summer 2025", "stages": ["OA", "Onsite"], "details": "full text",
     "sourceFormat": "csv", "needsReview": false, "reviewReasons": [],
     "recruiters": [{"name": "Pat Example", "email": "recruiter@example.com", "sourceDate": "2024-10-10T11:45:58Z"}]}
  ]
}$json$::jsonb, 'test');

-- A later PDF import must not clobber the CSV text.
select public.apply_recruiting_import($json${
  "sourceFormat": "pdf",
  "experiences": [{"sourceKey": "r1", "companyKey": "netflix", "companyName": "Netflix", "companyText": "Netflix", "role": "clipped", "sourceFormat": "pdf", "recruiters": []}]
}$json$::jsonb, 'test');

do $$
declare s record;
begin
  assert (select details from public.recruiting_experiences where source_key = 'r1') = 'full text', 'CSV should replace PDF text and not be replaced by it';
  assert (select count(*) from public.recruiter_contacts) = 1, 'recruiter deduped case-insensitively';
  assert (select verification_status from public.recruiter_contacts) = 'verified', 'import must not reset verification';
  assert (select name from public.recruiter_contacts) = 'Pat Example', 'recruiter name filled in';
  select * into s from public.company_network_stats(array['netflix']);
  assert s.total = 0, 'an interview experience is NOT employment';
  assert s.insights = 1 and s.recruiters = 1, 'insight and recruiter counted';
  assert (select count(*) from public.company_insights(array['netflix'])) = 1, 'insights readable';
end $$;

reset role;

-- 5. Client roles can't touch anything.
do $$
declare r text;
begin
  foreach r in array array['anon', 'authenticated'] loop
    execute format('set local role %I', r);
    begin
      perform 1 from public.members limit 1;
      raise exception '% could read members', r;
    exception when insufficient_privilege then null;
    end;
    begin
      perform 1 from public.company_connections(array['google']);
      raise exception '% could call company_connections', r;
    exception when insufficient_privilege then null;
    end;
    begin
      perform public.apply_directory_snapshot('{}'::jsonb);
      raise exception '% could write the directory', r;
    exception when insufficient_privilege then null;
    end;
    reset role;
  end loop;
end $$;

rollback;
\echo 'All database tests passed.'
