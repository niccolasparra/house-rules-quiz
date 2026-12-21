/**
 * Does a rule change affect a guest's stay? Pure.
 *
 * Tags come in two kinds:
 * - restrictive (car, pet, weekend_stay, weekday_specific, checkout_weekday, checkin_weekday, check_in): they
 *   name the stays a rule is limited
 *   to. A change with restrictive tags applies when ANY of them matches the stay (OR).
 * - general (all the others): the rule concerns every guest. A change with only general tags applies to
 *   every stay that has not ended.
 * Unknown means relevant: a guest who did not say whether they bring a car or a pet is treated as yes.
 */
import { WEEKDAYS, type TagName, type UnitTag, type Weekday } from "./tags";

export type StayProfile = {
  checkIn: string | null; // YYYY-MM-DD
  checkOut: string | null;
  guestsCount: number | null;
  hasCar: boolean | null;
  hasPet: boolean | null;
};

export const RESTRICTIVE_TAGS: readonly TagName[] = [
  "car",
  "pet",
  "weekend_stay",
  "weekday_specific",
  "checkout_weekday",
  "checkin_weekday",
  "check_in",
];

export type Relevance =
  | { relevant: true; reasons: string[] }
  | { relevant: false; reasons: string[]; skip: "stay_ended" | "no_stay" | "no_matching_tag" };

function addDays(date: string, n: number): string {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}
const weekdayOf = (date: string): Weekday => WEEKDAYS[new Date(`${date}T00:00:00Z`).getUTCDay()];

/** Dates from check-in to check-out, both included (the guest is on site part of both days). */
function daysOnSite(stay: { checkIn: string; checkOut: string }): string[] {
  const days: string[] = [];
  for (let d = stay.checkIn; d <= stay.checkOut && days.length < 400; d = addDays(d, 1)) days.push(d);
  return days;
}
/** Nights are named by the date they start on: check-in up to the day before check-out. */
const nightsOf = (stay: { checkIn: string; checkOut: string }) => daysOnSite(stay).slice(0, -1);

const yesOrUnknown = (v: boolean | null, noun: string) =>
  v === true ? `guest has ${noun}` : v === null ? `guest did not say (${noun})` : null;

/** Why one tag matches the stay, or null when it does not. Only restrictive tags are asked. */
function matchTag(tag: UnitTag, stay: StayProfile & { checkIn: string; checkOut: string }, today: string): string | null {
  switch (tag.tag) {
    case "car":
      return yesOrUnknown(stay.hasCar, "a car");
    case "pet":
      return yesOrUnknown(stay.hasPet, "a pet or service animal");
    case "weekend_stay": {
      const night = nightsOf(stay).find((d) => ["friday", "saturday"].includes(weekdayOf(d)));
      return night ? `stay includes a ${capital(weekdayOf(night))} night` : null;
    }
    case "weekday_specific":
      return tag.weekday && daysOnSite(stay).some((d) => weekdayOf(d) === tag.weekday)
        ? `stay includes a ${capital(tag.weekday)}`
        : null;
    case "checkout_weekday":
      return weekdayOf(stay.checkOut) === tag.weekday ? `checks out on a ${capital(tag.weekday)}` : null;
    case "checkin_weekday":
      return weekdayOf(stay.checkIn) === tag.weekday ? `checks in on a ${capital(tag.weekday)}` : null;
    case "check_in":
      return stay.checkIn >= today ? "guest has not checked in yet" : null;
    default:
      return null;
  }
}

/** Why a restrictive tag does not match, for the skipped list. */
function missReason(tag: UnitTag, stay: { checkIn: string; checkOut: string }): string {
  switch (tag.tag) {
    case "car":
      return "guest has no car";
    case "pet":
      return "guest has no pet or service animal";
    case "weekend_stay":
      return "no Friday or Saturday night";
    case "weekday_specific":
      return `no ${capital(tag.weekday ?? "")} in the stay`;
    case "checkout_weekday":
      return `checks out on a ${capital(weekdayOf(stay.checkOut))}`;
    case "checkin_weekday":
      return `checks in on a ${capital(weekdayOf(stay.checkIn))}`;
    case "check_in":
      return "already checked in";
    default:
      return "";
  }
}

const capital = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

/** `label` names the change for the reasons, e.g. "Parking". */
export function changeRelevance(change: { label: string; tags: readonly UnitTag[] }, stay: StayProfile, today: string): Relevance {
  if (!stay.checkIn || !stay.checkOut) return { relevant: false, skip: "no_stay", reasons: ["no stay dates"] };
  if (stay.checkOut < today) return { relevant: false, skip: "stay_ended", reasons: ["stay ended"] };
  const dated = { ...stay, checkIn: stay.checkIn, checkOut: stay.checkOut };
  const restrictive = change.tags.filter((t) => RESTRICTIVE_TAGS.includes(t.tag));
  const what = `${change.label.toLowerCase()} changed`;
  if (restrictive.length === 0) return { relevant: true, reasons: [`${what}, applies to every stay`] };
  const hits = [...new Set(restrictive.map((t) => matchTag(t, dated, today)).filter((r): r is string => r !== null))];
  if (hits.length > 0) return { relevant: true, reasons: [`${what}, ${hits.join("; ")}`] };
  return {
    relevant: false,
    skip: "no_matching_tag",
    reasons: [`${what}, ${[...new Set(restrictive.map((t) => missReason(t, dated)))].join("; ")}`],
  };
}
