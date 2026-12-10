# Deploying KTPursuit to Vercel

A checklist for whoever controls the Vercel project. The full background is in the [README](README.md).

**Never commit keys or passwords to this repository. It is public.** Get the values below privately from the person who set up Supabase and Google, for example through a password manager. Then paste them into Vercel only.

## Already done

- **Supabase project:** created, and the database schema (`supabase/migrations/20261209000000_ktpursuit_directory.sql`) has been run.
- **Google Cloud service account:** created with the Sheets API enabled. It has Viewer access to the directory Sheet.
- **Sheet read tested:** a dry-run read of the real Sheet worked (716 rows read, 492 people after merging duplicates).

## 1. Deploy the new code

This work lives on the `feature/alumni-integration` branch. Use one of these:

- **Merge the pull request into `main`.** Vercel then redeploys production automatically.
- **Or point Vercel at the branch.** Under Settings → Environments → Production → Branch Tracking, choose `feature/alumni-integration`.

## 2. Add environment variables

Add these under Vercel → Project → Settings → Environment Variables, for the Production environment:

| Name | Value | Secret? |
|---|---|---|
| `NEXT_PUBLIC_SUPABASE_URL` | Supabase Project URL (`https://<ref>.supabase.co`) | no |
| `NEXT_PUBLIC_SUPABASE_ANON_KEY` | Supabase anon key (or publishable key, `sb_publishable_…`) | no (safe in browsers) |
| `SUPABASE_SERVICE_ROLE_KEY` | Supabase service_role key (or secret key, `sb_secret_…`) | **yes** |
| `GOOGLE_SERVICE_ACCOUNT_JSON` | The service account JSON key file contents, pasted as-is | **yes** |
| `ALUMNI_SPREADSHEET_ID` | `1JIsXn_RNzxRDpw-eC_SXSYl-G6GPukjOWjS9DBiC9TE` | no |
| `ADMIN_EMAILS` | Comma-separated emails of people who may run syncs | no |
| `CRON_SECRET` | Any long random string (`openssl rand -hex 32`) | **yes** |
| `ANTHROPIC_API_KEY` | Anthropic API key (optional; without it the AI parts run in mock mode) | **yes** |
| `JOB_API_KEY` | JSearch / RapidAPI key (optional; without it the app shows labeled sample listings) | **yes** |

Optional:

- **`DIRECTORY_ACCESS`** = `open`. Skips member sign-in, so everyone who opens the site sees names, interview reports and recruiter contacts (contact permissions still apply).
  - Use this only if the site is reachable solely by KTP members, for example embedded behind the chapter app's login.
  - A `*.vercel.app` link is public to anyone who has it.

Rules for these variables:

- Only the first two variables may start with `NEXT_PUBLIC_`.
- Do **not** set `DIRECTORY_SOURCE`. Setting it to `sample` would show the fake demo directory instead of the real one.

Then redeploy: Deployments → ⋯ → Redeploy. Environment variables only apply to new deployments.

## 3. Point Supabase sign-in at the site

In Supabase, open Authentication → URL Configuration:

- **Site URL:** `https://<your-vercel-domain>`
- **Redirect URLs:** add `https://<your-vercel-domain>/auth/callback`

## 4. First sync

1. Open `https://<your-vercel-domain>/login` and sign in with an email listed in `ADMIN_EMAILS`. A magic link is emailed to you.
2. Go to `/admin` and click **Sync now**. It should report about 490 people imported.
3. After that, Vercel Cron runs the sync daily. The schedule is in `vercel.json`, and it needs `CRON_SECRET`.

## 5. Check it

- **Signed out:** results pages show only the number of KTP members at each company, with no names.
- **Signed in with an email that's in the directory:** the KTP Connections, Interview Insights and Recruiting Contacts sections open.
- **Signed in with an email that isn't in the directory:** counts only.

## Troubleshooting

| Symptom | Fix |
|---|---|
| Sync says the service account has no access | Share the Sheet with the service account email (`…@….iam.gserviceaccount.com`) as Viewer |
| Sync says Google Sheets isn't configured | `GOOGLE_SERVICE_ACCOUNT_JSON` or `ALUMNI_SPREADSHEET_ID` is missing; redeploy after adding them |
| Banner says "Demo mode" with invented people | Remove `DIRECTORY_SOURCE` and check the Supabase variables, then redeploy |
| Magic link opens the wrong site or errors | Fix the Site URL and Redirect URLs in Supabase (step 3) |
| `/admin` says "Admins only" | Your email isn't in `ADMIN_EMAILS` (comma-separated, no spaces needed) |
