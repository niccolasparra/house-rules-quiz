import { Suspense } from "react";
import Link from "next/link";
import { notFound } from "next/navigation";
import { connection } from "next/server";
import { getDb } from "@/db/client";
import { Code, Disclosure, PageTitle, Pill } from "@/components/desk/ui";
import { AppError } from "@/lib/errors";
import { blocksForQuote, documentBlocks } from "@/lib/quiz/rules-document";
import { getBankView } from "@/lib/services/bank";
import { latestLint } from "@/lib/services/lint";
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
      <div className="rise flex flex-wrap items-end justify-between gap-4">
        <PageTitle
          back={{ href: `/desk?building=${bank.building.slug}`, label: bank.building.name }}
          meta={`${approved.length} questions served · every quote found in the rules: ${grounded} of ${approved.length}`}
        >
          Questions against the rules
        </PageTitle>
        <div className="flex flex-wrap items-center gap-2">
          <Link href={`/desk/history/${bank.building.slug}`} className="rounded-full px-3 py-2 text-sm text-ink-2 transition-colors hover:bg-secondary hover:text-ink">
            History
          </Link>
          <GenerateButton slug={bank.building.slug} force label="Regenerate" />
        </div>
      </div>
      {(bank.review.length > 0 || bank.servedFromFallback) && (
        <div className="flex flex-wrap gap-2">
          {bank.review.length > 0 && (
            <Pill tone="gold">
              {bank.review.length} in the review queue · never shown to guests
            </Pill>
          )}
          {bank.servedFromFallback && <Pill tone="error">Guests get an older bank: the newest rules failed</Pill>}
        </div>
      )}

      <section className="rise surface space-y-4 p-5" style={{ animationDelay: "60ms" }}>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-lg font-semibold tracking-tight">Rules a guest could misread</h2>
            <p className="text-xs text-ink-2">
              {lint
                ? `${lint.items.length} found · ${lint.provider}/${lint.model} · ${lint.createdAt.slice(0, 16).replace("T", " ")}`
                : "Not checked yet for this version of the rules"}
            </p>
          </div>
          <LintButton slug={bank.building.slug} label={lint ? "Check again" : "Check the rules"} />
        </div>
        {lint && lint.items.length === 0 && <p className="text-sm text-ink-2">No ambiguous phrases found.</p>}
        {lint && lint.items.length > 0 && (
          <ul className="divide-y divide-border/70">
            {lint.items.map((item, i) => (
              <li key={i} className="py-3 first:pt-0 last:pb-0">
                <Disclosure summary={<p className="text-sm font-medium">{item.quote.replace(/\*\*/g, "")}</p>}>
                  <div className="space-y-2 pb-1 text-sm">
                    <p className="text-ink-2">{item.issue}</p>
                    <p>
                      <Pill tone="gold" className="mr-2">Suggested</Pill>
                      {item.suggestion}
                    </p>
                  </div>
                </Disclosure>
              </li>
            ))}
          </ul>
        )}
      </section>

      <BankExplorer
        blocks={doc.blocks}
        approved={approved}
        review={bank.review.map(toView)}
        rejected={bank.rejected.map(toView)}
      />
      <p className="text-xs text-ink-2">
        Rules version <Code>{bank.ruleVersion.contentHash.slice(0, 12)}</Code> fetched {bank.ruleVersion.fetchedAt.slice(0, 16).replace("T", " ")}
      </p>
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
