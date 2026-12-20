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
import { INJECTION_URL, fakeFetch } from "@/lib/generation/test-helpers";

it("live pipeline", async () => {
  const config = env();
  // LIVE_TARGETS=harbor,pine,injection (default harbor,pine). Free tiers are small: run only what you need.
  const all = {
    harbor: ["Harbor Lofts", config.HARBOR_LOFTS_RULES_URL],
    pine: ["Pine Court", config.PINE_COURT_RULES_URL],
    injection: ["Injection fixture (local file, served in-process)", INJECTION_URL],
  } as const;
  const wanted = (process.env.LIVE_TARGETS ?? "harbor,pine").split(",").map((t) => t.trim()) as (keyof typeof all)[];
  const targets = wanted.map((t) => all[t]);
  const localFetch = fakeFetch();
  const fetchImpl: typeof fetch = (input, init) =>
    String(input) === INJECTION_URL ? localFetch(input, init) : fetch(input, init);
  const deps = pipelineDepsFromEnv(config, (m) => process.stdout.write(`    ${m}\n`));
  process.stdout.write(
    `\nproviders: ${deps.generators.map((g) => `${g.provider}/${g.model}`).join(" → ")} | verifier: ${deps.verifier.name}\n`,
  );

  const pauseMs = Number(process.env.LIVE_PAUSE_MS ?? 0);
  for (const [i, [name, url]] of targets.entries()) {
    if (i > 0 && pauseMs > 0) {
      process.stdout.write(`\n(pausing ${pauseMs / 1000} s so the Groq per-minute window resets)\n`);
      await new Promise((r) => setTimeout(r, pauseMs));
    }
    if (!url) throw new Error(`${name}: rules URL missing in .env`);
    const r = await runPipeline({ rulesUrl: url, force: true }, { ...deps, fetchImpl });
    const verified = r.questions.filter((q) => q.verifierVerdict);
    const verdicts = verified.reduce<Record<string, number>>((acc, q) => ({ ...acc, [q.verifierVerdict!]: (acc[q.verifierVerdict!] ?? 0) + 1 }), {});
    const conf = verified.map((q) => q.verifierConfidence!).sort((a, b) => a - b);
    const s = r.stats;
    process.stdout.write(
      [
        `\n== ${name}: ${r.outcome}${r.warning ? ` (${r.warning})` : ""}${r.error ? ` ${r.error.code}: ${r.error.message}` : ""}`,
        `   hash ${r.rules?.contentHash.slice(0, 12) ?? "-"} | sections ${r.sections.length} | ${s.latencyMs} ms | attempts ${s.generateAttempts}`,
        `   calls: ${s.providerCalls.map((c) => `#${c.attempt} ${c.provider}/${c.model} ${c.ok ? `ok ${c.candidates} cand${c.salvaged ? " (salvaged)" : ""}` : `${c.failure}${c.message ? ` "${c.message.slice(0, 120)}"` : ""}`} ${c.latencyMs}ms${c.finishReason ? ` finish=${c.finishReason}` : ""}${c.tokens ? ` tok in/out/reason ${c.tokens.input}/${c.tokens.output}/${c.tokens.reasoning}` : ""}`).join(" | ")}`,
        `   used: ${s.provider ?? "-"}/${s.model ?? "-"} | generation tokens ${s.generationTokens.total} | verifier ${s.verifier}${s.verifierModel ? ` (${s.verifierModel}, independent=${s.verifierIndependent})` : ""} ${s.verifierLatencyMs}ms, tokens ${s.verifierTokens.total}`,
        `   candidates ${s.candidates} → approved ${s.approved}, review ${s.review}, rejected ${s.rejected}`,
        `   rejected by reason: ${JSON.stringify(s.rejectedByReason)}`,
        `   verifier verdicts: ${verified.length ? `${JSON.stringify(verdicts)} | confidence min ${conf[0]} / median ${conf[Math.floor(conf.length / 2)]} / max ${conf[conf.length - 1]}` : "n/a"}`,
        `   approved multi: ${r.questions.filter((q) => q.status === "approved" && q.candidate?.multi).length}`,
        ...r.questions
          .filter((q) => (q.status !== "approved" && q.rejectionReason !== "bank_full") || (process.env.LIVE_SHOW_APPROVED && q.status === "approved"))
          .map((q) => {
            const line = `   - [${q.status}/${q.rejectionReason ?? q.verifierVerdict}] ${q.rejectionDetail ?? ""} | ${q.candidate?.stem ?? ""}${process.env.LIVE_SHOW_APPROVED ? ` | quote: ${q.candidate?.sourceQuote.slice(0, 90)}` : ""}`;
            // LIVE_SHOW_FLAGGED: full options, key and quote for what a verifier flagged, to judge false alarms.
            if (!process.env.LIVE_SHOW_FLAGGED || !q.candidate || !(q.rejectionReason === "verifier_rejected" || q.status === "review")) return line;
            const c = q.candidate;
            const opts = c.options.map((o, i) => `       ${c.correctIndices.includes(i) ? "[x]" : "[ ]"} ${"ABCD"[i]}. ${o}`).join("\n");
            return `${line}\n${opts}\n       quote: ${c.sourceQuote}`;
          }),
      ].join("\n") + "\n",
    );
  }
});
