// Guard for admin-only route handlers.
import { getDirectoryStore } from "@/lib/directory/store";
import { getViewer, type Viewer } from "./access";

export async function requireAdmin(): Promise<{ viewer: Viewer } | { response: Response }> {
  const store = getDirectoryStore();
  const directory = await store.info().catch(() => ({ source: "unconfigured" as const, version: null, syncedAt: null, demo: false }));
  const viewer = await getViewer(store, directory);
  if (viewer.level !== "admin") {
    return { response: Response.json({ error: "Admins only. Sign in with an email listed in ADMIN_EMAILS." }, { status: viewer.level === "none" ? 401 : 403 }) };
  }
  return { viewer };
}

export const actorLabel = (v: Viewer) => (v.email ? `admin:${v.email}` : `admin:${v.method ?? "unknown"}`);
