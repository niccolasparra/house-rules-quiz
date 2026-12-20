/**
 * Run the generation pipeline against the real rules URLs (from .env) with the
 * configured providers, and print approved/rejected counts.
 *   npm run pipeline:live
 * Nothing is persisted; this is the phase 2 smoke test.
 */
import { it } from "vitest";
import { env } from "@/lib/env";
import { pipelineDepsFromEnv } from "@/lib/generation/factory";
import { runPipeline } from "@/lib/generation/pipeline";

it("live pipeline", async () => {
  const config = env();
  const targets = [
    ["Harbor Lofts", config.HARBOR_LOFTS_RULES_URL],
    ["Pine Court", config.PINE_COURT_RULES_URL],
  ] as const;
  const deps = pipelineDepsFromEnv(config, (m) => process.stdout.write(`    ${m}\n`));
  process.stdout.write(
    `\nproviders: ${deps.generators.map((g) => `${g.provider}/${g.model}`).join(" → ")} | verifier: ${deps.verifier.name}\n`,
  );

  for (const [name, url] of targets) {
    if (!url) throw new Error(`${name}: rules URL missing in .env`);
    const r = await runPipeline({ rulesUrl: url, force: true }, deps);
    const s = r.stats;
    process.stdout.write(
      [
        `\n== ${name}: ${r.outcome}${r.warning ? ` (${r.warning})` : ""}${r.error ? ` ${r.error.code}: ${r.error.message}` : ""}`,
        `   hash ${r.rules?.contentHash.slice(0, 12) ?? "-"} | sections ${r.sections.length} | ${s.latencyMs} ms | attempts ${s.generateAttempts}`,
        `   calls: ${s.providerCalls.map((c) => `#${c.attempt} ${c.provider}/${c.model} ${c.ok ? `ok ${c.candidates} cand${c.salvaged ? " (salvaged)" : ""}` : `${c.failure}${c.message ? ` "${c.message.slice(0, 120)}"` : ""}`} ${c.latencyMs}ms${c.tokens ? ` tok in/out/reason ${c.tokens.input}/${c.tokens.output}/${c.tokens.reasoning}` : ""}`).join(" | ")}`,
        `   used: ${s.provider ?? "-"}/${s.model ?? "-"} | generation tokens ${s.generationTokens.total} | verifier ${s.verifier}${s.verifierModel ? ` (${s.verifierModel})` : ""} ${s.verifierLatencyMs}ms, tokens ${s.verifierTokens.total}`,
        `   candidates ${s.candidates} → approved ${s.approved}, review ${s.review}, rejected ${s.rejected}`,
        `   rejected by reason: ${JSON.stringify(s.rejectedByReason)}`,
        `   approved multi: ${r.questions.filter((q) => q.status === "approved" && q.candidate?.multi).length}`,
        ...r.questions
          .filter((q) => q.status !== "approved" && q.rejectionReason !== "bank_full")
          .map((q) => `   - [${q.status}/${q.rejectionReason ?? q.verifierVerdict}] ${q.rejectionDetail ?? ""} | ${q.candidate?.stem ?? ""}`),
      ].join("\n") + "\n",
    );
  }
});
