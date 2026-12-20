/**
 * Live input-format check: Harbor Lofts rules rewritten as (1) no headings, (2) a Markdown table, (3) prose,
 * each sent through the real pipeline once. One generation call per format (Gemini first) plus the verifier.
 *   npx vitest run --config vitest.scripts.config.mts scripts/formats.live.ts
 * Nothing is persisted.
 */
import { readFileSync } from "node:fs";
import { it } from "vitest";
import { env } from "@/lib/env";
import { pipelineDepsFromEnv } from "@/lib/generation/factory";
import { normalizeForMatch, normalizeQuote } from "@/lib/generation/normalize";
import { runPipeline } from "@/lib/generation/pipeline";
import { fakeFetch } from "@/lib/generation/test-helpers";

type Section = { title: string; items: string[] };

function parse(markdown: string): { intro: string; sections: Section[] } {
  const sections: Section[] = [];
  const intro: string[] = [];
  let current: Section | null = null;
  for (const line of markdown.split("\n")) {
    if (/^# /.test(line)) continue;
    const h = line.match(/^## (.+)$/);
    if (h) {
      current = { title: h[1].trim(), items: [] };
      sections.push(current);
    } else if (/^- /.test(line) && current) current.items.push(line.slice(2).trim());
    else if (line.trim() && current && current.items.length) current.items[current.items.length - 1] += ` ${line.trim()}`;
    else if (line.trim() && !current) intro.push(line.trim());
  }
  return { intro: intro.join(" "), sections };
}

export function variantsOf(markdown: string): Record<string, string> {
  const { intro, sections } = parse(markdown);
  return {
    "no headings": [intro, ...sections.flatMap((s) => s.items.map((i) => `- ${i}`))].join("\n"),
    table: [
      "# Harbor Lofts House Rules",
      "",
      intro,
      "",
      "| Topic | Rule |",
      "| --- | --- |",
      ...sections.flatMap((s) => s.items.map((i) => `| ${s.title} | ${i.replace(/\|/g, "/")} |`)),
    ].join("\n"),
    prose: [intro, ...sections.map((s) => `${s.title}. ${s.items.join(" ")}`)].join("\n\n"),
  };
}

it("live input formats", async () => {
  const config = env();
  const source = readFileSync("fixtures/house-rules-harbor-lofts.md", "utf8");
  const variants = variantsOf(source);
  const deps = pipelineDepsFromEnv(config, () => {});
  process.stdout.write(`\nproviders: ${deps.generators.map((g) => `${g.provider}/${g.model}`).join(" → ")} | verifier: ${deps.verifier.name}\n`);
  for (const [name, markdown] of Object.entries(variants)) {
    const url = `https://rules.test/harbor-${name.replace(/\s/g, "-")}.md`;
    const r = await runPipeline({ rulesUrl: url, force: true }, { ...deps, fetchImpl: fakeFetch({ [url]: { body: markdown } }) });
    const s = r.stats;
    const approved = r.questions.filter((q) => q.status === "approved");
    const normalizedSource = normalizeForMatch(markdown);
    process.stdout.write(
      [
        `\n== ${name}: ${r.outcome}${r.error ? ` ${r.error.code}: ${r.error.message}` : ""} | ${s.latencyMs} ms | generation ${s.provider}/${s.model} | verifier ${s.verifierModel ?? s.verifier}`,
        `   candidates ${s.candidates} → approved ${s.approved}, review ${s.review}, rejected ${s.rejected}`,
        `   rejected by reason: ${JSON.stringify(s.rejectedByReason)}`,
        `   approved multi-answer: ${approved.filter((q) => q.candidate?.multi).length}`,
        `   spot-check (3 approved):`,
        ...approved.slice(0, 3).map((q) => {
          const c = q.candidate!;
          const grounded = normalizedSource.includes(normalizeQuote(c.sourceQuote));
          return [
            `   - ${c.stem}`,
            ...c.options.map((o, i) => `       ${c.correctIndices.includes(i) ? "[x]" : "[ ]"} ${o}`),
            `       quote (${grounded ? "found in source" : "NOT FOUND"}): ${c.sourceQuote}`,
          ].join("\n");
        }),
      ].join("\n") + "\n",
    );
  }
});
