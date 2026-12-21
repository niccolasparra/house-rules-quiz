"use client";

import { useEffect, useState, useSyncExternalStore } from "react";
import { DisplayTitle } from "@/components/display-title";
import { Disclosure } from "@/components/desk/ui";
import { RuleChange } from "@/components/rule-change";
import { Button } from "@/components/ui/button";
import { apiCall } from "@/lib/client-api";
import { cn } from "@/lib/utils";
import type { AttemptView } from "@/lib/services/attempts";

type Answer = boolean | null;
const CHOICES: { value: Answer; label: string }[] = [
  { value: true, label: "Yes" },
  { value: false, label: "No" },
  { value: null, label: "Not sure" },
];

function Choice({ question, value, onChange }: { question: string; value: Answer | undefined; onChange: (v: Answer) => void }) {
  return (
    <fieldset className="space-y-2.5">
      <legend className="text-base font-medium text-ink">{question}</legend>
      <div className="grid grid-cols-3 gap-1 rounded-full bg-secondary p-1">
        {CHOICES.map((c) => {
          const on = value === c.value;
          return (
            <button
              key={c.label}
              type="button"
              aria-pressed={on}
              onClick={() => onChange(c.value)}
              className={cn(
                "rounded-full py-2 text-sm transition-[background-color,color,box-shadow,transform] duration-150 active:scale-[0.97]",
                on ? "bg-card font-medium text-ink shadow-[0_1px_2px_rgb(27_27_26/0.08),0_0_0_1px_rgb(27_27_26/0.06)]" : "text-ink-2 hover:text-ink",
              )}
            >
              {c.label}
            </button>
          );
        })}
      </div>
    </fieldset>
  );
}

/**
 * One short optional step before the questions: car and pet or service animal. Used only to decide which
 * rule updates reach this guest; "Not sure" and skipping both count as "tell me".
 */
export function StayStep({ token, onDone }: { token: string; onDone: (answers: { hasCar: Answer; hasPet: Answer } | null) => void }) {
  const [car, setCar] = useState<Answer | undefined>(undefined);
  const [pet, setPet] = useState<Answer | undefined>(undefined);
  const [pending, setPending] = useState(false);

  async function save() {
    const body = { hasCar: car ?? null, hasPet: pet ?? null };
    setPending(true);
    const res = await apiCall(`/api/attempts/${token}/stay`, "PUT", body);
    setPending(false);
    onDone(res.ok ? body : null);
  }

  return (
    <div className="flex flex-1 flex-col gap-7 pt-16">
      <DisplayTitle as="h2" accent="stay" className="text-3xl sm:text-4xl">
        Two quick questions about your{" "}
      </DisplayTitle>
      <p className="-mt-3 text-ink-2">If a rule about parking or animals changes before you leave, we will let you know.</p>
      <Choice question="Bringing a car?" value={car} onChange={setCar} />
      <Choice question="Bringing a pet or a service animal?" value={pet} onChange={setPet} />
      <div className="mt-auto flex gap-3 pb-2">
        <Button variant="ghost" size="lg" onClick={() => onDone(null)} disabled={pending}>
          Skip
        </Button>
        <Button size="lg" className="flex-1" onClick={save} disabled={pending}>
          Continue
        </Button>
      </div>
    </div>
  );
}

// Whether the guest had already seen these updates when the page loaded. Read once per page load and kept,
// so marking them seen does not fold the banner while the guest is reading it.
const seenAtLoad = new Map<string, boolean>();
const noSubscribe = () => () => {};

function useSeenBefore(key: string) {
  return useSyncExternalStore(
    noSubscribe,
    () => {
      if (!seenAtLoad.has(key)) seenAtLoad.set(key, window.localStorage.getItem(key) === "1");
      return seenAtLoad.get(key)!;
    },
    () => true, // server render: folded, so a returning guest never sees it flash open
  );
}

/** "Rules updated for your stay": the changed rules in the rules' own words. Open the first time, folded after. */
export function UpdatesBanner({ updates }: { updates: AttemptView["updates"] }) {
  const changes = updates.flatMap((u) => u.changes);
  const key = `briefed:updates-seen:${updates.map((u) => u.id).join(",")}`;
  const seen = useSeenBefore(key);
  useEffect(() => {
    if (updates.length > 0) window.localStorage.setItem(key, "1");
  }, [key, updates.length]);
  if (changes.length === 0) return null;
  return (
    <section role="status" className="rise rounded-2xl border border-gold/40 bg-gold-soft/50 px-4 py-3">
      <Disclosure
        key={String(seen)}
        defaultOpen={!seen}
        summary={
          <span className="text-sm font-medium text-ink">
            Rules updated for your stay <span className="font-normal text-ink-2">· {changes.length} change{changes.length === 1 ? "" : "s"}</span>
          </span>
        }
      >
        <div className="space-y-4 pb-1">
          {changes.map((c) => (
            <RuleChange key={c.id} change={c} />
          ))}
        </div>
      </Disclosure>
    </section>
  );
}
