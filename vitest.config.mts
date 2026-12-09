import { defineConfig } from "vitest/config";

export default defineConfig({
  resolve: { alias: { "@": import.meta.dirname } },
  test: {
    environment: "node",
    include: ["tests/**/*.test.ts"],
    // Tests must never depend on real credentials from a developer's shell.
    env: {
      ANTHROPIC_API_KEY: "",
      NEXT_PUBLIC_SUPABASE_URL: "",
      NEXT_PUBLIC_SUPABASE_ANON_KEY: "",
      SUPABASE_SERVICE_ROLE_KEY: "",
      GOOGLE_SERVICE_ACCOUNT_JSON: "",
      JOB_API_KEY: "",
      CHAPTER_PASSCODE: "",
      DIRECTORY_SOURCE: "",
    },
  },
});
