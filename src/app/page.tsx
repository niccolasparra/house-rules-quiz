import { Suspense } from "react";
import { connection } from "next/server";
import { getDb } from "@/db/client";
import { buildings } from "@/db/schema";
import { DisplayTitle } from "@/components/display-title";
import { StartForm } from "./start-form";

async function Buildings() {
  await connection();
  const list = getDb().select({ slug: buildings.slug, name: buildings.name }).from(buildings).all();
  if (list.length === 0) {
    return <p className="text-ink-2">No buildings yet. Run <code className="font-mono">npm run db:seed</code>.</p>;
  }
  return <StartForm buildings={list} />;
}

export default function Home() {
  return (
    <main className="mx-auto flex w-full max-w-xl flex-1 flex-col justify-center gap-8 px-5 py-14">
      <div className="space-y-4">
        <DisplayTitle accent="rules">Read the house </DisplayTitle>
        <p className="text-ink-2">
          Eight short questions about the building you are staying in. Takes about three minutes, and the front
          desk will only go over what you missed.
        </p>
      </div>
      <Suspense fallback={<div className="h-72 rounded-2xl bg-card" />}>
        <Buildings />
      </Suspense>
    </main>
  );
}
