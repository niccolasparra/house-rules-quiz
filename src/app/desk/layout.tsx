import Link from "next/link";
import { MonoLabel } from "@/components/display-title";

export const metadata = { title: "Front desk · Briefed", robots: { index: false } };

export default function DeskLayout({ children }: LayoutProps<"/desk">) {
  return (
    <div className="flex flex-1 flex-col">
      <header className="border-b border-border">
        <nav className="mx-auto flex w-full max-w-6xl items-center gap-6 px-5 py-4">
          <Link href="/desk" className="font-display text-xl font-light">
            Briefed <em className="text-gold">desk</em>
          </Link>
          <Link href="/desk" className="text-sm text-ink-2 hover:text-ink">
            Guests
          </Link>
          <Link href="/desk/status" className="text-sm text-ink-2 hover:text-ink">
            Status
          </Link>
          <MonoLabel className="ml-auto hidden sm:inline">admin token login · not real auth</MonoLabel>
        </nav>
      </header>
      <main className="mx-auto w-full max-w-6xl flex-1 px-5 py-8">{children}</main>
    </div>
  );
}
