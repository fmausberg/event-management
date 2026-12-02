import type { Metadata } from "next";
import { AuthPage } from "@/components/auth-page";
import { SiteFrame } from "@/components/site-frame";

export const metadata: Metadata = { title: "Veranstaltungsverwaltung" };
export default async function RegisterPage({ searchParams }: { searchParams: Promise<{ returnTo?: string | string[] }> }) {
  const params = await searchParams;
  return <SiteFrame><AuthPage mode="register" returnTo={typeof params.returnTo === "string" ? params.returnTo : undefined} /></SiteFrame>;
}
