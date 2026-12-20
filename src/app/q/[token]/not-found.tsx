import Link from "next/link";
import { DisplayTitle } from "@/components/display-title";

export default function NotFound() {
  return (
    <main className="mx-auto flex w-full max-w-xl flex-1 flex-col justify-center gap-4 px-5 py-14">
      <DisplayTitle accent="link">We can&apos;t find this </DisplayTitle>
      <p className="text-ink-2">Check that you copied the whole link, or start a new briefing.</p>
      <Link href="/" className="text-gold underline underline-offset-4">
        Start a new briefing
      </Link>
    </main>
  );
}
