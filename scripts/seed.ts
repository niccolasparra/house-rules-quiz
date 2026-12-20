/**
 * Seed both buildings from the rules URLs in .env and generate their question banks.
 *   npm run db:seed                     (uses LLM_PROVIDER from .env)
 *   LLM_PROVIDER=mock npm run db:seed   (offline, no keys)
 * Idempotent: existing buildings are kept; an unchanged rules hash reuses the bank.
 */
import { eq } from "drizzle-orm";
import { getDb } from "@/db/client";
import { buildings } from "@/db/schema";
import { env } from "@/lib/env";
import { initTelemetry } from "@/lib/telemetry";
import { pipelineDepsFromEnv } from "@/lib/generation/factory";
import { createBuilding, generateBank } from "@/lib/services/bank";

async function main() {
  const config = env();
  const db = getDb();
  const seeds = [
    { slug: "harbor-lofts", name: "Harbor Lofts", rulesUrl: config.HARBOR_LOFTS_RULES_URL },
    { slug: "pine-court", name: "Pine Court Residences", rulesUrl: config.PINE_COURT_RULES_URL },
  ];
  const deps = pipelineDepsFromEnv(config, (m) => console.log(`  ${m}`));
  console.log(`seed: provider ${config.LLM_PROVIDER}, verifier ${config.VERIFIER}, db ${config.DATABASE_PATH}`);

  for (const seed of seeds) {
    if (!seed.rulesUrl) throw new Error(`${seed.slug}: rules URL missing in .env`);
    const existing = db.select().from(buildings).where(eq(buildings.slug, seed.slug)).get();
    if (!existing) createBuilding(db, { ...seed, rulesUrl: seed.rulesUrl });
    const run = await generateBank(db, seed.slug, deps);
    console.log(
      `  ${seed.slug}: ${existing ? "exists" : "created"}, bank ${run.outcome}` +
        (run.outcome === "reused" ? "" : ` (approved ${run.stats.approved}, rejected ${run.stats.rejected})`) +
        (run.warning ? `, ${run.warning}` : ""),
    );
  }
}

const tracing = initTelemetry(env());
main()
  .then(() => tracing?.flush())
  .catch((err) => {
    console.error(err instanceof Error ? err.message : err);
    process.exit(1);
  });
