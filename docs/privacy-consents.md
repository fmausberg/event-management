# Rechtliche Hinweise und Einwilligungen

Links, Vertragspartner und Texte stehen zentral in `lib/legal.ts`. Im Piloten ist
die Event Yoga GmbH zugleich Plattformbetreiberin und Veranstalterin. Sobald andere
Companies eigene Events verkaufen, müssen Vertragspartner, AGB und Datenschutz je
Company bestimmt werden.

## AGB

Das öffentliche Buchungsformular verlangt die Zustimmung, auch serverseitig.
`Booking.termsAcceptedAt` und `Booking.termsVersion` halten Zeitpunkt und Stand fest.
Bei jeder Änderung der AGB auf der Website muss `TERMS_VERSION` gleichzeitig
angepasst werden. Frühere Fassungen außerhalb der Anwendung aufbewahren.
AGB-Link und Widerrufshinweis stehen im gemeinsamen Footer aller E-Mails. Die
Buchungsbestätigung nennt zusätzlich Vertragspartner und Stornobedingungen des Events.

Registrierung und Buchung verlangen keine Einwilligung in die Datenverarbeitung,
sondern verweisen auf die Datenschutzerklärung.

## Marketing

Die Checkbox ist freiwillig und nicht vorausgewählt. Sie erzeugt einen Eintrag in
`MarketingConsent` mit Status `PENDING`, Wortlaut und Textversion sowie eine
Bestätigungsmail über die Outbox. Der Versand läuft über den Reconcile-Job
(`POST /api/payments/reconcile`), nicht direkt beim Buchen.

- Erst der Klick auf der Bestätigungsseite setzt `CONFIRMED`. Öffnen allein genügt nicht.
- Unbestätigte Anfragen werden nach 7 Tagen gelöscht.
- Eine Abmeldung setzt `REVOKED`; der Eintrag bleibt als Nachweis erhalten.

**Werbung darf nur an Adressen mit Status `CONFIRMED` gehen.** Jede Werbemail braucht
den Link aus `unsubscribeLink("MARKETING", email)`. Ein Newsletter-Versand oder Export
ist noch nicht enthalten.

Abmeldelinks funktionieren ohne Anmeldung und laufen nicht ab. Sie sind mit
`AUTH_SECRET` signiert; ein neues Secret macht bereits versendete Links ungültig.
Eine Änderung des Einwilligungstexts erfordert eine neue `MARKETING_CONSENT_VERSION`.

Erforderliche Migration: `20261217120000_legal_consents`.
