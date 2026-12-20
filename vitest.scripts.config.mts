import { fileURLToPath } from "node:url";
import { loadEnv } from "vite";
import { defineConfig } from "vitest/config";

// Runs the live smoke test (scripts/*.live.ts) with .env loaded. Not part of `npm test`.
export default defineConfig(({ mode }) => ({
  resolve: { alias: { "@": fileURLToPath(new URL("./src", import.meta.url)) } },
  test: {
    environment: "node",
    include: ["scripts/**/*.live.ts"],
    env: loadEnv(mode, process.cwd(), ""),
    testTimeout: 600_000,
  },
}));
