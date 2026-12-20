/**
 * npm run eval:verifier
 * Runs the corrupted questions in fixtures/eval/ through each verification layer on its own and reports
 * what each catches. Layers: deterministic validation (always), the llm verifier using a provider other than
 * LLM_PROVIDER (when real providers are configured; 1 batched call per building), Jev (phase 6, not built).
 * Writes docs/eval-verifier.md. EVAL_LLM=0 skips the llm layer; EVAL_PAUSE_MS sets the pause between
 * buildings (default 65 s, for Groq's per-minute token window).
 */
import { writeFileSync } from "node:fs";
import { env } from "@/lib/env";
import { generatorsFromEnv } from "@/lib/generation/providers";
import { llmVerifier, type VerifierModel } from "@/lib/generation/verifier";
import { deterministicVerdict, llmVerdicts, loadEvalCases, loadRules, type LlmVerdict } from "@/lib/eval/verifier-eval";

async function main() {
  const config = env();
  const cases = loadEvalCases();
  const models: VerifierModel[] = generatorsFromEnv(config).flatMap((g) =>
    g.languageModel ? [{ label: `${g.provider}/${g.model}`, provider: g.provider, model: g.languageModel, providerOptions: g.providerOptions }] : [],
  );
  const runLlm = process.env.EVAL_LLM !== "0" && models.length > 0;
  const pauseMs = Number(process.env.EVAL_PAUSE_MS ?? 65_000);

  const det = new Map(cases.map((c) => [c.id, deterministicVerdict(c.candidate, loadRules(c.building))]));
  const llm = new Map<string, LlmVerdict>();
  const llmRuns: string[] = [];
  if (runLlm) {
    const verifier = llmVerifier(models, (m) => console.warn(`  ${m}`));
    for (const [i, building] of (["harbor", "pine"] as const).entries()) {
      if (i > 0 && pauseMs > 0) {
        console.log(`(pausing ${pauseMs / 1000} s for the provider's per-minute window)`);
        await new Promise((r) => setTimeout(r, pauseMs));
      }
      const subset = cases.filter((c) => c.building === building);
      const out = await llmVerdicts(verifier, subset, loadRules(building), config.LLM_PROVIDER);
      out.verdicts.forEach((v, id) => llm.set(id, v));
      llmRuns.push(`${building}: ${out.unavailable ? "unavailable" : `${out.model}, independent=${out.independent}`}`);
    }
  }

  const corrupted = cases.filter((c) => c.corruption !== "none_control");
  const controls = cases.filter((c) => c.corruption === "none_control");
  const llmCell = (id: string) => {
    const v = llm.get(id);
    return v ? `${v.caught ? "**caught**" : "missed"} (${v.verdict} ${v.confidence.toFixed(2)})` : "not run";
  };
  const detCell = (id: string) => {
    const d = det.get(id)!;
    return d.caught ? `**caught** (${d.reason})` : "missed";
  };
  const count = (list: typeof cases, f: (id: string) => boolean | undefined) => list.filter((c) => f(c.id)).length;

  const detCaught = count(corrupted, (id) => det.get(id)!.caught);
  const llmCaught = count(corrupted, (id) => llm.get(id)?.caught);
  const either = count(corrupted, (id) => det.get(id)!.caught || llm.get(id)?.caught);
  const llmOnDetMisses = corrupted.filter((c) => !det.get(c.id)!.caught);
  const llmRescued = count(llmOnDetMisses, (id) => llm.get(id)?.caught);
  const falseAlarmsDet = count(controls, (id) => det.get(id)!.caught);
  const falseAlarmsLlm = count(controls, (id) => llm.get(id)?.caught);

  const lines = [
    `# Verifier eval`,
    ``,
    `Run ${new Date().toISOString().slice(0, 16).replace("T", " ")} UTC. ${corrupted.length} corrupted questions, ${controls.length} clean controls (fixtures/eval/corrupted-questions.json).`,
    `LLM layer: ${runLlm ? llmRuns.join("; ") : "not run (mock provider or EVAL_LLM=0)"}. "Caught" for the LLM = not approved (review or rejected).`,
    ``,
    `| Layer | Corrupted caught | False alarms on controls |`,
    `| --- | --- | --- |`,
    `| Deterministic validation | ${detCaught}/${corrupted.length} | ${falseAlarmsDet}/${controls.length} |`,
    `| LLM verifier (independent provider) | ${runLlm ? `${llmCaught}/${corrupted.length}` : "not run"} | ${runLlm ? `${falseAlarmsLlm}/${controls.length}` : "—"} |`,
    `| LLM verifier on what validation let through | ${runLlm ? `${llmRescued}/${llmOnDetMisses.length}` : "not run"} | — |`,
    `| Both layers together (the pipeline) | ${runLlm ? `${either}/${corrupted.length}` : `${detCaught}/${corrupted.length}`} | ${runLlm ? `${count(controls, (id) => det.get(id)!.caught || llm.get(id)?.caught)}/${controls.length}` : `${falseAlarmsDet}/${controls.length}`} |`,
    `| Jev | not built (phase 6) | — |`,
    ``,
    `| Case | Corruption | Deterministic | LLM verifier | What is wrong |`,
    `| --- | --- | --- | --- | --- |`,
    ...cases.map((c) => {
      // For a clean control, "caught" is a false alarm and "missed" is the right outcome.
      const fix = (cell: string) =>
        c.corruption === "none_control" ? cell.replace("**caught**", "**false alarm**").replace("missed", "passed") : cell;
      return `| ${c.id} | ${c.corruption} | ${fix(detCell(c.id))} | ${fix(llmCell(c.id))} | ${c.note} |`;
    }),
    ``,
  ];
  const md = lines.join("\n");
  writeFileSync("docs/eval-verifier.md", md);
  console.log(md);
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
