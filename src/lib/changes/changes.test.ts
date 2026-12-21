import { describe, expect, it } from "vitest";
import { createTestDb } from "@/db/client";
import { ruleUnits } from "@/db/schema";
import { mockGenerator } from "@/lib/generation/providers";
import { HARBOR_URL, fakeFetch, fixture, silent } from "@/lib/generation/test-helpers";
import { noneVerifier } from "@/lib/generation/verifier";
import { createBuilding, generateBank } from "@/lib/services/bank";
import { unitsOf } from "@/lib/services/rule-units";
import { diffUnits, type DiffUnit } from "./diff";
import { keywordTags, tagUnits, weekdaysIn, type UnitTag } from "./tags";
import { splitUnits } from "./units";

function units(markdown: string, prefix = "u"): DiffUnit[] {
  const all = splitUnits(markdown);
  return all.map((u, i) => {
    const context = i > 0 && all[i - 1].section === u.section ? all[i - 1].text : undefined;
    return { ...u, id: `${prefix}${i}`, tags: keywordTags({ ...u, context }) ?? [{ tag: "all_stays" }] };
  });
}
const summary = (md1: string, md2: string) =>
  diffUnits(units(md1, "a"), units(md2, "b")).map((c) => ({
    type: c.type,
    old: c.oldUnit?.normalizedText ?? null,
    new: c.newUnit?.normalizedText ?? null,
    tags: c.tags,
  }));

describe("rule units", () => {
  it("splits by section and sentence, with markdown marks removed", () => {
    const u = splitUnits("# T\n\n## Parking\n\n- Spots cost **$18 per night**. Book ahead.\n- Tall vans do not fit.\n");
    expect(u.map((x) => [x.section, x.text])).toEqual([
      ["Parking", "Spots cost $18 per night."],
      ["Parking", "Book ahead."],
      ["Parking", "Tall vans do not fit."],
    ]);
    expect(new Set(u.map((x) => x.unitKey)).size).toBe(3);
  });

  it("gives the same units for a bullet list and the same rules as prose", () => {
    const bullets = "## Trash\n\n- Trash goes down the chute.\n- Do not leave **bags** in the hallway.\n";
    const prose = "## Trash\n\nTrash goes down the chute. Do not leave bags in the\nhallway.\r\n";
    expect(splitUnits(prose).map((u) => u.unitKey)).toEqual(splitUnits(bullets).map((u) => u.unitKey));
  });

  it("does not split on decimals or times", () => {
    expect(splitUnits("## Parking\n\nVehicles taller than 2.0 m do not fit. Gates open at 8:00 AM.").map((u) => u.text)).toEqual([
      "Vehicles taller than 2.0 m do not fit.",
      "Gates open at 8:00 AM.",
    ]);
  });
});

describe("diff between rules versions", () => {
  it("formatting-only edits (bullets to prose, bold, whitespace, line endings, quotes) are not changes", () => {
    const v1 = "## Noise\n\n- Quiet hours are **10:00 PM to 8:00 AM**.\n- Don't play \"loud\" music.\n";
    const v2 = "## Noise\r\n\r\nQuiet hours are 10:00 PM to 8:00 AM.   Don’t play “loud” music.\r\n";
    expect(summary(v1, v2)).toEqual([]);
  });

  it("Harbor Lofts v1 → v2: garage price, quiet hours, service animals, e-scooters; the reformatted trash section is not a change", () => {
    const changes = summary(fixture("house-rules-harbor-lofts.md"), fixture("house-rules-harbor-lofts-v2.md"));
    expect(changes.map((c) => [c.type, c.tags.map((t) => t.tag)])).toEqual([
      ["modified", ["car"]],
      ["modified", ["all_stays"]],
      ["modified", ["pet"]],
      ["added", ["all_stays"]],
    ]);
    expect(changes[0].old).toContain("$18 per night");
    expect(changes[0].new).toContain("$22 per night");
    expect(changes[1].new).toContain("quiet hours are 11:00 pm");
    expect(changes[3].new).toContain("e-scooters");
  });

  it("Pine Court v1 → v2: dog weight, weekend late check-out, pool weekday; the reformatted waste section is not a change", () => {
    const changes = summary(fixture("house-rules-pine-court.md"), fixture("house-rules-pine-court-v2.md"));
    expect(changes.map((c) => [c.type, c.tags])).toEqual([
      ["modified", [{ tag: "pet" }]],
      // Late check-out is booked for the day you leave: the topic comes from the sentence before.
      ["modified", [{ tag: "late_checkout" }, { tag: "check_out" }, { tag: "checkout_weekday", weekday: "friday" }, { tag: "checkout_weekday", weekday: "saturday" }]],
      ["modified", [{ tag: "weekday_specific", weekday: "monday" }, { tag: "weekday_specific", weekday: "tuesday" }]],
    ]);
  });

  it("a deleted rule is removed and a new one is added", () => {
    const v1 = "## Pets\n\nDogs are welcome. Cats are not allowed.\n";
    const v2 = "## Pets\n\nDogs are welcome.\n\n## Amenities\n\nThe sauna opens at 7:00 AM.\n";
    expect(summary(v1, v2).map((c) => [c.type, c.old ?? c.new, c.tags.map((t) => t.tag)])).toEqual([
      ["removed", "cats are not allowed", ["pet"]],
      ["added", "the sauna opens at 7:00 am", ["all_stays"]],
    ]);
  });

  it("a rule moved to another section is not a change", () => {
    expect(summary("## A\n\nNo parties.\n\n## B\n\nNo glass.\n", "## B\n\nNo glass. No parties.\n")).toEqual([]);
  });
});

describe("tagging", () => {
  const sample = [
    { id: "u1", section: "Parking", text: "A spot costs $22 per night." },
    { id: "u2", section: "Noise", text: "Quiet hours are 11:00 PM to 8:00 AM." },
    { id: "u3", section: "Pool", text: "The pool is closed on Tuesdays." },
  ];
  const sorted = (m: Map<string, { tags: UnitTag[]; tagSource: string }>) => Object.fromEntries([...m].sort());

  it("uses valid LLM tags, with weekdays", async () => {
    const tagged = await tagUnits(sample, async () => ({
      units: [
        { id: "u1", tags: ["car"] },
        { id: "u2", tags: ["all_stays"] },
        { id: "u3", tags: ["weekday_specific"], weekdays: ["tuesday"] },
      ],
    }));
    expect(sorted(tagged)).toEqual({
      u1: { tags: [{ tag: "car" }], tagSource: "llm" },
      u2: { tags: [{ tag: "all_stays" }], tagSource: "llm" },
      u3: { tags: [{ tag: "weekday_specific", weekday: "tuesday" }], tagSource: "llm" },
    });
  });

  const fallback = {
    u1: { tags: [{ tag: "car" }], tagSource: "keyword" },
    u2: { tags: [{ tag: "all_stays" }], tagSource: "default" },
    u3: { tags: [{ tag: "weekday_specific", weekday: "tuesday" }], tagSource: "keyword" },
  };

  it("falls back to keywords, then all_stays, when the LLM output is not in the enum", async () => {
    const tagged = await tagUnits(sample, async () => ({ units: [{ id: "u1", tags: ["parking"] }] }));
    expect(sorted(tagged)).toEqual(fallback);
  });

  it("falls back when the LLM names a unit id that does not exist", async () => {
    const tagged = await tagUnits(sample, async () => ({ units: [{ id: "u9", tags: ["car"] }] }));
    expect(sorted(tagged)).toEqual(fallback);
  });

  it("falls back when the LLM call fails, or when there is no LLM (mock provider)", async () => {
    expect(sorted(await tagUnits(sample, async () => Promise.reject(new Error("HTTP 500"))))).toEqual(fallback);
    expect(sorted(await tagUnits(sample, null))).toEqual(fallback);
  });

  it("units the LLM leaves out get keyword tags", async () => {
    const tagged = await tagUnits(sample, async () => ({ units: [{ id: "u2", tags: ["visitors"] }] }));
    expect(tagged.get("u1")).toEqual(fallback.u1);
    expect(tagged.get("u2")).toEqual({ tags: [{ tag: "visitors" }], tagSource: "llm" });
  });

  it("weekdays about check-out are check-out days, not nights; other weekdays stay calendar tags", () => {
    expect(keywordTags({ section: "Money", text: "On Friday and Saturday it can be booked until 1:00 PM.", context: "Late check-out is not available Sunday to Thursday." })).toEqual([
      { tag: "late_checkout" },
      { tag: "check_out" },
      { tag: "checkout_weekday", weekday: "friday" },
      { tag: "checkout_weekday", weekday: "saturday" },
    ]);
    expect(keywordTags({ section: "Arrival", text: "On Sundays check-in starts at 5:00 PM." })).toEqual([
      { tag: "check_in" },
      { tag: "checkin_weekday", weekday: "sunday" },
    ]);
    expect(keywordTags({ section: "Noise", text: "On Friday and Saturday nights music ends at 10:00 PM." })).toEqual([{ tag: "weekend_stay" }]);
  });

  it("expands weekday ranges", () => {
    expect(weekdaysIn("late check-out is not available sunday to thursday")).toEqual([
      "sunday",
      "monday",
      "tuesday",
      "wednesday",
      "thursday",
    ]);
  });
});

describe("units are stored with every new rules version", () => {
  it("generate stores tagged units once per version; they are insert-only", async () => {
    const db = createTestDb();
    createBuilding(db, { slug: "harbor-lofts", name: "Harbor Lofts", rulesUrl: HARBOR_URL });
    const deps = { generators: [mockGenerator()], verifier: noneVerifier, fetchImpl: fakeFetch(), log: silent };
    const run = await generateBank(db, "harbor-lofts", deps);
    const stored = unitsOf(db, run.ruleVersionId!);
    expect(stored).toHaveLength(39);
    expect(stored.find((u) => u.text.includes("$18 per night"))).toMatchObject({ tags: [{ tag: "car" }], tagSource: "keyword" });
    expect(() => db.update(ruleUnits).set({ text: "x" }).run()).toThrow(/insert-only/);
    expect(() => db.delete(ruleUnits).run()).toThrow(/insert-only/);
  });
});
