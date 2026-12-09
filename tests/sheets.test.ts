import { createVerify, generateKeyPairSync } from "node:crypto";
import { afterEach, describe, expect, it, vi } from "vitest";
import { SheetsError, createJwtAssertion, fetchSheetTabs, parseServiceAccount } from "@/lib/directory/sheets";
import { syncDirectoryFromSheets } from "@/lib/directory/sync";

const { privateKey, publicKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
const KEY_JSON = JSON.stringify({
  client_email: "ktp-sync@example-project.iam.gserviceaccount.com",
  private_key: privateKey.export({ type: "pkcs8", format: "pem" }).toString(),
  token_uri: "https://oauth2.googleapis.com/token",
});

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

/** A fake Google: token endpoint + Sheets API. */
function fakeGoogle(opts: { sheetStatus?: number; tabs?: Record<string, string[][]>; tokenStatus?: number } = {}) {
  const tabs = opts.tabs ?? { "Alumni + Actives": [["Name", "Email", "Grad Semester", "Current School / Company and Role"], ["Ada Example", "ada@example.com", "W20", "Engineer at Stripe"]] };
  const calls: string[] = [];
  const impl = vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input);
    calls.push(url);
    if (url.includes("oauth2")) {
      if (opts.tokenStatus) return json({ error: "invalid_grant" }, opts.tokenStatus);
      expect(String(init?.body)).toContain("grant_type=urn%3Aietf%3Aparams%3Aoauth%3Agrant-type%3Ajwt-bearer");
      return json({ access_token: "tok" });
    }
    expect((init?.headers as Record<string, string>).Authorization).toBe("Bearer tok");
    if (opts.sheetStatus) return json({ error: {} }, opts.sheetStatus);
    if (url.includes("values:batchGet")) {
      const ranges = new URL(url).searchParams.getAll("ranges");
      return json({ valueRanges: ranges.map((r) => ({ range: r, values: tabs[r.slice(1, -1).replace(/''/g, "'")] })) });
    }
    return json({ properties: { title: "Directory" }, sheets: Object.keys(tabs).map((title) => ({ properties: { title } })) });
  });
  return { impl: impl as unknown as typeof fetch, calls };
}

describe("service account credentials", () => {
  it("missing credentials give a clear error", () => {
    expect(() => parseServiceAccount("")).toThrow(SheetsError);
    try {
      parseServiceAccount(undefined);
    } catch (e) {
      expect((e as SheetsError).code).toBe("missing_credentials");
    }
  });
  it("accepts raw or base64 JSON and rejects junk", () => {
    expect(parseServiceAccount(KEY_JSON).client_email).toMatch(/iam/);
    expect(parseServiceAccount(Buffer.from(KEY_JSON).toString("base64")).client_email).toMatch(/iam/);
    expect(() => parseServiceAccount("{nope")).toThrow(/valid JSON/);
    expect(() => parseServiceAccount(JSON.stringify({ client_email: "x" }))).toThrow(/private_key/);
  });
  it("signs a read-only RS256 JWT that verifies with the public key", () => {
    const jwt = createJwtAssertion(parseServiceAccount(KEY_JSON), 1_700_000_000);
    const [h, c, s] = jwt.split(".");
    const claims = JSON.parse(Buffer.from(c, "base64url").toString());
    expect(claims.scope).toBe("https://www.googleapis.com/auth/spreadsheets.readonly");
    expect(claims.exp - claims.iat).toBe(3600);
    const ok = createVerify("RSA-SHA256").update(`${h}.${c}`).verify(publicKey, Buffer.from(s, "base64url"));
    expect(ok).toBe(true);
  });
});

describe("fetchSheetTabs", () => {
  it("reads the configured tabs and warns about missing ones", async () => {
    const g = fakeGoogle();
    const res = await fetchSheetTabs({ spreadsheetId: "sheet-id", tabs: ["Alumni + Actives", "Alumni (pre-2022)"], credentialsJson: KEY_JSON, fetchImpl: g.impl });
    expect(res.tabs).toEqual([{ title: "Alumni + Actives", values: [["Name", "Email", "Grad Semester", "Current School / Company and Role"], ["Ada Example", "ada@example.com", "W20", "Engineer at Stripe"]] }]);
    expect(res.warnings[0]).toMatch(/Alumni \(pre-2022\)/);
    expect(g.calls.every((u) => u.startsWith("https://"))).toBe(true);
  });

  it("explains how to fix a 403 (share the sheet with the service account as Viewer)", async () => {
    const g = fakeGoogle({ sheetStatus: 403 });
    const err = await fetchSheetTabs({ spreadsheetId: "x", tabs: ["A"], credentialsJson: KEY_JSON, fetchImpl: g.impl }).catch((e) => e);
    expect(err).toBeInstanceOf(SheetsError);
    expect(err.code).toBe("forbidden");
    expect(err.hint).toContain("ktp-sync@example-project.iam.gserviceaccount.com");
    expect(err.hint).toMatch(/Viewer/);
  });

  it("reports rejected credentials, 404s, missing tabs and network errors", async () => {
    const run = (impl: typeof fetch, tabs = ["Alumni + Actives"]) =>
      fetchSheetTabs({ spreadsheetId: "x", tabs, credentialsJson: KEY_JSON, fetchImpl: impl }).catch((e) => e.code);
    expect(await run(fakeGoogle({ tokenStatus: 400 }).impl)).toBe("auth_failed");
    expect(await run(fakeGoogle({ sheetStatus: 404 }).impl)).toBe("not_found");
    expect(await run(fakeGoogle().impl, ["Nope"])).toBe("missing_tabs");
    expect(await run((async () => { throw new Error("ECONNRESET"); }) as unknown as typeof fetch)).toBe("network");
  });
});

describe("syncDirectoryFromSheets", () => {
  afterEach(() => vi.unstubAllEnvs());

  it("fails clearly when Google credentials are missing", async () => {
    vi.stubEnv("ALUMNI_SPREADSHEET_ID", "sheet-id");
    const res = await syncDirectoryFromSheets({ triggeredBy: "test", dryRun: true });
    expect(res).toMatchObject({ ok: false, code: "missing_credentials" });
  });

  it("surfaces Sheets failures without writing anything", async () => {
    vi.stubEnv("ALUMNI_SPREADSHEET_ID", "sheet-id");
    vi.stubEnv("GOOGLE_SERVICE_ACCOUNT_JSON", KEY_JSON);
    const res = await syncDirectoryFromSheets({ triggeredBy: "test", dryRun: true, fetchImpl: fakeGoogle({ sheetStatus: 403 }).impl });
    expect(res).toMatchObject({ ok: false, code: "forbidden" });
  });

  it("normalizes the sheet on success (dry run)", async () => {
    vi.stubEnv("ALUMNI_SPREADSHEET_ID", "sheet-id");
    vi.stubEnv("GOOGLE_SERVICE_ACCOUNT_JSON", KEY_JSON);
    const res = await syncDirectoryFromSheets({ triggeredBy: "test", dryRun: true, fetchImpl: fakeGoogle().impl });
    expect(res.ok).toBe(true);
    expect(res.snapshot?.members).toHaveLength(1);
  });
});
