import { Suspense } from "react";
import Link from "next/link";
import { DeskNav } from "@/components/desk/nav";

export const metadata = { title: "Front desk · Briefed", robots: { index: false } };

export default function DeskLayout({ children }: LayoutProps<"/desk">) {
  return (
    <div className="flex flex-1 flex-col font-sans antialiased">
      <header className="sticky top-0 z-10 border-b border-border/70 bg-background/85 backdrop-blur">
        <div className="mx-auto flex w-full max-w-6xl flex-wrap items-center justify-between gap-3 px-5 py-3">
          <Link href="/desk" className="text-lg font-semibold tracking-tight">
            Briefed <span className="text-gold">desk</span>
          </Link>
          <Suspense fallback={<div className="h-10 w-72 rounded-full bg-secondary" />}>
            <DeskNav />
          </Suspense>
        </div>
      </header>
      <main className="mx-auto w-full max-w-6xl flex-1 px-5 py-8">{children}</main>
    </div>
  );
}
