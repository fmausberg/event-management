import type { Metadata } from "next";
import { SiteFrame } from "@/components/site-frame";
import { EmailPreferenceForm } from "../email-preference-form";

export const metadata: Metadata = { title: "Anmeldung bestätigen", robots: { index: false, follow: false }, referrer: "no-referrer" };

export default function ConfirmPage() {
  return <SiteFrame><EmailPreferenceForm mode="confirm" /></SiteFrame>;
}
