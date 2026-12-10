// Server-side configuration. Everything here reads process.env at call time (so tests and
// scripts can change it), and nothing here is imported by client components.
// Only NEXT_PUBLIC_* values are ever safe to expose to the browser.

const v = (name: string) => {
  const value = process.env[name];
  return value && value.trim() ? value.trim() : null;
};

export const isProduction = () => process.env.NODE_ENV === "production";

export const config = {
  supabaseUrl: () => v("NEXT_PUBLIC_SUPABASE_URL"),
  supabaseAnonKey: () => v("NEXT_PUBLIC_SUPABASE_ANON_KEY"),
  supabaseServiceRoleKey: () => v("SUPABASE_SERVICE_ROLE_KEY"),
  googleServiceAccountJson: () => v("GOOGLE_SERVICE_ACCOUNT_JSON"),
  alumniSpreadsheetId: () => v("ALUMNI_SPREADSHEET_ID"),
  /** Comma-separated tab names. The Statistics tab is never imported. */
  alumniSheetTabs: () =>
    (v("ALUMNI_SHEET_TABS") ?? "Alumni + Actives,Alumni (pre-2022)")
      .split(",")
      .map((t) => t.trim())
      .filter(Boolean),
  /** Optional: the recruiting form's response sheet, so it can sync like the directory. */
  recruitingSpreadsheetId: () => v("RECRUITING_SPREADSHEET_ID"),
  recruitingSheetTab: () => v("RECRUITING_SHEET_TAB") ?? "Form Responses 1",
  adminEmails: () =>
    (v("ADMIN_EMAILS") ?? "")
      .split(",")
      .map((e) => e.trim().toLowerCase())
      .filter(Boolean),
  cronSecret: () => v("CRON_SECRET"),
  jobApiKey: () => v("JOB_API_KEY"),
  jobApiProvider: () => (v("JOB_API_PROVIDER") ?? "jsearch").toLowerCase(),
  /** "sample" opts into the fake demo directory even in production (clearly labeled). */
  directorySource: () => v("DIRECTORY_SOURCE"),
  /**
   * "open": everyone who can open the app sees member-level directory info (names, interview
   * reports, recruiter contacts; contact permissions still apply). Use this only when the app is
   * reachable solely by KTP members, e.g. embedded behind the chapter app's own login.
   * Anything else: members sign in with their directory email.
   */
  directoryAccess: (): "open" | "members" => (v("DIRECTORY_ACCESS")?.toLowerCase() === "open" ? "open" : "members"),
};

/** Server can read/write the directory database. */
export const supabaseAdminConfigured = () => !!(config.supabaseUrl() && config.supabaseServiceRoleKey());
/** Member sign-in (Supabase Auth) is available. */
export const supabaseAuthConfigured = () => !!(config.supabaseUrl() && config.supabaseAnonKey());
export const sheetsConfigured = () => !!(config.googleServiceAccountJson() && config.alumniSpreadsheetId());
