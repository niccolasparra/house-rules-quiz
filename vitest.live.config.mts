import { fileURLToPath } from "node:url";
import { loadEnv } from "vite";
import { defineConfig } from "vitest/config";

// Runs scripts/*.live.ts against real URLs/providers, reading .env. Not part of `npm test`.
export default defineConfig(({ mode }) => ({
  resolve: { alias: { "@": fileURLToPath(new URL("./src", import.meta.url)) } },
  test: {
    environment: "node",
    include: ["scripts/**/*.live.ts"],
    env: loadEnv(mode, process.cwd(), ""),
    testTimeout: 180_000,
  },
}));
