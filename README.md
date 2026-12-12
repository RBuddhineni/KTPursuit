# KTPursuit

Built by KTP Alpha Eta pledges (Push2Prod). A student uploads a resume and picks the roles they're interested in. AI extracts their profile and ranks matching internships and full-time roles. Each result shows how many KTP members have worked at the company. Signed-in members can also see who those people are (within their contact permissions), interview reports from the chapter's recruiting form, and recruiter contacts.

**Stack:** Next.js 16 (App Router) · TypeScript · Tailwind v4 · Anthropic API · Supabase (Postgres + Auth) · Google Sheets API (read-only) · Vercel

---

## Contents

> **Deploying?** Follow [DEPLOY.md](DEPLOY.md).

1. [Run it locally](#run-it-locally)
2. [How it works](#how-it-works)
3. [Privacy and security model](#privacy-and-security-model)
4. [Environment variables](#environment-variables)
5. [Database setup (Supabase)](#database-setup-supabase)
6. [Authorize Google Sheets (service account)](#authorize-google-sheets-service-account)
7. [Syncing the directory](#syncing-the-directory)
8. [Recruiting form imports](#recruiting-form-imports)
9. [Live job listings](#live-job-listings)
10. [Deploy to Vercel](#deploy-to-vercel)
11. [Tests](#tests)
12. [Integrating into the broader KTP app](#integrating-into-the-broader-ktp-app)
13. [Where to change things](#where-to-change-things)

---

## Run it locally

```bash
npm install
cp .env.example .env.local   # optional: everything works without keys
npm run dev                  # http://localhost:3000
```

With no keys at all, the app runs in demo mode:

- **AI:** mock mode. A keyword scan stands in for profile extraction and fit scores are estimated. A banner says so.
- **Jobs:** seeded sample listings, labeled "Sample listing". They are not presented as open positions.
- **Directory:** the fake sample directory in `data/sample-directory.json`. Everything in it is invented, with example.com emails. Unlock member views with the development passcode `ktp-dev`.

To try the app with the real directory locally, see [Syncing the directory](#syncing-the-directory). Without Supabase, use the `--local` option. It writes `data/directory.private.json`, which is gitignored.

## How it works

1. **`/upload`**: the resume (PDF or DOCX, up to 4.5 MB) goes to `POST /api/analyze-resume`. It is converted to text in memory, sent to Claude, and discarded. It is never stored.
2. **`/review`**: the student edits the extracted profile. State lives only in sessionStorage.
3. **`POST /api/match`** works in four steps:
   1. Filters jobs by eligibility: class year, role type and interests.
   2. Fetches the KTP alumni count for each eligible company.
   3. Asks the AI to judge the best candidates.
   4. Ranks the results.
4. **`/results`**: each card shows:
   - match %, company, title and location
   - matched and missing skills
   - the KTP connection count, split into current and former
   - an apply link (live listings) or a search link (sample listings)

   **Ranking toggle:** "Best Overall Match | Most KTP Alumni".
   - Switching is instant. It re-sorts the results already loaded, with no new upload or AI call.
   - It is keyboard accessible (arrow keys, Home and End) and works on phones.
   - When fresh alumni counts load, scores are recomputed in the browser (`applyNetworkCounts`).

   **Expandable sections on each card:**
   - **KTP Connections:** potential networking connections, ordered in five tiers (same company and similar role first). Each has an editable message draft. Nothing is sent automatically, and referrals are never implied.
   - **Interview Insights:** reports from the chapter's recruiting form.
   - **Recruiting Contacts:** each shows the date a member shared it and a "Not verified" badge.

### Ranking

All weights live in **`lib/ranking.ts`**:

| Part | Weight | Notes |
|---|---|---|
| Skills overlap | 32% | required skills are 80% of this part, nice-to-haves 20% |
| Interest fit | 16% | |
| Class-year / level fit | 12% | eligibility is a hard filter *before* scoring |
| AI judgment | 20% | |
| KTP network | 20% | `networkScore = min(1, log(1+n) / log(11))` (diminishing returns, saturates at 10 people) |

- Roles outside the location preference are multiplied by 0.9.
- Network presence never makes an ineligible role eligible.
- In "Most KTP Alumni" mode, results sort by the unique alumni count. Ties are broken by the overall score, then by job id, so the order is deterministic.

### Directory data model

Supabase Postgres, defined in `supabase/migrations/`:

| Table | What it holds |
|---|---|
| `members` | One row per person, deduplicated across tabs. Stores status, contact permission, source rows and review flags. **No phone numbers.** |
| `companies` | Canonical companies plus aliases (Facebook→Meta, Google→Alphabet, JPMorgan→J.P. Morgan, AWS→Amazon, …) |
| `employment_experiences` | Parsed from the free-text "current" and "past" columns. Each row has a category (current, past or incoming), the period text exactly as written, a confidence level and a needs-review flag. |
| `recruiting_experiences` | Interview reports from the recruiting form, kept separate from employment |
| `recruiter_contacts` | Recruiter name and email with the date shared. Each also has a verification status, which is "unverified" by default. Imports never change it. Set it to `verified` or `outdated` in the Supabase table editor; there's no admin UI for this yet. |
| `import_runs` | Log of every sync and import: counts, warnings and errors |

**Parsing is conservative** (`lib/directory/parse-entry.ts`):

- "Senior Architect at Salesforce" → current role at Salesforce.
- "Amazon - Software Engineer" in the past column → past role.
- Anything ambiguous is stored with low confidence, flagged for review and **not counted**.
- Dates and referral eligibility are never inferred.

**Deduplication** (`lib/directory/normalize.ts`):

- Rows are merged by email, case-insensitively, across both tabs.
- Rows are never merged by name alone. Two "Sam Lee"s with different emails stay two people, and the pair is flagged as a possible duplicate.
- Counts are unique people per company.

## Privacy and security model

- **No public directory endpoint.** `POST /api/alumni` answers only for the companies asked about, at most 40 per request.
  - Anonymous visitors get aggregate counts only.
  - Verified KTP members additionally get names, interview reports and recruiter contacts for those companies.
- **Contact permissions are enforced server-side**, in SQL and in the store layer:
  - **"Contact = No":** the person is counted but never listed.
  - **Unclear answer** (blank, "maybe later"): the person is listed by name only, with no email or LinkedIn.
  - **Explicit "Yes":** email and LinkedIn are shown.
  - **"On Email List?"** is never treated as permission.
  - **Phone numbers** are dropped at import and exist nowhere in the app.
- **Auth:** Supabase email magic links.
  - A signed-in, verified email gets member access only if it appears in the directory.
  - Emails listed in `ADMIN_EMAILS` get admin access.
- **Open access (`DIRECTORY_ACCESS=open`).** For deployments that only KTP members can reach, for example embedded behind the chapter app's own login.
  - Every visitor gets member-level information, with no sign-in.
  - Contact permissions still apply, and `/admin` still requires an admin sign-in.
  - A `*.vercel.app` address is reachable by anyone who has the link. While this is on, keep the site behind your app's login, or turn on Vercel Deployment Protection.
- **The chapter passcode is development-only.** In production it can unlock only the fake sample directory, never real data.
- **Database:**
  - Row Level Security is enabled and forced on every table, with no policies. All privileges are revoked from `anon` and `authenticated`, so the browser's anon key can read nothing.
  - Only the server, using the service-role key, can call the read and write functions, and it does so after authorizing the request.
- **Secrets:** the service-role key, the Google key and other credentials are server-only and never use the `NEXT_PUBLIC_` prefix.
- **Never committed:** directory data, recruiting exports, PDFs, CSVs and keys are gitignored. Test fixtures are synthetic.
- **Recruiter contacts** are labeled with when they were shared, and as unverified unless an admin marks them verified in the database. Old contacts are never presented as current.

## Environment variables

Set these in `.env.local` locally, and in Vercel under Project → Settings → Environment Variables.

| Variable | Scope | Needed for | Notes |
|---|---|---|---|
| `ANTHROPIC_API_KEY` | server | real AI | Missing = mock mode |
| `NEXT_PUBLIC_SUPABASE_URL` | browser + server | sign-in, database | Supabase → Project Settings → API |
| `NEXT_PUBLIC_SUPABASE_ANON_KEY` | browser + server | sign-in | Safe to expose: RLS denies it everything |
| `SUPABASE_SERVICE_ROLE_KEY` | **server only** | database | Bypasses RLS. Never expose it. |
| `ADMIN_EMAILS` | server | `/admin` | Comma-separated |
| `GOOGLE_SERVICE_ACCOUNT_JSON` | **server only** | Sheets sync | Key file contents as JSON, or base64-encoded |
| `ALUMNI_SPREADSHEET_ID` | server | Sheets sync | `1JIsXn_RNzxRDpw-eC_SXSYl-G6GPukjOWjS9DBiC9TE` |
| `ALUMNI_SHEET_TABS` | server | Sheets sync | Default `Alumni + Actives,Alumni (pre-2022)` |
| `RECRUITING_SPREADSHEET_ID` | server | optional | The recruiting form's response sheet |
| `RECRUITING_SHEET_TAB` | server | optional | Default `Form Responses 1` |
| `CRON_SECRET` | server | scheduled sync | Long random string. Unset = cron disabled. |
| `JOB_API_KEY` | server | live jobs | JSearch (RapidAPI) key. Missing = sample listings. |
| `JOB_API_PROVIDER` | server | live jobs | Default `jsearch` |
| `CHAPTER_PASSCODE` | server | development | Defaults to `ktp-dev` locally. Production: sample directory only. |
| `DIRECTORY_SOURCE` | server | demos | `sample` = show the fake directory, clearly labeled |
| `DIRECTORY_ACCESS` | server | open access | `open` = no member sign-in; every visitor sees member-level info. Only when the app is reachable solely by KTP members (see below). |

## Database setup (Supabase)

1. Create a Supabase project at supabase.com.
2. Apply the schema, using either method:
   - **Dashboard:** open the SQL editor and run the contents of `supabase/migrations/20261209000000_ktpursuit_directory.sql`.
   - **CLI:** run `supabase link --project-ref <ref>`, then `supabase db push`.
3. Under Authentication → Providers, keep **Email** enabled (magic links).
4. Under Authentication → URL Configuration:
   - Set **Site URL** to your production URL.
   - Add `https://<your-domain>/auth/callback` and `http://localhost:3000/auth/callback` to the redirect URLs.
5. Copy the project URL, anon key and service-role key into your environment variables.

Members sign in with the email that's in the directory. Secondary emails listed in a member's email cell also work.

## Authorize Google Sheets (service account)

The directory is read with the official Sheets API, read-only. Do not publish the sheet or make it public.

1. In Google Cloud Console, create or choose a project.
2. Enable the **Google Sheets API** (APIs & Services → Library).
3. Go to APIs & Services → Credentials → **Create credentials → Service account**. It needs no roles.
4. Open the service account, then Keys → **Add key → JSON**. A key file downloads. Treat it like a password and never commit it.
5. Open the "Alumni + Actives Directory F26" sheet, click **Share**, and add the service account's email (`…@….iam.gserviceaccount.com`) as a **Viewer**. Uncheck "Notify".
6. Set `GOOGLE_SERVICE_ACCOUNT_JSON` to the key file contents. On Vercel, base64 is easiest: `base64 -i key.json | pbcopy` on macOS, or `base64 -w0 key.json` on Linux.
7. Set `ALUMNI_SPREADSHEET_ID`. Do the same share step for the recruiting response sheet if you set `RECRUITING_SPREADSHEET_ID`.

The app requests only the `spreadsheets.readonly` scope. If sharing is missing, sync fails with a message naming the exact service account email to share with.

## Syncing the directory

| How | Command / place |
|---|---|
| First import, from your machine | `npm run sync:directory -- --dry-run` (counts only), then `npm run sync:directory` |
| Admin button | `/admin` → **Sync now** |
| Scheduled | Vercel Cron calls `/api/cron/sync` daily (`vercel.json`). Needs `CRON_SECRET`. |
| Fallback without the API | Download each tab as CSV, then `npm run import:alumni -- --tab "Alumni + Actives" a.csv --tab "Alumni (pre-2022)" b.csv` |

Every run is logged in `import_runs` and shown on `/admin`. Warnings contain row numbers, never personal data.

**How sync handles deletions:**

- People missing from the sheet are soft-removed: hidden and no longer counted, not deleted.
- If a sync would remove at least half of 20 or more active members (usually a renamed tab or a broken header), it is refused.
- An admin can override this from `/admin` or with `--allow-mass-removal`.

Before syncing, the importer drops the Statistics tab, phone numbers and education entries.

> **Status:** the Sheets connector is tested against a mocked Google API (token exchange, 403/404 handling, tab reads and JWT signature checks). It has **not yet been run against the real spreadsheet**, because no credentials were available during development. Run `npm run sync:directory -- --dry-run` first and review the counts and warnings.

## Recruiting form imports

The "Recruiting Process Information Intake Form" responses can be loaded three ways:

- **CSV (preferred):** in the response sheet, choose File → Download → CSV. Then run `npm run import:recruiting -- responses.csv`, or upload the file at `/admin`.
- **PDF (best effort):** a printout of the sheet. The extractor rebuilds the table, but Sheets clips long answers in PDFs, so every PDF-imported row is flagged for review. A later CSV import replaces PDF text.
- **Sheets sync:** set `RECRUITING_SPREADSHEET_ID` and the same sync picks it up.

Use the **Check only** option at `/admin`, or `--dry-run` on the command line, to validate a file without saving.

How recruiting data is stored:

- Recruiting experiences stay separate from employment. Applying to a company never counts as working there.
- Recruiter names are extracted only when they sit next to an email address.
- Personal-domain emails (gmail, etc.) are flagged.
- Rows with no recruiter information are fine.

## Live job listings

`lib/jobs/index.ts` keeps the `JobSource` interface. When `JOB_API_KEY` is set, `jsearchSource` fetches current postings from [JSearch](https://rapidapi.com/letscrape-6bRBa3QguO5/api/jsearch), which aggregates public listings with each employer's own application link.

- Only postings with an https apply link are kept.
- Expired postings are dropped.
- Unknown seniority is hidden rather than guessed.
- Results are cached for an hour.

If the provider fails or returns nothing, the app falls back to the sample listings with a notice. Sample listings are always labeled and never claimed to be open.

To add another provider, implement `JobSource` and return it from `liveJobSource()`.

## Deploy to Vercel

1. Push the branch and import the repo in Vercel. The framework is detected as Next.js.
2. Add the environment variables above for the **Production** and **Preview** environments. Use a separate Supabase project for previews if you can.
3. Set up Supabase as described in [Database setup](#database-setup-supabase), including the redirect URL for the production domain.
4. Deploy.
5. As an admin, sign in at `/login`, open `/admin` and click **Sync now**. Alternatively, run `npm run sync:directory` locally with production env vars.
6. Set `CRON_SECRET` to enable the daily sync. The schedule in `vercel.json` (`17 9 * * *`, UTC) is valid on the Hobby plan. Vercel sends the secret automatically.
7. Check the deployment:
   - Without signing in, `/api/alumni` returns only counts.
   - Signing in with a member email shows connections.

The sync and import routes set `maxDuration = 60`.

## Tests

| Command | What it runs |
|---|---|
| `npm test` | Vitest unit and integration tests (no network, no credentials) |
| `npm run lint` / `npm run typecheck` / `npm run build` | Static checks and production build |
| `TEST_DATABASE_URL=postgres://…/throwaway npm run test:db` | Applies the migration to a throwaway Postgres and runs `supabase/tests/directory_test.sql` |
| `npm run test:e2e` | Browser smoke test against a running app (see `tests/e2e/smoke.mts`) |

The unit tests cover:

- PDF and DOCX resume extraction, AI mock mode and profile validation
- eligibility, scoring weights, `networkScore`, the toggle's sort order and tie-breaks, and recomputing scores
- company normalization and aliases, and free-text parsing (current, past, incoming, ambiguous)
- header mapping, contact permissions, deduplication, unique counts and dropping phone numbers
- recruiting CSV and PDF parsing, recruiter extraction, missing recruiter info, and separation from employment
- Sheets errors (missing credentials, 403 hint, network) and JWT signing
- JSearch mapping and fallback
- API access control:
  - anonymous users get counts only
  - forged passcode cookies unlock nothing
  - the passcode is refused in production
  - emails appear only with a "yes" contact permission
  - admin and cron endpoints are guarded

The e2e smoke test covers upload → review → results, the toggle (click, arrow keys, tap), unlocking, the sections and the mobile layout.

```bash
npm run build
DIRECTORY_SOURCE=sample CHAPTER_PASSCODE=ktp-e2e npm run start &
npm run test:e2e
```

## Integrating into the broader KTP app

The pieces are separable:

- **Domain logic, no framework:**
  - `lib/directory/*`: normalize, parse, sheets, store, sync
  - `lib/recruiting/*`
  - `lib/ranking.ts`, `lib/matching.ts`, `lib/alumni/companies.ts`

  These are plain TypeScript and can move into a shared package.
- **Data:** if the broader app already has a Supabase project, apply the migration there. All objects are in `public` with distinct names. Point the env vars at it.
- **Auth:** `lib/auth/access.ts` → `getViewer()` is the one place that decides access. To reuse the main app's sign-in, replace the Supabase-user lookup there with your session lookup. Keep the directory-membership check and `canSeeMemberData`.
- **API:** other services can call `POST /api/alumni` with `{ companies: [...] }` for counts. Member-level data requires a member session cookie.
- **UI:** `components/results.tsx` (`JobCard`, sections) and `components/ranking-toggle.tsx` are self-contained React components styled with the Tailwind theme in `app/globals.css`.
- **Sync:** call `syncDirectoryFromSheets({ triggeredBy })` from any server job. It returns counts and warnings only.

## Where to change things

- **Colors:** CSS variables at the top of `app/globals.css`
- **AI prompts:** `lib/ai/prompts.ts`
- **Ranking weights:** `lib/ranking.ts`
- **Eligibility and skill matching:** `lib/matching.ts`
- **Company aliases:** `lib/alumni/companies.ts`
- **Sheet column names:** `HEADER_RULES` in `lib/directory/normalize.ts`
- **Connection tiers and message templates:** `lib/directory/connections.ts`, `lib/messages.ts`
- **Seeded jobs:** `data/jobs.json`
