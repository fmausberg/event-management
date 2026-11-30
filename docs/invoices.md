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
  sind gesetzlich für diesen Kleinbetragsumfang nicht immer erforderlich. Für neue
  ZUGFeRD-MINIMUM-Rechnungen benötigt die Implementierung jedoch eine USt-IdNr. mit
  gültigem Länderpräfix (BR-CO-26). Eine Steuernummer wird nicht als Register- oder
  Umsatzsteuerkennung ausgegeben. Die tatsächliche Vergabe wird nicht behördlich geprüft.
- Das Event hat ein Leistungsdatum; ein vorhandenes Ende liegt nicht vor dem Beginn.

Diese Bedingungen werden im transaktionalen Erstellungsweg erneut geprüft. Ein bereits
ausgestellter Snapshot bleibt auch bei späteren Änderungen der Buchungs-/Zahlungsstatus
oder Stammdaten herunterladbar. Es gibt keinen Entwurf und keinen ungenutzten VOID-Status.

## Nummern und Unveränderlichkeit

Format für neu ausgestellte Rechnungen: `RE-EP-<Ausstellungsjahr>-<laufende Nummer>`,
beispielsweise `RE-EP-2026-000001`. Das Jahr entspricht dem Ausstellungszeitpunkt in
Europe/Berlin. Die laufende Nummer wird auf mindestens sechs Stellen mit Nullen
aufgefüllt; höhere Nummern werden nicht abgeschnitten. Der bestehende Zähler beginnt
je Company und Kalenderjahr bei 1. Mit dem neuen Jahr beginnt automatisch ein neuer
Zähler bei `000001`; maßgeblich ist Europe/Berlin. Bereits ausgestellte
Nummern (einschließlich des früheren Formats `RE-17-1`) bleiben unverändert.

Die READ COMMITTED-Transaktion sperrt zuerst die Booking-Zeile (`FOR UPDATE`).
Erst danach wird nach einer bestehenden Rechnung gesucht. Ein zweiter gleichzeitiger
Request für dieselbe Booking wartet und erhält anschließend dieselbe Invoice, ohne
den Zähler zu verändern. Für neue Rechnungen wird zusätzlich ein vorhandenes Payment
gesperrt und erneut gelesen. Ein expliziter PostgreSQL-Upsert auf dem zusammengesetzten
Primärschlüssel [companyId, invoiceYear] erhöht den passenden Jahreszähler atomar.
Unterschiedliche Buchungen derselben Company und desselben Jahres serialisieren damit die
Nummernvergabe. Zähler und Invoice werden in derselben Transaktion geschrieben;
ein Rollback verbraucht keine Nummer. Unique-Constraints schützen bookingId,
[companyId, invoiceNumber] und zusätzlich [companyId, invoiceYear, sequenceNumber].
Ein SQL-CHECK bindet invoiceYear an issuedAt in Europe/Berlin.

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

## ZUGFeRD ohne Kundenanschrift

Der aktuelle Umfang verwendet **ZUGFeRD 2.5.2 / Factur-X 1.09.2, Profil MINIMUM**.
Dieses Profil erlaubt Empfänger ohne PostalTradeAddress. Es werden keine
Empfängeradressen oder Empfängerländer erhoben, abgeleitet oder durch Platzhalter
ersetzt. Das gilt auch für Company Admins; es gibt keine neuen Eingabefelder.
Der vorhandene Kundenname wird übernommen, andernfalls die neutrale Bezeichnung
„Privatkunde“. Interne IDs und Kunden-E-Mails erscheinen nicht in der XML.

MINIMUM enthält nur Rechnungseckdaten: Nummer, Ausstellungsdatum, Ausstellername,
Ausstellerland und vorhandene Steuerkennungen, Empfängername, Währung sowie Netto-,
Steuer-, Brutto- und Restzahlbetrag. Alle Rechnungen sind bereits bezahlt bzw.
kostenlos, deshalb ist DuePayableAmount = 0.00. Das ist vom Rechnungsbetrag zu
unterscheiden. Gutschein-/Steuerwerte werden nicht neu berechnet. Vollständige
Leistungsbeschreibung, Ausstelleranschrift, Positionen und Steuerhinweise bleiben im PDF.
Das MINIMUM-Schema lässt diese zusätzlichen Felder nicht alle im XML-Teil zu.

**MINIMUM ist eine Buchungshilfe und keine vollständige EN-16931-E-Rechnung nach dem
UStG.** Anders als bei einem vollständigen E-Rechnungsprofil ist die XML allein hier
kein vollständiger Rechnungsnachweis; das PDF bleibt notwendiger Bestandteil der
Rechnung. B2C und Kleinbetragsrechnungen bleiben der fachliche Umfang. Für eine
vollständige E-Rechnung sind später die fehlenden Empfängerangaben und ein anderes
Profil zu implementieren. Die bisherige Rechnung wird nicht als XRechnung ausgegeben.

Quellen: [FeRD zu den Profilen](https://www.ferd-net.de/standards/zugferd-faq),
[FeRD 2.5.2](https://www.ferd-net.de/publikationen-produkte/publikationen/detailseite/zugferd-252-deutsch),
[BMF zu E-Rechnungen und Aufbewahrung](https://www.bundesfinanzministerium.de/Content/DE/FAQ/e-rechnung.html).

## Unveränderliche XML, veränderbares Layout

InvoiceXml hat genau einen Datensatz je Invoice. Originaler UTF-8-Inhalt, SHA-256,
Profil und Formatversion werden append-only gespeichert; UPDATE, DELETE und TRUNCATE
sind per SQL-Trigger gesperrt. Der Hash prüft die Integrität beim Download, ist aber
keine Signatur und ersetzt kein Archivierungskonzept. Neue Rechnungen werden samt
XML im selben gesperrten Transaktionsweg erstellt. Vor dem Speichern erfolgt eine
XSD-Prüfung mit den mitgelieferten Profil-Schemas. Bei Fehlern wird die gesamte
Transaktion einschließlich Zähler und Invoice zurückgerollt.

Bereits vorhandene Rechnungen bekommen beim ersten Download eine XML aus ihren
vorhandenen, unveränderlichen Invoice-Feldern, sofern deren Ausstellerkennung für
MINIMUM genügt. Invoice wird dabei nicht geändert. Ältere Rechnungen ohne geeignete
USt-IdNr. bleiben als normale PDFs verfügbar; es wird weder eine ungültige ZUGFeRD-
Datei erzeugt noch die aktuelle Company-USt-IdNr. nachträglich eingesetzt.
Nach dem Speichern wird XML bei Downloads niemals neu serialisiert.

Das PDF nutzt für alle Rechnungen das aktuelle Layout: Ausstellerblock oben rechts,
türkise Akzente, Positionstabelle und kompakte Eventdetails. Eine rendererVersion wird
nicht mehr gespeichert. Rein visuelle Änderungen dürfen das Layout ändern; sämtliche
fachlichen Inhalte bleiben im Invoice-Snapshot fest. Bytegleiche PDFs über spätere
DesignÄnderungen werden damit bewusst nicht zugesichert. MINIMUM ersetzt durch seine
reduzierten Daten keine vollständige Archivierung aller Rechnungsinhalte.

## PDF/A-3 und Runtime

pdf-lib und @pdf-lib/fontkit erzeugen das PDF vollständig im Node-Server und im
Arbeitsspeicher. Die gespeicherte XML wird als factur-x.xml mit MIME-Type text/xml,
AFRelationship Data, Dateiinformationen und Dokumentzuordnung eingebettet. Der
PDF/A-3b-Container enthält sRGB-OutputIntent, eingebettete Noto Sans, XMP-PDF/A-
Kennzeichnung und die Factur-X-Erweiterungsmetadaten mit ConformanceLevel MINIMUM.

Runtime-Assets unter public/fonts und public/invoice-assets enthalten die Schrift,
das ICC-Profil, die XSDs und Lizenzen. libxml2-wasm führt die serverseitige XSD-Prüfung
als WebAssembly aus. Next externalisiert das ESM-Paket und nimmt seine Runtime-Dateien
explizit ins Standalone-Tracing auf. Das bestehende Dockerfile kopiert public in den
Runner. Java, Ghostscript und ein Browser sind für den Betrieb nicht erforderlich.
Keine PDF-Dateien oder PDF-Blobs werden dauerhaft gespeichert. Nur der XML-Text wird
zusätzlich zum Rechnungssnapshot persistiert. Der Browser hält einen temporären Blob.

## Migration und Deployment

`20261130160000_invoice_annual_counters` ergänzt das Ausstellungsjahr und stellt die
Zähler auf Company und Jahr um. Bestehende Rechnungsnummern und XML bleiben unverändert.
Vorhandene Jahreszähler werden mit der höchsten bereits vergebenen Sequenznummer des
jeweiligen Jahres initialisiert. Die Migration ergänzt das abgeleitete Jahr ohne
UPDATE an ausgestellten Rechnungen und ohne deren Unveränderlichkeitstrigger aufzuheben.

Die vorhandenen Migrationen bleiben erhalten. Die neue Migration
`prisma/migrations/20261130150000_invoice_xml/migration.sql` legt InvoiceXml samt
Unveränderlichkeitstriggern an und entfernt rendererVersion samt zugehörigem CHECK
aus Invoice. Sie baut direkt auf `20261130120000_booking_invoices` auf und benötigt
keinen Zwischenschritt für eine zweite PDF-Rendererversion. Alle ausstehenden
Migrationen sind in Reihenfolge vor dem Einsatz der neuen Anwendung anzuwenden.

In der Entwicklung regulär `npx prisma migrate dev` verwenden. Die zusätzlichen SQL-
Trigger und CHECKs müssen in den eingecheckten Migrationen erhalten bleiben.
Das bestehende Docker-Verfahren aus [Betrieb](docker.md) verwenden:
`docker compose --env-file .env.docker run --rm migrate`, danach Anwendung ausrollen.
Der Build generiert den Prisma-Client; lokal aktualisiert `npm run db:generate` den
Client ohne Migration. Ein Rechnungsdownload löst keine Datenbankschemaänderung aus.

## Prüfungen und Grenzen

Die Tests invoices, invoice-route, invoice-pdf, invoice-download, invoice-xml und
invoice-migration decken Berechtigungen, Scope, Idempotenz, Fehlerfälle, Centgrenze,
Snapshots, eingebettete Original-XML, Integritätsprüfung und SQL-Unveränderlichkeit ab.
Die Schema-/Schematron-Artefakte und Hinweise zur externen Formatprüfung stehen unter
scripts/invoice-validation und public/invoice-assets. Für Formatprüfungen sind veraPDF
(PDF/A-3b) und Saxon (MINIMUM-Schematron) geeignet; die XSD-Prüfung ist Teil der Anwendung.
Diese externen Prüfwerkzeuge werden nicht in die Produktions-Runtime aufgenommen.

Keine automatische E-Mail, Stripe-Invoicing, Kundenadressabfrage oder Admin-Ergänzung
von Kundenadressen. B2B, höhere Beträge, internationale Rechnungsvorschriften und
Korrektur-/Stornodokumente benötigen eine gesonderte fachliche Erweiterung. Die
Pilotbehandlung von Wertgutscheinen bleibt eine bestehende fachliche Annahme.
