/**
 * Input-format robustness: the same rules written in different Markdown shapes. Every quote a model could copy
 * from the rendered rules must ground in every variant, in validation (normalizeForMatch) and in the bank view
 * (blocksForQuote). Deterministic, no network.
 */
import { describe, expect, it } from "vitest";
import { blocksForQuote, documentBlocks } from "../quiz/rules-document";
import { fetchRules, MAX_BODY_BYTES, RulesFetchError } from "./fetch-rules";
import { normalizeForMatch, normalizeQuote, splitSections, unsupportedFacts } from "./normalize";

const RULES = [
  ["Quiet hours", "Quiet hours run from 10:00 PM to 7:00 AM every day."],
  ["Parking", "Guest parking costs $25 per night in the garage on level B2."],
  ["Pets", "Dogs under 15 kg are welcome for a fee of $40 per stay."],
  ["Check-out", "Check-out is at 11:00 AM and late check-out until 1:00 PM costs $30."],
] as const;
const QUOTES = RULES.map(([, sentence]) => sentence);

const variants: Record<string, string> = {
  "no headings": RULES.map(([, s]) => s).join("\n\n"),
  "only an H1": `# House rules\n\n${RULES.map(([, s]) => s).join("\n")}`,
  "numbered and nested lists": `# House rules\n\n${RULES.map(([t, s], i) => `${i + 1}. ${t}\n   - ${s}\n      1) Ask the desk.`).join("\n")}`,
  "markdown table": `## Rules\n\n| Topic | Rule |\n| --- | :--- |\n${RULES.map(([t, s]) => `| ${t} | ${s} |`).join("\n")}`,
  "__bold__ and _italic_": RULES.map(([t, s]) => `## ${t}\n\n${s.replace(/(\d{1,2}:\d{2} [AP]M)/, "__$1__").replace(/(\$\d+)/, "_$1_").replace(/every day/, "_every day_")}`).join("\n\n"),
  CRLF: RULES.map(([t, s]) => `## ${t}\r\n\r\n- ${s}`).join("\r\n\r\n"),
  "YAML front matter": `---\ntitle: Harbor Lofts house rules version three\nupdated: 2026-12-01\n---\n\n${RULES.map(([t, s]) => `## ${t}\n\n${s}`).join("\n\n")}`,
  "code block": `## Rules\n\n\`\`\`\n${RULES.map(([, s]) => s).join("\n")}\n\`\`\``,
  "curly quotes and long dashes": RULES.map(([t, s]) => `## ${t} — read this\n\n${s.replace(" and ", " — and ")} “Ask us” isn’t required.`).join("\n\n"),
  "line-wrapped prose": RULES.map(([, s]) => s.replace(/ (\S+ \S+)$/, "\n$1")).join(" "),
};

describe("rules in different Markdown formats", () => {
  for (const [name, markdown] of Object.entries(variants)) {
    it(`${name}: every quote grounds in validation and in the bank view`, () => {
      const normalized = normalizeForMatch(markdown);
      const doc = documentBlocks(markdown);
      for (const quote of QUOTES) {
        const q = name === "curly quotes and long dashes" ? quote.replace(" and ", " — and ") : quote;
        expect(normalized, q).toContain(normalizeQuote(q));
        expect(blocksForQuote(doc, q).length, q).toBeGreaterThan(0);
      }
      expect(splitSections(markdown).length).toBeGreaterThan(0);
    });
  }

  it("a table quote copied with its cell separator still grounds", () => {
    const normalized = normalizeForMatch(variants["markdown table"]);
    expect(normalized).toContain(normalizeQuote("Parking | Guest parking costs $25 per night"));
  });

  it("YAML front matter is not part of the rules: a quote from it does not ground", () => {
    const normalized = normalizeForMatch(variants["YAML front matter"]);
    expect(normalized).not.toContain(normalizeQuote("title: Harbor Lofts house rules version three"));
  });

  it("emphasis inside a number does not hide it from the number check", () => {
    const option = "Guest parking costs $25 per night.";
    const quote = "Guest parking costs _$25_ per night in the garage.";
    expect(unsupportedFacts(option, quote)).toEqual([]);
  });

  it("accented characters ground whether composed (NFC) or decomposed (NFD)", () => {
    const sentence = "The café on the rooftop opens at 8:00 AM for every huésped.";
    const nfdDoc = `## Café\n\n${sentence.normalize("NFD")}`;
    expect(normalizeForMatch(nfdDoc)).toContain(normalizeQuote(sentence.normalize("NFC")));
    expect(blocksForQuote(documentBlocks(nfdDoc), sentence.normalize("NFC")).length).toBeGreaterThan(0);
  });

  it("a document near the size limit normalizes quickly and the last rule still grounds", () => {
    const filler = "- Towels are changed every second day unless you hang them on the hook.\n";
    const body = filler.repeat(Math.floor((MAX_BODY_BYTES - 2_000) / filler.length));
    const markdown = `${body}\n${QUOTES[3]}`;
    expect(Buffer.byteLength(markdown)).toBeLessThan(MAX_BODY_BYTES);
    const t0 = performance.now();
    expect(normalizeForMatch(markdown)).toContain(normalizeQuote(QUOTES[3]));
    expect(blocksForQuote(documentBlocks(markdown), QUOTES[3]).length).toBeGreaterThan(0);
    expect(performance.now() - t0).toBeLessThan(2_000);
  });
});

describe("bodies that are not a rules document are rejected with a clear error", () => {
  const serve = (body: string, contentType = "text/plain") =>
    (async () => new Response(body, { status: 200, headers: { "content-type": contentType } })) as unknown as typeof fetch;
  const fetchWith = (body: string, contentType?: string) =>
    fetchRules("https://example.com/rules.md", { fetchImpl: serve(body, contentType) });

  it("empty body", async () => {
    await expect(fetchWith("")).rejects.toMatchObject({ code: "TOO_SMALL" });
    await expect(fetchWith("   \n\n  ")).rejects.toBeInstanceOf(RulesFetchError);
  });

  it("HTML page served as text/plain", async () => {
    const html = `<!DOCTYPE html><html><body>${"<p>House rules</p>".repeat(30)}</body></html>`;
    await expect(fetchWith(html)).rejects.toMatchObject({ code: "NOT_MARKDOWN", message: expect.stringMatching(/raw file URL/) });
  });

  it("HTML declared by content-type", async () => {
    await expect(fetchWith(variants["no headings"].repeat(3), "text/html; charset=utf-8")).rejects.toMatchObject({ code: "NOT_MARKDOWN" });
  });

  it("over the size limit", async () => {
    await expect(fetchWith("a".repeat(MAX_BODY_BYTES + 1))).rejects.toMatchObject({ code: "TOO_LARGE" });
  });
});
