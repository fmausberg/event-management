"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";

export function InvoiceDownload({ companySlug, bookingId, issued, unavailableReason }: { companySlug: string; bookingId: string; issued: boolean; unavailableReason?: string | null }) {
  const [pending, setPending] = useState(false), [message, setMessage] = useState("");
  const [downloaded, setDownloaded] = useState(false);
  const router = useRouter();
  async function download() {
    setPending(true); setMessage("");
    try {
      const response = await fetch(`/company/${encodeURIComponent(companySlug)}/bookings/${encodeURIComponent(bookingId)}/invoice`, { method: "POST" });
      if (!response.ok) { setMessage((await response.json()).message); return; }
      const url = URL.createObjectURL(await response.blob());
      const anchor = document.createElement("a");
      anchor.href = url; anchor.download = response.headers.get("Content-Disposition")?.match(/filename="([^"]+)"/)?.[1] ?? "Rechnung.pdf";
      document.body.appendChild(anchor); anchor.click(); anchor.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      setDownloaded(true); router.refresh();
    } catch { setMessage("Die Rechnung konnte gerade nicht heruntergeladen werden. Bitte erneut versuchen."); }
    finally { setPending(false); }
  }
  return <div className="max-w-64 space-y-2">
    <button type="button" onClick={download} disabled={pending || !!unavailableReason} aria-busy={pending} title={unavailableReason ?? undefined} className="inline-flex min-h-10 items-center justify-center rounded-lg border border-zinc-300 px-3 py-2 text-sm text-zinc-700 hover:bg-zinc-100 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary-600 disabled:cursor-not-allowed disabled:opacity-50 dark:border-zinc-700 dark:text-zinc-200 dark:hover:bg-zinc-800">{pending ? "Wird heruntergeladen …" : issued || downloaded ? "Rechnung erneut herunterladen" : "Rechnung erstellen und herunterladen"}</button>
    {message && <p role="alert" className="text-sm text-red-700 dark:text-red-300">{message}</p>}
    {unavailableReason && <p className="text-xs text-zinc-500">{unavailableReason}</p>}
  </div>;
}
