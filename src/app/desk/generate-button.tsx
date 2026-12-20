"use client";

import { useActionState } from "react";
import { Button } from "@/components/ui/button";
import { generateAction } from "./actions";

export function GenerateButton({ slug, force, label }: { slug: string; force?: boolean; label: string }) {
  const [state, action, pending] = useActionState(generateAction, null);
  return (
    <form action={action} className="space-y-2">
      <input type="hidden" name="slug" value={slug} />
      {force && <input type="hidden" name="force" value="1" />}
      <Button type="submit" variant={force ? "outline" : "default"} size="sm" disabled={pending}>
        {pending ? "Generating… (10–20 s)" : label}
      </Button>
      {state && <p className={`font-mono text-xs ${state.ok ? "text-ink-2" : "text-error"}`}>{state.message}</p>}
    </form>
  );
}
