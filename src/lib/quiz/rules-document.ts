/**
 * The rules document as display blocks, each mapped to its span in the normalized document,
 * so a question's source quote can be highlighted where it actually is. Pure.
 * Matching uses the same normalizer as validation: a quote highlighted here is the quote that passed.
 */
import { normalizeForMatch, normalizeQuote } from "@/lib/generation/normalize";

export type BlockKind = "h1" | "h2" | "h3" | "li" | "p";
export type DocBlock = { id: number; kind: BlockKind; text: string; start: number; end: number };

const LIST = /^\s*(?:[-*+]|\d+[.)])\s+/;

export function documentBlocks(markdown: string): { blocks: DocBlock[]; normalized: string } {
  const normalized = normalizeForMatch(markdown);
  // HTML comments are invisible to guests and never ground a rule: drop them from the display too.
  const lines = markdown.replace(/<!--[\s\S]*?(?:-->|$)/g, "\n\n").replace(/\r\n?/g, "\n").split("\n");
  const raw: { kind: BlockKind; lines: string[] }[] = [];
  let current: { kind: BlockKind; lines: string[] } | null = null;
  const flush = () => {
    if (current) raw.push(current);
    current = null;
  };
  for (const line of lines) {
    const heading = line.match(/^\s{0,3}(#{1,6})\s+(.*)$/);
    if (line.trim() === "") flush();
    else if (heading) {
      flush();
      raw.push({ kind: heading[1].length === 1 ? "h1" : heading[1].length === 2 ? "h2" : "h3", lines: [heading[2]] });
    } else if (LIST.test(line)) {
      flush();
      current = { kind: "li", lines: [line.replace(LIST, "")] };
    } else if (current) current.lines.push(line.trim());
    else current = { kind: "p", lines: [line.replace(/^\s*>\s?/, "")] };
  }
  flush();

  const blocks: DocBlock[] = [];
  let cursor = 0;
  for (const b of raw) {
    const text = b.lines.join(" ").replace(/\s+/g, " ").trim();
    const norm = normalizeForMatch(text);
    if (!norm) continue;
    const start = normalized.indexOf(norm, cursor);
    if (start < 0) continue; // cannot happen with the shared normalizer; skip rather than mis-highlight
    cursor = start + norm.length;
    blocks.push({ id: blocks.length, kind: b.kind, text, start, end: cursor });
  }
  return { blocks, normalized };
}

/** Ids of the blocks a quote covers; [] when the quote is not in the document. */
export function blocksForQuote(doc: { blocks: DocBlock[]; normalized: string }, quote: string): number[] {
  const q = normalizeQuote(quote);
  if (q.length === 0) return [];
  const start = doc.normalized.indexOf(q);
  if (start < 0) return [];
  const end = start + q.length;
  return doc.blocks.filter((b) => b.start < end && b.end > start).map((b) => b.id);
}

/** `**bold**` segments for display (the only inline markdown the rules use). */
export function inlineSegments(text: string): { bold: boolean; text: string }[] {
  return text
    .split(/(\*\*[^*]+\*\*)/g)
    .filter(Boolean)
    .map((part) =>
      part.startsWith("**") && part.endsWith("**")
        ? { bold: true, text: part.slice(2, -2) }
        : { bold: false, text: part.replace(/[*_`]/g, "") },
    );
}
