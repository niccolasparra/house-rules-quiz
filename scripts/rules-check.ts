/**
 * Rules check from the command line (what a weekly scheduler would run):
 *   npm run rules:check -- harbor-lofts            (stores the new version and queues updates)
 *   npm run rules:check -- harbor-lofts --dry-run  (reports only, writes nothing)
 */
import { getDb } from "@/db/client";
import { tagAskFrom } from "@/lib/changes/tags";
import { env } from "@/lib/env";
import { generatorsFromEnv } from "@/lib/generation/providers";
import { pipelineDepsFromEnv } from "@/lib/generation/factory";
import { generateBank } from "@/lib/services/bank";
import { rulesCheck } from "@/lib/services/rules-check";
import { initTelemetry } from "@/lib/telemetry";

async function main() {
  const slug = process.argv.slice(2).find((a) => !a.startsWith("--"));
  const dryRun = process.argv.includes("--dry-run");
  if (!slug) throw new Error("usage: npm run rules:check -- <building-slug> [--dry-run]");
  const config = env();
  const r = await rulesCheck(
    getDb(),
    slug,
    {
      tagAsk: tagAskFrom(generatorsFromEnv(config)),
      log: (m) => console.log(`  ${m}`),
      regenerate: (s) => generateBank(getDb(), s, pipelineDepsFromEnv(config, (m) => console.log(`  ${m}`))),
    },
    { dryRun },
  );
  console.log(`${slug}: ${r.outcome}${dryRun ? " (dry run, nothing written)" : ""}, ${r.changes.length} change(s)`);
  for (const c of r.changes) {
    console.log(`  ${c.type} [${c.tags.map((t) => t.weekday ?? t.tag).join(", ")}] ${c.section}`);
    if (c.oldText) console.log(`    before: ${c.oldText}`);
    if (c.newText) console.log(`    now:    ${c.newText}`);
  }
  for (const g of r.notified) console.log(`  notify ${g.guestName} (${g.reservationRef}): ${g.reasons.join(" | ")}`);
  for (const g of r.skipped) console.log(`  skip   ${g.guestName} (${g.reservationRef}): ${g.reasons.join(" | ")}`);
  for (const v of r.voided) console.log(`  void   ${v.guestName}: question ${v.questionId} quotes a changed rule`);
  if (r.bank) console.log(`  bank regenerated: ${r.bank.outcome}${r.bank.error ? ` (${r.bank.error})` : ""}`);
}

const tracing = initTelemetry(env());
main()
  .then(() => tracing?.flush())
  .catch((err) => {
    console.error(err instanceof Error ? err.message : err);
    process.exit(1);
  });
