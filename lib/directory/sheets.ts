/**
 * Google Sheets API (v4) reader using a service account, server-side only.
 *
 * - Read-only scope (spreadsheets.readonly). The service account can't change the sheet.
 * - The spreadsheet stays private: share it with the service account's email as a Viewer.
 * - No googleapis dependency: we sign the OAuth JWT with node:crypto and call the REST API.
 */
import { createSign } from "node:crypto";
import type { SheetTab } from "./normalize";

const SCOPE = "https://www.googleapis.com/auth/spreadsheets.readonly";
const SHEETS = "https://sheets.googleapis.com/v4/spreadsheets";

export type SheetsErrorCode =
  | "missing_credentials" | "invalid_credentials" | "auth_failed" | "forbidden"
  | "not_found" | "missing_tabs" | "network" | "bad_response";

export class SheetsError extends Error {
  constructor(public code: SheetsErrorCode, message: string, public hint?: string) {
    super(message);
    this.name = "SheetsError";
  }
}

export type ServiceAccount = { client_email: string; private_key: string; token_uri: string };

/** Accepts the downloaded key JSON as-is, or base64-encoded (easier to paste into Vercel). */
export function parseServiceAccount(raw: string | null | undefined): ServiceAccount {
  if (!raw) {
    throw new SheetsError("missing_credentials", "GOOGLE_SERVICE_ACCOUNT_JSON is not set.",
      "Create a service account key in Google Cloud and add it as an environment variable.");
  }
  let text = raw.trim();
  if (!text.startsWith("{")) {
    try {
      text = Buffer.from(text, "base64").toString("utf8");
    } catch {
      /* fall through to JSON error */
    }
  }
  let json: Record<string, unknown>;
  try {
    json = JSON.parse(text);
  } catch {
    throw new SheetsError("invalid_credentials", "GOOGLE_SERVICE_ACCOUNT_JSON is not valid JSON (or base64 JSON).");
  }
  const client_email = typeof json.client_email === "string" ? json.client_email : "";
  const private_key = typeof json.private_key === "string" ? json.private_key.replace(/\\n/g, "\n") : "";
  if (!client_email || !private_key.includes("PRIVATE KEY")) {
    throw new SheetsError("invalid_credentials", "Service account JSON is missing client_email or private_key.");
  }
  const token_uri = typeof json.token_uri === "string" ? json.token_uri : "https://oauth2.googleapis.com/token";
  return { client_email, private_key, token_uri };
}

const b64url = (input: string | Buffer) =>
  Buffer.from(input).toString("base64").replace(/=+$/, "").replace(/\+/g, "-").replace(/\//g, "_");

/** Signed JWT assertion for Google's OAuth token endpoint (RFC 7523). */
export function createJwtAssertion(sa: ServiceAccount, now = Math.floor(Date.now() / 1000)): string {
  const header = b64url(JSON.stringify({ alg: "RS256", typ: "JWT" }));
  const claims = b64url(JSON.stringify({ iss: sa.client_email, scope: SCOPE, aud: sa.token_uri, iat: now, exp: now + 3600 }));
  const signer = createSign("RSA-SHA256");
  signer.update(`${header}.${claims}`);
  let signature: Buffer;
  try {
    signature = signer.sign(sa.private_key);
  } catch {
    throw new SheetsError("invalid_credentials", "The service account private key could not be used to sign a token.");
  }
  return `${header}.${claims}.${b64url(signature)}`;
}

type Fetch = typeof fetch;

async function getAccessToken(sa: ServiceAccount, fetchImpl: Fetch): Promise<string> {
  let res: Response;
  try {
    res = await fetchImpl(sa.token_uri, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer",
        assertion: createJwtAssertion(sa),
      }),
    });
  } catch (err) {
    throw new SheetsError("network", `Couldn't reach Google's token endpoint: ${(err as Error).message}`);
  }
  const body = (await res.json().catch(() => ({}))) as { access_token?: string; error_description?: string; error?: string };
  if (!res.ok || !body.access_token) {
    throw new SheetsError("auth_failed", `Google rejected the service account credentials (${body.error ?? res.status}).`,
      "Check that the key hasn't been deleted or rotated, and that the Google Sheets API is enabled for the project.");
  }
  return body.access_token;
}

async function sheetsGet(url: string, token: string, sa: ServiceAccount, fetchImpl: Fetch) {
  let res: Response;
  try {
    res = await fetchImpl(url, { headers: { Authorization: `Bearer ${token}` }, cache: "no-store" });
  } catch (err) {
    throw new SheetsError("network", `Couldn't reach the Google Sheets API: ${(err as Error).message}`);
  }
  if (res.status === 403) {
    throw new SheetsError("forbidden", "The service account doesn't have access to this spreadsheet.",
      `In Google Sheets, click Share and add ${sa.client_email} as a Viewer. Also confirm the Google Sheets API is enabled.`);
  }
  if (res.status === 404) {
    throw new SheetsError("not_found", "Spreadsheet not found. Check ALUMNI_SPREADSHEET_ID (the long id in the sheet's URL).");
  }
  if (!res.ok) throw new SheetsError("bad_response", `Google Sheets API returned HTTP ${res.status}.`);
  return res.json();
}

/** Quote a tab name for an A1 range: 'Alumni + Actives'!A:Z */
const a1 = (tab: string) => `'${tab.replace(/'/g, "''")}'`;

/**
 * Read whole tabs as 2-D string arrays (formatted values, exactly as shown in the sheet).
 * Missing tabs produce a warning; if none of the requested tabs exist, it throws.
 */
export async function fetchSheetTabs(opts: {
  spreadsheetId: string;
  tabs: string[];
  credentialsJson: string | null;
  fetchImpl?: Fetch;
}): Promise<{ tabs: SheetTab[]; warnings: string[]; title: string | null }> {
  const fetchImpl = opts.fetchImpl ?? fetch;
  const sa = parseServiceAccount(opts.credentialsJson);
  const token = await getAccessToken(sa, fetchImpl);
  const id = encodeURIComponent(opts.spreadsheetId);

  const meta = (await sheetsGet(`${SHEETS}/${id}?fields=properties.title,sheets.properties.title`, token, sa, fetchImpl)) as {
    properties?: { title?: string };
    sheets?: { properties?: { title?: string } }[];
  };
  const available = (meta.sheets ?? []).map((s) => s.properties?.title ?? "").filter(Boolean);
  const warnings: string[] = [];
  const wanted = opts.tabs.filter((t) => {
    if (available.includes(t)) return true;
    warnings.push(`Tab "${t}" not found in the spreadsheet (available: ${available.join(", ")}).`);
    return false;
  });
  if (!wanted.length) {
    throw new SheetsError("missing_tabs", "None of the configured tabs exist in the spreadsheet.",
      `Set ALUMNI_SHEET_TABS to a comma-separated list of: ${available.join(", ")}`);
  }

  const params = new URLSearchParams({ majorDimension: "ROWS", valueRenderOption: "FORMATTED_VALUE" });
  for (const t of wanted) params.append("ranges", a1(t));
  const data = (await sheetsGet(`${SHEETS}/${id}/values:batchGet?${params}`, token, sa, fetchImpl)) as {
    valueRanges?: { range?: string; values?: unknown[][] }[];
  };
  if (!Array.isArray(data.valueRanges)) throw new SheetsError("bad_response", "Google Sheets API response had no valueRanges.");
  const tabs = wanted.map((title, i) => ({
    title,
    values: (data.valueRanges![i]?.values ?? []).map((row) => row.map((c) => (c === null || c === undefined ? "" : String(c)))),
  }));
  return { tabs, warnings, title: meta.properties?.title ?? null };
}
