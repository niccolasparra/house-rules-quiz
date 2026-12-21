import { Pill } from "@/components/desk/ui";
import type { UnitTag } from "@/lib/changes/tags";
import { cn } from "@/lib/utils";

export type RuleChangeView = {
  type: "added" | "removed" | "modified";
  section: string;
  oldText: string | null;
  newText: string | null;
  tags: UnitTag[];
};

// Local copy so client components do not pull the tagging module (and the AI SDK) into the bundle.
const tagLabel = (t: UnitTag) =>
  t.tag === "weekday_specific"
    ? `${t.weekday}`
    : t.tag === "checkout_weekday"
      ? `check-out ${t.weekday}`
      : t.tag === "checkin_weekday"
        ? `check-in ${t.weekday}`
        : t.tag.replace(/_/g, " ");

const verb = { modified: "Changed", added: "New rule", removed: "Removed" } as const;

/**
 * One rule change: the stored rule text before and after, never reworded.
 * `showTags` is for the desk; guests only see the rule text.
 */
export function RuleChange({ change, showTags = false, className }: { change: RuleChangeView; showTags?: boolean; className?: string }) {
  return (
    <div className={cn("space-y-2", className)}>
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-sm font-medium text-ink">{change.section}</span>
        <Pill tone={change.type === "removed" ? "error" : change.type === "added" ? "ok" : "gold"}>{verb[change.type]}</Pill>
        {showTags && change.tags.map((t) => <Pill key={tagLabel(t)}>{tagLabel(t)}</Pill>)}
      </div>
      {change.oldText && (
        <p className={cn("border-l-2 pl-3 text-sm", change.type === "removed" ? "border-error/60 text-ink" : "border-border text-ink-2")}>
          {change.type === "modified" && <span className="mr-1.5 text-xs text-ink-2">Before</span>}
          <span className={cn(change.type === "modified" && "line-through decoration-ink-2/40")}>“{change.oldText}”</span>
        </p>
      )}
      {change.newText && (
        <p className="border-l-2 border-gold/70 pl-3 text-sm text-ink">
          {change.type === "modified" && <span className="mr-1.5 text-xs text-ink-2">Now</span>}“{change.newText}”
        </p>
      )}
    </div>
  );
}
