# Passwort-Reset

Im Login führt „Passwort vergessen?“ zu `/forgot-password`. Jede syntaktisch
gültige Adresse erhält dieselbe neutrale Antwort, auch bei unbekannten Konten,
OAuth-Konten, Versandfehlern oder ausgeschöpften Limits. Kontosuche und Versand
laufen mit Next.js `after` erst nach der Antwort; SMTP-Laufzeiten können daher
nicht zur Ermittlung existierender Konten verwendet werden.

Plattformadministratoren können in `/admin/users` pro Benutzer eine
„Passwort-Reset-Mail“ auslösen. Die Server Action prüft die aktuelle Plattformrolle
mit `requireAdmin`, liest die Adresse anhand der Benutzer-ID aus der Datenbank
und verwendet denselben Ausstellungsprozess. Company-Rollen reichen nicht aus.
OAuth-Konten ohne `passwordHash` erhalten dadurch kein lokales Passwort.

Ein Token besteht aus 32 kryptografisch zufälligen Bytes (Base64url). Nur sein
SHA-256-Digest wird in `PasswordResetToken` gespeichert, zusammen mit User-ID,
E-Mail-Bindung und Ablaufzeit (60 Minuten). Pro Konto existiert höchstens ein
Token; jede erfolgreiche Neuausstellung ersetzt den vorherigen. Der Link wird
ausschließlich aus der konfigurierten `AUTH_URL` gebildet (HTTPS in Produktion).
Er enthält den Token im Fragment `/reset-password#TOKEN`. Die Seite entfernt
das Fragment nach dem Lesen aus der Adressleiste. GET und Linkscanner ändern
kein Passwort. Die Seiten setzen no-referrer und noindex.

Das neue Passwort muss wie bei der Registrierung nicht leer sein und mit der
Wiederholung übereinstimmen. Es wird mit dem vorhandenen scrypt-Verfahren
gesalzen und gehasht. Tokenprüfung, bedingter einmaliger Verbrauch und
Passwortspeicherung erfolgen in einer serialisierbaren Transaktion mit Retry
bei Schreibkonflikten. Ein Speicherfehler rollt auch den Tokenverbrauch zurück.
Die Anfrage ändert oder sperrt das bisherige Passwort nicht. Rollen,
E-Mail-Bestätigung, OAuth-Verknüpfungen und bestehende Sitzungsabläufe werden
nicht verändert; bestehende JWT-Sitzungen behalten ihre bisherige Gültigkeit.

Persistente `AuthRateLimit`-Zähler begrenzen öffentliche und administrative
Anforderungen gemeinsam pro normalisierter Zieladresse auf fünf je festem
15-Minuten-Fenster. Zusätzlich gelten fünf Admin-Auslösungen je Administrator,
fünf Einlöseversuche je Token und global 100 Reset-Anforderungen/Einlöseversuche
pro Fenster. Der globale Zähler schützt auch vor wechselnden Adressen/Tokens;
er kann bei hoher Last legitime Nutzer treffen. Die Limits vertrauen keinen
Request-IP-Headern. Ein Limiterfehler verhindert den Versand bzw. Reset.

Versand nutzt wie E-Mail-Verifizierung `lib/mail` mit Text-/HTML-Vorlage,
gemeinsamem Footer, SMTP oder Microsoft Graph und `MAIL_TEST_RECIPIENT`.
Die bestehende fachgebundene Buchungs-Outbox wird nicht um Auth-Geheimnisse
erweitert. Es gibt wie bei Verifizierung keinen dauerhaften Versandauftrag oder
automatischen Retry: bei Prozessabbruch oder Mailfehler einen neuen Link
anfordern. Ein Mailfehler macht einen bereits ersetzten Link nicht wieder gültig.
Tokens und Passwörter dürfen weder in Logs noch in APM-Request-Bodies erscheinen;
auf den Reset-Seiten keine Analytics oder Fremdskripte einbinden.

Deployment: Migration `20261207120000_password_reset` mit dem bestehenden
`npx prisma migrate deploy`-Workflow vor Aktivierung des neuen Codes anwenden,
danach Prisma-Client generieren (`npm run db:generate`, auch Teil des Builds).
Die Migration legt nur die neue Tabelle samt Fremdschlüssel und Indizes an;
Bestandskonten werden nicht verändert. Kein `migrate dev` oder `db push` auf
Produktion. Konfiguration: bestehende `AUTH_URL` und Mailvariablen, keine neuen
Secrets. In dieser Änderung wird keine produktive Migration angewendet.

Prüfung: `tests/password-reset*.test.ts` decken Ausgabe, Ersetzung,
Einmalverwendung, Ablauf, ungültige Links, Rollback bei Speicherfehlern,
Passwortregeln, neutrale Antworten, OAuth-Ausschluss, Limits und Adminrechte ab.
Die Service-/Actiontests verwenden Datenbank- und Mail-Doubles; echte
Mailzustellung und parallele Transaktionen müssen zusätzlich in einer separat
migrierten PostgreSQL-Testumgebung geprüft werden.
