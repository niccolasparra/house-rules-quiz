import { Suspense } from "react";
import Link from "next/link";
import { notFound } from "next/navigation";
import { connection } from "next/server";
import { getDb } from "@/db/client";
import { DisplayTitle, MonoLabel } from "@/components/display-title";
import { AppError } from "@/lib/errors";
import { blocksForQuote, documentBlocks } from "@/lib/quiz/rules-document";
import { getBankView } from "@/lib/services/bank";
import { latestLint } from "@/lib/services/lint";
import { RuleQuote } from "@/components/rule-quote";
import { LintButton } from "./lint-button";
import { GenerateButton } from "../../generate-button";
import { BankExplorer, type BankQuestion } from "./bank-explorer";

async function loadBank(slug: string) {
  try {
    return await getBankView(getDb(), slug);
  } catch (err) {
    if (err instanceof AppError && err.status === 404) return null;
    throw err;
  }
}

async function Bank({ params }: { params: Promise<{ slug: string }> }) {
  await connection();
  const { slug } = await params;
  const bank = await loadBank(slug);
  if (!bank) notFound();
  const doc = documentBlocks(bank.ruleVersion.markdown);
  const toView = (q: (typeof bank.approved)[number]): BankQuestion => ({
    id: q.id,
    status: q.status,
    section: q.section,
    stem: q.stem,
    options: q.options,
    correctIndices: q.correctIndices,
    multi: q.multi,
    riskScore: q.riskScore,
    sourceQuote: q.sourceQuote,
    explanation: q.explanation,
    rejectionReason: q.rejectionReason,
    rejectionDetail: q.rejectionDetail,
    verifierVerdict: q.verifierVerdict,
    verifierConfidence: q.verifierConfidence,
    blockIds: blocksForQuote(doc, q.sourceQuote),
  });
  const approved = bank.approved.map(toView).sort((a, b) => a.riskScore - b.riskScore);
  const grounded = approved.filter((q) => q.blockIds.length > 0).length;
  const lint = latestLint(getDb(), bank.ruleVersion.id);

  return (
    <div className="space-y-8">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div className="space-y-3">
          <Link href={`/desk?building=${bank.building.slug}`} className="text-sm text-ink-2 hover:text-ink">
            ← {bank.building.name}
          </Link>
          <DisplayTitle accent="rules" className="text-4xl sm:text-5xl">
            Questions, against the{" "}
          </DisplayTitle>
          <MonoLabel>
            rules {bank.ruleVersion.contentHash.slice(0, 12)} · fetched {bank.ruleVersion.fetchedAt.slice(0, 16).replace("T", " ")} ·{" "}
            {grounded}/{approved.length} approved quotes located in the text
          </MonoLabel>
          {bank.review.length > 0 && (
            <p className="text-sm text-gold">
              {bank.review.length} question{bank.review.length === 1 ? "" : "s"} in the review queue: the verifier was unsure
              (ambiguous, or an option in the review band). They are never shown to guests.
            </p>
          )}
          {bank.servedFromFallback && (
            <p className="text-sm text-error">Guests are being served an older bank: the newest rules failed to generate.</p>
          )}
        </div>
        <div className="flex items-center gap-3">
          <Link href={`/desk/history/${bank.building.slug}`} className="text-sm text-ink-2 hover:text-ink">
            Rules and bank history →
          </Link>
          <GenerateButton slug={bank.building.slug} force label="Regenerate" />
        </div>
      </div>
      <section className="space-y-4 rounded-2xl bg-card p-6">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="space-y-1">
            <h2 className="font-display text-2xl font-light">Rules a guest could misread</h2>
            <MonoLabel>
              {lint
                ? `${lint.items.length} finding(s) · ${lint.provider}/${lint.model} · ${lint.createdAt.slice(0, 16).replace("T", " ")} · ${lint.dropped} dropped: quote not in the rules`
                : "not linted yet for this rules version · one LLM call"}
            </MonoLabel>
          </div>
          <LintButton slug={bank.building.slug} label={lint ? "Lint again" : "Lint the rules"} />
        </div>
        {lint && lint.items.length === 0 && <p className="text-sm text-ink-2">No ambiguous phrases found.</p>}
        <ul className="space-y-4">
          {lint?.items.map((item, i) => (
            <li key={i} className="space-y-2 border-t border-border pt-4">
              <RuleQuote quote={item.quote} />
              <p className="text-sm text-ink-2">{item.issue}</p>
              <p className="text-sm">
                <span className="mr-2 font-mono text-xs text-gold">suggested</span>
                {item.suggestion}
              </p>
            </li>
          ))}
        </ul>
      </section>
      <BankExplorer
        blocks={doc.blocks}
        approved={approved}
        review={bank.review.map(toView)}
        rejected={bank.rejected.map(toView)}
      />
    </div>
  );
}

export default function BankPage({ params }: PageProps<"/desk/bank/[slug]">) {
  return (
    <Suspense fallback={<div className="h-96 rounded-2xl bg-card" />}>
      <Bank params={params} />
    </Suspense>
  );
}
