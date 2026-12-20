/**
 * Text normalization used for grounding checks. Pure functions.
 * The same normalizer runs on the document and on every quote, so formatting
 * differences (bold, bullets, curly quotes, line wraps) never break a match.
 */

/**
 * Markdown + typography → plain lowercase text with single spaces.
 * HTML comments are dropped first: a guest never sees them, so they can never ground a rule.
 */
export function normalizeForMatch(text: string): string {
  return stripFrontMatter(text.normalize("NFC")) // NFC: "é" typed or decomposed is the same letter
    .replace(/<!--[\s\S]*?(?:-->|$)/g, " ")
    .replace(/\r\n?/g, "\n")
    .split("\n")
    .map((line) =>
      line
        .replace(/^\s{0,3}#{1,6}\s+/, "") // heading markers
        .replace(/^\s*(?:[-*+]|\d+[.)])\s+/, "") // list markers
        .replace(/^\s*>\s?/, ""), // blockquote
    )
    .join(" ")
    .replace(/\*\*|__|\*|`/g, "") // emphasis and code marks
    .replace(/(^|[^\p{L}\p{N}])_([^_\n]+?)_(?=[^\p{L}\p{N}]|$)/gu, "$1$2") // _italic_, not snake_case
    .replace(/#/g, "")
    .replace(/[‘’‚‛′]/g, "'")
    .replace(/[“”„‟″]/g, '"')
    .replace(/[‐‑‒–—―−]/g, "-")
    .replace(/ /g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase();
}

/** YAML front matter (`---` … `---` at the very top) is metadata, not a rule a guest reads. */
export function stripFrontMatter(text: string): string {
  return text.replace(/^\uFEFF?---\r?\n[\s\S]*?\r?\n(?:---|\.\.\.)[ \t]*(?:\r?\n|$)/, "");
}

/** Quotes are compared without leading/trailing punctuation and ellipses. */
export function normalizeQuote(quote: string): string {
  return normalizeForMatch(quote)
    .replace(/^["'\s.,;:!?…-]+/, "")
    .replace(/["'\s.,;:!?…]+$/, "");
}

export type Section = { title: string; body: string; normalized: string };

/**
 * Split by `##` headings. No headings → one section for the whole document.
 * Sections are a nice-to-have (coverage, insights); grounding never depends on them.
 */
export function splitSections(markdown: string): Section[] {
  const lines = markdown.replace(/\r\n?/g, "\n").split("\n");
  const sections: { title: string; lines: string[] }[] = [];
  let current: { title: string; lines: string[] } = { title: "General", lines: [] };

  for (const line of lines) {
    const heading = line.match(/^##\s+(.+?)\s*#*\s*$/);
    if (heading) {
      if (current.lines.some((l) => l.trim() !== "")) sections.push(current);
      current = { title: heading[1].trim(), lines: [] };
    } else if (!/^#\s/.test(line)) {
      current.lines.push(line);
    }
  }
  if (current.lines.some((l) => l.trim() !== "")) sections.push(current);

  const result = sections.map((s) => {
    const body = s.lines.join("\n").trim();
    return { title: s.title, body, normalized: normalizeForMatch(body) };
  });
  return result.length > 0
    ? result
    : [{ title: "General", body: markdown, normalized: normalizeForMatch(markdown) }];
}

/**
 * Paragraph-level blocks (a bullet with its wrapped lines, or a prose paragraph),
 * normalized. Used to find text that shares a block with an injected instruction.
 */
export function splitBlocks(markdown: string): string[] {
  const noComments = markdown.replace(/<!--[\s\S]*?(?:-->|$)/g, "\n\n");
  const blocks: string[] = [];
  let current: string[] = [];
  const flush = () => {
    if (current.length) blocks.push(normalizeForMatch(current.join("\n")));
    current = [];
  };
  for (const line of noComments.replace(/\r\n?/g, "\n").split("\n")) {
    if (line.trim() === "" || /^\s{0,3}#{1,6}\s/.test(line)) {
      flush();
      if (line.trim() !== "") blocks.push(normalizeForMatch(line));
    } else if (/^\s*(?:[-*+]|\d+[.)])\s+/.test(line)) {
      flush();
      current.push(line);
    } else {
      current.push(line);
    }
  }
  flush();
  return blocks.filter((b) => b.length > 0);
}

/** Which section contains the (normalized) quote; null when none does. */
export function sectionOfQuote(sections: Section[], normalizedQuote: string): string | null {
  return sections.find((s) => s.normalized.includes(normalizedQuote))?.title ?? null;
}

// ---------- numeric facts ----------

const NUMBER_WORDS: Record<string, string> = {
  one: "1", two: "2", three: "3", four: "4", five: "5", six: "6",
  seven: "7", eight: "8", nine: "9", ten: "10", eleven: "11", twelve: "12",
  fifteen: "15", twenty: "20", thirty: "30", forty: "40", fifty: "50",
};

const UNIT_ALIASES: Record<string, string> = {
  m: "m", meter: "m", meters: "m", metre: "m", metres: "m",
  kg: "kg", kilo: "kg", kilos: "kg",
  hour: "hour", hours: "hour", hr: "hour", hrs: "hour", h: "hour",
  day: "day", days: "day",
  night: "night", nights: "night",
  minute: "minute", minutes: "minute", min: "minute",
};

function canonicalNumber(raw: string): string {
  return String(Number(raw));
}

/**
 * Extract canonical numeric facts:
 * - `time:16:00` for "4:00 PM", "4 pm", "4pm"
 * - `money:40` for "$40", "$40.00"
 * - `measure:2:m` for "2.0 m", "15 kg", "two hours"
 * - `num:24` for any other number
 * Number words (one..twelve, …) count as numbers.
 */
export function extractNumericFacts(text: string): Set<string> {
  let s = normalizeForMatch(text);
  s = s.replace(/\b(one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|fifteen|twenty|thirty|forty|fifty)\b/g,
    (w) => NUMBER_WORDS[w]);
  const facts = new Set<string>();

  s = s.replace(/\b(\d{1,2})(?::(\d{2}))?\s?(a\.?m\.?|p\.?m\.?)(?![a-z])/g, (_, h: string, m: string | undefined, ap: string) => {
    let hour = Number(h) % 12;
    if (ap.startsWith("p")) hour += 12;
    facts.add(`time:${String(hour).padStart(2, "0")}:${m ?? "00"}`);
    return " ";
  });

  s = s.replace(/\$\s?(\d+(?:,\d{3})*(?:\.\d+)?)/g, (_, n: string) => {
    facts.add(`money:${canonicalNumber(n.replace(/,/g, ""))}`);
    return " ";
  });

  s = s.replace(/\b(\d+(?:\.\d+)?)\s?(meters?|metres?|m|kg|kilos?|hours?|hrs?|h|days?|nights?|minutes?|min)\b/g,
    (_, n: string, unit: string) => {
      facts.add(`measure:${canonicalNumber(n)}:${UNIT_ALIASES[unit]}`);
      return " ";
    });

  for (const m of s.matchAll(/\b\d+(?:\.\d+)?\b/g)) facts.add(`num:${canonicalNumber(m[0])}`);
  return facts;
}

/** The bare number of any fact, so "num:2" is satisfied by "measure:2:hour". */
function numberOf(fact: string): string {
  const parts = fact.split(":");
  if (parts[0] === "time") return `${parts[1]}:${parts[2]}`;
  return parts[1];
}

/**
 * Facts in `claim` that are not backed by `source`. Typed facts (time, money, measure)
 * must match exactly; a bare number only needs the same number somewhere in the source.
 */
export function unsupportedFacts(claim: string, source: string): string[] {
  const claimFacts = extractNumericFacts(claim);
  const sourceFacts = extractNumericFacts(source);
  const sourceNumbers = new Set([...sourceFacts].map(numberOf));
  return [...claimFacts].filter((f) =>
    f.startsWith("num:") ? !sourceNumbers.has(numberOf(f)) : !sourceFacts.has(f),
  );
}

/** Tokens for near-duplicate detection. */
export function stemTokens(stem: string): Set<string> {
  return new Set(normalizeForMatch(stem).split(/[^a-z0-9$:.]+/).filter((t) => t.length > 0));
}

export function jaccard(a: Set<string>, b: Set<string>): number {
  if (a.size === 0 && b.size === 0) return 1;
  let inter = 0;
  for (const t of a) if (b.has(t)) inter++;
  return inter / (a.size + b.size - inter);
}
