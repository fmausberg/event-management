import { LEGAL_ENTITY } from "@/lib/legal";
import { escapeHtml } from "./footer";

/** Double opt-in mail. Must stay free of advertising. The sender adds the shared footer. */
export function marketingConfirmation(confirmLink: string, unsubscribeUrl: string) {
  const subject = "Bitte bestätige deine Anmeldung für E-Mail-Neuigkeiten";
  const intro = `Du hast angegeben, dass du von der ${LEGAL_ENTITY} per E-Mail über Events, Angebote und Neuigkeiten informiert werden möchtest. Bitte bestätige das noch:`;
  const note = "Der Link ist 7 Tage gültig. Ohne Bestätigung erhältst du keine Neuigkeiten von uns. Falls du das nicht angefordert hast, ignoriere diese Nachricht.";
  const withdraw = "Nach der Bestätigung kannst du dich jederzeit hier wieder abmelden:";
  const text = `${intro}\n\n${confirmLink}\n\n${note}\n\n${withdraw}\n${unsubscribeUrl}`;
  const html = `
    <div style="font-family:Arial,sans-serif;line-height:1.6;color:#18181b;max-width:600px;margin:auto">
      <h1 style="color:#007c80">Anmeldung bestätigen</h1>
      <p>${escapeHtml(intro)}</p>
      <p>
        <a href="${escapeHtml(confirmLink)}"
           style="display:inline-block;background:#ff8500;color:#18181b;padding:12px 20px;border-radius:6px;text-decoration:none">
          Anmeldung bestätigen
        </a>
      </p>
      <p style="font-size:12px;color:#71717a;overflow-wrap:anywhere">
        Wenn der Button nicht funktioniert, kopiere den folgenden Link und füge ihn in deinem Browser ein:<br>
        ${escapeHtml(confirmLink)}
      </p>
      <p>${escapeHtml(note)}</p>
      <p style="font-size:12px;color:#71717a">${withdraw} <a href="${escapeHtml(unsubscribeUrl)}" style="color:#71717a">Abmelden</a></p>
    </div>
  `;
  return { subject, text, html };
}
