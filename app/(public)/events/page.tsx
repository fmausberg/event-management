import { auth } from "@/auth";
import Link from "next/link";
import { getPublicEvents } from "@/lib/events/public-events";
import { LegalFooter } from "@/components/legal-links";
import { PublicEvents, PublicHeader } from "@/components/public-events";
export const metadata = { title: "Veranstaltungsverwaltung" };
export default async function PublicEventsPage() {
 const signedIn = !!(await auth())?.user?.id;
 let events;
 try { events = await getPublicEvents(); }
 catch { return <div className="flex flex-col min-h-dvh border-t-[3px] border-primary-600 bg-white text-zinc-900">{!signedIn && <PublicHeader />}<main className="mx-auto w-full max-w-6xl flex-1 px-8 py-12"><h1 className="text-3xl font-semibold">Veranstaltungen</h1><p role="alert" className="mt-6">Die Veranstaltungen konnten gerade nicht geladen werden.</p><Link href="/events" className="mt-4 inline-block text-primary-700 underline">Erneut versuchen</Link></main><LegalFooter light /></div>; }
 return <div className="flex flex-col min-h-dvh border-t-[3px] border-primary-600 bg-white text-zinc-900">{!signedIn && <PublicHeader />}<PublicEvents events={events} /><LegalFooter light /></div>;
}
