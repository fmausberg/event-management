import type { Metadata } from "next";
import { SiteFrame } from "@/components/site-frame";
import { EmailPreferenceForm } from "../email-preference-form";

export const metadata: Metadata = { title: "Von E-Mails abmelden", robots: { index: false, follow: false }, referrer: "no-referrer" };

export default function UnsubscribePage() {
  return <SiteFrame><EmailPreferenceForm mode="unsubscribe" /></SiteFrame>;
}
