import { describe, expect, it } from "vitest";
import { checkInBriefing } from "./briefing";

const parking = { section: "Parking", riskScore: 5, sourceQuote: "A car parked in the garage without a booking is **towed**.", explanation: "Unbooked cars are towed." };
const noise = { section: "Noise", riskScore: 4, sourceQuote: "Quiet hours are 10:00 PM to 8:00 AM every day.", explanation: "Quiet from 10 PM." };

describe("check-in briefing", () => {
  it("is built only from stored quotes and explanations, costliest first, one line per rule", () => {
    const { lines, text } = checkInBriefing([noise, parking, { ...parking, explanation: "duplicate quote" }]);
    expect(lines.map((l) => l.section)).toEqual(["Parking", "Noise"]);
    const expected = [
      `Parking: "A car parked in the garage without a booking is towed." Unbooked cars are towed.`,
      `Noise: "Quiet hours are 10:00 PM to 8:00 AM every day." Quiet from 10 PM.`,
    ].join("\n");
    expect(text).toBe(expected);
  });

  it("is empty when nothing was missed", () => {
    expect(checkInBriefing([]).text).toBe("");
  });
});
