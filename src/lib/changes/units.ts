/**
 * Rule units: the rules document split into one unit per sentence, by section. A bullet with two sentences
 * gives two units, and a bullet list rewritten as prose gives the same units, so layout never counts as a
 * change. Units are compared on `normalizedText`, built with the validator's own normalizer.
 */
import { createHash } from "node:crypto";
import { normalizeQuote, splitSections, stripFrontMatter } from "@/lib/generation/normalize";

export type RuleUnitDraft = {
  unitKey: string;
  position: number;
  section: string;
  /** The sentence as a guest reads it: markdown marks removed, wording and case kept. */
  text: string;
  normalizedText: string;
};

/** Markdown marks off, typography and case kept (for display and for splitting sentences). */
function plain(block: string): string {
  return block
    .split("\n")
    .map((l) => l.replace(/^\s*(?:[-*+]|\d+[.)])\s+/, "").replace(/^\s*>\s?/, ""))
    .join(" ")
    .replace(/\*\*|__|`/g, "")
    .replace(/(^|[^\p{L}\p{N}])[*_]([^*_\n]+?)[*_](?=[^\p{L}\p{N}]|$)/gu, "$1$2")
    .replace(/\s+/g, " ")
    .trim();
}

/** Paragraphs and list items of a section body (blank lines and list markers start a new block). */
function blocks(body: string): string[] {
  const out: string[] = [];
  let current: string[] = [];
  const flush = () => {
    if (current.length) out.push(current.join("\n"));
    current = [];
  };
  for (const line of body.replace(/<!--[\s\S]*?(?:-->|$)/g, "\n\n").split("\n")) {
    if (line.trim() === "") flush();
    else if (/^\s*(?:[-*+]|\d+[.)])\s+/.test(line)) {
      flush();
      current.push(line);
    } else current.push(line);
  }
  flush();
  return out;
}

/** Sentence ends: . ! ? followed by space and an upper-case letter, digit, quote or bracket. */
export function sentences(text: string): string[] {
  return text
    .split(/(?<=[.!?])\s+(?=[A-Z0-9"“‘'(\[$])/u)
    .map((s) => s.trim())
    .filter((s) => /[\p{L}\p{N}]/u.test(s));
}

function key(section: string, normalized: string): string {
  return createHash("sha256").update(`${section.toLowerCase()}\n${normalized}`).digest("hex").slice(0, 16);
}

export function splitUnits(markdown: string): RuleUnitDraft[] {
  const units: RuleUnitDraft[] = [];
  const seen = new Map<string, number>();
  for (const section of splitSections(stripFrontMatter(markdown.replace(/\r\n?/g, "\n")))) {
    for (const block of blocks(section.body)) {
      for (const sentence of sentences(plain(block))) {
        const normalizedText = normalizeQuote(sentence);
        if (!normalizedText) continue;
        const base = key(section.title, normalizedText);
        const n = (seen.get(base) ?? 0) + 1;
        seen.set(base, n);
        units.push({
          unitKey: n === 1 ? base : `${base}-${n}`,
          position: units.length,
          section: section.title,
          text: sentence,
          normalizedText,
        });
      }
    }
  }
  return units;
}
