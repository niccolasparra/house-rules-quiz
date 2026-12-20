import { Suspense } from "react";
import Link from "next/link";
import { notFound } from "next/navigation";
import { connection } from "next/server";
import { getDb } from "@/db/client";
import { DisplayTitle, MonoLabel } from "@/components/display-title";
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
const Active = () => <span className="rounded-full bg-gold-soft px-2 py-0.5 font-mono text-xs text-gold">active</span>;

async function History({ params }: { params: Promise<{ slug: string }> }) {
  await connection();
  const { slug } = await params;
  const h = await load(slug);
  if (!h) notFound();
  const hashOf = new Map(h.versions.map((v) => [v.id, v.contentHash.slice(0, 12)]));

  return (
    <div className="space-y-10">
      <div className="space-y-3">
        <Link href={`/desk/bank/${h.building.slug}`} className="text-sm text-ink-2 hover:text-ink">
          ← {h.building.name} bank
        </Link>
        <DisplayTitle accent="history" className="text-4xl sm:text-5xl">
          Rules and bank{" "}
        </DisplayTitle>
        <MonoLabel>active = the rules version and run new guest attempts are built from</MonoLabel>
      </div>

      <section className="space-y-3">
        <h2 className="font-display text-2xl font-light">Rules versions</h2>
        <ul className="space-y-2">
          {h.versions.map((v) => (
            <li key={v.id} className="flex flex-wrap items-center gap-3 rounded-2xl bg-card px-5 py-3 font-mono text-sm">
              <span>{v.contentHash.slice(0, 12)}</span>
              <span className="text-ink-2">fetched {when(v.fetchedAt)}</span>
              {v.active && <Active />}
            </li>
          ))}
        </ul>
      </section>

      <section className="space-y-3">
        <h2 className="font-display text-2xl font-light">Generation runs</h2>
        <div className="overflow-x-auto rounded-2xl bg-card">
          <table className="w-full text-left font-mono text-xs">
            <thead className="text-ink-2">
              <tr>
                {["when", "rules", "outcome", "generator", "verifier", "approved", "review", "rejected", ""].map((c) => (
                  <th key={c} className="px-4 py-3 font-normal">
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
