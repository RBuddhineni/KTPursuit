import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { COOKIE, checkPasscode } from "@/lib/alumni/auth";
import type { NetworkResponse } from "@/lib/directory/types";

// Request-scoped Next APIs, faked per test.
const jar = new Map<string, string>();
vi.mock("next/headers", () => ({
  cookies: async () => ({
    get: (name: string) => (jar.has(name) ? { name, value: jar.get(name)! } : undefined),
    getAll: () => [...jar].map(([name, value]) => ({ name, value })),
    set: (name: string, value: string) => void jar.set(name, value),
  }),
}));
vi.mock("next/server", () => ({ connection: async () => {} }));

// Supabase Auth: who is signed in (no network).
let signedIn: { email: string; email_confirmed_at: string | null } | null = null;
vi.mock("@/lib/supabase/server", () => ({
  getServiceClient: () => null,
  getAuthClient: async () => ({ auth: { getUser: async () => ({ data: { user: signedIn } }) } }),
}));

const post = async (companies: string[]) => {
  const { POST } = await import("@/app/api/alumni/route");
  const res = await POST(new Request("http://test/api/alumni", { method: "POST", body: JSON.stringify({ companies }) }));
  return { status: res.status, headers: res.headers, body: (await res.json()) as NetworkResponse };
};

beforeEach(() => {
  jar.clear();
  signedIn = null;
  vi.stubEnv("DIRECTORY_SOURCE", "sample");
  vi.stubEnv("CHAPTER_PASSCODE", "test-passcode");
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.resetModules();
});

describe("/api/alumni", () => {
  it("anonymous visitors get aggregate counts only — no names or contact details", async () => {
    const { status, headers, body } = await post(["Salesforce", "Apple"]);
    expect(status).toBe(200);
    expect(headers.get("cache-control")).toBe("private, no-store");
    expect(body.access.level).toBe("none");
    expect(body.companies.Salesforce.stats.total).toBeGreaterThan(0);
    for (const c of Object.values(body.companies)) {
      expect(c.connections).toBeUndefined();
      expect(c.recruiters).toBeUndefined();
      expect(c.insights).toBeUndefined();
    }
    expect(JSON.stringify(body)).not.toMatch(/@example\.com|Testwell|Fakename/);
  });

  it("rejects requests for too many companies (no way to dump the directory)", async () => {
    const { status } = await post(Array.from({ length: 41 }, (_, i) => `Company ${i}`));
    expect(status).toBe(400);
  });

  it("members see connections, but email only for people who said yes to contact", async () => {
    jar.set(COOKIE, checkPasscode("test-passcode")!);
    const { body } = await post(["Salesforce", "Apple", "Amazon", "Microsoft", "Google"]);
    expect(body.access.level).not.toBe("none");
    const conns = Object.values(body.companies).flatMap((c) => c.connections ?? []);
    expect(conns.length).toBeGreaterThan(0);
    for (const c of conns) {
      if (c.contactPermission !== "yes") expect(c.email).toBeNull();
      expect(c.contactPermission).not.toBe("no");
    }
    expect(conns.some((c) => c.contactPermission === "yes" && c.email)).toBe(true);
    expect(JSON.stringify(body)).not.toMatch(/\(555\)|555-01/);
  });

  it("a forged passcode cookie unlocks nothing", async () => {
    jar.set(COOKIE, "forged");
    const { body } = await post(["Salesforce"]);
    expect(body.access.level).toBe("none");
    expect(body.companies.Salesforce.connections).toBeUndefined();
  });
});

describe("Supabase sign-in", () => {
  beforeEach(() => {
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "https://project.supabase.co");
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_ANON_KEY", "anon");
    vi.stubEnv("CHAPTER_PASSCODE", "");
    vi.stubEnv("NODE_ENV", "production");
  });

  it("a verified email that's in the directory gets member access", async () => {
    signedIn = { email: "Avery.Testwell1@example.com", email_confirmed_at: "2026-01-01" };
    const { body } = await post(["Salesforce"]);
    expect(body.access).toMatchObject({ level: "member", method: "supabase" });
    expect(Array.isArray(body.companies.Salesforce.connections)).toBe(true);
  });

  it("someone not in the directory gets counts only", async () => {
    signedIn = { email: "stranger@example.org", email_confirmed_at: "2026-01-01" };
    const { body } = await post(["Salesforce"]);
    expect(body.access).toMatchObject({ level: "none", reason: "not_in_directory" });
    expect(body.companies.Salesforce.connections).toBeUndefined();
  });

  it("an unverified email gets counts only", async () => {
    signedIn = { email: "avery.testwell1@example.com", email_confirmed_at: null };
    const { body } = await post(["Salesforce"]);
    expect(body.access).toMatchObject({ level: "none", reason: "unverified_email" });
  });

  it("ADMIN_EMAILS get admin access", async () => {
    vi.stubEnv("ADMIN_EMAILS", "chair@example.org");
    signedIn = { email: "chair@example.org", email_confirmed_at: "2026-01-01" };
    const { body } = await post(["Salesforce"]);
    expect(body.access.level).toBe("admin");
  });
});

describe("DIRECTORY_ACCESS=open (app only reachable by members)", () => {
  beforeEach(() => {
    vi.stubEnv("DIRECTORY_ACCESS", "open");
    vi.stubEnv("CHAPTER_PASSCODE", "");
    vi.stubEnv("NODE_ENV", "production");
  });

  it("everyone gets member data without signing in, and contact permissions still apply", async () => {
    const { body } = await post(["Salesforce", "Apple", "Google"]);
    expect(body.access).toMatchObject({ level: "member", method: "open" });
    const conns = Object.values(body.companies).flatMap((c) => c.connections ?? []);
    expect(conns.length).toBeGreaterThan(0);
    for (const c of conns) {
      expect(c.contactPermission).not.toBe("no");
      if (c.contactPermission !== "yes") expect(c.email).toBeNull();
    }
    expect(Array.isArray(body.companies.Google.recruiters)).toBe(true);
  });

  it("admin tools still require an admin", async () => {
    const { POST } = await import("@/app/api/admin/sync/route");
    expect((await POST(new Request("http://test", { method: "POST", body: "{}" }))).status).toBe(403);
  });

  it("is off unless set to exactly 'open'", async () => {
    vi.stubEnv("DIRECTORY_ACCESS", "yes");
    const { body } = await post(["Salesforce"]);
    expect(body.access.level).toBe("none");
  });
});

describe("passcode in production", () => {
  it("can't unlock real directory data", async () => {
    vi.stubEnv("NODE_ENV", "production");
    const { passcodeAllowed } = await import("@/lib/auth/access");
    expect(passcodeAllowed({ source: "supabase" })).toBe(false);
    expect(passcodeAllowed({ source: "local" })).toBe(false);
    expect(passcodeAllowed({ source: "unconfigured" })).toBe(false);
    expect(passcodeAllowed({ source: "sample" })).toBe(true);
  });

  it("the unlock endpoint refuses when the directory isn't the fake sample", async () => {
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("DIRECTORY_SOURCE", "");
    const { POST } = await import("@/app/api/alumni/unlock/route");
    const res = await POST(new Request("http://test", { method: "POST", body: JSON.stringify({ passcode: "test-passcode" }) }));
    expect(res.status).toBe(403);
    expect(jar.size).toBe(0);
  });

  it("with no directory configured, production shows no alumni data at all", async () => {
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("DIRECTORY_SOURCE", "");
    const { body } = await post(["Salesforce"]);
    expect(body.directory.source).toBe("unconfigured");
    expect(body.companies.Salesforce.stats.total).toBe(0);
  });
});

describe("admin and cron endpoints", () => {
  it("admin sync requires an admin", async () => {
    vi.stubEnv("NODE_ENV", "production");
    const { POST } = await import("@/app/api/admin/sync/route");
    const res = await POST(new Request("http://test", { method: "POST", body: "{}" }));
    expect(res.status).toBe(401);
  });

  it("cron sync is disabled without CRON_SECRET and checks the bearer token", async () => {
    const { GET } = await import("@/app/api/cron/sync/route");
    expect((await GET(new Request("http://test"))).status).toBe(503);
    vi.stubEnv("CRON_SECRET", "s3cret");
    expect((await GET(new Request("http://test", { headers: { authorization: "Bearer wrong" } }))).status).toBe(401);
  });
});
