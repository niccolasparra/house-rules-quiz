import { beforeEach, describe, expect, it } from "vitest";
import { createTestDb, type Db } from "@/db/client";
import { mockGenerator } from "@/lib/generation/providers";
import { HARBOR_URL, fakeFetch, fixture, silent } from "@/lib/generation/test-helpers";
import { noneVerifier } from "@/lib/generation/verifier";
import { createBuilding, generateBank, getBuilding, servingBank } from "./bank";
import { keepGrounded, latestLint, lintAskFrom, lintRules, type LintAsk } from "./lint";

const harbor = fixture("house-rules-harbor-lofts.md");
let db: Db;

beforeEach(async () => {
  db = createTestDb();
  createBuilding(db, { slug: "harbor-lofts", name: "Harbor Lofts", rulesUrl: HARBOR_URL });
  await generateBank(db, "harbor-lofts", { generators: [mockGenerator()], verifier: noneVerifier, fetchImpl: fakeFetch(), log: silent });
});

const finding = (quote: string) => ({ quote, issue: "could be read two ways", suggestion: "clearer text" });

describe("rules-ambiguity lint", () => {
  it("keeps findings quoted from the rules (bold and case ignored) and drops invented or duplicate quotes", () => {
    const { kept, dropped } = keepGrounded(harbor, [
      finding("Between quiet hours, music and TV must not be heard from the hallway."),
      finding("quiet hours are 10:00 PM to 8:00 AM every day"),
      finding("Quiet hours are 11:00 PM to 7:00 AM on weekends."),
      finding("Between quiet hours, music and TV must not be heard"),
      finding("Between quiet hours, music and TV must not be heard from the hallway."),
    ]);
    expect(kept.map((k) => k.quote)).toEqual([
      "Between quiet hours, music and TV must not be heard from the hallway.",
      "quiet hours are 10:00 PM to 8:00 AM every day",
      "Between quiet hours, music and TV must not be heard",
    ]);
    expect(dropped).toBe(2);
  });

  it("stores the grounded findings on the rules version being served", async () => {
    const ask: LintAsk = async () => ({
      provider: "test",
      model: "fake",
      items: [finding("Between quiet hours, music and TV must not be heard from the hallway."), finding("No such rule exists here at all.")],
    });
    const row = await lintRules(db, "harbor-lofts", ask);
    const building = await getBuilding(db, "harbor-lofts");
    expect(row.ruleVersionId).toBe(servingBank(db, building.id)!.ruleVersionId);
    const stored = latestLint(db, row.ruleVersionId)!;
    expect(stored.items).toHaveLength(1);
    expect(stored.dropped).toBe(1);
    expect(stored.items[0].quote).toMatch(/^Between quiet hours/);
  });

  it("refuses without a real LLM (mock provider)", async () => {
    expect(lintAskFrom([mockGenerator()])).toBeNull();
    await expect(lintRules(db, "harbor-lofts", null)).rejects.toMatchObject({ code: "NO_LLM" });
  });
});
