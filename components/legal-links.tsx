import { IMPRINT_URL, PRIVACY_URL, TERMS_URL } from "@/lib/legal";

const link = "rounded underline underline-offset-4 hover:text-primary-700 focus-visible:outline-primary-600";

export function LegalLink({ href, children }: { href: string; children: React.ReactNode }) {
  return <a href={href} target="_blank" rel="noopener noreferrer" className={link}>{children}<span className="sr-only"> (neuer Tab)</span></a>;
}

export function PrivacyNotice({ className = "text-xs leading-relaxed text-zinc-500 dark:text-zinc-400" }: { className?: string }) {
  return <p className={className}>Informationen zur Verarbeitung deiner Daten findest du in unserer <LegalLink href={PRIVACY_URL}>Datenschutzerklärung</LegalLink>.</p>;
}

/** `light` is for public event pages, which have no dark variant. */
export function LegalFooter({ light = false }: { light?: boolean }) {
  return <footer className={`w-full border-t border-zinc-200 bg-zinc-50 text-zinc-600 ${light ? "" : "dark:border-zinc-800 dark:bg-zinc-950 dark:text-zinc-400"}`}>
    <nav aria-label="Rechtliches" className="mx-auto flex max-w-6xl flex-wrap items-start gap-x-6 gap-y-3 px-5 py-8 text-sm sm:px-8">
      <LegalLink href={IMPRINT_URL}>Impressum</LegalLink>
      <LegalLink href={PRIVACY_URL}>Datenschutz</LegalLink>
      <LegalLink href={TERMS_URL}>AGB</LegalLink>
    </nav>
  </footer>;
}
