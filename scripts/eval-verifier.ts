/**
 * npm run eval:verifier
 * Runs the questions in fixtures/eval/ through each verification layer on its own and reports what each
 * catches:
 *   - deterministic validation (always, free),
 *   - the llm verifier using a provider other than LLM_PROVIDER (needs real providers; 1 call per building),
 *   - Jev via OpenRouter (needs OPENROUTER_API_KEY; 1 request per case, in parallel).
 * Writes docs/eval-verifier.md. EVAL_LLM=0 / EVAL_JEV=0 skip a layer; EVAL_PAUSE_MS sets the pause
 * between llm buildings (default 65 s, for Groq's per-minute token window).
 */
import { writeFileSync } from "node:fs";
import { env } from "@/lib/env";
import { initTelemetry } from "@/lib/telemetry";
import { generatorsFromEnv } from "@/lib/generation/providers";
import { llmVerifier, type VerifierModel } from "@/lib/generation/verifier";
import {
  deterministicVerdict,
  jevVerdicts,
  llmVerdicts,
  loadEvalCases,
  loadRules,
  type EvalCase,
  type JevVerdict,
  type LlmVerdict,
} from "@/lib/eval/verifier-eval";

const BUILDINGS = ["harbor", "pine"] as const;
const BANK = 16;

async function main() {
  const config = env();
  const cases = loadEvalCases();
  const models: VerifierModel[] = generatorsFromEnv(config).flatMap((g) =>
    g.languageModel ? [{ label: `${g.provider}/${g.model}`, provider: g.provider, model: g.languageModel, providerOptions: g.providerOptions }] : [],
  );
  const runLlm = process.env.EVAL_LLM !== "0" && models.length > 0;
  const runJev = process.env.EVAL_JEV !== "0" && Boolean(config.OPENROUTER_API_KEY);
  const pauseMs = Number(process.env.EVAL_PAUSE_MS ?? 65_000);

  const det = new Map(cases.map((c) => [c.id, deterministicVerdict(c.candidate, loadRules(c.building))]));

  const jev = new Map<string, JevVerdict>();
  const jevRuns: string[] = [];
  let jevCost = 0;
  if (runJev) {
    for (const building of BUILDINGS) {
      const subset = cases.filter((c) => c.building === building);
      const out = await jevVerdicts(config.OPENROUTER_API_KEY!, subset, loadRules(building));
      out.verdicts.forEach((v, id) => jev.set(id, v));
      jevCost += out.costUsd;
      jevRuns.push(out.error ? `${building}: FAILED (${out.error})` : `${building}: ${out.model}, ${subset.length} parallel requests in ${out.wallMs} ms`);
    }
  }

  const llm = new Map<string, LlmVerdict>();
  const llmRuns: string[] = [];
  if (runLlm) {
    const verifier = llmVerifier(models, (m) => console.warn(`  ${m}`));
    for (const [i, building] of BUILDINGS.entries()) {
      if (i > 0 && pauseMs > 0) {
        console.log(`(pausing ${pauseMs / 1000} s for the provider's per-minute window)`);
        await new Promise((r) => setTimeout(r, pauseMs));
      }
      const subset = cases.filter((c) => c.building === building);
      const started = performance.now();
      const out = await llmVerdicts(verifier, subset, loadRules(building), config.LLM_PROVIDER);
      out.verdicts.forEach((v, id) => llm.set(id, v));
      llmRuns.push(
        `${building}: ${out.unavailable ? "unavailable" : `${out.model}, independent=${out.independent}`}, 1 call in ${Math.round(performance.now() - started)} ms`,
      );
    }
  }

  const isControl = (c: EvalCase) => c.corruption === "none_control";
  const corrupted = cases.filter((c) => !isControl(c));
  const controls = cases.filter(isControl);
  const human = corrupted.filter((c) => c.author === "human");
  const caughtBy = {
    det: (id: string) => det.get(id)!.caught,
    llm: (id: string) => llm.get(id)?.caught ?? false,
    jev: (id: string) => jev.get(id)?.caught ?? false,
  };
  const n = (list: EvalCase[], f: (id: string) => boolean) => list.filter((c) => f(c.id)).length;
  const frac = (list: EvalCase[], f: (id: string) => boolean, ran = true) => (ran ? `${n(list, f)}/${list.length}` : "not run");

  const relabel = (c: EvalCase, cell: string) =>
    isControl(c) ? cell.replace("**caught**", "**false alarm**").replace("missed", "passed") : cell;
  const detCell = (c: EvalCase) => {
    const d = det.get(c.id)!;
    return relabel(c, d.caught ? `**caught** (${d.reason})` : "missed");
  };
  const llmCell = (c: EvalCase) => {
    const v = llm.get(c.id);
    return v ? relabel(c, `${v.caught ? "**caught**" : "missed"} (${v.detail ?? v.verdict})`) : "not run";
  };
  const jevCell = (c: EvalCase) => {
    const v = jev.get(c.id);
    if (!v) return "not run";
    const probs = v.report.optionTrue.map((p, i) => `${"ABCD"[i]} ${p.toFixed(2)}`).join(" ");
    return relabel(c, `${v.caught ? "**caught**" : "missed"} (P(true): ${probs}; ${v.report.latencyMs} ms)`);
  };

  const jevLatencies = [...jev.values()].map((v) => v.report.latencyMs).sort((a, b) => a - b);
  const median = jevLatencies.length ? jevLatencies[Math.floor(jevLatencies.length / 2)] : 0;
  const perQuestionCost = jev.size ? jevCost / jev.size : 0;

  const lines = [
    `# Verifier eval`,
    ``,
    `Run ${new Date().toISOString().slice(0, 16).replace("T", " ")} UTC. ${corrupted.length} corrupted questions (${human.length} written blind by a human), ${controls.length} clean controls (fixtures/eval/corrupted-questions.json). A sanity check, not a benchmark.`,
    ``,
    `- LLM verifier: ${runLlm ? llmRuns.join("; ") : "not run"}.`,
    `- Jev: ${runJev ? jevRuns.join("; ") : "not run"}.${runJev ? ` Latency per request: median ${median} ms, max ${jevLatencies.at(-1) ?? 0} ms. Cost: $${jevCost.toFixed(6)} for ${jev.size} questions, about $${(perQuestionCost * BANK).toFixed(5)} per 16-question bank.` : ""}`,
    `- "Caught" for a model layer = not approved (review or rejected).`,
    ``,
    `| Layer | Corrupted caught | Human-written caught | False alarms on controls |`,
    `| --- | --- | --- | --- |`,
    `| Deterministic validation | ${frac(corrupted, caughtBy.det)} | ${human.length ? frac(human, caughtBy.det) : "—"} | ${frac(controls, caughtBy.det)} |`,
    `| LLM verifier (independent, per option) | ${frac(corrupted, caughtBy.llm, runLlm)} | ${human.length ? frac(human, caughtBy.llm, runLlm) : "—"} | ${frac(controls, caughtBy.llm, runLlm)} |`,
    `| Jev (typesafe/jev-1.13, per option) | ${frac(corrupted, caughtBy.jev, runJev)} | ${human.length ? frac(human, caughtBy.jev, runJev) : "—"} | ${frac(controls, caughtBy.jev, runJev)} |`,
    `| Validation + Jev | ${frac(corrupted, (id) => caughtBy.det(id) || caughtBy.jev(id), runJev)} | ${human.length ? frac(human, (id) => caughtBy.det(id) || caughtBy.jev(id), runJev) : "—"} | ${frac(controls, (id) => caughtBy.det(id) || caughtBy.jev(id), runJev)} |`,
    ``,
    `| Case | Author | Corruption | Deterministic | LLM verifier | Jev | What is wrong |`,
    `| --- | --- | --- | --- | --- | --- | --- |`,
    ...cases.map((c) => `| ${c.id} | ${c.author} | ${c.corruption} | ${detCell(c)} | ${llmCell(c)} | ${jevCell(c)} | ${c.note} |`),
    ``,
  ];
  const md = lines.join("\n");
  writeFileSync("docs/eval-verifier.md", md);
  console.log(md);
}

const tracing = initTelemetry(env());
main()
  .then(() => tracing?.flush())
  .catch((err) => {
    console.error(err instanceof Error ? err.message : err);
    process.exit(1);
  });
