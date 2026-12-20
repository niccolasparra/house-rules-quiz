import { Suspense } from "react";
import { notFound } from "next/navigation";
import { connection } from "next/server";
import { getDb } from "@/db/client";
import { AppError } from "@/lib/errors";
import { getAttemptView } from "@/lib/services/attempts";
import { buildings, attempts } from "@/db/schema";
import { eq } from "drizzle-orm";
import { Quiz } from "./quiz";

export const metadata = { title: "Your house rules briefing", robots: { index: false } };

async function Attempt({ params }: { params: Promise<{ token: string }> }) {
  await connection();
  const { token } = await params;
  const db = getDb();
  const view = loadView(db, token);
  if (!view) notFound();
  const building = db
    .select({ name: buildings.name })
    .from(attempts)
    .innerJoin(buildings, eq(buildings.id, attempts.buildingId))
    .where(eq(attempts.token, token))
    .get();
  return <Quiz initial={view} buildingName={building?.name ?? ""} />;
}

function loadView(db: ReturnType<typeof getDb>, token: string) {
  try {
    return getAttemptView(db, token);
  } catch (err) {
    if (err instanceof AppError && err.status === 404) return null;
    throw err;
  }
}

export default function Page({ params }: PageProps<"/q/[token]">) {
  return (
    <main className="mx-auto flex w-full max-w-xl flex-1 flex-col px-5 py-8">
      <Suspense fallback={<div className="mt-16 h-96 rounded-2xl bg-card" />}>
        <Attempt params={params} />
      </Suspense>
    </main>
  );
}
