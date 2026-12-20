/**
 * Rules-ambiguity lint from the command line (same as the button in the bank view): one LLM call, stored on
 * the rules version guests are served.  npm run lint:rules -- harbor-lofts
 */
import { getDb } from "@/db/client";
import { env } from "@/lib/env";
import { generatorsFromEnv } from "@/lib/generation/providers";
import { lintAskFrom, lintRules } from "@/lib/services/lint";

async function main() {
  const slug = process.argv[2] ?? "harbor-lofts";
  const t0 = Date.now();
  const row = await lintRules(getDb(), slug, lintAskFrom(generatorsFromEnv(env())));
  console.log(`${slug}: ${row.items.length} kept, ${row.dropped} dropped, ${row.provider}/${row.model}, ${Date.now() - t0} ms`);
  for (const i of row.items) console.log(`\n- "${i.quote}"\n  issue: ${i.issue}\n  rewrite: ${i.suggestion}`);
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
