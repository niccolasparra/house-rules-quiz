"use client";

import { useState, useSyncExternalStore } from "react";
import { DisplayTitle, MonoLabel } from "@/components/display-title";
import { Button } from "@/components/ui/button";

const KEY = "briefed:walkthrough-seen";
const subscribe = () => () => {};

/** Shown once per browser, only before the first answer. */
export function useFirstVisit(eligible: boolean) {
  const seen = useSyncExternalStore(
    subscribe,
    () => window.localStorage.getItem(KEY) === "1",
    () => true, // server render: never show (avoids a flash)
  );
  const [closed, setClosed] = useState(false);
  return {
    open: eligible && !seen && !closed,
    close: () => {
      window.localStorage.setItem(KEY, "1");
      setClosed(true);
    },
  };
}

export function Walkthrough({ onDone, total }: { onDone: () => void; total: number }) {
  const steps = [
    {
      accent: "questions",
      before: `${total} short `,
      body: "Each one is about a rule of the building, taken word for word from the house rules. The rules that cost the most if missed come last and count more.",
    },
    {
      accent: "one",
      before: "Sometimes more than ",
      body: "Some questions have several true statements. Select every one: a wrong pick takes points away.",
    },
    {
      accent: "back",
      before: "You can come ",
      body: "Answers save as you go. Close the page and open your link again to continue where you left off.",
    },
  ];
  const [i, setI] = useState(0);
  const step = steps[i];
  return (
    <div className="flex flex-1 flex-col gap-6 pt-16">
      <MonoLabel>
        {i + 1} / {steps.length}
      </MonoLabel>
      <DisplayTitle as="h2" accent={step.accent} className="text-3xl sm:text-4xl">
        {step.before}
      </DisplayTitle>
      <p className="text-ink-2">{step.body}</p>
      <div className="mt-auto flex gap-3 pb-2">
        <Button variant="ghost" size="lg" onClick={onDone}>
          Skip
        </Button>
        <Button size="lg" className="flex-1" onClick={() => (i < steps.length - 1 ? setI(i + 1) : onDone())}>
          {i < steps.length - 1 ? "Next" : "Start"}
        </Button>
      </div>
    </div>
  );
}
