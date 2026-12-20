import { inlineSegments } from "@/lib/quiz/rules-document";
import { cn } from "@/lib/utils";

/** A quote from the house rules, with its **bold** rendered instead of shown as markup. */
export function RuleQuote({ quote, className }: { quote: string; className?: string }) {
  return (
    <blockquote className={cn("border-l-2 border-gold pl-3 text-sm text-ink italic", className)}>
      “
      {inlineSegments(quote).map((s, i) =>
        s.bold ? (
          <strong key={i} className="font-semibold">
            {s.text}
          </strong>
        ) : (
          <span key={i}>{s.text}</span>
        ),
      )}
      ”
    </blockquote>
  );
}
