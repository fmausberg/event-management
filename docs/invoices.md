# Buchungsrechnungen (B2C-Pilot)

Die Company-Buchungsübersicht bietet pro Buchung **Rechnung erstellen und herunterladen**
und nach Ausstellung **Rechnung erneut herunterladen**. Aktive COMPANY_USER und
COMPANY_ADMIN sowie Plattform-ADMINs gemäß `requireCompanyAccess` dürfen diese
Aktion für Buchungen der eigenen Company ausführen. Der POST-Endpunkt prüft Sitzung,
Company-Zugriff und Buchungszuordnung serverseitig; gleichnamige IDs anderer Companies
gewähren keinen Zugriff. Cross-Origin-Aufrufe werden abgelehnt. Antworten sind privat
und werden nicht gecacht. GET stellt keine Rechnung aus.

## Voraussetzungen

- Booking ist CONFIRMED; ein vorhandenes Payment ist PAID und stimmt bezüglich
  Buchung, EUR-Währung und Betrag mit BookingPrice überein.
- Ohne Payment ist nur ein Zahlbetrag von 0 zulässig, auch bei vollständiger
  Gutscheinverrechnung. Ein vollständiger BookingPrice samt Steuersnapshot ist
  trotzdem erforderlich. Historische Lücken werden nicht aufgefüllt.
- BookingPrice gehört zu Booking, Event und Company; Mengen und Centbeträge sind
  konsistent. Kein aktueller Eventpreis oder Checkout-Request liefert Ersatzwerte.
- Der tatsächlich geschuldete Bruttobetrag `BookingPrice.payableAmountMinor` beträgt
  höchstens 25.000 Cent für **die gesamte Buchung**, einschließlich aller Tickets.
  Genau 250 EUR sind eingeschlossen. Andere Währungen werden abgelehnt.
- Der Aussteller hat einen Rechnungsnamen (`legalName`, ersatzweise `name`), Straße,
  PLZ, Ort und gültiges Land. Optionale Stammdaten müssen der vorhandenen
  Company-Rechnungsdatenvalidierung entsprechen. Fehlende Pflichtangaben verweisen
  an einen Company Admin und die Company-Einstellungen. Steuernummer/USt-IdNr.
  sind für diesen Kleinbetragsumfang optional und werden übernommen, falls vorhanden.
- Das Event hat ein Leistungsdatum; ein vorhandenes Ende liegt nicht vor dem Beginn.

Diese Bedingungen werden im transaktionalen Erstellungsweg erneut geprüft. Ein bereits
ausgestellter Snapshot bleibt auch bei späteren Änderungen der Buchungs-/Zahlungsstatus
oder Stammdaten herunterladbar. Es gibt keinen Entwurf und keinen ungenutzten VOID-Status.

## Nummern und Unveränderlichkeit

Format ab Version 1: `RE-<Company.number>-<laufende Nummer>`, beispielsweise `RE-17-1`.
Die positive Ganzzahl beginnt je Company bei 1, ohne Jahreswechsel oder jährlichen
Reset und ohne Auffüllnullen. Bestehende Nummern werden niemals neu formatiert.

Die READ COMMITTED-Transaktion sperrt zuerst die Booking-Zeile (`FOR UPDATE`).
Erst danach wird nach einer bestehenden Rechnung gesucht. Ein zweiter gleichzeitiger
Request für dieselbe Booking wartet und erhält anschließend dieselbe Invoice, ohne
den Zähler zu verändern. Für neue Rechnungen wird zusätzlich ein vorhandenes Payment
gesperrt und erneut gelesen. Der einfache Prisma-Upsert auf dem einzigen Primärschlüssel
`InvoiceCounter.companyId` verwendet den nativen PostgreSQL-Upsert und erhöht den
Zähler atomar. Unterschiedliche Buchungen derselben Company serialisieren damit die
Nummernvergabe. Zähler und Invoice werden in derselben Transaktion geschrieben;
ein Rollback verbraucht keine Nummer. Unique-Constraints schützen bookingId,
[companyId, invoiceNumber] und zusätzlich [companyId, sequenceNumber].

Invoice enthält explizite Aussteller-, Kundenname-, Leistungs-, Orts-, Preis-,
Gutschein- und Steuersnapshots. Eine Kundenadresse und Kunden-E-Mail werden nicht
gespeichert. Die technischen Beziehungen dienen der Zuordnung und Berechtigung,
nicht dem PDF-Inhalt. SQL-Trigger verhindern UPDATE, DELETE und TRUNCATE. FK-Updates
und Löschungen sind RESTRICT. Korrekturen/Storno erfordern künftig separate Dokumente;
das bestehende Rechnungsdokument darf dabei nicht überschrieben werden.

## Steuer und Gutscheine

Alle Beträge stammen unverändert aus BookingPrice bzw. Payment. `taxGrossMinor`
entspricht `payableAmountMinor`, Steuer und Netto stammen aus dem Steuersnapshot.
Auch der Einzelpreis kommt aus BookingPrice. Rabatt und Wertgutschein werden getrennt
angezeigt. Das bestehende [Pilotkonzept](taxes.md) reduziert die Steuerbasis auch um
Wertgutscheine; die Rechnung berechnet oder klassifiziert diese Beträge nicht neu.

Der aktuelle Kleinunternehmerstatus des Ausstellers wird gesondert gespeichert.
Für den Steuerhinweis entscheidet die historische `taxSource`: Bei
COMPANY_SMALL_BUSINESS erscheint „Steuerbefreiung für Kleinunternehmer gemäß § 19 UStG.“
Ein später geänderter Company-Status verändert historische Steuerwerte nicht.
Bei sonstigen 0%-Snapshots wird nur der gespeicherte Satz samt Steuerland angegeben,
ohne erfundene Befreiungsbegründung und ohne ausgewiesenen Umsatzsteuerbetrag.

## PDF und Deployment

`pdf-lib` mit `@pdf-lib/fontkit` erzeugt das PDF im Node-Server rein im Speicher.
Die mitgelieferte Noto Sans Regular unter `public/fonts/` unterstützt unter anderem
Umlaute, § und €. Lizenz und Schrift werden mit ausgeliefert; keine Systemschrift,
Browserinstallation oder externen Font-Requests sind erforderlich. Das bestehende
Dockerfile kopiert `public` in den Runner; npm-Abhängigkeiten werden durch Nexts
Standalone-Tracing eingebunden. Es werden weder PDF-Dateien noch PDF-Blobs dauerhaft
gespeichert. Der Browser hält lediglich einen temporären Download-Blob.

Ein erneuter Download liest nur die Zuordnung zur autorisierten Company und den
Invoice-Snapshot. Event-, Preis-, Zahlungs- oder Ausstellerdaten werden dafür nicht
nachgeladen. `rendererVersion = 1`, eingebettete Schrift, feste Metadaten aus issuedAt
und feste Zeitzone Europe/Berlin sorgen für reproduzierbare PDFs. Renderer v1 und
Schrift sind für bestehende Rechnungen zu erhalten; zukünftige Änderungen benötigen
eine neue Rendererversion. Bytegleichheit ist innerhalb derselben Renderer-/Bibliotheks-
version getestet; bei Bibliotheksupdates ist diese Eigenschaft erneut zu prüfen.

Migration: `prisma/migrations/20261130120000_booking_invoices/migration.sql`.
Schema, Migration und Anwendung zusammen ausrollen. Das bestehende Docker-Verfahren
aus [Betrieb](docker.md) verwenden: `docker compose --env-file .env.docker run --rm migrate`, danach Anwendung ausrollen;
der Build generiert den Prisma-Client. Lokal kann `npm run db:generate` den Client ohne
Migration aktualisieren. Eine Migration wird niemals durch den Download ausgelöst.

## Gezielte Prüfung und Grenzen

Die Tests `invoices`, `invoice-route`, `invoice-pdf`, `invoice-download` und
`invoice-migration` prüfen Berechtigungen, Company-Scope, Erst-/Wiederholungsaufruf,
simulierte konkurrierende Booking-Sperren, Fehlerfälle, Centgrenze, Gutschein-/Steuer-
Übernahme, PDF-Reproduzierbarkeit, Unicode und Seitenumbruch. Die SQL-Migration wird
nur in einer isolierten PGlite-Instanz geprüft: echte Unique-Constraints,
Rollback des Zählers und UPDATE-/DELETE-/TRUNCATE-Sperren. Das ersetzt keinen
Last-/Parallelitätstest mit mehreren Verbindungen zu einem PostgreSQL-Server.
Die vorhandenen Tests der Company-Buchungsübersicht werden ebenfalls ausgeführt.

Der Umfang ist B2C, ohne Kundenanschrift, bis einschließlich 250 EUR pro Rechnung.
Keine automatische E-Mail, Stripe-Invoicing, Stripe-PDFs oder strukturierte E-Rechnung
(XRechnung/ZUGFeRD). B2B, höhere Beträge, internationale Rechnungsvorschriften sowie
Korrektur-/Stornodokumente benötigen eine gesonderte fachliche Erweiterung. Die
Pilotbehandlung von Wertgutscheinen bleibt eine bestehende fachliche Annahme.
