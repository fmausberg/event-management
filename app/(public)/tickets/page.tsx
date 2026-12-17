import { LegalFooter } from "@/components/legal-links";
import { TicketView } from "@/components/ticket-view";
export const metadata = { title: "Veranstaltungsverwaltung", robots: { index: false, follow: false }, referrer: "no-referrer" as const };
export default function TicketPage() { return <><TicketView /><LegalFooter /></>; }
