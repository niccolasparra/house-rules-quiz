import { Suspense } from "react";
import { notFound } from "next/navigation";
import { connection } from "next/server";
import { getDb } from "@/db/client";
import { Code, PageTitle, Pill } from "@/components/desk/ui";
import { AppError } from "@/lib/errors";
import { buildingHistory } from "@/lib/services/history";
import { cn } from "@/lib/utils";

async function load(slug: string) {
  try {
    return await buildingHistory(getDb(), slug);
  } catch (err) {
    if (err instanceof AppError && err.status === 404) return null;
    throw err;
  }
}

const when = (iso: string) => iso.slice(0, 16).replace("T", " ");
const Active = () => <Pill tone="gold">Active</Pill>;

async function History({ params }: { params: Promise<{ slug: string }> }) {
  await connection();
  const { slug } = await params;
  const h = await load(slug);
  if (!h) notFound();
  const hashOf = new Map(h.versions.map((v) => [v.id, v.contentHash.slice(0, 12)]));

  return (
    <div className="space-y-10">
      <div className="rise">
        <PageTitle back={{ href: `/desk/bank/${h.building.slug}`, label: `${h.building.name} bank` }} meta="Active marks what new guest attempts are built from">
          Rules and bank history
        </PageTitle>
      </div>

      <section className="space-y-3">
        <h2 className="text-lg font-semibold tracking-tight">Rules versions</h2>
        <ul className="space-y-2">
          {h.versions.map((v) => (
            <li key={v.id} className="surface flex flex-wrap items-center gap-3 px-5 py-3 text-sm">
              <Code>{v.contentHash.slice(0, 12)}</Code>
              <span className="text-ink-2">fetched {when(v.fetchedAt)}</span>
              {v.active && <Active />}
            </li>
          ))}
        </ul>
      </section>

      <section className="space-y-3">
        <h2 className="text-lg font-semibold tracking-tight">Generation runs</h2>
        <div className="surface overflow-x-auto">
          <table className="w-full text-left text-sm tabular-nums">
            <thead className="text-ink-2">
              <tr>
                {["when", "rules", "outcome", "generator", "verifier", "approved", "review", "rejected", ""].map((c) => (
                  <th key={c} className="px-4 py-3 text-xs font-normal">
                    {c}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {h.runs.map((r) => (
                <tr key={r.id} className={cn("border-t border-border", r.active && "bg-gold-soft/40")}>
                  <td className="px-4 py-2">{when(r.createdAt)}</td>
                  <td className="px-4 py-2">{(r.ruleVersionId && hashOf.get(r.ruleVersionId)) ?? "—"}</td>
                  <td className="px-4 py-2">{r.outcome}</td>
                  <td className="px-4 py-2">{r.provider ? `${r.provider}/${r.model}` : "—"}</td>
                  <td className="px-4 py-2">{r.verifier ?? "—"}</td>
                  <td className="px-4 py-2">{r.approved}</td>
                  <td className="px-4 py-2">{r.review}</td>
                  <td className="px-4 py-2">{r.rejected}</td>
                  <td className="px-4 py-2">{r.active && <Active />}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}

export default function HistoryPage({ params }: PageProps<"/desk/history/[slug]">) {
  return (
    <Suspense fallback={<div className="h-96 rounded-2xl bg-card" />}>
      <History params={params} />
    </Suspense>
  );
}
