import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { PageBreadcrumb } from "@/components/page-breadcrumb";
import { MemberAccessError, requireCompanyAccess } from "@/lib/companies/members";
import { listBookingImports } from "@/lib/booking-imports/service";
import { BookingImportWizard } from "./import-wizard";

const platformLabels: Record<string, string> = { EVENTBRITE: "Eventbrite", EVERSPORTS: "Eversports", EVENTIM: "Oeticket (Eventim)", RAUSGEGANGEN: "Rausgegangen" };
const dateTime = new Intl.DateTimeFormat("de-DE", { dateStyle: "short", timeStyle: "short", timeZone: "Europe/Berlin" });

export default async function BookingImportPage({ params }: { params: Promise<{ companyKey: string }> }) {
  const { companyKey } = await params;
  let company, imports;
  try { ({ company } = await requireCompanyAccess(companyKey)); imports = await listBookingImports(companyKey); }
  catch (error) {
    if (error instanceof MemberAccessError) {
      if (error.reason === "UNAUTHENTICATED") redirect("/login");
      notFound();
    }
    return <main className="flex-1 p-6 sm:p-10"><h1 className="text-2xl font-semibold">Buchungen importieren</h1><p role="alert" className="mt-4">Die Seite konnte gerade nicht geladen werden.</p><Link href={`/company/${encodeURIComponent(companyKey)}/bookings/import`} className="mt-4 inline-block underline">Erneut versuchen</Link></main>;
  }
  return <main className="flex min-w-0 flex-1 flex-col gap-6 bg-zinc-50 p-6 sm:p-10 dark:bg-black">
    <PageBreadcrumb label="Import" />
    <header><h1 className="text-2xl font-semibold">Buchungen importieren</h1><p className="text-sm text-zinc-500">{company.name} · CSV-Exporte von Eventbrite, Eversports, Oeticket und Rausgegangen</p></header>
    <BookingImportWizard slug={company.slug} />
    <section className="flex flex-col gap-3">
      <h2 className="text-lg font-semibold">Import-Protokoll</h2>
      <div role="region" tabIndex={0} aria-label="Import-Protokoll" className="overflow-x-auto rounded-xl border border-zinc-200 bg-white dark:border-zinc-800 dark:bg-zinc-950">
        <table className="w-full min-w-[760px] text-left text-sm">
          <thead className="bg-zinc-100 text-xs dark:bg-zinc-900"><tr><th className="px-4 py-3">Nr.</th><th className="px-4 py-3">Zeitpunkt</th><th className="px-4 py-3">Plattform</th><th className="px-4 py-3">Datei</th><th className="px-4 py-3">Durch</th><th className="px-4 py-3">Ergebnis</th></tr></thead>
          <tbody>{imports.map(row => <tr key={row.id} className="border-t border-zinc-200 dark:border-zinc-800">
            <td className="px-4 py-3 tabular-nums">{row.number}</td>
            <td className="px-4 py-3 whitespace-nowrap">{dateTime.format(new Date(row.createdAt))} Uhr</td>
            <td className="px-4 py-3">{platformLabels[row.platform] ?? row.platform}</td>
            <td className="px-4 py-3 break-all">{row.fileName}<p className="text-xs text-zinc-500">{row.rowCount} Zeilen</p></td>
            <td className="px-4 py-3">{row.createdBy}</td>
            <td className="px-4 py-3">{row.createdCount} neu · {row.updatedCount} aktualisiert · {row.unchangedCount} unverändert{row.conflictCount > 0 && ` · ${row.conflictCount} Konflikte`}{row.rowErrorCount > 0 && ` · ${row.rowErrorCount} fehlerhafte Zeilen`}{row.createdEvents > 0 && ` · ${row.createdEvents} neue Events`}{row.skippedEvents > 0 && ` · ${row.skippedEvents} Events übersprungen`}</td>
          </tr>)}</tbody>
        </table>
        {!imports.length && <p className="p-8 text-center text-sm text-zinc-500">Noch keine Importe.</p>}
      </div>
    </section>
  </main>;
}
