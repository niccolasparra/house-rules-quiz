"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { apiCall } from "@/lib/client-api";

const field =
  "h-12 w-full rounded-xl border border-input bg-card px-4 text-base text-ink outline-none focus-visible:ring-3 focus-visible:ring-ring/40";

export function StartForm({ buildings }: { buildings: { slug: string; name: string }[] }) {
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);

  async function onSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const data = new FormData(e.currentTarget);
    setPending(true);
    setError(null);
    const res = await apiCall<{ url: string }>("/api/attempts", "POST", {
      buildingSlug: data.get("building"),
      guestName: data.get("guestName"),
      reservationRef: data.get("reservationRef"),
      // Stay profile: in production these come from the Guesty reservation.
      checkIn: data.get("checkIn"),
      checkOut: data.get("checkOut"),
      guestsCount: Number(data.get("guestsCount")),
    });
    if (res.ok) router.push(res.data.url);
    else {
      setError(res.message);
      setPending(false);
    }
  }

  return (
    <form onSubmit={onSubmit} className="space-y-5 rounded-2xl bg-card p-6 shadow-[0_1px_0_var(--border)]">
      <label className="block space-y-2">
        <span className="text-sm text-ink-2">Building</span>
        <select name="building" required className={field} defaultValue={buildings[0].slug}>
          {buildings.map((b) => (
            <option key={b.slug} value={b.slug}>
              {b.name}
            </option>
          ))}
        </select>
      </label>
      <label className="block space-y-2">
        <span className="text-sm text-ink-2">Your name</span>
        <input name="guestName" required maxLength={100} autoComplete="name" className={field} />
      </label>
      <label className="block space-y-2">
        <span className="text-sm text-ink-2">Reservation reference</span>
        <input name="reservationRef" required maxLength={50} className={`${field} font-mono`} placeholder="HL-1001" />
      </label>
      <div className="grid grid-cols-[1fr_1fr_5.5rem] gap-3">
        <label className="block min-w-0 space-y-2">
          <span className="text-sm text-ink-2">Check-in</span>
          <input name="checkIn" type="date" required className={`${field} px-3`} />
        </label>
        <label className="block min-w-0 space-y-2">
          <span className="text-sm text-ink-2">Check-out</span>
          <input name="checkOut" type="date" required className={`${field} px-3`} />
        </label>
        <label className="block min-w-0 space-y-2">
          <span className="text-sm text-ink-2">Guests</span>
          <input name="guestsCount" type="number" min={1} max={30} defaultValue={2} required className={`${field} px-3 tabular-nums`} />
        </label>
      </div>
      {error && (
        <p role="alert" className="rounded-xl bg-error-soft px-4 py-3 text-sm text-error">
          {error}
        </p>
      )}
      <Button type="submit" size="lg" className="w-full" disabled={pending}>
        {pending ? "Preparing your questions…" : "Start"}
      </Button>
      <p className="text-center text-xs text-ink-2">You will get a private link. Keep it to come back later.</p>
    </form>
  );
}
