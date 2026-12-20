import { Suspense } from "react";
import { redirect } from "next/navigation";
import { connection } from "next/server";
import { getDb } from "@/db/client";
import { buildings } from "@/db/schema";

async function FirstBank(): Promise<null> {
  await connection();
  const first = getDb().select({ slug: buildings.slug }).from(buildings).limit(1).get();
  redirect(first ? `/desk/bank/${first.slug}` : "/desk");
}

/** /desk/bank → the first building's bank (the nav has one "Question bank" entry). */
export default function BankIndex() {
  return (
    <Suspense>
      <FirstBank />
    </Suspense>
  );
}
