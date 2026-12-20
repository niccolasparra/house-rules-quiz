"use client";

import { useActionState } from "react";
import { Button } from "@/components/ui/button";
import { lintAction } from "../../actions";

export function LintButton({ slug, label }: { slug: string; label: string }) {
  const [state, action, pending] = useActionState(lintAction, null);
  return (
    <form action={action} className="space-y-2">
      <input type="hidden" name="slug" value={slug} />
      <Button type="submit" variant="outline" size="sm" disabled={pending}>
        {pending ? "Reading the rules… (5–15 s)" : label}
      </Button>
      {state && <p className={`font-mono text-xs ${state.ok ? "text-ink-2" : "text-error"}`}>{state.message}</p>}
    </form>
  );
}
