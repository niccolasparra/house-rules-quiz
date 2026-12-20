/**
 * Check-in briefing for one guest, assembled ONLY from stored text: the rules' own words (the question's
 * source quote) and the stored explanation, for every rule the guest missed, costliest first. No model is
 * called, so the briefing cannot say anything the rules and the reviewed bank do not.
 */
export type MissedRule = { section: string; riskScore: number; sourceQuote: string; explanation: string };

export function checkInBriefing(missed: readonly MissedRule[]): { lines: MissedRule[]; text: string } {
  const lines = [...missed].sort((a, b) => b.riskScore - a.riskScore);
  const seen = new Set<string>();
  const unique = lines.filter((l) => !seen.has(l.sourceQuote) && seen.add(l.sourceQuote));
  const text = unique.map((l) => `${l.section}: "${l.sourceQuote.replace(/\*\*/g, "")}" ${l.explanation}`).join("\n");
  return { lines: unique, text };
}
