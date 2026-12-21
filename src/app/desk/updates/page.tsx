import { Suspense } from "react";
import { redirect } from "next/navigation";
import { connection } from "next/server";
import { getDb } from "@/db/client";
import { buildings } from "@/db/schema";

async function FirstBuilding(): Promise<null> {
  await connection();
  const first = getDb().select({ slug: buildings.slug }).from(buildings).limit(1).get();
  redirect(first ? `/desk/updates/${first.slug}` : "/desk");
}

/** /desk/updates → the first building's rule updates. */
export default function UpdatesIndex() {
  return (
    <Suspense>
      <FirstBuilding />
    </Suspense>
  );
}
