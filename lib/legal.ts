/** Single source for legal texts and links. Safe to import from client components. */
export const LEGAL_ENTITY = "Event Yoga GmbH";
export const IMPRINT_URL = "https://event-yoga.com/impressum/";
export const PRIVACY_URL = "https://event-yoga.com/datenschutz/";
export const TERMS_URL = "https://event-yoga.com/agbs/";

/** "Stand" of the terms published at TERMS_URL; stored with each booking. Update together with the website. */
export const TERMS_VERSION = "01/2026";

/** Booking form; the event page already states the concrete cancellation terms. */
export const NO_WITHDRAWAL_SHORT_TEXT = "Kein Widerrufsrecht bei Event-Tickets.";
/** Shared footer of all mails, so it must not depend on a single event. */
export const NO_WITHDRAWAL_TEXT = "Für Tickets zu Veranstaltungen mit festem Termin besteht kein Widerrufsrecht. Es gelten die Stornobedingungen des jeweiligen Events.";

/** Shown at the checkbox and stored as proof. Bump the version whenever the text changes. */
export const MARKETING_CONSENT_VERSION = "2026-12-17";
export const MARKETING_CONSENT_TEXT = `Ich möchte von der ${LEGAL_ENTITY} per E-Mail über Events, Angebote und Neuigkeiten informiert werden. Das kann ich jederzeit über den Abmeldelink widerrufen.`;
